using MeetMesh.Core.Calendar;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Security;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class IcsCalendarParserTests
{
    [Fact]
    public void ParseBusyIntervals_ParsesOpaqueAndRecurring_SkipsCancelledAndTransparent()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:opaque-1@meet-mesh
            DTSTART:20261214T100000Z
            DTEND:20261214T110000Z
            SUMMARY:Busy Standup
            TRANSP:OPAQUE
            STATUS:CONFIRMED
            END:VEVENT
            BEGIN:VEVENT
            UID:transparent-1@meet-mesh
            DTSTART:20261214T120000Z
            DTEND:20261214T130000Z
            SUMMARY:Free Reminder
            TRANSP:TRANSPARENT
            END:VEVENT
            BEGIN:VEVENT
            UID:cancelled-1@meet-mesh
            DTSTART:20261214T140000Z
            DTEND:20261214T150000Z
            SUMMARY:Cancelled Meeting
            STATUS:CANCELLED
            END:VEVENT
            BEGIN:VEVENT
            UID:recurring-1@meet-mesh
            DTSTART:20261214T150000Z
            DTEND:20261214T160000Z
            RRULE:FREQ=DAILY;COUNT=2
            SUMMARY:Daily Sync
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 16, 0, 0)
        );

        var parsed = IcsCalendarParser.ParseBusyIntervals(ics, window, "UTC");

        Assert.Equal(4, parsed.TotalEventsInFeed);
        // Expected: opaque-1 (Dec 14 10-11), recurring-1 #1 (Dec 14 15-16), recurring-1 #2 (Dec 15 15-16)
        Assert.Equal(3, parsed.BusyIntervals.Count);
        Assert.Contains(
            new Interval(
                Instant.FromUtc(2026, 12, 14, 10, 0),
                Instant.FromUtc(2026, 12, 14, 11, 0)
            ),
            parsed.BusyIntervals
        );
        Assert.Contains(
            new Interval(
                Instant.FromUtc(2026, 12, 14, 15, 0),
                Instant.FromUtc(2026, 12, 14, 16, 0)
            ),
            parsed.BusyIntervals
        );
        Assert.Contains(
            new Interval(
                Instant.FromUtc(2026, 12, 15, 15, 0),
                Instant.FromUtc(2026, 12, 15, 16, 0)
            ),
            parsed.BusyIntervals
        );
    }

    [Fact]
    public void ParseBusyIntervals_AllDayEvent_UsesHostTimeZone()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:allday-1@meet-mesh
            DTSTART;VALUE=DATE:20261214
            DTEND;VALUE=DATE:20261215
            SUMMARY:Company Offsite
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 13, 0, 0),
            Instant.FromUtc(2026, 12, 16, 0, 0)
        );

        // Europe/Amsterdam in December is CET (UTC+1)
        var parsed = IcsCalendarParser.ParseBusyIntervals(ics, window, "Europe/Amsterdam");

        Assert.Single(parsed.BusyIntervals);
        Assert.Equal(Instant.FromUtc(2026, 12, 13, 23, 0), parsed.BusyIntervals[0].Start);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 23, 0), parsed.BusyIntervals[0].End);
    }

    [Theory]
    [InlineData("webcal://calendar.example.com/feed.ics", "https://calendar.example.com/feed.ics")]
    [InlineData("webcals://calendar.example.com/feed.ics", "https://calendar.example.com/feed.ics")]
    [InlineData("https://calendar.example.com/feed.ics", "https://calendar.example.com/feed.ics")]
    public void NormalizeCalendarFeedUrl_ConvertsWebcalToHttps(string input, string expected)
    {
        Assert.Equal(expected, OutboundUrlValidator.NormalizeCalendarFeedUrl(input));
    }

    [Fact]
    public void ParseBusyIntervals_AppliesIncludeExcludeRegexFieldScopeAndIgnoreAllDay()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:e1@meet-mesh
            DTSTART:20261214T100000Z
            DTEND:20261214T110000Z
            SUMMARY:Team Sync
            DESCRIPTION:Mandatory for Ruben
            LOCATION:Room A
            END:VEVENT
            BEGIN:VEVENT
            UID:e2@meet-mesh
            DTSTART:20261214T120000Z
            DTEND:20261214T130000Z
            SUMMARY:Optional Team Sync
            DESCRIPTION:Optional for Ruben
            END:VEVENT
            BEGIN:VEVENT
            UID:e3@meet-mesh
            DTSTART:20261214T140000Z
            DTEND:20261214T150000Z
            SUMMARY:Other Meeting
            DESCRIPTION:Alice only
            END:VEVENT
            BEGIN:VEVENT
            UID:e4@meet-mesh
            DTSTART;VALUE=DATE:20261215
            DTEND;VALUE=DATE:20261216
            SUMMARY:Ruben WFH All Day
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 16, 0, 0)
        );

        // SummaryOnly with Include="Ruben" only matches e4 (all-day) unless ignored
        var summaryFilter = new CalendarEventFilter(
            "Ruben",
            null,
            CalendarEventFilterFields.SummaryOnly,
            ignoreAllDayEvents: true
        );
        var parsedSummary = IcsCalendarParser.ParseBusyIntervals(ics, window, "UTC", summaryFilter);
        Assert.Empty(parsedSummary.BusyIntervals);

        // SummaryDescriptionLocation with Include="Ruben", Exclude="Optional", IgnoreAllDay=true -> matches only e1!
        var fullFilter = new CalendarEventFilter(
            "Ruben",
            "Optional",
            CalendarEventFilterFields.SummaryDescriptionLocation,
            ignoreAllDayEvents: true
        );
        var parsedFull = IcsCalendarParser.ParseBusyIntervals(ics, window, "UTC", fullFilter);
        Assert.Single(parsedFull.BusyIntervals);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 10, 0), parsedFull.BusyIntervals[0].Start);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 11, 0), parsedFull.BusyIntervals[0].End);
    }

    [Fact]
    public void ParseBusyIntervals_SkipsSecondlyRecurrenceAndIsolatesMalformedEvents()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:dos-secondly@meet-mesh
            DTSTART:20261214T100000Z
            DTEND:20261214T100001Z
            RRULE:FREQ=SECONDLY;COUNT=50000
            SUMMARY:DoS Event
            END:VEVENT
            BEGIN:VEVENT
            UID:valid-after@meet-mesh
            DTSTART:20261214T140000Z
            DTEND:20261214T150000Z
            SUMMARY:Real Meeting
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 15, 0, 0)
        );

        var parsed = IcsCalendarParser.ParseBusyIntervals(ics, window, "UTC");
        Assert.Single(parsed.BusyIntervals);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 14, 0), parsed.BusyIntervals[0].Start);
    }

    [Fact]
    public void ParseBusyIntervals_RespectsMaxExpandedOccurrencesCap()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:minutely-heavy@meet-mesh
            DTSTART:20261214T000000Z
            DTEND:20261214T000100Z
            RRULE:FREQ=MINUTELY;COUNT=15000
            SUMMARY:Dense Event
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 30, 0, 0)
        );

        Assert.Throws<InvalidOperationException>(() =>
            IcsCalendarParser.ParseBusyIntervals(ics, window, "UTC")
        );
    }
}
