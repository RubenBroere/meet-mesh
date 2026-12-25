using Ical.Net;
using Ical.Net.CalendarComponents;
using Ical.Net.DataTypes;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public sealed record RawCalendarEvent(
    string EventId,
    string? Summary,
    string? Description,
    string? Location,
    Instant Start,
    Instant End,
    bool IsAllDay
);

public sealed record ParsedIcsEvents(IReadOnlyList<RawCalendarEvent> Events, int TotalEventsInFeed);

public sealed record ParsedIcsFeed(IReadOnlyList<Interval> BusyIntervals, int TotalEventsInFeed);

public static class IcsCalendarParser
{
    public const int MaxEventsInFeed = 5_000;
    public const int MaxExpandedOccurrences = 10_000;

    public static ParsedIcsFeed ParseBusyIntervals(
        string icsContent,
        Interval window,
        string fallbackTimeZoneId = "UTC",
        CalendarEventFilter? eventFilter = null,
        CancellationToken ct = default
    )
    {
        var parsed = ParseEvents(icsContent, window, fallbackTimeZoneId, ct);
        var busyIntervals = new List<Interval>(parsed.Events.Count);
        foreach (var ev in parsed.Events)
        {
            if (
                eventFilter is not null
                && !eventFilter.IsBusyMatch(ev.Summary, ev.Description, ev.Location, ev.IsAllDay)
            )
            {
                continue;
            }

            busyIntervals.Add(new Interval(ev.Start, ev.End));
        }

        return new ParsedIcsFeed(busyIntervals, parsed.TotalEventsInFeed);
    }

    public static ParsedIcsEvents ParseEvents(
        string icsContent,
        Interval window,
        string fallbackTimeZoneId = "UTC",
        CancellationToken ct = default
    )
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(icsContent);
        if (!window.HasStart || !window.HasEnd || window.End <= window.Start)
        {
            throw new ArgumentException(
                "Window must be a bounded interval with End > Start.",
                nameof(window)
            );
        }

        var calendar = Ical.Net.Calendar.Load(icsContent)
            ?? throw new InvalidOperationException("Failed to parse iCalendar (.ics) content.");

        var totalEvents = calendar.Events.Count;
        if (totalEvents > MaxEventsInFeed)
        {
            throw new InvalidOperationException(
                $"iCalendar feed contains {totalEvents} events, exceeding the maximum allowed limit of {MaxEventsInFeed}."
            );
        }

        // Guard against recurrence-bomb DoS (e.g. FREQ=SECONDLY expanding into millions of occurrences)
        var blockedEvents = calendar
            .Events.Where(ev => ev.RecurrenceRule?.Frequency == FrequencyType.Secondly)
            .ToList();
        foreach (var blocked in blockedEvents)
        {
            calendar.Events.Remove(blocked);
        }

        var fallbackZone = string.IsNullOrWhiteSpace(fallbackTimeZoneId)
            ? DateTimeZone.Utc
            : DateTimeZoneProviders.Tzdb.GetZoneOrNull(fallbackTimeZoneId) ?? DateTimeZone.Utc;

        // Expand slightly around window to catch timezone/all-day boundary events
        var queryStart = new CalDateTime(
            (window.Start - NodaTime.Duration.FromDays(1)).ToDateTimeUtc(),
            hasTime: true
        );
        var queryEnd = new CalDateTime(
            (window.End + NodaTime.Duration.FromDays(1)).ToDateTimeUtc(),
            hasTime: true
        );

        var events = new List<RawCalendarEvent>();
        var occurrences = calendar.GetOccurrences(queryStart).TakeWhileBefore(queryEnd);
        var processedOccurrences = 0;

        foreach (var occurrence in occurrences)
        {
            ct.ThrowIfCancellationRequested();

            if (++processedOccurrences > MaxExpandedOccurrences)
            {
                throw new InvalidOperationException(
                    $"iCalendar recurrence expansion exceeded the safety limit of {MaxExpandedOccurrences} occurrences."
                );
            }

            if (occurrence.Source is not CalendarEvent ev)
            {
                continue;
            }

            if (string.Equals(ev.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            // RFC 5545 TRANSP:TRANSPARENT means "Free" (does not block busy time)
            if (string.Equals(ev.Transparency, "TRANSPARENT", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var startTime = occurrence.Period.StartTime;
            var endTime = occurrence.Period.EffectiveEndTime ?? startTime;

            if (startTime is null || endTime is null)
            {
                continue;
            }

            var isAllDay = !startTime.HasTime;

            if (
                !TryToInstant(startTime, fallbackZone, out var startInstant)
                || !TryToInstant(endTime, fallbackZone, out var endInstant)
            )
            {
                continue;
            }

            // Handle date-only all-day events where DTEND is absent (defaults to 1 full day)
            if (isAllDay && endInstant <= startInstant)
            {
                var nextDay = new LocalDate(
                    startTime.Year,
                    startTime.Month,
                    startTime.Day
                ).PlusDays(1);
                endInstant = fallbackZone.AtStartOfDay(nextDay).ToInstant();
            }

            if (endInstant <= startInstant)
            {
                continue;
            }

            if (startInstant < window.End && window.Start < endInstant)
            {
                var uid = string.IsNullOrWhiteSpace(ev.Uid)
                    ? $"ics-{processedOccurrences}"
                    : ev.Uid.Trim();
                var eventId = $"{uid}:{startInstant.ToUnixTimeSeconds()}";
                events.Add(
                    new RawCalendarEvent(
                        eventId,
                        ev.Summary,
                        ev.Description,
                        ev.Location,
                        startInstant,
                        endInstant,
                        isAllDay
                    )
                );
            }
        }

        return new ParsedIcsEvents(events, totalEvents);
    }

    private static bool TryToInstant(
        CalDateTime calDateTime,
        DateTimeZone fallbackZone,
        out Instant instant
    )
    {
        try
        {
            if (calDateTime.IsUtc)
            {
                instant = Instant.FromDateTimeUtc(
                    DateTime.SpecifyKind(calDateTime.Value, DateTimeKind.Utc)
                );
                return true;
            }

            if (!string.IsNullOrWhiteSpace(calDateTime.TzId))
            {
                var zone = DateTimeZoneProviders.Tzdb.GetZoneOrNull(calDateTime.TzId);
                if (zone is not null)
                {
                    var local = LocalDateTime.FromDateTime(calDateTime.Value);
                    instant = zone.AtLeniently(local).ToInstant();
                    return true;
                }

                // Fallback to Ical.Net's own AsUtc conversion (handles Windows TZIDs like "W. Europe Standard Time")
                instant = Instant.FromDateTimeUtc(
                    DateTime.SpecifyKind(calDateTime.AsUtc, DateTimeKind.Utc)
                );
                return true;
            }

            // Floating time or all-day VALUE=DATE -> interpret in host's configured timezone
            var localFloating = LocalDateTime.FromDateTime(calDateTime.Value);
            instant = fallbackZone.AtLeniently(localFloating).ToInstant();
            return true;
        }
        catch (Exception)
        {
            instant = default;
            return false;
        }
    }
}
