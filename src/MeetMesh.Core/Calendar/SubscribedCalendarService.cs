using System.Collections.Concurrent;
using System.Net;
using System.Text;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public interface ISubscribedCalendarService
{
    Task<SubscribedCalendar> SubscribeAsync(
        Guid userId,
        string name,
        string rawFeedUrl,
        CancellationToken ct = default
    );

    Task<SubscribedCalendar> RefreshAsync(
        Guid userId,
        Guid subscriptionId,
        CancellationToken ct = default
    );

    Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        IReadOnlyList<SubscribedCalendarQuery> calendarQueries,
        CancellationToken ct = default
    );

    Task<
        IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
    > GetCalendarEventsAsync(
        Guid userId,
        string fallbackTimeZoneId,
        IReadOnlyList<SubscribedCalendarBucketRequest> requests,
        bool bypassFeedCache = false,
        CancellationToken ct = default
    );
}

public sealed class SubscribedCalendarService(
    MeetMeshDbContext db,
    HttpClient httpClient,
    ISubscribedFeedCache feedCache,
    IOptions<MeetMeshOptions> options,
    IClock clock,
    ILogger<SubscribedCalendarService> logger
) : ISubscribedCalendarService
{
    private const int MaxFeedBytes = 5 * 1024 * 1024; // 5 MB safety limit
    private const int MaxRedirects = 3;
    private const int MaxConcurrentFeedFetches = 4;
    private const int MaxNameLength = 200;
    private const int MaxFeedUrlLength = 2048;
    private const int MaxETagLength = 256;
    private const int MaxLastModifiedLength = 128;
    private const int MaxLastErrorLength = 500;

    public async Task<SubscribedCalendar> SubscribeAsync(
        Guid userId,
        string name,
        string rawFeedUrl,
        CancellationToken ct = default
    )
    {
        var (isValid, normalizedUri, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
            rawFeedUrl,
            allowPrivateAndHttp: options.Value.AllowPrivateCalendarFeeds,
            normalizeWebcal: true,
            ct
        );

        if (!isValid || normalizedUri is null)
        {
            throw new ArgumentException(error ?? "Invalid calendar feed URL.");
        }

        var normalizedUrl = normalizedUri.ToString();
        if (normalizedUrl.Length > MaxFeedUrlLength)
        {
            throw new ArgumentException(
                $"Calendar feed URL exceeds the maximum length of {MaxFeedUrlLength} characters."
            );
        }

        var resolvedName = string.IsNullOrWhiteSpace(name) ? normalizedUri.Host : name.Trim();
        if (resolvedName.Length > MaxNameLength)
        {
            throw new ArgumentException(
                $"Calendar name exceeds the maximum length of {MaxNameLength} characters."
            );
        }

        var exists = await db.SubscribedCalendars.AnyAsync(
            s => s.UserId == userId && s.FeedUrl == normalizedUrl,
            ct
        );

        if (exists)
        {
            throw new InvalidOperationException("You are already subscribed to this calendar URL.");
        }

        // Fetch and validate immediately so broken URLs fail fast with a clear message
        var (icsContent, etag, lastModified) = await FetchIcsContentAsync(normalizedUri, ct);
        var now = clock.GetCurrentInstant();
        var probeWindow = new Interval(now - Duration.FromDays(1), now + Duration.FromDays(30));
        var parsed = IcsCalendarParser.ParseBusyIntervals(icsContent, probeWindow, ct: ct);

        var subscription = new SubscribedCalendar
        {
            UserId = userId,
            Name = resolvedName,
            FeedUrl = normalizedUrl,
            IsEnabled = true,
            ETag = TruncateOrNull(etag, MaxETagLength),
            LastModifiedHeader = TruncateOrNull(lastModified, MaxLastModifiedLength),
            LastSyncedAt = now,
            LastEventCount = parsed.TotalEventsInFeed,
            LastError = null,
            CreatedAt = now,
            UpdatedAt = now,
        };

        db.SubscribedCalendars.Add(subscription);
        await db.SaveChangesAsync(ct);
        await feedCache.SetAsync(
            subscription.Id,
            subscription.FeedUrl,
            icsContent,
            etag,
            lastModified,
            ct
        );
        return subscription;
    }

    public async Task<SubscribedCalendar> RefreshAsync(
        Guid userId,
        Guid subscriptionId,
        CancellationToken ct = default
    )
    {
        var subscription = await db.SubscribedCalendars.FirstOrDefaultAsync(
            s => s.Id == subscriptionId && s.UserId == userId,
            ct
        ) ?? throw new KeyNotFoundException("Subscribed calendar not found.");

        var now = clock.GetCurrentInstant();
        var probeWindow = new Interval(now - Duration.FromDays(1), now + Duration.FromDays(30));
        var userTz = await db
            .UserSettings.AsNoTracking()
            .Where(s => s.UserId == userId)
            .Select(s => s.TimeZoneId)
            .FirstOrDefaultAsync(ct)
            ?? "UTC";

        try
        {
            await feedCache.InvalidateAsync(subscription.Id, ct);
            var (parsed, icsContent, etag, lastModified) = await FetchAndParseAsync(
                subscription,
                probeWindow,
                userTz,
                CalendarEventFilter.FromCalendar(subscription),
                ct
            );

            subscription.ETag = TruncateOrNull(etag, MaxETagLength);
            subscription.LastModifiedHeader = TruncateOrNull(lastModified, MaxLastModifiedLength);
            subscription.LastSyncedAt = now;
            subscription.LastEventCount = parsed.TotalEventsInFeed;
            subscription.LastError = null;
            subscription.UpdatedAt = now;
            await feedCache.SetAsync(
                subscription.Id,
                subscription.FeedUrl,
                icsContent,
                etag,
                lastModified,
                ct
            );
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Manual refresh failed for subscribed calendar {SubscriptionId} ({Host})",
                subscription.Id,
                GetSafeHost(subscription.FeedUrl)
            );
            subscription.LastError = Truncate(ex.Message, MaxLastErrorLength);
            subscription.UpdatedAt = now;
        }

        await db.SaveChangesAsync(ct);
        return subscription;
    }

    public async Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        IReadOnlyList<SubscribedCalendarQuery> calendarQueries,
        CancellationToken ct = default
    )
    {
        if (calendarQueries.Count == 0)
        {
            return [];
        }

        var targetIds = calendarQueries.Select(q => q.SubscriptionId).Distinct().ToList();
        var subsById = await db
            .SubscribedCalendars.AsNoTracking()
            .Where(s => s.UserId == userId && targetIds.Contains(s.Id))
            .ToDictionaryAsync(s => s.Id, ct);

        var targets = new List<(SubscribedCalendar Subscription, CalendarEventFilter Filter)>();
        foreach (var query in calendarQueries)
        {
            if (subsById.TryGetValue(query.SubscriptionId, out var sub))
            {
                targets.Add((sub, query.Filter));
            }
        }

        if (targets.Count == 0)
        {
            return [];
        }

        var busyIntervals = new List<Interval>();
        foreach (var (sub, filter) in targets)
        {
            ct.ThrowIfCancellationRequested();
            var now = clock.GetCurrentInstant();

            try
            {
                var (parsed, icsContent, etag, lastModified) = await FetchAndParseAsync(
                    sub,
                    window,
                    fallbackTimeZoneId,
                    filter,
                    ct
                );

                await feedCache.SetAsync(sub.Id, sub.FeedUrl, icsContent, etag, lastModified, ct);

                var safeEtag = TruncateOrNull(etag, MaxETagLength);
                var safeLastModified = TruncateOrNull(lastModified, MaxLastModifiedLength);
                await db
                    .SubscribedCalendars.Where(s => s.Id == sub.Id)
                    .ExecuteUpdateAsync(
                        setters =>
                            setters
                                .SetProperty(s => s.ETag, safeEtag)
                                .SetProperty(s => s.LastModifiedHeader, safeLastModified)
                                .SetProperty(s => s.LastSyncedAt, now)
                                .SetProperty(s => s.LastEventCount, parsed.TotalEventsInFeed)
                                .SetProperty(s => s.LastError, (string?)null)
                                .SetProperty(s => s.UpdatedAt, now),
                        ct
                    );

                busyIntervals.AddRange(parsed.BusyIntervals);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                var truncatedError = Truncate(ex.Message, MaxLastErrorLength);
                logger.LogWarning(
                    ex,
                    "Failed to fetch or parse subscribed calendar {SubscriptionId} ({Host}); failing closed to avoid double-bookings.",
                    sub.Id,
                    GetSafeHost(sub.FeedUrl)
                );

                await db
                    .SubscribedCalendars.Where(s => s.Id == sub.Id)
                    .ExecuteUpdateAsync(
                        setters =>
                            setters
                                .SetProperty(s => s.LastError, truncatedError)
                                .SetProperty(s => s.UpdatedAt, now),
                        ct
                    );

                // Fail closed: propagate the failure so callers retry instead of voting Available while blind
                throw new InvalidOperationException(
                    $"Failed to load subscribed calendar '{sub.Name}': {truncatedError}",
                    ex
                );
            }
        }

        return busyIntervals;
    }

    public async Task<
        IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
    > GetCalendarEventsAsync(
        Guid userId,
        string fallbackTimeZoneId,
        IReadOnlyList<SubscribedCalendarBucketRequest> requests,
        bool bypassFeedCache = false,
        CancellationToken ct = default
    )
    {
        var results =
            new ConcurrentDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>();
        if (requests.Count == 0)
        {
            return results;
        }

        // Group requests by subscription so each .ics feed is fetched at most once across all buckets
        var groups = requests
            .GroupBy(r => r.Subscription.Id)
            .Select(g => (Subscription: g.First().Subscription, Requests: g.ToList()))
            .ToList();

        var parallelOptions = new ParallelOptions
        {
            MaxDegreeOfParallelism = MaxConcurrentFeedFetches,
            CancellationToken = ct,
        };

        await Parallel.ForEachAsync(groups, parallelOptions, async (group, itemCt) =>
        {
            var sub = group.Subscription;
            var calKey = sub.Id.ToString("D");

            try
            {
                var (isValid, uri, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
                    sub.FeedUrl,
                    allowPrivateAndHttp: options.Value.AllowPrivateCalendarFeeds,
                    normalizeWebcal: true,
                    itemCt
                );

                if (!isValid || uri is null)
                {
                    var invalidWarning =
                        $"Feed \"{sub.Name}\" could not be loaded: {error ?? "invalid URL"}.";
                    foreach (var req in group.Requests)
                    {
                        results[new CalendarBucketFetchKey(calKey, req.Bucket)] =
                            new CalendarBucketEventsResult([], invalidWarning);
                    }

                    return;
                }

                var outcome = await feedCache.GetOrFetchAsync(
                    sub.Id,
                    uri.ToString(),
                    bypassFeedCache,
                    async (staleEntry, fetchCt) =>
                    {
                        var (content, etag, lastModified, notModified) =
                            await FetchIcsContentConditionalAsync(
                                uri,
                                ifNoneMatch: staleEntry?.ETag,
                                ifModifiedSince: staleEntry?.LastModified,
                                fetchCt
                            );
                        return new SubscribedFeedFetchOutcome(
                            content,
                            etag,
                            lastModified,
                            notModified,
                            ErrorMessage: null
                        );
                    },
                    itemCt
                );

                if (outcome.ErrorMessage is not null || string.IsNullOrEmpty(outcome.Content))
                {
                    var warning = outcome.ErrorMessage ?? $"Could not load feed \"{sub.Name}\".";
                    foreach (var req in group.Requests)
                    {
                        results[new CalendarBucketFetchKey(calKey, req.Bucket)] =
                            new CalendarBucketEventsResult([], warning);
                    }

                    return;
                }

                foreach (var req in group.Requests)
                {
                    itemCt.ThrowIfCancellationRequested();
                    var parsed = IcsCalendarParser.ParseEvents(
                        outcome.Content,
                        req.Bucket,
                        fallbackTimeZoneId,
                        itemCt
                    );
                    var snapshots = new List<CalendarEventSnapshot>(parsed.Events.Count);
                    foreach (var raw in parsed.Events)
                    {
                        snapshots.Add(
                            new CalendarEventSnapshot(
                                raw.EventId,
                                raw.Summary,
                                raw.Description,
                                raw.Location,
                                raw.Start,
                                raw.End,
                                raw.IsAllDay,
                                ScheduleEventSource.Subscribed,
                                calKey,
                                sub.Name
                            )
                        );
                    }

                    results[new CalendarBucketFetchKey(calKey, req.Bucket)] =
                        new CalendarBucketEventsResult(snapshots, Warning: null);
                }
            }
            catch (OperationCanceledException) when (itemCt.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger.LogWarning(
                    ex,
                    "Failed to load subscribed calendar {SubscriptionId} ({Host}) for schedule view",
                    sub.Id,
                    GetSafeHost(sub.FeedUrl)
                );
                var warning = $"Could not load feed \"{sub.Name}\".";
                foreach (var req in group.Requests)
                {
                    results[new CalendarBucketFetchKey(calKey, req.Bucket)] =
                        new CalendarBucketEventsResult([], warning);
                }
            }
        });

        return results;
    }

    private async Task<(
        ParsedIcsFeed Parsed,
        string Content,
        string? ETag,
        string? LastModified
    )> FetchAndParseAsync(
        SubscribedCalendar subscription,
        Interval window,
        string fallbackTimeZoneId,
        CalendarEventFilter eventFilter,
        CancellationToken ct
    )
    {
        var (isValid, uri, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
            subscription.FeedUrl,
            allowPrivateAndHttp: options.Value.AllowPrivateCalendarFeeds,
            normalizeWebcal: true,
            ct
        );

        if (!isValid || uri is null)
        {
            throw new InvalidOperationException(error ?? "Calendar feed URL failed validation.");
        }

        var (icsContent, etag, lastModified) = await FetchIcsContentAsync(uri, ct);
        var parsed = IcsCalendarParser.ParseBusyIntervals(
            icsContent,
            window,
            fallbackTimeZoneId,
            eventFilter,
            ct
        );
        return (parsed, icsContent, etag, lastModified);
    }

    private async Task<(string Content, string? ETag, string? LastModified)> FetchIcsContentAsync(
        Uri initialUri,
        CancellationToken ct
    )
    {
        var (content, etag, lastModified, _) = await FetchIcsContentConditionalAsync(
            initialUri,
            ifNoneMatch: null,
            ifModifiedSince: null,
            ct
        );
        return (
            content ?? throw new InvalidOperationException("Calendar feed returned an empty body."),
            etag,
            lastModified
        );
    }

    private async Task<(
        string? Content,
        string? ETag,
        string? LastModified,
        bool NotModified
    )> FetchIcsContentConditionalAsync(
        Uri initialUri,
        string? ifNoneMatch,
        string? ifModifiedSince,
        CancellationToken ct
    )
    {
        var currentUri = initialUri;
        var hasConditionalHeaders =
            !string.IsNullOrWhiteSpace(ifNoneMatch) || !string.IsNullOrWhiteSpace(ifModifiedSince);

        for (var redirectCount = 0; redirectCount <= MaxRedirects; redirectCount++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, currentUri);
            request.Headers.UserAgent.ParseAdd("MeetMesh/1.0 (+https://meet-mesh.local)");
            request.Headers.Accept.ParseAdd("text/calendar, text/plain;q=0.9, */*;q=0.1");

            if (!string.IsNullOrWhiteSpace(ifNoneMatch))
            {
                request.Headers.TryAddWithoutValidation("If-None-Match", ifNoneMatch);
            }

            if (!string.IsNullOrWhiteSpace(ifModifiedSince))
            {
                request.Headers.TryAddWithoutValidation("If-Modified-Since", ifModifiedSince);
            }

            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                ct
            );

            if (IsRedirectStatusCode(response.StatusCode))
            {
                if (redirectCount == MaxRedirects)
                {
                    throw new HttpRequestException(
                        $"Calendar feed exceeded maximum redirect limit ({MaxRedirects})."
                    );
                }

                var location = response.Headers.Location
                    ?? throw new HttpRequestException(
                        "Calendar feed returned a redirect without a Location header."
                    );

                var nextUri = location.IsAbsoluteUri ? location : new Uri(currentUri, location);
                var (hopValid, validatedHop, hopError) =
                    await OutboundUrlValidator.ValidateOutboundUrlAsync(
                        nextUri.ToString(),
                        allowPrivateAndHttp: options.Value.AllowPrivateCalendarFeeds,
                        normalizeWebcal: false,
                        ct
                    );

                if (!hopValid || validatedHop is null)
                {
                    throw new HttpRequestException(
                        $"Calendar feed redirected to a blocked URL: {hopError ?? "invalid redirect target"}"
                    );
                }

                currentUri = validatedHop;
                continue;
            }

            if (hasConditionalHeaders && response.StatusCode == HttpStatusCode.NotModified)
            {
                var notModifiedEtag = response.Headers.ETag?.Tag;
                var notModifiedLastMod = response.Content.Headers.LastModified?.ToString("R");
                return (null, notModifiedEtag, notModifiedLastMod, NotModified: true);
            }

            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException(
                    $"Calendar feed returned HTTP {(int)response.StatusCode} ({response.ReasonPhrase})."
                );
            }

            if (response.Content.Headers.ContentLength > MaxFeedBytes)
            {
                throw new InvalidOperationException(
                    $"Calendar feed exceeds the {MaxFeedBytes / (1024 * 1024)} MB size limit."
                );
            }

            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            using var ms = new MemoryStream();
            var buffer = new byte[16 * 1024];
            int read;
            while ((read = await stream.ReadAsync(buffer, ct)) > 0)
            {
                if (ms.Length + read > MaxFeedBytes)
                {
                    throw new InvalidOperationException(
                        $"Calendar feed exceeds the {MaxFeedBytes / (1024 * 1024)} MB size limit."
                    );
                }

                ms.Write(buffer, 0, read);
            }

            var content = DecodeUtf8(ms);
            if (!content.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    "URL did not return a valid iCalendar (.ics) document (missing BEGIN:VCALENDAR)."
                );
            }

            var etag = response.Headers.ETag?.Tag;
            var lastModified = response.Content.Headers.LastModified?.ToString("R");
            return (content, etag, lastModified, NotModified: false);
        }

        throw new HttpRequestException(
            $"Calendar feed exceeded maximum redirect limit ({MaxRedirects})."
        );
    }

    private static bool IsRedirectStatusCode(HttpStatusCode statusCode) =>
        statusCode
            is HttpStatusCode.MovedPermanently
                or HttpStatusCode.Found
                or HttpStatusCode.SeeOther
                or HttpStatusCode.TemporaryRedirect
                or HttpStatusCode.PermanentRedirect;

    private static string DecodeUtf8(MemoryStream ms)
    {
        ReadOnlySpan<byte> span = ms.TryGetBuffer(out var segment)
            ? segment.AsSpan()
            : ms.ToArray();

        // Strip UTF-8 BOM if present
        if (span.Length >= 3 && span[0] == 0xEF && span[1] == 0xBB && span[2] == 0xBF)
        {
            span = span[3..];
        }

        return Encoding.UTF8.GetString(span);
    }

    private static string GetSafeHost(string rawUrl) =>
        Uri.TryCreate(
            OutboundUrlValidator.NormalizeCalendarFeedUrl(rawUrl),
            UriKind.Absolute,
            out var uri
        )
            ? uri.Host
            : "<invalid-url>";

    private static string Truncate(string s, int max)
    {
        if (s.Length <= max)
        {
            return s;
        }

        return max <= 3 ? s[..max] : s[..(max - 3)] + "...";
    }

    private static string? TruncateOrNull(string? s, int max) =>
        string.IsNullOrEmpty(s) ? s : (s.Length <= max ? s : s[..max]);
}
