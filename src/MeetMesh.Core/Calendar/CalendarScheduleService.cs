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
    CalendarEventExclusionReason ExclusionReason);

public sealed record SchedulePollSlotDto(
    Instant Start,
    Instant End,
    bool IsAllDay,
    SlotEvaluationStatus EvaluationStatus,
    PollSlotVote SubmittedVote);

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
    List<SchedulePollSlotDto> Slots);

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
    List<string> Warnings);

public interface ICalendarScheduleService
{
    Task<CalendarScheduleDto> GetScheduleAsync(
        Guid userId,
        Interval window,
        Guid? pollGroupId = null,
        bool ungroupedOnly = false,
        bool bypassCache = false,
        CancellationToken ct = default);
}

public sealed class CalendarScheduleCache(IClock clock)
{
    private const int MaxEntries = 512;
    private static readonly Duration DefaultTtl = Duration.FromMinutes(2);

    private readonly record struct CacheKey(Guid UserId, long StartUnix, long EndUnix);
    private sealed record CacheEntry(
        Instant ExpiresAt,
        IReadOnlyList<CalendarEventSnapshot> Events,
        IReadOnlyList<string> Warnings);

    private readonly ConcurrentDictionary<CacheKey, CacheEntry> _entries = new();

    public bool TryGet(Guid userId, Interval window, out IReadOnlyList<CalendarEventSnapshot> events, out IReadOnlyList<string> warnings)
    {
        var key = new CacheKey(userId, window.Start.ToUnixTimeSeconds(), window.End.ToUnixTimeSeconds());
        if (_entries.TryGetValue(key, out var entry))
        {
            if (entry.ExpiresAt > clock.GetCurrentInstant())
            {
                events = entry.Events;
                warnings = entry.Warnings;
                return true;
            }

            _entries.TryRemove(key, out _);
        }

        events = [];
        warnings = [];
        return false;
    }

    public void Set(Guid userId, Interval window, IReadOnlyList<CalendarEventSnapshot> events, IReadOnlyList<string> warnings)
    {
        var now = clock.GetCurrentInstant();
        if (_entries.Count >= MaxEntries)
        {
            foreach (var kv in _entries)
            {
                if (kv.Value.ExpiresAt <= now)
                {
                    _entries.TryRemove(kv.Key, out _);
                }
            }

            if (_entries.Count >= MaxEntries)
            {
                _entries.Clear();
            }
        }

        var key = new CacheKey(userId, window.Start.ToUnixTimeSeconds(), window.End.ToUnixTimeSeconds());
        _entries[key] = new CacheEntry(now + DefaultTtl, events, warnings);
    }

    public void InvalidateUser(Guid userId)
    {
        foreach (var kv in _entries)
        {
            if (kv.Key.UserId == userId)
            {
                _entries.TryRemove(kv.Key, out _);
            }
        }
    }
}

public sealed class CalendarScheduleService(
    MeetMeshDbContext db,
    ICalendarProvider googleCalendarProvider,
    ISubscribedCalendarService subscribedCalendarService,
    CalendarScheduleCache cache) : ICalendarScheduleService
{
    public const int MaxWindowDays = 62;

    public async Task<CalendarScheduleDto> GetScheduleAsync(
        Guid userId,
        Interval window,
        Guid? pollGroupId = null,
        bool ungroupedOnly = false,
        bool bypassCache = false,
        CancellationToken ct = default)
    {
        if (!window.HasStart || !window.HasEnd || window.End <= window.Start)
        {
            throw new ArgumentException("Schedule window must have End > Start.", nameof(window));
        }

        if (window.Duration > Duration.FromDays(MaxWindowDays))
        {
            throw new ArgumentException($"Schedule window cannot exceed {MaxWindowDays} days.", nameof(window));
        }

        var userSettings = await db.UserSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == userId, ct)
            ?? new UserSettings { UserId = userId };

        var allGroups = await db.PollGroups
            .AsNoTracking()
            .Where(g => g.UserId == userId)
            .ToListAsync(ct);

        PollGroup? activeGroup = null;
        if (pollGroupId.HasValue)
        {
            activeGroup = allGroups.FirstOrDefault(g => g.Id == pollGroupId.Value)
                ?? throw new KeyNotFoundException("Selected poll group was not found.");
        }

        var monitoredCalendars = await db.UserConnections
            .AsNoTracking()
            .Where(c => c.UserId == userId)
            .SelectMany(c => c.MonitoredCalendars)
            .ToListAsync(ct);

        var subscribedCalendars = await db.SubscribedCalendars
            .AsNoTracking()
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
            ct);

        var plan = CalendarQueryPlan.FromPollGroup(activeGroup);
        var evaluatedEvents = EvaluateEventsForLens(rawEvents, monitoredCalendars, subscribedCalendars, plan);

        // Include confirmed local bookings overlapping the window
        var localBookings = await db.Bookings
            .AsNoTracking()
            .Include(b => b.BookingLink)
            .Where(b => b.UserId == userId &&
                        b.Status == BookingStatus.Confirmed &&
                        b.TimeSlot.Start < window.End &&
                        window.Start < b.TimeSlot.End)
            .ToListAsync(ct);

        foreach (var booking in localBookings)
        {
            var bookingTitle = !string.IsNullOrWhiteSpace(booking.BookingLink?.Title)
                ? $"{booking.BookingLink.Title} ({booking.GuestName})"
                : $"Booking: {booking.GuestName}";

            evaluatedEvents.Add(new ScheduleCalendarEventDto(
                $"booking:{booking.Id:D}",
                bookingTitle,
                booking.TimeSlot.Start,
                booking.TimeSlot.End,
                IsAllDay: false,
                ScheduleEventSource.Booking,
                "meet-mesh-bookings",
                "MeetMesh Bookings",
                CountsAsBusy: true,
                CalendarEventExclusionReason.None));
        }

        evaluatedEvents.Sort((a, b) =>
        {
            var cmp = a.Start.CompareTo(b.Start);
            return cmp != 0 ? cmp : a.End.CompareTo(b.End);
        });

        var pollsQuery = db.SyncedPolls
            .AsNoTracking()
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

        var polls = await pollsQuery
            .OrderByDescending(p => p.UpdatedAt)
            .ToListAsync(ct);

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
                        slotsInWindow.Add(new SchedulePollSlotDto(
                            slot.Start,
                            slot.End,
                            slot.IsAllDay,
                            slot.EvaluationStatus,
                            slot.SubmittedVote));
                    }
                }
            }

            pollOverlays.Add(new SchedulePollOverlayDto(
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
                slotsInWindow));
        }

        var effectiveWindows = activeGroup is { UseCustomWorkingHours: true, WeeklyWindows.Count: > 0 }
            ? activeGroup.WeeklyWindows
            : userSettings.WeeklyWindows;

        var effectiveBufferBefore = activeGroup?.BufferBeforeMinutes ?? userSettings.BufferBeforeMinutes;
        var effectiveBufferAfter = activeGroup?.BufferAfterMinutes ?? userSettings.BufferAfterMinutes;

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
            warnings.ToList());
    }

    private async Task<(IReadOnlyList<CalendarEventSnapshot> Events, IReadOnlyList<string> Warnings)> FetchOrReadCachedEventsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        List<MonitoredCalendar> monitoredCalendars,
        List<SubscribedCalendar> subscribedCalendars,
        List<PollGroup> allGroups,
        bool bypassCache,
        CancellationToken ct)
    {
        if (!bypassCache && cache.TryGet(userId, window, out var cachedEvents, out var cachedWarnings))
        {
            return (cachedEvents, cachedWarnings);
        }

        var referencedGoogleIds = new HashSet<string>(
            monitoredCalendars.Where(c => c.IsEnabled).Select(c => c.GoogleCalendarId),
            StringComparer.OrdinalIgnoreCase);

        var referencedSubIds = new HashSet<Guid>(
            subscribedCalendars.Where(s => s.IsEnabled).Select(s => s.Id));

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
                else if (rule.SourceKind == CalendarSourceKind.Subscribed && Guid.TryParse(rule.CalendarKey, out var subId))
                {
                    referencedSubIds.Add(subId);
                }
            }
        }

        var googleTargets = monitoredCalendars
            .Where(c => referencedGoogleIds.Contains(c.GoogleCalendarId))
            .ToList();

        var subTargets = subscribedCalendars
            .Where(s => referencedSubIds.Contains(s.Id))
            .ToList();

        var allEvents = new List<CalendarEventSnapshot>();
        var allWarnings = new List<string>();

        if (googleTargets.Count > 0)
        {
            var googleResult = await googleCalendarProvider.GetCalendarEventsAsync(
                userId, window, fallbackTimeZoneId, googleTargets, ct);
            allEvents.AddRange(googleResult.Events);
            allWarnings.AddRange(googleResult.Warnings);
        }

        if (subTargets.Count > 0)
        {
            var subResult = await subscribedCalendarService.GetCalendarEventsAsync(
                userId, window, fallbackTimeZoneId, subTargets, ct);
            allEvents.AddRange(subResult.Events);
            allWarnings.AddRange(subResult.Warnings);
        }

        // Only cache clean results (or cache anyway if there were no warnings so retries recover immediately)
        if (allWarnings.Count == 0)
        {
            cache.Set(userId, window, allEvents, allWarnings);
        }

        return (allEvents, allWarnings);
    }

    internal static List<ScheduleCalendarEventDto> EvaluateEventsForLens(
        IReadOnlyList<CalendarEventSnapshot> rawEvents,
        IReadOnlyList<MonitoredCalendar> monitoredCalendars,
        IReadOnlyList<SubscribedCalendar> subscribedCalendars,
        CalendarQueryPlan plan)
    {
        var googleByKey = monitoredCalendars.ToDictionary(c => c.GoogleCalendarId, StringComparer.OrdinalIgnoreCase);
        var subByKey = subscribedCalendars.ToDictionary(s => s.Id.ToString("D"), StringComparer.OrdinalIgnoreCase);

        var googleRulesByKey = plan.Rules
            .Where(r => r.SourceKind == CalendarSourceKind.Google && !string.IsNullOrWhiteSpace(r.CalendarKey))
            .GroupBy(r => r.CalendarKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var subRulesByKey = plan.Rules
            .Where(r => r.SourceKind == CalendarSourceKind.Subscribed && !string.IsNullOrWhiteSpace(r.CalendarKey))
            .GroupBy(r => r.CalendarKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var filterCache = new Dictionary<string, (bool Included, CalendarEventExclusionReason CalendarExclusion, CalendarEventFilter Filter)>(
            StringComparer.OrdinalIgnoreCase);

        var results = new List<ScheduleCalendarEventDto>(rawEvents.Count);
        foreach (var ev in rawEvents)
        {
            var cacheKey = $"{ev.Source}:{ev.CalendarKey}";
            if (!filterCache.TryGetValue(cacheKey, out var evalSpec))
            {
                evalSpec = ResolveCalendarEvaluationSpec(ev.Source, ev.CalendarKey, googleByKey, subByKey, googleRulesByKey, subRulesByKey, plan);
                filterCache[cacheKey] = evalSpec;
            }

            CalendarEventExclusionReason exclusionReason;
            if (!evalSpec.Included)
            {
                exclusionReason = evalSpec.CalendarExclusion;
            }
            else
            {
                exclusionReason = evalSpec.Filter.EvaluateExclusionReason(ev.Summary, ev.Description, ev.Location, ev.IsAllDay);
            }

            var displayTitle = string.IsNullOrWhiteSpace(ev.Summary) ? "(Untitled event)" : ev.Summary.Trim();
            results.Add(new ScheduleCalendarEventDto(
                $"{ev.Source}:{ev.CalendarKey}:{ev.EventId}",
                displayTitle,
                ev.Start,
                ev.End,
                ev.IsAllDay,
                ev.Source,
                ev.CalendarKey,
                ev.CalendarName,
                CountsAsBusy: exclusionReason == CalendarEventExclusionReason.None,
                ExclusionReason: exclusionReason));
        }

        return results;
    }

    private static (bool Included, CalendarEventExclusionReason CalendarExclusion, CalendarEventFilter Filter) ResolveCalendarEvaluationSpec(
        ScheduleEventSource source,
        string calendarKey,
        Dictionary<string, MonitoredCalendar> googleByKey,
        Dictionary<string, SubscribedCalendar> subByKey,
        Dictionary<string, PollGroupCalendarRule> googleRulesByKey,
        Dictionary<string, PollGroupCalendarRule> subRulesByKey,
        CalendarQueryPlan plan)
    {
        if (source == ScheduleEventSource.Google && googleByKey.TryGetValue(calendarKey, out var gCal))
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

            return (isIncluded, calExclusion, filter);
        }

        if (source == ScheduleEventSource.Subscribed && subByKey.TryGetValue(calendarKey, out var sub))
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

            return (isIncluded, calExclusion, filter);
        }

        return (false, CalendarEventExclusionReason.CalendarDisabled, CalendarEventFilter.None);
    }
}
