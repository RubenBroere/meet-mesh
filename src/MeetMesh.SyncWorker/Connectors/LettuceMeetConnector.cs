using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Entities;
using Microsoft.Extensions.Logging;
using NodaTime;
using NodaTime.Text;

namespace MeetMesh.SyncWorker.Connectors;

public sealed class LettuceMeetConnector(
    HttpClient httpClient,
    IAvailabilityEngine availabilityEngine,
    IClock clock,
    ILogger<LettuceMeetConnector> logger
) : IPollConnector
{
    public const string GraphQlEndpoint = "https://api.lettucemeet.com/graphql";
    private const int MaxPollDates = 366;
    private const int MaxCandidateSlots = 10_000;

    private const string EventQuery = """
        query EventQuery($id: ID!) {
          event(id: $id) {
            id
            title
            type
            pollStartTime
            pollEndTime
            timeZone
            pollDates
            isScheduled
            pollResponses {
              id
              user {
                __typename
                ... on AnonymousUser {
                  name
                  email
                }
                ... on User {
                  name
                  email
                }
              }
            }
          }
        }
        """;

    private const string CreateResponseMutation = """
        mutation CreatePollResponse($input: CreatePollResponseInput!) {
          createPollResponse(input: $input) {
            pollResponse {
              id
            }
          }
        }
        """;

    private const string UpdateResponseMutation = """
        mutation UpdatePollResponse($input: UpdatePollResponseInput!) {
          updatePollResponse(input: $input) {
            pollResponse {
              id
            }
          }
        }
        """;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private static readonly LocalDatePattern IsoDatePattern = LocalDatePattern.Iso;
    private static readonly LocalTimePattern TimePattern = LocalTimePattern.ExtendedIso;

    public PollProvider Provider => PollProvider.LettuceMeet;

    public async Task<PollSyncResult> SyncAsync(
        PollSyncContext context,
        CancellationToken ct = default
    )
    {
        try
        {
            var eventData = await FetchEventAsync(
                context.Poll.ExternalPollId,
                context.DecryptedProviderToken,
                ct
            );
            if (eventData is null)
            {
                return PollSyncResult.Failure(
                    PollSyncErrorCode.PollNotFound,
                    $"LettuceMeet poll '{context.Poll.ExternalPollId}' was not found or returned empty data."
                );
            }

            if (eventData.IsScheduled == true)
            {
                return PollSyncResult.Archived(
                    eventData.Title,
                    reason: "LettuceMeet poll has already been scheduled/closed."
                );
            }

            var candidates = BuildCandidateSlots(eventData, context.Settings.TimeZoneId);
            if (candidates.Count == 0)
            {
                return PollSyncResult.Failure(
                    PollSyncErrorCode.SchemaChanged,
                    "LettuceMeet poll returned no parseable candidate dates or times."
                );
            }

            var latestEnd = candidates.Max(c => c.EvaluationSlot.End);
            var now = clock.GetCurrentInstant();
            if (latestEnd <= now)
            {
                return PollSyncResult.Archived(
                    eventData.Title,
                    latestEnd,
                    "All candidate dates in this LettuceMeet poll are in the past."
                );
            }

            var window = new Interval(
                candidates.Min(c => c.EvaluationSlot.Start) - Duration.FromHours(1),
                latestEnd + Duration.FromHours(1)
            );
            var busyIntervals = await context.FetchBusyIntervalsAsync(window, ct);

            var evaluations = availabilityEngine.EvaluateCandidateSlots(
                candidates.Select(c => c.EvaluationSlot).ToList(),
                busyIntervals,
                context.Settings,
                context.RespectWorkingHours
            );

            var availableSlotCount = evaluations.Count(e =>
                e.Status == SlotEvaluationStatus.Available
            );
            var mergedAvailableBlocks = BuildAvailabilityBlocks(candidates, evaluations);

            var storedResponseId = string.IsNullOrWhiteSpace(context.Poll.ExternalResponseId)
                ? null
                : context.Poll.ExternalResponseId.Trim();
            var matchingResponseId = FindMatchingResponseId(
                eventData,
                context.ParticipantName,
                context.ParticipantEmail
            );
            var existingResponseId = storedResponseId ?? matchingResponseId;
            var storedResponseMissingFromEvent =
                storedResponseId is not null
                && eventData.PollResponses is not null
                && !eventData.PollResponses.Any(r =>
                    string.Equals(r.Id?.Trim(), storedResponseId, StringComparison.Ordinal)
                );

            var responseId = await SubmitAvailabilityWithFallbackAsync(
                context.Poll.ExternalPollId,
                existingResponseId,
                matchingResponseId,
                storedResponseMissingFromEvent,
                context.ParticipantName,
                context.ParticipantEmail,
                mergedAvailableBlocks,
                context.DecryptedProviderToken,
                ct
            );

            var evaluatedSlots = PollSlotSnapshotBuilder.BuildMergedSlots(
                evaluations.Select(e => new SyncedPollSlot(
                    e.Slot.Start,
                    e.Slot.End,
                    IsAllDay: false,
                    e.Status,
                    e.Status == SlotEvaluationStatus.Available
                        ? PollSlotVote.Available
                        : PollSlotVote.Unavailable
                ))
            );

            return PollSyncResult.Success(
                evaluated: evaluations.Count,
                available: availableSlotCount,
                maybe: 0,
                title: eventData.Title,
                responseId: responseId,
                latestEnd: latestEnd,
                evaluatedSlots: evaluatedSlots
            );
        }
        catch (LettuceMeetApiException ex)
        {
            logger.LogWarning(
                ex,
                "LettuceMeet sync error ({Code}) for poll {PollId}",
                ex.ErrorCode,
                context.Poll.Id
            );
            return ex.ErrorCode == PollSyncErrorCode.AuthRequired
                ? PollSyncResult.ActionRequired(ex.ErrorCode, ex.Message)
                : PollSyncResult.Failure(ex.ErrorCode, ex.Message, ex.IsTransient);
        }
        catch (HttpRequestException ex)
        {
            logger.LogWarning(
                ex,
                "Network error syncing LettuceMeet poll {PollId}",
                context.Poll.Id
            );
            return PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                $"Network error communicating with LettuceMeet: {ex.Message}",
                transient: true
            );
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Timeout syncing LettuceMeet poll {PollId}", context.Poll.Id);
            return PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                "Request to LettuceMeet timed out.",
                transient: true
            );
        }
        catch (JsonException ex)
        {
            logger.LogWarning(
                ex,
                "Failed to deserialize LettuceMeet GraphQL payload for poll {PollId}",
                context.Poll.Id
            );
            return PollSyncResult.Failure(
                PollSyncErrorCode.SchemaChanged,
                $"Unexpected LettuceMeet response format: {ex.Message}",
                transient: false
            );
        }
    }

    internal static DateTimeZone ResolveEventTimeZone(
        string? eventTimeZoneId,
        string? fallbackTimeZoneId
    )
    {
        if (!string.IsNullOrWhiteSpace(eventTimeZoneId))
        {
            var eventZone = DateTimeZoneProviders.Tzdb.GetZoneOrNull(eventTimeZoneId.Trim());
            if (eventZone is not null)
            {
                return eventZone;
            }
        }

        if (!string.IsNullOrWhiteSpace(fallbackTimeZoneId))
        {
            var fallbackZone = DateTimeZoneProviders.Tzdb.GetZoneOrNull(fallbackTimeZoneId.Trim());
            if (fallbackZone is not null)
            {
                return fallbackZone;
            }
        }

        return DateTimeZone.Utc;
    }

    internal static IReadOnlyList<LettuceMeetCandidateSlot> BuildCandidateSlots(
        LettuceMeetEvent ev,
        string? fallbackTimeZoneId = null
    )
    {
        if (ev.PollDates is null || ev.PollDates.Count == 0)
        {
            return [];
        }

        var zone = ResolveEventTimeZone(ev.TimeZone, fallbackTimeZoneId);
        var startTime = ParsePollTime(ev.PollStartTime, new LocalTime(9, 0));
        var endTime = ParsePollTime(ev.PollEndTime, new LocalTime(17, 0));

        // Match LettuceMeet's hoursInPoll semantics: endTime <= startTime ends on the next day
        // (covering 00:00 midnight, overnight polls like 22:00-02:00, and 24-hour polls like 09:00-09:00).
        var endsNextDay = endTime <= startTime;

        var parsedDates = new SortedSet<LocalDate>();
        var rawDateCount = 0;
        foreach (var rawDate in ev.PollDates)
        {
            if (++rawDateCount > MaxPollDates)
            {
                break;
            }

            if (string.IsNullOrWhiteSpace(rawDate))
            {
                continue;
            }

            var datePart = rawDate.Length >= 10 ? rawDate[..10] : rawDate;
            var parsedDate = IsoDatePattern.Parse(datePart);
            if (parsedDate.Success)
            {
                parsedDates.Add(parsedDate.Value);
            }
        }

        var slotDuration = Duration.FromMinutes(30);
        var slots = new List<LettuceMeetCandidateSlot>();
        var dayIndex = 0;

        foreach (var parsedDate in parsedDates)
        {
            if (slots.Count >= MaxCandidateSlots)
            {
                break;
            }

            if (endsNextDay && parsedDate == LocalDate.MaxIsoValue)
            {
                continue;
            }

            var dayStartLocal = parsedDate + startTime;
            var endDate = endsNextDay ? parsedDate.PlusDays(1) : parsedDate;
            var dayEndLocal = endDate + endTime;

            var wallCursor = dayStartLocal;
            var slotIndexInDay = 0;
            while (slots.Count < MaxCandidateSlots)
            {
                var wallNext = wallCursor.PlusMinutes(30);
                if (wallNext > dayEndLocal)
                {
                    break;
                }

                // Match LettuceMeet's moment.tz(wallCursor, event.timeZone) resolution on DST transitions.
                var evalStart = zone.AtLeniently(wallCursor).ToInstant();
                var evalEnd = evalStart + slotDuration;
                slots.Add(
                    new LettuceMeetCandidateSlot(
                        dayIndex,
                        slotIndexInDay++,
                        wallCursor,
                        wallNext,
                        new Interval(evalStart, evalEnd)
                    )
                );
                wallCursor = wallNext;
            }

            dayIndex++;
        }

        return slots;
    }

    internal static IReadOnlyList<LettuceMeetAvailabilityBlock> BuildAvailabilityBlocks(
        IReadOnlyList<LettuceMeetCandidateSlot> candidates,
        IReadOnlyList<CandidateSlotEvaluation> evaluations
    )
    {
        var blocks = new List<LettuceMeetAvailabilityBlock>();
        int? activeDay = null;
        var lastSlotIndex = -1;
        LocalDateTime blockStart = default;
        LocalDateTime blockEnd = default;

        var count = Math.Min(candidates.Count, evaluations.Count);
        for (var i = 0; i < count; i++)
        {
            if (evaluations[i].Status != SlotEvaluationStatus.Available)
            {
                continue;
            }

            var candidate = candidates[i];
            if (activeDay == candidate.DayIndex && candidate.SlotIndexInDay == lastSlotIndex + 1)
            {
                blockEnd = candidate.WallEnd;
                lastSlotIndex = candidate.SlotIndexInDay;
            }
            else
            {
                if (activeDay.HasValue)
                {
                    blocks.Add(new LettuceMeetAvailabilityBlock(blockStart, blockEnd));
                }

                activeDay = candidate.DayIndex;
                lastSlotIndex = candidate.SlotIndexInDay;
                blockStart = candidate.WallStart;
                blockEnd = candidate.WallEnd;
            }
        }

        if (activeDay.HasValue)
        {
            blocks.Add(new LettuceMeetAvailabilityBlock(blockStart, blockEnd));
        }

        return blocks;
    }

    // LettuceMeet's GraphQL DateTime scalar requires RFC 3339 UTC syntax ('...Z'),
    // while its frontend interprets the wall-clock time before 'Z' as being in event.timeZone
    // (see convertTimezone / setToUtc in LettuceMeet's web client).
    internal static string FormatEventWallTimeAsUtc(LocalDateTime localDateTime) =>
        LocalDateTimePattern.GeneralIso.Format(localDateTime) + "Z";

    private static LocalTime ParsePollTime(string? value, LocalTime fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        // Handles "1970-01-01T09:00:00.000Z", "09:00:00.000Z", "09:00:00", or "09:00"
        var trimmed = value.Trim();
        var tIndex = trimmed.IndexOf('T');
        if (tIndex >= 0 && tIndex + 1 < trimmed.Length)
        {
            trimmed = trimmed[(tIndex + 1)..];
        }

        var clean = trimmed.Split('.', 'Z', '+', '-')[0];
        if (
            string.Equals(clean, "24:00", StringComparison.Ordinal)
            || string.Equals(clean, "24:00:00", StringComparison.Ordinal)
        )
        {
            return LocalTime.Midnight;
        }

        var parsed = TimePattern.Parse(clean);
        if (parsed.Success)
        {
            return parsed.Value;
        }

        var shortPattern = LocalTimePattern.CreateWithInvariantCulture("HH:mm");
        var shortParsed = shortPattern.Parse(clean);
        return shortParsed.Success ? shortParsed.Value : fallback;
    }

    private static string? FindMatchingResponseId(
        LettuceMeetEvent ev,
        string participantName,
        string? participantEmail
    )
    {
        if (ev.PollResponses is null)
        {
            return null;
        }

        // Prefer exact email match first so two participants sharing a display name never overwrite each other
        if (!string.IsNullOrWhiteSpace(participantEmail))
        {
            foreach (var resp in ev.PollResponses)
            {
                if (
                    resp.User is not null
                    && string.Equals(
                        resp.User.Email,
                        participantEmail,
                        StringComparison.OrdinalIgnoreCase
                    )
                )
                {
                    return resp.Id;
                }
            }

            // If email is configured, only fall back to name match when the existing response has no conflicting email
            var nameMatches = ev
                .PollResponses.Where(r =>
                    r.User is not null
                    && string.IsNullOrWhiteSpace(r.User.Email)
                    && string.Equals(
                        r.User.Name,
                        participantName,
                        StringComparison.OrdinalIgnoreCase
                    )
                )
                .ToList();

            return nameMatches.Count == 1 ? nameMatches[0].Id : null;
        }

        var unnamedEmailMatches = ev
            .PollResponses.Where(r =>
                r.User is not null
                && string.Equals(r.User.Name, participantName, StringComparison.OrdinalIgnoreCase)
            )
            .ToList();

        return unnamedEmailMatches.Count == 1 ? unnamedEmailMatches[0].Id : null;
    }

    private async Task<LettuceMeetEvent?> FetchEventAsync(
        string pollId,
        string? bearerToken,
        CancellationToken ct
    )
    {
        var payload = new
        {
            operationName = "EventQuery",
            query = EventQuery,
            variables = new { id = pollId },
        };

        using var doc = await SendGraphQlAsync(payload, bearerToken, ct);
        if (
            !doc.RootElement.TryGetProperty("data", out var data)
            || data.ValueKind != JsonValueKind.Object
            || !data.TryGetProperty("event", out var eventEl)
            || eventEl.ValueKind == JsonValueKind.Null
        )
        {
            return null;
        }

        return eventEl.Deserialize<LettuceMeetEvent>(JsonOptions);
    }

    private async Task<string?> SubmitAvailabilityWithFallbackAsync(
        string eventId,
        string? existingResponseId,
        string? fallbackMatchingResponseId,
        bool allowFallbackOnAnyUnexpectedError,
        string participantName,
        string? participantEmail,
        IReadOnlyList<LettuceMeetAvailabilityBlock> availabilities,
        string? bearerToken,
        CancellationToken ct
    )
    {
        if (string.IsNullOrWhiteSpace(existingResponseId))
        {
            return await SubmitAvailabilityAsync(
                eventId,
                null,
                participantName,
                participantEmail,
                availabilities,
                bearerToken,
                ct
            );
        }

        try
        {
            return await SubmitAvailabilityAsync(
                eventId,
                existingResponseId,
                participantName,
                participantEmail,
                availabilities,
                bearerToken,
                ct
            );
        }
        catch (LettuceMeetApiException ex)
            when (ex.ErrorCode == PollSyncErrorCode.UnexpectedError
                && (allowFallbackOnAnyUnexpectedError || IsMissingResponseError(ex.Message))
            )
        {
            if (
                !string.IsNullOrWhiteSpace(fallbackMatchingResponseId)
                && !string.Equals(
                    fallbackMatchingResponseId,
                    existingResponseId,
                    StringComparison.Ordinal
                )
            )
            {
                logger.LogInformation(
                    "Stored LettuceMeet response {ResponseId} is no longer valid upstream; retrying with matching response {FallbackResponseId}.",
                    existingResponseId,
                    fallbackMatchingResponseId
                );
                try
                {
                    return await SubmitAvailabilityAsync(
                        eventId,
                        fallbackMatchingResponseId,
                        participantName,
                        participantEmail,
                        availabilities,
                        bearerToken,
                        ct
                    );
                }
                catch (LettuceMeetApiException fallbackEx)
                    when (fallbackEx.ErrorCode == PollSyncErrorCode.UnexpectedError
                        && IsMissingResponseError(fallbackEx.Message)
                    )
                {
                    logger.LogInformation(
                        "Matching LettuceMeet response {FallbackResponseId} was also deleted upstream; recreating response.",
                        fallbackMatchingResponseId
                    );
                }
            }
            else
            {
                logger.LogInformation(
                    "Stored LettuceMeet response {ResponseId} was deleted upstream; recreating response.",
                    existingResponseId
                );
            }

            return await SubmitAvailabilityAsync(
                eventId,
                null,
                participantName,
                participantEmail,
                availabilities,
                bearerToken,
                ct
            );
        }
    }

    internal static bool IsMissingResponseError(string message)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return false;
        }

        if (
            message.Contains("not found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("does not exist", StringComparison.OrdinalIgnoreCase)
            || message.Contains("no longer exists", StringComparison.OrdinalIgnoreCase)
        )
        {
            return true;
        }

        var referencesNullishTarget =
            message.Contains("of null", StringComparison.OrdinalIgnoreCase)
            || message.Contains("of undefined", StringComparison.OrdinalIgnoreCase)
            || message.Contains("null is not an object", StringComparison.OrdinalIgnoreCase)
            || message.Contains("undefined is not an object", StringComparison.OrdinalIgnoreCase);

        if (!referencesNullishTarget)
        {
            return false;
        }

        return message.Contains("availabilities", StringComparison.OrdinalIgnoreCase)
            || message.Contains("Cannot set propert", StringComparison.OrdinalIgnoreCase)
            || message.Contains("Cannot read propert", StringComparison.OrdinalIgnoreCase);
    }

    private async Task<string?> SubmitAvailabilityAsync(
        string eventId,
        string? existingResponseId,
        string participantName,
        string? participantEmail,
        IReadOnlyList<LettuceMeetAvailabilityBlock> availabilities,
        string? bearerToken,
        CancellationToken ct
    )
    {
        var formattedBlocks = availabilities
            .Select(a => new
            {
                start = FormatEventWallTimeAsUtc(a.WallStart),
                end = FormatEventWallTimeAsUtc(a.WallEnd),
            })
            .ToList();

        object payload = !string.IsNullOrWhiteSpace(existingResponseId)
            ? new
            {
                operationName = "UpdatePollResponse",
                query = UpdateResponseMutation,
                variables = new
                {
                    input = new { id = existingResponseId, availabilities = formattedBlocks },
                },
            }
            : new
            {
                operationName = "CreatePollResponse",
                query = CreateResponseMutation,
                variables = new
                {
                    input = new
                    {
                        eventId,
                        name = participantName,
                        email = participantEmail,
                        availabilities = formattedBlocks,
                    },
                },
            };

        using var doc = await SendGraphQlAsync(payload, bearerToken, ct);
        if (
            doc.RootElement.TryGetProperty("data", out var data)
            && data.ValueKind == JsonValueKind.Object
        )
        {
            if (TryReadPollResponseId(data, "createPollResponse", out var createdId))
            {
                return createdId;
            }

            if (TryReadPollResponseId(data, "updatePollResponse", out var updatedId))
            {
                return updatedId;
            }

            if (
                !string.IsNullOrWhiteSpace(existingResponseId)
                && IsNullMutationPollResponse(data, "updatePollResponse")
            )
            {
                throw new LettuceMeetApiException(
                    PollSyncErrorCode.UnexpectedError,
                    "LettuceMeet GraphQL error: updatePollResponse returned null (poll response not found).",
                    isTransient: false
                );
            }
        }

        return existingResponseId;
    }

    private static bool IsNullMutationPollResponse(JsonElement data, string mutationField)
    {
        if (!data.TryGetProperty(mutationField, out var payload))
        {
            return false;
        }

        if (payload.ValueKind == JsonValueKind.Null)
        {
            return true;
        }

        return payload.ValueKind == JsonValueKind.Object
            && payload.TryGetProperty("pollResponse", out var pollResponse)
            && pollResponse.ValueKind == JsonValueKind.Null;
    }

    private static bool TryReadPollResponseId(
        JsonElement data,
        string mutationField,
        out string? responseId
    )
    {
        responseId = null;
        if (
            !data.TryGetProperty(mutationField, out var payload)
            || payload.ValueKind != JsonValueKind.Object
        )
        {
            return false;
        }

        if (
            payload.TryGetProperty("pollResponse", out var pollResponse)
            && pollResponse.ValueKind == JsonValueKind.Object
            && pollResponse.TryGetProperty("id", out var nestedId)
        )
        {
            responseId = ReadScalarAsString(nestedId);
            return !string.IsNullOrWhiteSpace(responseId);
        }

        if (payload.TryGetProperty("id", out var directId))
        {
            responseId = ReadScalarAsString(directId);
            return !string.IsNullOrWhiteSpace(responseId);
        }

        return false;
    }

    private async Task<JsonDocument> SendGraphQlAsync(
        object payload,
        string? bearerToken,
        CancellationToken ct
    )
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, GraphQlEndpoint)
        {
            Content = JsonContent.Create(payload),
        };
        request.Headers.TryAddWithoutValidation("Origin", "https://lettucemeet.com");
        request.Headers.TryAddWithoutValidation("Referer", "https://lettucemeet.com/");

        if (!string.IsNullOrWhiteSpace(bearerToken))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearerToken);
        }

        using var response = await httpClient.SendAsync(request, ct);
        if (response.StatusCode == HttpStatusCode.TooManyRequests)
        {
            throw new LettuceMeetApiException(
                PollSyncErrorCode.RateLimited,
                "LettuceMeet rate-limited the sync request (HTTP 429).",
                isTransient: true
            );
        }

        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            throw new LettuceMeetApiException(
                PollSyncErrorCode.AuthRequired,
                "LettuceMeet rejected the request (401/403). Provide or refresh your LettuceMeet session token for this poll.",
                isTransient: false
            );
        }

        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            if (response.StatusCode == HttpStatusCode.BadRequest)
            {
                TryThrowGraphQlErrorFromBody(body);
            }

            throw new LettuceMeetApiException(
                PollSyncErrorCode.NetworkError,
                $"LettuceMeet returned HTTP {(int)response.StatusCode}: {Truncate(body, 250)}",
                isTransient: (int)response.StatusCode >= 500
            );
        }

        var stream = await response.Content.ReadAsStreamAsync(ct);
        var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

        if (
            doc.RootElement.TryGetProperty("errors", out var errors)
            && errors.ValueKind == JsonValueKind.Array
            && errors.GetArrayLength() > 0
        )
        {
            var ex = BuildGraphQlException(errors);
            doc.Dispose();
            throw ex;
        }

        return doc;
    }

    private static void TryThrowGraphQlErrorFromBody(string body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return;
        }

        try
        {
            using var errorDoc = JsonDocument.Parse(body);
            if (
                errorDoc.RootElement.TryGetProperty("errors", out var errors)
                && errors.ValueKind == JsonValueKind.Array
                && errors.GetArrayLength() > 0
            )
            {
                throw BuildGraphQlException(errors);
            }
        }
        catch (JsonException)
        {
            // Fall through to generic HTTP error handling.
        }
    }

    private static LettuceMeetApiException BuildGraphQlException(JsonElement errors)
    {
        var first = errors[0];
        var firstMsg =
            first.ValueKind == JsonValueKind.Object
            && first.TryGetProperty("message", out var msgEl)
            && msgEl.ValueKind == JsonValueKind.String
                ? msgEl.GetString() ?? "Unknown GraphQL error"
            : first.ValueKind == JsonValueKind.String ? first.GetString() ?? "Unknown GraphQL error"
            : "Unknown GraphQL error";

        var code =
            firstMsg.Contains("Unauthorized", StringComparison.OrdinalIgnoreCase)
            || firstMsg.Contains("Forbidden", StringComparison.OrdinalIgnoreCase)
            || firstMsg.Contains("authenticated", StringComparison.OrdinalIgnoreCase)
                ? PollSyncErrorCode.AuthRequired
            : firstMsg.Contains("Cannot query field", StringComparison.OrdinalIgnoreCase)
            || firstMsg.Contains("Unknown argument", StringComparison.OrdinalIgnoreCase)
            || firstMsg.Contains("Unknown type", StringComparison.OrdinalIgnoreCase)
            || firstMsg.Contains("is not defined by type", StringComparison.OrdinalIgnoreCase)
                ? PollSyncErrorCode.SchemaChanged
            : PollSyncErrorCode.UnexpectedError;

        return new LettuceMeetApiException(
            code,
            $"LettuceMeet GraphQL error: {firstMsg}",
            isTransient: false
        );
    }

    private static string? ReadScalarAsString(JsonElement element) =>
        element.ValueKind switch
        {
            JsonValueKind.String => element.GetString(),
            JsonValueKind.Number => element.GetRawText(),
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            _ => null,
        };

    private static string Truncate(string s, int max) =>
        s.Length <= max ? s : (max <= 3 ? s[..max] : s[..(max - 3)] + "...");

    internal readonly record struct LettuceMeetCandidateSlot(
        int DayIndex,
        int SlotIndexInDay,
        LocalDateTime WallStart,
        LocalDateTime WallEnd,
        Interval EvaluationSlot
    );

    internal readonly record struct LettuceMeetAvailabilityBlock(
        LocalDateTime WallStart,
        LocalDateTime WallEnd
    );

    internal sealed class LettuceMeetEvent
    {
        [JsonPropertyName("id")]
        [JsonConverter(typeof(FlexibleStringJsonConverter))]
        public string? Id { get; set; }

        [JsonPropertyName("title")]
        public string? Title { get; set; }

        [JsonPropertyName("type")]
        [JsonConverter(typeof(FlexibleStringJsonConverter))]
        public string? Type { get; set; }

        [JsonPropertyName("pollStartTime")]
        [JsonConverter(typeof(FlexibleStringJsonConverter))]
        public string? PollStartTime { get; set; }

        [JsonPropertyName("pollEndTime")]
        [JsonConverter(typeof(FlexibleStringJsonConverter))]
        public string? PollEndTime { get; set; }

        [JsonPropertyName("timeZone")]
        public string? TimeZone { get; set; }

        [JsonPropertyName("pollDates")]
        [JsonConverter(typeof(FlexibleStringListJsonConverter))]
        public List<string>? PollDates { get; set; }

        [JsonPropertyName("isScheduled")]
        public bool? IsScheduled { get; set; }

        [JsonPropertyName("pollResponses")]
        public List<LettuceMeetResponse>? PollResponses { get; set; }
    }

    internal sealed class LettuceMeetResponse
    {
        [JsonPropertyName("id")]
        [JsonConverter(typeof(FlexibleStringJsonConverter))]
        public string? Id { get; set; }

        [JsonPropertyName("user")]
        public LettuceMeetUser? User { get; set; }
    }

    internal sealed class LettuceMeetUser
    {
        [JsonPropertyName("name")]
        public string? Name { get; set; }

        [JsonPropertyName("email")]
        public string? Email { get; set; }
    }

    internal sealed class FlexibleStringJsonConverter : JsonConverter<string?>
    {
        public override string? Read(
            ref Utf8JsonReader reader,
            Type typeToConvert,
            JsonSerializerOptions options
        )
        {
            return reader.TokenType switch
            {
                JsonTokenType.Null => null,
                JsonTokenType.String => reader.GetString(),
                JsonTokenType.Number => ReadNumberAsString(ref reader),
                JsonTokenType.True => "true",
                JsonTokenType.False => "false",
                _ => throw new JsonException(
                    $"Unexpected token {reader.TokenType} when parsing string value."
                ),
            };
        }

        private static string ReadNumberAsString(ref Utf8JsonReader reader)
        {
            using var doc = JsonDocument.ParseValue(ref reader);
            return doc.RootElement.GetRawText();
        }

        public override void Write(
            Utf8JsonWriter writer,
            string? value,
            JsonSerializerOptions options
        )
        {
            if (value is null)
            {
                writer.WriteNullValue();
            }
            else
            {
                writer.WriteStringValue(value);
            }
        }
    }

    internal sealed class FlexibleStringListJsonConverter : JsonConverter<List<string>?>
    {
        public override List<string>? Read(
            ref Utf8JsonReader reader,
            Type typeToConvert,
            JsonSerializerOptions options
        )
        {
            if (reader.TokenType == JsonTokenType.Null)
            {
                return null;
            }

            if (reader.TokenType != JsonTokenType.StartArray)
            {
                throw new JsonException(
                    $"Expected array when parsing string list, got {reader.TokenType}."
                );
            }

            var list = new List<string>();
            while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
            {
                if (reader.TokenType == JsonTokenType.Null)
                {
                    continue;
                }

                if (reader.TokenType == JsonTokenType.String)
                {
                    var s = reader.GetString();
                    if (s is not null)
                    {
                        list.Add(s);
                    }
                }
                else if (reader.TokenType == JsonTokenType.Number)
                {
                    using var doc = JsonDocument.ParseValue(ref reader);
                    list.Add(doc.RootElement.GetRawText());
                }
                else
                {
                    using var _ = JsonDocument.ParseValue(ref reader);
                }
            }

            return list;
        }

        public override void Write(
            Utf8JsonWriter writer,
            List<string>? value,
            JsonSerializerOptions options
        )
        {
            if (value is null)
            {
                writer.WriteNullValue();
                return;
            }

            writer.WriteStartArray();
            foreach (var item in value)
            {
                writer.WriteStringValue(item);
            }
            writer.WriteEndArray();
        }
    }

    private sealed class LettuceMeetApiException(
        PollSyncErrorCode errorCode,
        string message,
        bool isTransient
    ) : Exception(message)
    {
        public PollSyncErrorCode ErrorCode { get; } = errorCode;
        public bool IsTransient { get; } = isTransient;
    }
}
