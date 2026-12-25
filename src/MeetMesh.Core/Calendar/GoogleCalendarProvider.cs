using System.Collections.Concurrent;
using System.Security.Cryptography;
using Google.Apis.Auth.OAuth2;
using Google.Apis.Auth.OAuth2.Flows;
using Google.Apis.Auth.OAuth2.Responses;
using Google.Apis.Calendar.v3;
using Google.Apis.Calendar.v3.Data;
using Google.Apis.Services;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;
using NodaTime.Text;

namespace MeetMesh.Core.Calendar;

public sealed class GoogleCalendarProvider(
    MeetMeshDbContext db,
    ITokenProtector tokenProtector,
    IOptions<GoogleOAuthOptions> googleOptions,
    IClock clock,
    ILogger<GoogleCalendarProvider> logger
) : ICalendarProvider
{
    private const int FreeBusyBatchSize = 50;
    private const int MaxPaginationPages = 20;
    private const int MaxCalendarSummaryLength = 320;
    private const int MaxConcurrentCalendarFetches = 4;

    private static readonly string[] Scopes =
    [
        "openid",
        "email",
        CalendarService.Scope.CalendarReadonly,
    ];

    public Uri BuildAuthorizationUrl(string state, Uri redirectUri)
    {
        var opts = googleOptions.Value;
        if (!opts.IsConfigured)
        {
            throw new InvalidOperationException(
                "Google OAuth credentials (Google:ClientId and Google:ClientSecret) are not configured."
            );
        }

        var query = new Dictionary<string, string>
        {
            ["client_id"] = opts.ClientId.Trim(),
            ["redirect_uri"] = redirectUri.ToString(),
            ["response_type"] = "code",
            ["scope"] = string.Join(' ', Scopes),
            ["access_type"] = "offline",
            ["prompt"] = "consent",
            ["include_granted_scopes"] = "true",
            ["state"] = state,
        };

        var qs = string.Join(
            "&",
            query.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}")
        );
        return new Uri($"https://accounts.google.com/o/oauth2/v2/auth?{qs}");
    }

    public async Task<UserConnection> CompleteAuthorizationAsync(
        Guid userId,
        string code,
        Uri redirectUri,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default
    )
    {
        using var flow = CreateFlow();
        var token = await flow.ExchangeCodeForTokenAsync(
            userId.ToString(),
            code,
            redirectUri.ToString(),
            ct
        );
        var now = clock.GetCurrentInstant();

        var existing = await db
            .UserConnections.Include(c => c.MonitoredCalendars)
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);

        var refreshToken =
            !string.IsNullOrWhiteSpace(token.RefreshToken) ? token.RefreshToken
            : existing is not null ? tokenProtector.Unprotect(existing.EncryptedRefreshToken)
            : throw new InvalidOperationException(
                "Google did not return a refresh token. Ensure prompt=consent is enabled."
            );

        var credential = new UserCredential(flow, userId.ToString(), token);
        using var service = CreateCalendarService(credential);

        var calendarEntries = await ListAllCalendarsAsync(service, ct);
        var primaryCal = calendarEntries.FirstOrDefault(i => i.Primary == true);
        var googleEmail = primaryCal?.Id
            ?? (await db.Users.Where(u => u.Id == userId).Select(u => u.Email).FirstAsync(ct));

        if (existing is null)
        {
            existing = new UserConnection
            {
                UserId = userId,
                GoogleEmail = googleEmail,
                EncryptedRefreshToken = tokenProtector.Protect(refreshToken),
                EncryptedAccessToken = string.IsNullOrEmpty(token.AccessToken)
                    ? null
                    : tokenProtector.Protect(token.AccessToken),
                AccessTokenExpiresAt = token.ExpiresInSeconds.HasValue
                    ? now + Duration.FromSeconds(token.ExpiresInSeconds.Value)
                    : null,
                ConnectedAt = now,
                UpdatedAt = now,
            };
            db.UserConnections.Add(existing);
        }
        else
        {
            existing.GoogleEmail = googleEmail;
            existing.EncryptedRefreshToken = tokenProtector.Protect(refreshToken);
            existing.EncryptedAccessToken = string.IsNullOrEmpty(token.AccessToken)
                ? null
                : tokenProtector.Protect(token.AccessToken);
            existing.AccessTokenExpiresAt = token.ExpiresInSeconds.HasValue
                ? now + Duration.FromSeconds(token.ExpiresInSeconds.Value)
                : null;
            existing.UpdatedAt = now;
        }

        var removedCalendars = UpsertMonitoredCalendars(existing, calendarEntries);
        foreach (var removed in removedCalendars)
        {
            if (removed.WebhookChannelId is not null && removed.WebhookResourceId is not null)
            {
                await TryStopWatchAsync(service, removed, ct);
            }

            existing.MonitoredCalendars.Remove(removed);
            db.MonitoredCalendars.Remove(removed);
        }

        await db.SaveChangesAsync(ct);

        if (webhookCallbackUrl is not null && webhookCallbackUrl.Scheme == Uri.UriSchemeHttps)
        {
            await SyncWatchesForConnectionAsync(existing, webhookCallbackUrl, ct);
        }
        else
        {
            logger.LogInformation(
                "Skipping Google push webhook registration for user {UserId}: callback URL ({Url}) is not HTTPS.",
                userId,
                webhookCallbackUrl
            );
        }

        return existing;
    }

    public async Task<IReadOnlyList<MonitoredCalendar>> RefreshCalendarListAsync(
        Guid userId,
        CancellationToken ct = default
    )
    {
        var connection = await db
            .UserConnections.Include(c => c.MonitoredCalendars)
            .FirstOrDefaultAsync(c => c.UserId == userId, ct)
            ?? throw new InvalidOperationException("Google Calendar is not connected.");

        using var lease = await CreateAuthorizedServiceAsync(connection, ct);
        var entries = await ListAllCalendarsAsync(lease.Service, ct);
        var removedCalendars = UpsertMonitoredCalendars(connection, entries);
        foreach (var removed in removedCalendars)
        {
            if (removed.WebhookChannelId is not null && removed.WebhookResourceId is not null)
            {
                await TryStopWatchAsync(lease.Service, removed, ct);
            }

            connection.MonitoredCalendars.Remove(removed);
            db.MonitoredCalendars.Remove(removed);
        }

        await db.SaveChangesAsync(ct);

        return connection
            .MonitoredCalendars.OrderByDescending(c => c.IsPrimary)
            .ThenBy(c => c.Summary)
            .ToList();
    }

    public async Task<IReadOnlyList<MonitoredCalendar>> UpdateCalendarSelectionAsync(
        Guid userId,
        IReadOnlyCollection<string> enabledCalendarIds,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default
    )
    {
        var connection = await db
            .UserConnections.Include(c => c.MonitoredCalendars)
            .FirstOrDefaultAsync(c => c.UserId == userId, ct)
            ?? throw new InvalidOperationException("Google Calendar is not connected.");

        var enabledSet = new HashSet<string>(enabledCalendarIds, StringComparer.OrdinalIgnoreCase);
        foreach (var cal in connection.MonitoredCalendars)
        {
            cal.IsEnabled = enabledSet.Contains(cal.GoogleCalendarId);
        }

        await db.SaveChangesAsync(ct);
        await SyncWatchesForConnectionAsync(connection, webhookCallbackUrl, ct);
        return connection
            .MonitoredCalendars.OrderByDescending(c => c.IsPrimary)
            .ThenBy(c => c.Summary)
            .ToList();
    }

    public async Task SyncWatchChannelsAsync(
        Guid userId,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default
    )
    {
        var connection = await db
            .UserConnections.Include(c => c.MonitoredCalendars)
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);

        if (connection is null)
        {
            return;
        }

        await SyncWatchesForConnectionAsync(connection, webhookCallbackUrl, ct);
    }

    private async Task SyncWatchesForConnectionAsync(
        UserConnection connection,
        Uri? webhookCallbackUrl,
        CancellationToken ct
    )
    {
        var watchedIds = await GetWatchedCalendarIdsAsync(connection, ct);
        var needsStop = connection
            .MonitoredCalendars.Where(c =>
                !watchedIds.Contains(c.GoogleCalendarId)
                && c.WebhookChannelId is not null
                && c.WebhookResourceId is not null
            )
            .ToList();

        var canRegister =
            webhookCallbackUrl is not null && webhookCallbackUrl.Scheme == Uri.UriSchemeHttps;
        var now = clock.GetCurrentInstant();
        var needsStart = canRegister
            ? connection
                .MonitoredCalendars.Where(c =>
                    watchedIds.Contains(c.GoogleCalendarId)
                    && (
                        c.WebhookChannelId is null
                        || c.WebhookExpiresAt <= now + Duration.FromHours(12)
                    )
                )
                .ToList()
            : [];

        if (needsStop.Count == 0 && needsStart.Count == 0)
        {
            return;
        }

        var dirty = false;
        try
        {
            using var lease = await CreateAuthorizedServiceAsync(connection, ct);
            foreach (var cal in needsStop)
            {
                await TryStopWatchAsync(lease.Service, cal, ct);
                dirty = true;
            }

            if (canRegister && webhookCallbackUrl is not null)
            {
                foreach (var cal in needsStart)
                {
                    if (cal.WebhookChannelId is not null && cal.WebhookResourceId is not null)
                    {
                        await TryStopWatchAsync(lease.Service, cal, ct);
                        dirty = true;
                    }

                    await RegisterWatchAsync(lease.Service, cal, webhookCallbackUrl, ct);
                    dirty = true;
                }
            }
        }
        finally
        {
            if (dirty)
            {
                // Persist any stopped/registered channels even if a later calendar fails
                await db.SaveChangesAsync(CancellationToken.None);
            }
        }
    }

    private async Task<HashSet<string>> GetWatchedCalendarIdsAsync(
        UserConnection connection,
        CancellationToken ct
    )
    {
        var customGroupRules = await db
            .PollGroups.AsNoTracking()
            .Where(g => g.UserId == connection.UserId && g.UseCustomCalendarSelection)
            .Select(g => g.CalendarRules)
            .ToListAsync(ct);

        return BuildWatchedCalendarIdSet(connection, customGroupRules);
    }

    private static HashSet<string> BuildWatchedCalendarIdSet(
        UserConnection connection,
        IEnumerable<List<PollGroupCalendarRule>> customGroupRules
    )
    {
        var watched = new HashSet<string>(
            connection.MonitoredCalendars.Where(c => c.IsEnabled).Select(c => c.GoogleCalendarId),
            StringComparer.OrdinalIgnoreCase
        );

        foreach (var rules in customGroupRules)
        {
            foreach (var rule in rules)
            {
                if (
                    rule.SourceKind == CalendarSourceKind.Google
                    && rule.IsIncluded
                    && !string.IsNullOrWhiteSpace(rule.CalendarKey)
                )
                {
                    watched.Add(rule.CalendarKey);
                }
            }
        }

        return watched;
    }

    public async Task<int> RenewExpiringWatchesAsync(
        Guid? userId,
        Uri? webhookCallbackUrl,
        Duration renewBeforeExpiry,
        CancellationToken ct = default
    )
    {
        if (webhookCallbackUrl is null || webhookCallbackUrl.Scheme != Uri.UriSchemeHttps)
        {
            return 0;
        }

        var threshold = clock.GetCurrentInstant() + renewBeforeExpiry;
        var query = db.UserConnections.Include(c => c.MonitoredCalendars).AsQueryable();

        if (userId.HasValue)
        {
            query = query.Where(c => c.UserId == userId.Value);
        }

        var connections = await query.ToListAsync(ct);
        if (connections.Count == 0)
        {
            return 0;
        }

        // Batch-load custom PollGroup calendar rules across all connections to avoid N+1 queries
        var userIds = connections.Select(c => c.UserId).Distinct().ToList();
        var groupRulesByUser = (
            await db
                .PollGroups.AsNoTracking()
                .Where(g => userIds.Contains(g.UserId) && g.UseCustomCalendarSelection)
                .Select(g => new { g.UserId, g.CalendarRules })
                .ToListAsync(ct)
        )
            .GroupBy(x => x.UserId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.CalendarRules).ToList());

        var renewed = 0;

        foreach (var connection in connections)
        {
            ct.ThrowIfCancellationRequested();

            var userGroupRules = groupRulesByUser.TryGetValue(connection.UserId, out var rules)
                ? rules
                : [];
            var watchedIds = BuildWatchedCalendarIdSet(connection, userGroupRules);
            var needsRenewal = connection
                .MonitoredCalendars.Where(c =>
                    watchedIds.Contains(c.GoogleCalendarId)
                    && (c.WebhookExpiresAt is null || c.WebhookExpiresAt <= threshold)
                )
                .ToList();

            if (needsRenewal.Count == 0)
            {
                continue;
            }

            var renewedForConnection = 0;
            try
            {
                using var lease = await CreateAuthorizedServiceAsync(connection, ct);
                foreach (var cal in needsRenewal)
                {
                    if (cal.WebhookChannelId is not null && cal.WebhookResourceId is not null)
                    {
                        await TryStopWatchAsync(lease.Service, cal, ct);
                    }

                    await RegisterWatchAsync(lease.Service, cal, webhookCallbackUrl, ct);
                    renewedForConnection++;
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (GoogleCalendarAuthException ex)
            {
                logger.LogWarning(
                    ex,
                    "Google Calendar authorization expired or was revoked while renewing watch channels for user {UserId}.",
                    connection.UserId
                );
                if (userId.HasValue)
                {
                    throw;
                }
            }
            catch (Exception ex)
            {
                logger.LogError(
                    ex,
                    "Failed to renew Google Calendar watch channels for user {UserId}",
                    connection.UserId
                );
            }
            finally
            {
                if (renewedForConnection > 0)
                {
                    await db.SaveChangesAsync(CancellationToken.None);
                    renewed += renewedForConnection;
                }
            }
        }

        return renewed;
    }

    public async Task DisconnectAsync(Guid userId, CancellationToken ct = default)
    {
        var connection = await db
            .UserConnections.Include(c => c.MonitoredCalendars)
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);

        if (connection is null)
        {
            return;
        }

        try
        {
            using var lease = await CreateAuthorizedServiceAsync(connection, ct);
            foreach (
                var cal in connection.MonitoredCalendars.Where(c => c.WebhookChannelId is not null)
            )
            {
                await TryStopWatchAsync(lease.Service, cal, ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Could not stop existing Google watch channels while disconnecting user {UserId}",
                userId
            );
        }

        db.UserConnections.Remove(connection);
        await db.SaveChangesAsync(ct);
    }

    public async Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        IReadOnlyList<GoogleCalendarQuery> calendarQueries,
        CancellationToken ct = default
    )
    {
        if (calendarQueries.Count == 0)
        {
            return [];
        }

        var connection = await db
            .UserConnections.AsNoTracking()
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);
        if (connection is null)
        {
            return [];
        }

        var unfilteredIds = calendarQueries
            .Where(q => !q.Filter.RequiresEventMetadata)
            .Select(q => q.GoogleCalendarId)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var filteredQueries = calendarQueries.Where(q => q.Filter.RequiresEventMetadata).ToList();

        var results = new List<Interval>();
        using var lease = await CreateAuthorizedServiceAsync(connection, ct);

        if (unfilteredIds.Count > 0)
        {
            foreach (var batch in unfilteredIds.Chunk(FreeBusyBatchSize))
            {
                var request = new FreeBusyRequest
                {
                    TimeMinDateTimeOffset = window.Start.ToDateTimeOffset(),
                    TimeMaxDateTimeOffset = window.End.ToDateTimeOffset(),
                    TimeZone = "UTC",
                    Items = batch.Select(id => new FreeBusyRequestItem { Id = id }).ToList(),
                };

                var response = await lease.Service.Freebusy.Query(request).ExecuteAsync(ct);
                if (response.Calendars is null)
                {
                    throw new InvalidOperationException(
                        "Google Calendar FreeBusy response did not include calendar entries."
                    );
                }

                foreach (var requestedId in batch)
                {
                    if (!response.Calendars.TryGetValue(requestedId, out var entry))
                    {
                        throw new InvalidOperationException(
                            $"Google Calendar FreeBusy response omitted requested calendar '{requestedId}'."
                        );
                    }

                    if (entry.Errors is { Count: > 0 })
                    {
                        var reasons = string.Join(
                            ", ",
                            entry.Errors.Select(e => e.Reason ?? e.Domain ?? "unknown")
                        );
                        logger.LogWarning(
                            "Google FreeBusy returned errors for calendar {CalendarId}: {Reasons}",
                            requestedId,
                            reasons
                        );
                        throw new InvalidOperationException(
                            $"Google Calendar FreeBusy error for calendar '{requestedId}': {reasons}"
                        );
                    }

                    if (entry.Busy is null)
                    {
                        continue;
                    }

                    foreach (var period in entry.Busy)
                    {
                        if (
                            period.StartDateTimeOffset.HasValue && period.EndDateTimeOffset.HasValue
                        )
                        {
                            var start = Instant.FromDateTimeOffset(
                                period.StartDateTimeOffset.Value
                            );
                            var end = Instant.FromDateTimeOffset(period.EndDateTimeOffset.Value);
                            if (end > start)
                            {
                                results.Add(new Interval(start, end));
                            }
                        }
                    }
                }
            }
        }

        if (filteredQueries.Count > 0)
        {
            var fallbackZone = string.IsNullOrWhiteSpace(fallbackTimeZoneId)
                ? DateTimeZone.Utc
                : DateTimeZoneProviders.Tzdb.GetZoneOrNull(fallbackTimeZoneId) ?? DateTimeZone.Utc;

            foreach (var filteredQuery in filteredQueries)
            {
                var events = await ListEventsInWindowAsync(
                    lease.Service,
                    filteredQuery.GoogleCalendarId,
                    window,
                    ct
                );
                results.AddRange(
                    ExtractBusyIntervalsFromEvents(
                        events,
                        window,
                        fallbackZone,
                        filteredQuery.Filter
                    )
                );
            }
        }

        return results;
    }

    public async Task<
        IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
    > GetCalendarEventsAsync(
        Guid userId,
        string fallbackTimeZoneId,
        IReadOnlyList<GoogleCalendarBucketRequest> requests,
        CancellationToken ct = default
    )
    {
        var results =
            new ConcurrentDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>();
        if (requests.Count == 0)
        {
            return results;
        }

        var connection = await db
            .UserConnections.AsNoTracking()
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);
        if (connection is null)
        {
            foreach (var req in requests)
            {
                results[new CalendarBucketFetchKey(req.Calendar.GoogleCalendarId, req.Bucket)] =
                    new CalendarBucketEventsResult([], null);
            }

            return results;
        }

        var fallbackZone = string.IsNullOrWhiteSpace(fallbackTimeZoneId)
            ? DateTimeZone.Utc
            : DateTimeZoneProviders.Tzdb.GetZoneOrNull(fallbackTimeZoneId) ?? DateTimeZone.Utc;

        AuthorizedCalendarLease lease;
        try
        {
            lease = await CreateAuthorizedServiceAsync(connection, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (GoogleCalendarAuthException ex)
        {
            logger.LogWarning(
                ex,
                "Google Calendar authorization failed for schedule view ({UserId})",
                userId
            );
            foreach (var req in requests)
            {
                results[new CalendarBucketFetchKey(req.Calendar.GoogleCalendarId, req.Bucket)] =
                    new CalendarBucketEventsResult([], ex.Message);
            }

            return results;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Failed to authorize Google Calendar client for schedule view ({UserId})",
                userId
            );
            const string authWarning =
                "Could not reach Google Calendar right now. Try reconnecting or refreshing.";
            foreach (var req in requests)
            {
                results[new CalendarBucketFetchKey(req.Calendar.GoogleCalendarId, req.Bucket)] =
                    new CalendarBucketEventsResult([], authWarning);
            }

            return results;
        }

        using (lease)
        {
            var parallelOptions = new ParallelOptions
            {
                MaxDegreeOfParallelism = MaxConcurrentCalendarFetches,
                CancellationToken = ct,
            };

            await Parallel.ForEachAsync(requests, parallelOptions, async (req, itemCt) =>
            {
                var cal = req.Calendar;
                var key = new CalendarBucketFetchKey(cal.GoogleCalendarId, req.Bucket);
                try
                {
                    var events = await ListEventsInWindowAsync(
                        lease.Service,
                        cal.GoogleCalendarId,
                        req.Bucket,
                        itemCt
                    );
                    var extracted = ExtractRawEventsFromGoogleEvents(
                        events,
                        req.Bucket,
                        fallbackZone
                    );
                    var snapshots = new List<CalendarEventSnapshot>(extracted.Count);
                    foreach (var raw in extracted)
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
                                ScheduleEventSource.Google,
                                cal.GoogleCalendarId,
                                cal.Summary
                            )
                        );
                    }

                    results[key] = new CalendarBucketEventsResult(snapshots, Warning: null);
                }
                catch (OperationCanceledException) when (itemCt.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    logger.LogWarning(
                        ex,
                        "Failed to load Google Calendar events for {CalendarSummary} ({UserId})",
                        cal.Summary,
                        userId
                    );
                    results[key] = new CalendarBucketEventsResult(
                        [],
                        $"Could not load Google calendar \"{cal.Summary}\"."
                    );
                }
            });
        }

        return results;
    }

    private static async Task<List<CalendarListEntry>> ListAllCalendarsAsync(
        CalendarService service,
        CancellationToken ct
    )
    {
        var collected = new List<CalendarListEntry>();
        string? pageToken = null;
        for (var pageIndex = 0; pageIndex < MaxPaginationPages; pageIndex++)
        {
            var req = service.CalendarList.List();
            req.PageToken = pageToken;
            var page = await req.ExecuteAsync(ct);
            if (page.Items is { Count: > 0 })
            {
                collected.AddRange(page.Items);
            }

            pageToken = page.NextPageToken;
            if (string.IsNullOrEmpty(pageToken))
            {
                break;
            }
        }

        return collected;
    }

    private static async Task<List<Event>> ListEventsInWindowAsync(
        CalendarService service,
        string calendarId,
        Interval window,
        CancellationToken ct
    )
    {
        var collected = new List<Event>();
        string? pageToken = null;
        for (var pageIndex = 0; pageIndex < MaxPaginationPages; pageIndex++)
        {
            var listReq = service.Events.List(calendarId);
            listReq.SingleEvents = true;
            listReq.ShowDeleted = false;
            listReq.TimeMinDateTimeOffset = (
                window.Start - Duration.FromDays(1)
            ).ToDateTimeOffset();
            listReq.TimeMaxDateTimeOffset = (window.End + Duration.FromDays(1)).ToDateTimeOffset();
            listReq.MaxResults = 2500;
            listReq.Fields =
                "nextPageToken,items(id,status,transparency,eventType,summary,description,location,start,end,attendees(self,responseStatus))";
            listReq.PageToken = pageToken;

            var page = await listReq.ExecuteAsync(ct);
            if (page.Items is { Count: > 0 })
            {
                collected.AddRange(page.Items);
            }

            pageToken = page.NextPageToken;
            if (string.IsNullOrEmpty(pageToken))
            {
                break;
            }
        }

        return collected;
    }

    internal static IReadOnlyList<Interval> ExtractBusyIntervalsFromEvents(
        IEnumerable<Event> events,
        Interval window,
        DateTimeZone fallbackZone,
        CalendarEventFilter filter
    )
    {
        var raw = ExtractRawEventsFromGoogleEvents(events, window, fallbackZone);
        var results = new List<Interval>(raw.Count);
        foreach (var ev in raw)
        {
            if (filter.IsBusyMatch(ev.Summary, ev.Description, ev.Location, ev.IsAllDay))
            {
                results.Add(new Interval(ev.Start, ev.End));
            }
        }

        return results;
    }

    internal static IReadOnlyList<RawCalendarEvent> ExtractRawEventsFromGoogleEvents(
        IEnumerable<Event> events,
        Interval window,
        DateTimeZone fallbackZone
    )
    {
        var results = new List<RawCalendarEvent>();
        foreach (var ev in events)
        {
            if (string.Equals(ev.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (string.Equals(ev.Transparency, "transparent", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (string.Equals(ev.EventType, "workingLocation", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (
                ev.Attendees is not null
                && ev.Attendees.Any(a =>
                    a.Self == true
                    && string.Equals(
                        a.ResponseStatus,
                        "declined",
                        StringComparison.OrdinalIgnoreCase
                    )
                )
            )
            {
                continue;
            }

            if (ev.Start is null || ev.End is null)
            {
                continue;
            }

            var isAllDay =
                !string.IsNullOrWhiteSpace(ev.Start.Date)
                && !ev.Start.DateTimeDateTimeOffset.HasValue;

            Instant start;
            Instant end;
            if (isAllDay)
            {
                var startDateResult = LocalDatePattern.Iso.Parse(ev.Start.Date!);
                if (!startDateResult.Success)
                {
                    continue;
                }

                var endDateResult = !string.IsNullOrWhiteSpace(ev.End.Date)
                    ? LocalDatePattern.Iso.Parse(ev.End.Date!)
                    : LocalDatePattern.Iso.Parse(ev.Start.Date!);

                var endDate =
                    endDateResult.Success && endDateResult.Value > startDateResult.Value
                        ? endDateResult.Value
                        : startDateResult.Value.PlusDays(1);

                start = fallbackZone.AtStartOfDay(startDateResult.Value).ToInstant();
                end = fallbackZone.AtStartOfDay(endDate).ToInstant();
            }
            else if (
                ev.Start.DateTimeDateTimeOffset.HasValue && ev.End.DateTimeDateTimeOffset.HasValue
            )
            {
                start = Instant.FromDateTimeOffset(ev.Start.DateTimeDateTimeOffset.Value);
                end = Instant.FromDateTimeOffset(ev.End.DateTimeDateTimeOffset.Value);
            }
            else
            {
                continue;
            }

            if (end > start && start < window.End && window.Start < end)
            {
                var eventId = !string.IsNullOrWhiteSpace(ev.Id)
                    ? ev.Id
                    : $"gcal:{start.ToUnixTimeSeconds()}:{end.ToUnixTimeSeconds()}:{ev.Summary?.Trim()}";
                results.Add(
                    new RawCalendarEvent(
                        eventId,
                        ev.Summary,
                        ev.Description,
                        ev.Location,
                        start,
                        end,
                        isAllDay
                    )
                );
            }
        }

        return results;
    }

    private GoogleAuthorizationCodeFlow CreateFlow()
    {
        var opts = googleOptions.Value;
        return new GoogleAuthorizationCodeFlow(
            new GoogleAuthorizationCodeFlow.Initializer
            {
                ClientSecrets = new ClientSecrets
                {
                    ClientId = opts.ClientId.Trim(),
                    ClientSecret = opts.ClientSecret.Trim(),
                },
                Scopes = Scopes,
            }
        );
    }

    internal static bool IsPermanentOAuthError(TokenResponseException ex)
    {
        var error = ex.Error?.Error;
        if (string.IsNullOrWhiteSpace(error))
        {
            return false;
        }

        return string.Equals(error, "invalid_grant", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, "unauthorized_client", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, "deleted_client", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, "invalid_client", StringComparison.OrdinalIgnoreCase);
    }

    internal static GoogleCalendarAuthException CreatePermanentOAuthException(
        TokenResponseException ex
    )
    {
        var error = ex.Error?.Error;
        var message =
            string.Equals(error, "invalid_client", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, "deleted_client", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, "unauthorized_client", StringComparison.OrdinalIgnoreCase)
                ? "Google OAuth client credentials are invalid or have changed on the server. Please check Google__ClientId/Google__ClientSecret and reconnect Google Calendar."
                : "Google Calendar authorization expired or was revoked. Please reconnect Google Calendar in MeetMesh.";

        return new GoogleCalendarAuthException(message, ex);
    }

    private static CalendarService CreateCalendarService(UserCredential credential)
    {
        return new CalendarService(
            new BaseClientService.Initializer
            {
                HttpClientInitializer = credential,
                ApplicationName = "MeetMesh",
            }
        );
    }

    private async Task<AuthorizedCalendarLease> CreateAuthorizedServiceAsync(
        UserConnection connection,
        CancellationToken ct
    )
    {
        var flow = CreateFlow();
        try
        {
            string refreshToken;
            string? accessToken;
            try
            {
                refreshToken = tokenProtector.Unprotect(connection.EncryptedRefreshToken);
                accessToken = string.IsNullOrEmpty(connection.EncryptedAccessToken)
                    ? null
                    : tokenProtector.Unprotect(connection.EncryptedAccessToken);
            }
            catch (CryptographicException ex)
            {
                throw new GoogleCalendarAuthException(
                    "Stored Google Calendar credentials could not be decrypted. Please reconnect Google Calendar.",
                    ex
                );
            }

            var now = clock.GetCurrentInstant();
            var expiresIn = connection.AccessTokenExpiresAt.HasValue
                ? (long?)(connection.AccessTokenExpiresAt.Value - now).TotalSeconds
                : null;

            var token = new TokenResponse
            {
                RefreshToken = refreshToken,
                AccessToken = accessToken,
                ExpiresInSeconds = expiresIn,
                IssuedUtc = now.ToDateTimeUtc(),
            };

            if (string.IsNullOrEmpty(accessToken) || !expiresIn.HasValue || expiresIn.Value < 120)
            {
                try
                {
                    token = await flow.RefreshTokenAsync(
                        connection.UserId.ToString(),
                        refreshToken,
                        ct
                    );
                }
                catch (TokenResponseException ex) when (IsPermanentOAuthError(ex))
                {
                    throw CreatePermanentOAuthException(ex);
                }

                token.IssuedUtc = now.ToDateTimeUtc();

                var newEncryptedAccess = string.IsNullOrEmpty(token.AccessToken)
                    ? null
                    : tokenProtector.Protect(token.AccessToken);
                var newEncryptedRefresh = !string.IsNullOrWhiteSpace(token.RefreshToken)
                    ? tokenProtector.Protect(token.RefreshToken)
                    : connection.EncryptedRefreshToken;
                var newExpiresAt = token.ExpiresInSeconds.HasValue
                    ? now + Duration.FromSeconds(token.ExpiresInSeconds.Value)
                    : now + Duration.FromMinutes(55);

                // Update via ExecuteUpdateAsync so we never flush unrelated pending changes on caller's DbContext
                await db
                    .UserConnections.Where(c => c.Id == connection.Id)
                    .ExecuteUpdateAsync(
                        setters =>
                            setters
                                .SetProperty(c => c.EncryptedAccessToken, newEncryptedAccess)
                                .SetProperty(c => c.EncryptedRefreshToken, newEncryptedRefresh)
                                .SetProperty(c => c.AccessTokenExpiresAt, newExpiresAt)
                                .SetProperty(c => c.UpdatedAt, now),
                        ct
                    );

                connection.EncryptedAccessToken = newEncryptedAccess;
                connection.EncryptedRefreshToken = newEncryptedRefresh;
                connection.AccessTokenExpiresAt = newExpiresAt;
                connection.UpdatedAt = now;
            }

            var credential = new UserCredential(flow, connection.UserId.ToString(), token);
            var service = CreateCalendarService(credential);
            return new AuthorizedCalendarLease(flow, service);
        }
        catch
        {
            flow.Dispose();
            throw;
        }
    }

    internal static List<MonitoredCalendar> UpsertMonitoredCalendars(
        UserConnection connection,
        IList<CalendarListEntry> entries
    )
    {
        var existingById = connection.MonitoredCalendars.ToDictionary(
            c => c.GoogleCalendarId,
            StringComparer.OrdinalIgnoreCase
        );
        var hasAnyExisting = connection.MonitoredCalendars.Count > 0;
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var entry in entries)
        {
            if (
                string.IsNullOrWhiteSpace(entry.Id)
                || entry.Hidden == true
                || entry.Deleted == true
            )
            {
                continue;
            }

            seenIds.Add(entry.Id);

            var isPrimary = entry.Primary == true;
            var rawSummary = string.IsNullOrWhiteSpace(entry.SummaryOverride)
                ? (entry.Summary ?? entry.Id)
                : entry.SummaryOverride;
            var summary =
                rawSummary.Length <= MaxCalendarSummaryLength
                    ? rawSummary
                    : rawSummary[..MaxCalendarSummaryLength];

            if (existingById.TryGetValue(entry.Id, out var existing))
            {
                existing.Summary = summary;
                existing.IsPrimary = isPrimary;
            }
            else
            {
                var created = new MonitoredCalendar
                {
                    UserConnection = connection,
                    GoogleCalendarId = entry.Id,
                    Summary = summary,
                    IsPrimary = isPrimary,
                    IsEnabled = !hasAnyExisting && isPrimary,
                };
                connection.MonitoredCalendars.Add(created);
                existingById[entry.Id] = created;
            }
        }

        return connection
            .MonitoredCalendars.Where(c => !seenIds.Contains(c.GoogleCalendarId))
            .ToList();
    }

    private async Task RegisterWatchAsync(
        CalendarService service,
        MonitoredCalendar cal,
        Uri webhookCallbackUrl,
        CancellationToken ct
    )
    {
        var channelId = Guid.NewGuid().ToString("N");
        var channelToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

        var channel = new Channel
        {
            Id = channelId,
            Type = "web_hook",
            Address = webhookCallbackUrl.ToString(),
            Token = channelToken,
        };

        var response = await service.Events.Watch(channel, cal.GoogleCalendarId).ExecuteAsync(ct);
        cal.WebhookChannelId = response.Id ?? channelId;
        cal.WebhookResourceId = response.ResourceId;
        cal.WebhookChannelToken = channelToken;
        cal.WebhookExpiresAt = response.Expiration.HasValue
            ? Instant.FromUnixTimeMilliseconds(response.Expiration.Value)
            : clock.GetCurrentInstant() + Duration.FromDays(6);
    }

    private async Task TryStopWatchAsync(
        CalendarService service,
        MonitoredCalendar cal,
        CancellationToken ct
    )
    {
        try
        {
            await service
                .Channels.Stop(
                    new Channel { Id = cal.WebhookChannelId, ResourceId = cal.WebhookResourceId }
                )
                .ExecuteAsync(ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Failed to stop Google Calendar channel {ChannelId}",
                cal.WebhookChannelId
            );
        }
        finally
        {
            cal.WebhookChannelId = null;
            cal.WebhookResourceId = null;
            cal.WebhookChannelToken = null;
            cal.WebhookExpiresAt = null;
        }
    }

    private sealed class AuthorizedCalendarLease(
        GoogleAuthorizationCodeFlow flow,
        CalendarService service
    ) : IDisposable
    {
        public CalendarService Service { get; } = service;

        public void Dispose()
        {
            Service.Dispose();
            flow.Dispose();
        }
    }
}
