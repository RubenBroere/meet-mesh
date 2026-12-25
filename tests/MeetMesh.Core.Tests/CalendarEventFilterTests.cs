using Google.Apis.Calendar.v3.Data;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Entities;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class CalendarEventFilterTests
{
    [Fact]
    public void IsBusyMatch_IncludeAndExcludeRegex_CombineCorrectly()
    {
        var filter = new CalendarEventFilter(
            includeRegex: @"Ruben|Team",
            excludeRegex: @"Tentative|Optional",
            fields: CalendarEventFilterFields.SummaryOnly,
            ignoreAllDayEvents: false
        );

        Assert.True(filter.RequiresEventMetadata);
        Assert.True(filter.IsBusyMatch("Team Planning", null, null, isAllDay: false));
        Assert.True(filter.IsBusyMatch("ruben dentist", null, null, isAllDay: false));
        Assert.False(filter.IsBusyMatch("Alice Lunch", null, null, isAllDay: false));
        // Matches include ("Team") AND exclude ("Optional") -> Exclude carves it out as free
        Assert.False(filter.IsBusyMatch("Optional Team Coffee", null, null, isAllDay: false));
    }

    [Fact]
    public void IsBusyMatch_FieldScope_RespectsSummaryOnlyVsSummaryDescriptionLocation()
    {
        var summaryOnly = new CalendarEventFilter(
            includeRegex: "Amsterdam",
            excludeRegex: null,
            fields: CalendarEventFilterFields.SummaryOnly
        );

        var allFields = new CalendarEventFilter(
            includeRegex: "Amsterdam",
            excludeRegex: null,
            fields: CalendarEventFilterFields.SummaryDescriptionLocation
        );

        Assert.False(
            summaryOnly.IsBusyMatch(
                "Client Dinner",
                "Meet in central Amsterdam",
                "Amsterdam",
                isAllDay: false
            )
        );
        Assert.True(
            allFields.IsBusyMatch(
                "Client Dinner",
                "Meet in central Amsterdam",
                null,
                isAllDay: false
            )
        );
        Assert.True(
            allFields.IsBusyMatch("Client Dinner", null, "Amsterdam Office", isAllDay: false)
        );
    }

    [Fact]
    public void IsBusyMatch_IgnoreAllDayEvents_FiltersOnlyAllDay()
    {
        var filter = new CalendarEventFilter(
            null,
            null,
            CalendarEventFilterFields.SummaryOnly,
            ignoreAllDayEvents: true
        );

        Assert.True(filter.RequiresEventMetadata);
        Assert.False(filter.IsBusyMatch("Mom's Birthday", null, null, isAllDay: true));
        Assert.True(filter.IsBusyMatch("Dinner with Mom", null, null, isAllDay: false));
    }

    [Fact]
    public void Validate_RejectsInvalidRegexAndOverlongPattern()
    {
        var (ok1, err1, _, _) = CalendarEventFilter.Validate("[unclosed(", null);
        Assert.False(ok1);
        Assert.Contains("Invalid include regex", err1);

        var (ok2, err2, _, _) = CalendarEventFilter.Validate(null, "*invalid");
        Assert.False(ok2);
        Assert.Contains("Invalid exclude regex", err2);

        var (ok3, err3, _, _) = CalendarEventFilter.Validate(
            new string('a', CalendarEventFilter.MaxPatternLength + 1),
            null
        );
        Assert.False(ok3);
        Assert.Contains("maximum length", err3);

        var (ok4, err4, normInc, normExc) = CalendarEventFilter.Validate("  Ruben|Party  ", "   ");
        Assert.True(ok4);
        Assert.Null(err4);
        Assert.Equal("Ruben|Party", normInc);
        Assert.Null(normExc);
    }

    [Fact]
    public void ExtractBusyIntervalsFromEvents_SkipsCancelledTransparentDeclined_AndAppliesRegexAndAllDayRules()
    {
        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 16, 0, 0)
        );

        var events = new[]
        {
            new Event
            {
                Summary = "Party Prep (Ruben)",
                Status = "confirmed",
                Transparency = "opaque",
                Start = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        18,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
                End = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        20,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
            },
            new Event
            {
                Summary = "Optional Party Prep (Ruben)",
                Status = "confirmed",
                Transparency = "opaque",
                Start = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        20,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
                End = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        21,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
            },
            new Event
            {
                Summary = "Party Declined (Ruben)",
                Status = "confirmed",
                Attendees = [new EventAttendee { Self = true, ResponseStatus = "declined" }],
                Start = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        21,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
                End = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        14,
                        22,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
            },
            new Event
            {
                Summary = "Party Transparent (Ruben)",
                Status = "confirmed",
                Transparency = "transparent",
                Start = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        15,
                        10,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
                End = new EventDateTime
                {
                    DateTimeDateTimeOffset = new DateTimeOffset(
                        2026,
                        12,
                        15,
                        11,
                        0,
                        0,
                        TimeSpan.Zero
                    ),
                },
            },
            new Event
            {
                Summary = "Ruben All-Day Holiday",
                Status = "confirmed",
                Start = new EventDateTime { Date = "2026-12-15" },
                End = new EventDateTime { Date = "2026-12-16" },
            },
        };

        var filter = new CalendarEventFilter(
            includeRegex: "Ruben",
            excludeRegex: "Optional",
            fields: CalendarEventFilterFields.SummaryOnly,
            ignoreAllDayEvents: true
        );

        var busy = GoogleCalendarProvider.ExtractBusyIntervalsFromEvents(
            events,
            window,
            DateTimeZone.Utc,
            filter
        );

        Assert.Single(busy);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 18, 0), busy[0].Start);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 20, 0), busy[0].End);

        // When IgnoreAllDayEvents = false, the all-day event IS included
        var filterWithAllDay = new CalendarEventFilter(
            "Ruben",
            "Optional",
            CalendarEventFilterFields.SummaryOnly,
            ignoreAllDayEvents: false
        );
        var busyWithAllDay = GoogleCalendarProvider.ExtractBusyIntervalsFromEvents(
            events,
            window,
            DateTimeZone.Utc,
            filterWithAllDay
        );
        Assert.Equal(2, busyWithAllDay.Count);
    }
}
