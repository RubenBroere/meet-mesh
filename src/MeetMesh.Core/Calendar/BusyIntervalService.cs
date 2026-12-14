using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public interface IBusyIntervalService
{
    Task<bool> HasAnyCalendarSourceAsync(
        Guid userId,
        CalendarQueryPlan? queryPlan = null,
        CancellationToken ct = default);

    Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        CalendarQueryPlan? queryPlan = null,
        CancellationToken ct = default);
}

public sealed class BusyIntervalService(
    MeetMeshDbContext db,
    ICalendarProvider googleCalendarProvider,
    ISubscribedCalendarService subscribedCalendarService) : IBusyIntervalService
{
    public async Task<bool> HasAnyCalendarSourceAsync(
        Guid userId,
        CalendarQueryPlan? queryPlan = null,
        CancellationToken ct = default)
    {
        var effectivePlan = queryPlan ?? CalendarQueryPlan.GlobalDefault;
        var (googleQueries, subscribedQueries) = await ResolveCalendarQueriesAsync(userId, effectivePlan, ct);
        return googleQueries.Count > 0 || subscribedQueries.Count > 0;
    }

    public async Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        CalendarQueryPlan? queryPlan = null,
        CancellationToken ct = default)
    {
        var effectivePlan = queryPlan ?? CalendarQueryPlan.GlobalDefault;
        var (googleQueries, subscribedQueries) = await ResolveCalendarQueriesAsync(userId, effectivePlan, ct);

        var results = new List<Interval>();

        // 1. Google Calendar (FreeBusy for unfiltered calendars, Events.List for filtered calendars)
        if (googleQueries.Count > 0)
        {
            var googleBusy = await googleCalendarProvider.GetBusyIntervalsAsync(
                userId,
                window,
                fallbackTimeZoneId,
                googleQueries,
                ct);
            results.AddRange(googleBusy);
        }

        // 2. Subscribed URL Calendars (.ics / webcal feeds)
        if (subscribedQueries.Count > 0)
        {
            var icsBusy = await subscribedCalendarService.GetBusyIntervalsAsync(
                userId,
                window,
                fallbackTimeZoneId,
                subscribedQueries,
                ct);
            results.AddRange(icsBusy);
        }

        // 3. Confirmed local MeetMesh bookings overlapping the query window (pushed down to PostgreSQL)
        var localBookings = await db.Bookings
            .AsNoTracking()
            .Where(b => b.UserId == userId &&
                        b.Status == BookingStatus.Confirmed &&
                        b.TimeSlot.Start < window.End &&
                        window.Start < b.TimeSlot.End)
            .Select(b => b.TimeSlot)
            .ToListAsync(ct);

        results.AddRange(localBookings);
        return results;
    }

    private async Task<(List<GoogleCalendarQuery> Google, List<SubscribedCalendarQuery> Subscribed)> ResolveCalendarQueriesAsync(
        Guid userId,
        CalendarQueryPlan plan,
        CancellationToken ct)
    {
        var googleRulesByKey = plan.Rules
            .Where(r => r.SourceKind == CalendarSourceKind.Google && !string.IsNullOrWhiteSpace(r.CalendarKey))
            .GroupBy(r => r.CalendarKey, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var subscribedRulesById = new Dictionary<Guid, PollGroupCalendarRule>();
        foreach (var rule in plan.Rules.Where(r => r.SourceKind == CalendarSourceKind.Subscribed))
        {
            if (Guid.TryParse(rule.CalendarKey, out var subId) && !subscribedRulesById.ContainsKey(subId))
            {
                subscribedRulesById[subId] = rule;
            }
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

        var googleQueries = new List<GoogleCalendarQuery>();
        foreach (var cal in monitoredCalendars)
        {
            googleRulesByKey.TryGetValue(cal.GoogleCalendarId, out var rule);
            var isIncluded = plan.UseCustomCalendarSelection
                ? rule is { IsIncluded: true }
                : cal.IsEnabled;

            if (!isIncluded)
            {
                continue;
            }

            var filter = rule is { InheritGlobalFilter: false }
                ? CalendarEventFilter.FromRule(rule)
                : CalendarEventFilter.FromCalendar(cal);

            googleQueries.Add(new GoogleCalendarQuery(cal.GoogleCalendarId, filter));
        }

        var subscribedQueries = new List<SubscribedCalendarQuery>();
        foreach (var sub in subscribedCalendars)
        {
            subscribedRulesById.TryGetValue(sub.Id, out var rule);
            var isIncluded = plan.UseCustomCalendarSelection
                ? rule is { IsIncluded: true }
                : sub.IsEnabled;

            if (!isIncluded)
            {
                continue;
            }

            var filter = rule is { InheritGlobalFilter: false }
                ? CalendarEventFilter.FromRule(rule)
                : CalendarEventFilter.FromCalendar(sub);

            subscribedQueries.Add(new SubscribedCalendarQuery(sub.Id, filter));
        }

        return (googleQueries, subscribedQueries);
    }
}
