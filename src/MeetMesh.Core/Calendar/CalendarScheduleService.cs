using System.Collections.Concurrent;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public sealed record ScheduleCalendarEventDto(
    string Id,
    string Title,
    Instant Start,
    Instant End,
    bool IsAllDay,
    ScheduleEventSource Source,
    string CalendarKey,
    string CalendarName,
    bool CountsAsBusy,
    CalendarEventExclusionReason ExclusionReason
);

public sealed record SchedulePollSlotDto(
    Instant Start,
    Instant End,
    bool IsAllDay,
    SlotEvaluationStatus EvaluationStatus,
    PollSlotVote SubmittedVote
);

public sealed record SchedulePollOverlayDto(
    Guid PollId,
    string Title,
    PollProvider Provider,
    string PollUrl,
    Guid? PollGroupId,
    string? PollGroupName,
    PollSyncStatus SyncStatus,
    bool IsEnabled,
    Instant? LastSyncedAt,
    bool HasSlotData,
    Instant? EarliestSlotStart,
    Instant? LatestSlotEnd,
    List<SchedulePollSlotDto> Slots
);

public sealed record CalendarScheduleDto(
    Instant Start,
    Instant End,
    string TimeZoneId,
    int BufferBeforeMinutes,
    int BufferAfterMinutes,
    List<DailyWorkingWindow> EffectiveWeeklyWindows,
    Guid? ActivePollGroupId,
    string? ActivePollGroupName,
    List<ScheduleCalendarEventDto> Events,
    List<SchedulePollOverlayDto> Polls,
    List<string> Warnings
);

public readonly record struct CalendarScheduleCacheKey(
    Guid UserId,
    ScheduleEventSource Source,
    string CalendarKey,
    string TimeZoneId,
    int Year,
    int Month
)
{
    public static CalendarScheduleCacheKey Create(
        Guid userId,
        ScheduleEventSource source,
        string calendarKey,
        string fallbackTimeZoneId,
        int year,
        int month
    ) =>
        new(
            userId,
            source,
            calendarKey.Trim().ToLowerInvariant(),
            string.IsNullOrWhiteSpace(fallbackTimeZoneId) ? "UTC" : fallbackTimeZoneId.Trim(),
            year,
            month
        );
}

public sealed record CalendarScheduleCacheEntry(
    Instant ExpiresAt,
    IReadOnlyList<CalendarEventSnapshot> Events,
    string? Warning,
    bool HasLastKnownGoodEvents
);

public sealed record CalendarScheduleInFlightClaim(
    bool IsOwner,
    Task<CalendarBucketEventsResult> Task,
    TaskCompletionSource<CalendarBucketEventsResult>? CompletionSource
);

public interface ICalendarScheduleCache
{
    ValueTask<CalendarScheduleCacheEntry?> GetFreshAsync(
        CalendarScheduleCacheKey key,
        CancellationToken ct = default
    );

    ValueTask<IReadOnlyList<CalendarEventSnapshot>?> GetStaleEventsAsync(
        CalendarScheduleCacheKey key,
        CancellationToken ct = default
    );

    ValueTask SetAsync(
        CalendarScheduleCacheKey key,
        IReadOnlyList<CalendarEventSnapshot> events,
        string? warning,
        bool hasLastKnownGoodEvents,
        CancellationToken ct = default
    );

    CalendarScheduleInFlightClaim TryClaimInFlight(
        CalendarScheduleCacheKey key,
        bool forceNew = false
    );

    void ReleaseInFlight(
        CalendarScheduleCacheKey key,
        Task<CalendarBucketEventsResult> expectedTask
    );

    ValueTask InvalidateUserAsync(Guid userId, CancellationToken ct = default);

    ValueTask InvalidateCalendarAsync(
        Guid userId,
        ScheduleEventSource source,
        string calendarKey,
        CancellationToken ct = default
    );

    ValueTask MarkUserStaleAsync(Guid userId, CancellationToken ct = default);
}

public interface ICalendarScheduleService
{
    Task<CalendarScheduleDto> GetScheduleAsync(
        Guid userId,
        Interval window,
        Guid? pollGroupId = null,
        bool ungroupedOnly = false,
        bool bypassCache = false,
        CancellationToken ct = default
    );
}

public sealed class CalendarScheduleCache(IClock clock) : ICalendarScheduleCache
{
    public const int DefaultMaxEntries = 2048;
    public static readonly Duration HealthyTtl = Duration.FromMinutes(5);
    public static readonly Duration WarningTtl = Duration.FromSeconds(45);

    private readonly Lock _sync = new();
    private readonly Dictionary<CalendarScheduleCacheKey, CalendarScheduleCacheEntry> _entries = [];
    private readonly ConcurrentDictionary<
        CalendarScheduleCacheKey,
        Task<CalendarBucketEventsResult>
    > _inFlight = new();

    public int MaxEntries { get; init; } = DefaultMaxEntries;

    public ValueTask<CalendarScheduleCacheEntry?> GetFreshAsync(
        CalendarScheduleCacheKey key,
        CancellationToken ct = default
    )
    {
        var now = clock.GetCurrentInstant();
        lock (_sync)
        {
            if (_entries.TryGetValue(key, out var entry))
            {
                if (entry.ExpiresAt > now)
                {
                    return ValueTask.FromResult<CalendarScheduleCacheEntry?>(entry);
                }

                // Pure error entries without last-known-good events can be pruned on expiry
                if (!entry.HasLastKnownGoodEvents)
                {
                    _entries.Remove(key);
                }
            }
        }

        return ValueTask.FromResult<CalendarScheduleCacheEntry?>(null);
    }

    public ValueTask<IReadOnlyList<CalendarEventSnapshot>?> GetStaleEventsAsync(
        CalendarScheduleCacheKey key,
        CancellationToken ct = default
    )
    {
        lock (_sync)
        {
            if (_entries.TryGetValue(key, out var entry) && entry.HasLastKnownGoodEvents)
            {
                return ValueTask.FromResult<IReadOnlyList<CalendarEventSnapshot>?>(entry.Events);
            }
        }

        return ValueTask.FromResult<IReadOnlyList<CalendarEventSnapshot>?>(null);
    }

    public ValueTask SetAsync(
        CalendarScheduleCacheKey key,
        IReadOnlyList<CalendarEventSnapshot> events,
        string? warning,
        bool hasLastKnownGoodEvents,
        CancellationToken ct = default
    )
    {
        var now = clock.GetCurrentInstant();
        var ttl = string.IsNullOrEmpty(warning) ? HealthyTtl : WarningTtl;
        var entry = new CalendarScheduleCacheEntry(
            now + ttl,
            events,
            warning,
            hasLastKnownGoodEvents
        );

        lock (_sync)
        {
            _entries[key] = entry;
            EvictIfNeededLocked(now, protectKey: key);
        }

        return ValueTask.CompletedTask;
    }

    public CalendarScheduleInFlightClaim TryClaimInFlight(
        CalendarScheduleCacheKey key,
        bool forceNew = false
    )
    {
        if (!forceNew && _inFlight.TryGetValue(key, out var existing))
        {
            return new CalendarScheduleInFlightClaim(
                IsOwner: false,
                existing,
                CompletionSource: null
            );
        }

        var tcs = new TaskCompletionSource<CalendarBucketEventsResult>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        if (!forceNew)
        {
            var winner = _inFlight.GetOrAdd(key, tcs.Task);
            if (!ReferenceEquals(winner, tcs.Task))
            {
                return new CalendarScheduleInFlightClaim(
                    IsOwner: false,
                    winner,
                    CompletionSource: null
                );
            }
        }
        else
        {
            _inFlight[key] = tcs.Task;
        }

        return new CalendarScheduleInFlightClaim(IsOwner: true, tcs.Task, tcs);
    }

    public void ReleaseInFlight(
        CalendarScheduleCacheKey key,
        Task<CalendarBucketEventsResult> expectedTask
    )
    {
        _inFlight.TryRemove(
            new KeyValuePair<CalendarScheduleCacheKey, Task<CalendarBucketEventsResult>>(
                key,
                expectedTask
            )
        );
    }

    public ValueTask InvalidateUserAsync(Guid userId, CancellationToken ct = default)
    {
        lock (_sync)
        {
            var keys = _entries.Keys.Where(k => k.UserId == userId).ToList();
            foreach (var key in keys)
            {
                _entries.Remove(key);
            }
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask InvalidateCalendarAsync(
        Guid userId,
        ScheduleEventSource source,
        string calendarKey,
        CancellationToken ct = default
    )
    {
        var normalizedKey = calendarKey.Trim().ToLowerInvariant();
        lock (_sync)
        {
            var keys = _entries
                .Keys.Where(k =>
                    k.UserId == userId
                    && k.Source == source
                    && string.Equals(k.CalendarKey, normalizedKey, StringComparison.Ordinal)
                )
                .ToList();
            foreach (var key in keys)
            {
                _entries.Remove(key);
            }
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask MarkUserStaleAsync(Guid userId, CancellationToken ct = default)
    {
        lock (_sync)
        {
            var userEntries = _entries.Where(kv => kv.Key.UserId == userId).ToList();
            foreach (var (key, entry) in userEntries)
            {
                if (entry.HasLastKnownGoodEvents)
                {
                    _entries[key] = entry with { ExpiresAt = Instant.MinValue };
                }
                else
                {
                    _entries.Remove(key);
                }
            }
        }

        return ValueTask.CompletedTask;
    }

    private void EvictIfNeededLocked(Instant now, CalendarScheduleCacheKey protectKey)
    {
        if (_entries.Count <= MaxEntries)
        {
            return;
        }

        var expired = _entries
            .Where(kv => kv.Key != protectKey && kv.Value.ExpiresAt <= now)
            .OrderBy(kv => kv.Value.ExpiresAt)
            .Select(kv => kv.Key)
            .ToList();

        foreach (var k in expired)
        {
            if (_entries.Count <= MaxEntries)
            {
                return;
            }

            _entries.Remove(k);
        }

        if (_entries.Count <= MaxEntries)
        {
            return;
        }

        var oldest = _entries
            .Where(kv => kv.Key != protectKey)
            .OrderBy(kv => kv.Value.ExpiresAt)
            .Select(kv => kv.Key)
            .ToList();

        foreach (var k in oldest)
        {
            if (_entries.Count <= MaxEntries)
            {
                return;
            }

            _entries.Remove(k);
        }
    }
}

public sealed class CalendarScheduleService(
    MeetMeshDbContext db,
    ICalendarProvider googleCalendarProvider,
    ISubscribedCalendarService subscribedCalendarService,
    ICalendarScheduleCache cache
) : ICalendarScheduleService
{
    public const int MaxWindowDays = 62;

    internal readonly record struct UtcMonthBucket(int Year, int Month, Interval Interval);

    private readonly record struct EventDedupKey(
        ScheduleEventSource Source,
        string NormalizedCalendarKey,
        string EventId,
        Instant Start,
        Instant End
    );

    private sealed record RequiredBucketTarget(
        CalendarScheduleCacheKey CacheKey,
        Interval Bucket,
        MonitoredCalendar? GoogleCalendar,
        SubscribedCalendar? SubscribedCalendar
    );

    private sealed record OwnedTarget(
        RequiredBucketTarget Target,
        TaskCompletionSource<CalendarBucketEventsResult> CompletionSource
    );

    public async Task<CalendarScheduleDto> GetScheduleAsync(
        Guid userId,
        Interval window,
        Guid? pollGroupId = null,
        bool ungroupedOnly = false,
        bool bypassCache = false,
        CancellationToken ct = default
    )
    {
        if (!window.HasStart || !window.HasEnd || window.End <= window.Start)
        {
            throw new ArgumentException("Schedule window must have End > Start.", nameof(window));
        }

        if (window.Duration > Duration.FromDays(MaxWindowDays))
        {
            throw new ArgumentException(
                $"Schedule window cannot exceed {MaxWindowDays} days.",
                nameof(window)
            );
        }

        var userSettings = await db
            .UserSettings.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == userId, ct)
            ?? new UserSettings { UserId = userId };

        var allGroups = await db
            .PollGroups.AsNoTracking()
            .Where(g => g.UserId == userId)
            .ToListAsync(ct);

        PollGroup? activeGroup = null;
        if (pollGroupId.HasValue)
        {
            activeGroup = allGroups.FirstOrDefault(g => g.Id == pollGroupId.Value)
                ?? throw new KeyNotFoundException("Selected poll group was not found.");
        }

        var monitoredCalendars = await db
            .UserConnections.AsNoTracking()
            .Where(c => c.UserId == userId)
            .SelectMany(c => c.MonitoredCalendars)
            .ToListAsync(ct);

        var subscribedCalendars = await db
            .SubscribedCalendars.AsNoTracking()
            .Where(s => s.UserId == userId)
            .ToListAsync(ct);

        var (rawEvents, warnings) = await FetchOrReadCachedEventsAsync(
            userId,
            window,
            userSettings.TimeZoneId,
            monitoredCalendars,
            subscribedCalendars,
            allGroups,
            bypassCache,
            ct
        );

        var plan = CalendarQueryPlan.FromPollGroup(activeGroup);
        var evaluatedEvents = EvaluateEventsForLens(
            rawEvents,
            monitoredCalendars,
            subscribedCalendars,
            plan
        );

        evaluatedEvents.Sort(
            (a, b) =>
            {
                var cmp = a.Start.CompareTo(b.Start);
                return cmp != 0 ? cmp : a.End.CompareTo(b.End);
            }
        );

        var pollsQuery = db
            .SyncedPolls.AsNoTracking()
            .Include(p => p.PollGroup)
            .Where(p => p.UserId == userId && p.SyncStatus != PollSyncStatus.Archived);

        if (activeGroup is not null)
        {
            pollsQuery = pollsQuery.Where(p => p.PollGroupId == activeGroup.Id);
        }
        else if (ungroupedOnly)
        {
            pollsQuery = pollsQuery.Where(p => p.PollGroupId == null);
        }

        var polls = await pollsQuery.OrderByDescending(p => p.UpdatedAt).ToListAsync(ct);

        var pollOverlays = new List<SchedulePollOverlayDto>(polls.Count);
        foreach (var poll in polls)
        {
            var hasSlotData = poll.LastEvaluatedSlots is not null;
            var slotsInWindow = new List<SchedulePollSlotDto>();

            if (poll.LastEvaluatedSlots is { Count: > 0 })
            {
                foreach (var slot in poll.LastEvaluatedSlots)
                {
                    if (slot.Start < window.End && window.Start < slot.End)
                    {
                        slotsInWindow.Add(
                            new SchedulePollSlotDto(
                                slot.Start,
                                slot.End,
                                slot.IsAllDay,
                                slot.EvaluationStatus,
                                slot.SubmittedVote
                            )
                        );
                    }
                }
            }

            pollOverlays.Add(
                new SchedulePollOverlayDto(
                    poll.Id,
                    poll.Title ?? poll.ExternalPollId,
                    poll.Provider,
                    poll.PollUrl,
                    poll.PollGroupId,
                    poll.PollGroup?.Name,
                    poll.SyncStatus,
                    poll.IsEnabled,
                    poll.LastSyncedAt,
                    hasSlotData,
                    poll.ResolveEarliestSlotStart(),
                    poll.ResolveLatestSlotEnd(),
                    slotsInWindow
                )
            );
        }

        var effectiveWindows = activeGroup
            is { UseCustomWorkingHours: true, WeeklyWindows: not null }
            ? activeGroup.WeeklyWindows
            : userSettings.WeeklyWindows;

        var effectiveBufferBefore = activeGroup?.BufferBeforeMinutes
            ?? userSettings.BufferBeforeMinutes;
        var effectiveBufferAfter = activeGroup?.BufferAfterMinutes
            ?? userSettings.BufferAfterMinutes;

        return new CalendarScheduleDto(
            window.Start,
            window.End,
            userSettings.TimeZoneId,
            effectiveBufferBefore,
            effectiveBufferAfter,
            effectiveWindows,
            activeGroup?.Id,
            activeGroup?.Name,
            evaluatedEvents,
            pollOverlays,
            warnings.ToList()
        );
    }

    internal static List<UtcMonthBucket> EnumerateUtcMonthBuckets(Interval window)
    {
        var startDate = window.Start.InUtc().Date;
        var lastIncludedDate = (window.End - Duration.FromNanoseconds(1)).InUtc().Date;

        var buckets = new List<UtcMonthBucket>();
        var year = startDate.Year;
        var month = startDate.Month;

        while (
            year < lastIncludedDate.Year
            || (year == lastIncludedDate.Year && month <= lastIncludedDate.Month)
        )
        {
            var nextYear = month == 12 ? year + 1 : year;
            var nextMonth = month == 12 ? 1 : month + 1;

            var bucketStart = Instant.FromUtc(year, month, 1, 0, 0);
            var bucketEnd = Instant.FromUtc(nextYear, nextMonth, 1, 0, 0);
            buckets.Add(new UtcMonthBucket(year, month, new Interval(bucketStart, bucketEnd)));

            year = nextYear;
            month = nextMonth;
        }

        return buckets;
    }

    internal async Task<(
        IReadOnlyList<CalendarEventSnapshot> Events,
        IReadOnlyList<string> Warnings
    )> FetchOrReadCachedEventsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        List<MonitoredCalendar> monitoredCalendars,
        List<SubscribedCalendar> subscribedCalendars,
        List<PollGroup> allGroups,
        bool bypassCache,
        CancellationToken ct
    )
    {
        var referencedGoogleIds = new HashSet<string>(
            monitoredCalendars.Where(c => c.IsEnabled).Select(c => c.GoogleCalendarId),
            StringComparer.OrdinalIgnoreCase
        );

        var referencedSubIds = new HashSet<Guid>(
            subscribedCalendars.Where(s => s.IsEnabled).Select(s => s.Id)
        );

        foreach (var group in allGroups)
        {
            if (!group.UseCustomCalendarSelection || group.CalendarRules is null)
            {
                continue;
            }

            foreach (var rule in group.CalendarRules)
            {
                if (!rule.IsIncluded || string.IsNullOrWhiteSpace(rule.CalendarKey))
                {
                    continue;
                }

                if (rule.SourceKind == CalendarSourceKind.Google)
                {
                    referencedGoogleIds.Add(rule.CalendarKey);
                }
                else if (
                    rule.SourceKind == CalendarSourceKind.Subscribed
                    && Guid.TryParse(rule.CalendarKey, out var subId)
                )
                {
                    referencedSubIds.Add(subId);
                }
            }
        }

        var googleTargets = monitoredCalendars
            .Where(c => referencedGoogleIds.Contains(c.GoogleCalendarId))
            .ToList();

        var subTargets = subscribedCalendars.Where(s => referencedSubIds.Contains(s.Id)).ToList();

        if (googleTargets.Count == 0 && subTargets.Count == 0)
        {
            return ([], []);
        }

        if (bypassCache)
        {
            await cache.MarkUserStaleAsync(userId, ct);
        }

        var buckets = EnumerateUtcMonthBuckets(window);
        var pendingTargets = new List<RequiredBucketTarget>(
            (googleTargets.Count + subTargets.Count) * buckets.Count
        );

        foreach (var bucket in buckets)
        {
            foreach (var gCal in googleTargets)
            {
                var key = CalendarScheduleCacheKey.Create(
                    userId,
                    ScheduleEventSource.Google,
                    gCal.GoogleCalendarId,
                    fallbackTimeZoneId,
                    bucket.Year,
                    bucket.Month
                );
                pendingTargets.Add(new RequiredBucketTarget(key, bucket.Interval, gCal, null));
            }

            foreach (var sub in subTargets)
            {
                var key = CalendarScheduleCacheKey.Create(
                    userId,
                    ScheduleEventSource.Subscribed,
                    sub.Id.ToString("D"),
                    fallbackTimeZoneId,
                    bucket.Year,
                    bucket.Month
                );
                pendingTargets.Add(new RequiredBucketTarget(key, bucket.Interval, null, sub));
            }
        }

        var resolved =
            new ConcurrentDictionary<CalendarScheduleCacheKey, CalendarBucketEventsResult>();

        for (var attempt = 0; pendingTargets.Count > 0; attempt++)
        {
            ct.ThrowIfCancellationRequested();

            var forceNew = bypassCache && attempt == 0;
            var ownedGoogle = new List<OwnedTarget>();
            var ownedSubscribed = new List<OwnedTarget>();
            var joinedWaiters =
                new List<(RequiredBucketTarget Target, Task<CalendarBucketEventsResult> Task)>();

            foreach (var target in pendingTargets)
            {
                if (!forceNew)
                {
                    var cached = await cache.GetFreshAsync(target.CacheKey, ct);
                    if (cached is not null)
                    {
                        resolved[target.CacheKey] = new CalendarBucketEventsResult(
                            cached.Events,
                            cached.Warning
                        );
                        continue;
                    }
                }

                var claim = cache.TryClaimInFlight(target.CacheKey, forceNew);
                if (!claim.IsOwner)
                {
                    joinedWaiters.Add((target, claim.Task));
                }
                else if (target.GoogleCalendar is not null)
                {
                    ownedGoogle.Add(new OwnedTarget(target, claim.CompletionSource!));
                }
                else if (target.SubscribedCalendar is not null)
                {
                    ownedSubscribed.Add(new OwnedTarget(target, claim.CompletionSource!));
                }
            }

            // Run owned Google and Subscribed fetches in parallel (SubscribedCalendarService does not touch DbContext)
            var fetchTasks = new List<Task>(2);
            if (ownedGoogle.Count > 0)
            {
                fetchTasks.Add(
                    FetchAndStoreOwnedGoogleAsync(
                        userId,
                        fallbackTimeZoneId,
                        ownedGoogle,
                        resolved,
                        ct
                    )
                );
            }

            if (ownedSubscribed.Count > 0)
            {
                fetchTasks.Add(
                    FetchAndStoreOwnedSubscribedAsync(
                        userId,
                        fallbackTimeZoneId,
                        ownedSubscribed,
                        bypassFeedCache: forceNew,
                        resolved,
                        ct
                    )
                );
            }

            if (fetchTasks.Count > 0)
            {
                await Task.WhenAll(fetchTasks);
            }

            var retryTargets = new List<RequiredBucketTarget>();
            foreach (var (target, waiterTask) in joinedWaiters)
            {
                try
                {
                    var result = await waiterTask.WaitAsync(ct);
                    resolved[target.CacheKey] = result;
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    // Owning sibling request was aborted; retry claiming/fetching this key
                    retryTargets.Add(target);
                }
            }

            pendingTargets = retryTargets;
        }

        var mergedEvents = new List<CalendarEventSnapshot>();
        var seenEvents = new HashSet<EventDedupKey>();
        var warnings = new List<string>();
        var seenWarnings = new HashSet<string>(StringComparer.Ordinal);

        foreach (var bucketResult in resolved.Values)
        {
            if (
                !string.IsNullOrWhiteSpace(bucketResult.Warning)
                && seenWarnings.Add(bucketResult.Warning)
            )
            {
                warnings.Add(bucketResult.Warning);
            }

            foreach (var ev in bucketResult.Events)
            {
                if (ev.Start >= window.End || window.Start >= ev.End)
                {
                    continue;
                }

                var dedupKey = new EventDedupKey(
                    ev.Source,
                    ev.CalendarKey.ToLowerInvariant(),
                    ev.EventId,
                    ev.Start,
                    ev.End
                );
                if (seenEvents.Add(dedupKey))
                {
                    mergedEvents.Add(ev);
                }
            }
        }

        return (mergedEvents, warnings);
    }

    private async Task FetchAndStoreOwnedGoogleAsync(
        Guid userId,
        string fallbackTimeZoneId,
        List<OwnedTarget> owned,
        ConcurrentDictionary<CalendarScheduleCacheKey, CalendarBucketEventsResult> resolved,
        CancellationToken ct
    )
    {
        try
        {
            var requests = owned
                .Select(o => new GoogleCalendarBucketRequest(
                    o.Target.GoogleCalendar!,
                    o.Target.Bucket
                ))
                .ToList();

            var fetched = await googleCalendarProvider.GetCalendarEventsAsync(
                userId,
                fallbackTimeZoneId,
                requests,
                ct
            );

            await FinalizeOwnedResultsAsync(
                owned,
                target => new CalendarBucketFetchKey(
                    target.GoogleCalendar!.GoogleCalendarId,
                    target.Bucket
                ),
                fetched,
                resolved
            );
        }
        catch (OperationCanceledException oce)
        {
            foreach (var item in owned)
            {
                item.CompletionSource.TrySetCanceled(oce.CancellationToken);
            }

            throw;
        }
        catch (Exception ex)
        {
            foreach (var item in owned)
            {
                item.CompletionSource.TrySetException(ex);
            }

            throw;
        }
        finally
        {
            foreach (var item in owned)
            {
                cache.ReleaseInFlight(item.Target.CacheKey, item.CompletionSource.Task);
            }
        }
    }

    private async Task FetchAndStoreOwnedSubscribedAsync(
        Guid userId,
        string fallbackTimeZoneId,
        List<OwnedTarget> owned,
        bool bypassFeedCache,
        ConcurrentDictionary<CalendarScheduleCacheKey, CalendarBucketEventsResult> resolved,
        CancellationToken ct
    )
    {
        try
        {
            var requests = owned
                .Select(o => new SubscribedCalendarBucketRequest(
                    o.Target.SubscribedCalendar!,
                    o.Target.Bucket
                ))
                .ToList();

            var fetched = await subscribedCalendarService.GetCalendarEventsAsync(
                userId,
                fallbackTimeZoneId,
                requests,
                bypassFeedCache,
                ct
            );

            await FinalizeOwnedResultsAsync(
                owned,
                target => new CalendarBucketFetchKey(
                    target.SubscribedCalendar!.Id.ToString("D"),
                    target.Bucket
                ),
                fetched,
                resolved
            );
        }
        catch (OperationCanceledException oce)
        {
            foreach (var item in owned)
            {
                item.CompletionSource.TrySetCanceled(oce.CancellationToken);
            }

            throw;
        }
        catch (Exception ex)
        {
            foreach (var item in owned)
            {
                item.CompletionSource.TrySetException(ex);
            }

            throw;
        }
        finally
        {
            foreach (var item in owned)
            {
                cache.ReleaseInFlight(item.Target.CacheKey, item.CompletionSource.Task);
            }
        }
    }

    private async Task FinalizeOwnedResultsAsync(
        List<OwnedTarget> owned,
        Func<RequiredBucketTarget, CalendarBucketFetchKey> fetchKeySelector,
        IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult> fetched,
        ConcurrentDictionary<CalendarScheduleCacheKey, CalendarBucketEventsResult> resolved
    )
    {
        foreach (var item in owned)
        {
            var fetchKey = fetchKeySelector(item.Target);
            var rawResult = fetched.TryGetValue(fetchKey, out var value)
                ? value
                : new CalendarBucketEventsResult([], null);

            CalendarBucketEventsResult finalResult;
            if (string.IsNullOrEmpty(rawResult.Warning))
            {
                await cache.SetAsync(
                    item.Target.CacheKey,
                    rawResult.Events,
                    warning: null,
                    hasLastKnownGoodEvents: true,
                    CancellationToken.None
                );
                finalResult = rawResult;
            }
            else
            {
                var staleEvents = await cache.GetStaleEventsAsync(
                    item.Target.CacheKey,
                    CancellationToken.None
                );
                if (staleEvents is not null)
                {
                    finalResult = new CalendarBucketEventsResult(staleEvents, rawResult.Warning);
                    await cache.SetAsync(
                        item.Target.CacheKey,
                        staleEvents,
                        rawResult.Warning,
                        hasLastKnownGoodEvents: true,
                        CancellationToken.None
                    );
                }
                else
                {
                    finalResult = rawResult;
                    await cache.SetAsync(
                        item.Target.CacheKey,
                        rawResult.Events,
                        rawResult.Warning,
                        hasLastKnownGoodEvents: false,
                        CancellationToken.None
                    );
                }
            }

            resolved[item.Target.CacheKey] = finalResult;

            item.CompletionSource.TrySetResult(finalResult);
        }
    }

    internal static List<ScheduleCalendarEventDto> EvaluateEventsForLens(
        IReadOnlyList<CalendarEventSnapshot> rawEvents,
        IReadOnlyList<MonitoredCalendar> monitoredCalendars,
        IReadOnlyList<SubscribedCalendar> subscribedCalendars,
        CalendarQueryPlan plan
    )
    {
        var googleByKey = monitoredCalendars.ToDictionary(
            c => c.GoogleCalendarId,
            StringComparer.OrdinalIgnoreCase
        );
        var subByKey = subscribedCalendars.ToDictionary(
            s => s.Id.ToString("D"),
            StringComparer.OrdinalIgnoreCase
        );

        var googleRulesByKey = plan
            .Rules.Where(r =>
                r.SourceKind == CalendarSourceKind.Google
                && !string.IsNullOrWhiteSpace(r.CalendarKey)
            )
            .GroupBy(r => r.CalendarKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var subRulesByKey = plan
            .Rules.Where(r =>
                r.SourceKind == CalendarSourceKind.Subscribed
                && !string.IsNullOrWhiteSpace(r.CalendarKey)
            )
            .GroupBy(r => r.CalendarKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var filterCache = new Dictionary<
            string,
            (
                bool Included,
                CalendarEventExclusionReason CalendarExclusion,
                CalendarEventFilter Filter,
                string? LiveCalendarName
            )
        >(StringComparer.OrdinalIgnoreCase);

        var results = new List<ScheduleCalendarEventDto>(rawEvents.Count);
        foreach (var ev in rawEvents)
        {
            var cacheKey = $"{ev.Source}:{ev.CalendarKey}";
            if (!filterCache.TryGetValue(cacheKey, out var evalSpec))
            {
                evalSpec = ResolveCalendarEvaluationSpec(
                    ev.Source,
                    ev.CalendarKey,
                    googleByKey,
                    subByKey,
                    googleRulesByKey,
                    subRulesByKey,
                    plan
                );
                filterCache[cacheKey] = evalSpec;
            }

            CalendarEventExclusionReason exclusionReason;
            if (!evalSpec.Included)
            {
                exclusionReason = evalSpec.CalendarExclusion;
            }
            else
            {
                exclusionReason = evalSpec.Filter.EvaluateExclusionReason(
                    ev.Summary,
                    ev.Description,
                    ev.Location,
                    ev.IsAllDay
                );
            }

            var displayTitle = string.IsNullOrWhiteSpace(ev.Summary)
                ? "(Untitled event)"
                : ev.Summary.Trim();
            results.Add(
                new ScheduleCalendarEventDto(
                    $"{ev.Source}:{ev.CalendarKey}:{ev.EventId}",
                    displayTitle,
                    ev.Start,
                    ev.End,
                    ev.IsAllDay,
                    ev.Source,
                    ev.CalendarKey,
                    evalSpec.LiveCalendarName ?? ev.CalendarName,
                    CountsAsBusy: exclusionReason == CalendarEventExclusionReason.None,
                    ExclusionReason: exclusionReason
                )
            );
        }

        return results;
    }

    private static (
        bool Included,
        CalendarEventExclusionReason CalendarExclusion,
        CalendarEventFilter Filter,
        string? LiveCalendarName
    ) ResolveCalendarEvaluationSpec(
        ScheduleEventSource source,
        string calendarKey,
        Dictionary<string, MonitoredCalendar> googleByKey,
        Dictionary<string, SubscribedCalendar> subByKey,
        Dictionary<string, PollGroupCalendarRule> googleRulesByKey,
        Dictionary<string, PollGroupCalendarRule> subRulesByKey,
        CalendarQueryPlan plan
    )
    {
        if (
            source == ScheduleEventSource.Google
            && googleByKey.TryGetValue(calendarKey, out var gCal)
        )
        {
            googleRulesByKey.TryGetValue(calendarKey, out var rule);
            var isIncluded = plan.UseCustomCalendarSelection
                ? rule is { IsIncluded: true }
                : gCal.IsEnabled;

            var calExclusion = plan.UseCustomCalendarSelection
                ? CalendarEventExclusionReason.CalendarExcludedByGroup
                : CalendarEventExclusionReason.CalendarDisabled;

            var filter = rule is { InheritGlobalFilter: false }
                ? CalendarEventFilter.FromRule(rule)
                : CalendarEventFilter.FromCalendar(gCal);

            return (isIncluded, calExclusion, filter, gCal.Summary);
        }

        if (
            source == ScheduleEventSource.Subscribed
            && subByKey.TryGetValue(calendarKey, out var sub)
        )
        {
            subRulesByKey.TryGetValue(calendarKey, out var rule);
            var isIncluded = plan.UseCustomCalendarSelection
                ? rule is { IsIncluded: true }
                : sub.IsEnabled;

            var calExclusion = plan.UseCustomCalendarSelection
                ? CalendarEventExclusionReason.CalendarExcludedByGroup
                : CalendarEventExclusionReason.CalendarDisabled;

            var filter = rule is { InheritGlobalFilter: false }
                ? CalendarEventFilter.FromRule(rule)
                : CalendarEventFilter.FromCalendar(sub);

            return (isIncluded, calExclusion, filter, sub.Name);
        }

        return (
            false,
            CalendarEventExclusionReason.CalendarDisabled,
            CalendarEventFilter.None,
            null
        );
    }
}
