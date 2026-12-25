using MeetMesh.Core.Calendar;
using MeetMesh.Core.Entities;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class CalendarScheduleAndSlotSnapshotTests
{
    [Fact]
    public void BuildMergedSlots_MergesAdjacentSameStatusAndVote_AndPreservesBoundaries()
    {
        var t0 = Instant.FromUtc(2026, 12, 14, 9, 0);
        var t1 = Instant.FromUtc(2026, 12, 14, 9, 30);
        var t2 = Instant.FromUtc(2026, 12, 14, 10, 0);
        var t3 = Instant.FromUtc(2026, 12, 14, 10, 30);
        var t4 = Instant.FromUtc(2026, 12, 14, 11, 0);

        var merged = PollSlotSnapshotBuilder.BuildMergedSlots([
            new SyncedPollSlot(
                t0,
                t1,
                false,
                SlotEvaluationStatus.Available,
                PollSlotVote.Available
            ),
            new SyncedPollSlot(
                t1,
                t2,
                false,
                SlotEvaluationStatus.Available,
                PollSlotVote.Available
            ),
            new SyncedPollSlot(
                t2,
                t3,
                false,
                SlotEvaluationStatus.BufferConflict,
                PollSlotVote.Maybe
            ),
            new SyncedPollSlot(
                t3,
                t4,
                false,
                SlotEvaluationStatus.BusyConflict,
                PollSlotVote.Unavailable
            ),
        ]);

        Assert.Equal(3, merged.Count);
        Assert.Equal(t0, merged[0].Start);
        Assert.Equal(t2, merged[0].End);
        Assert.Equal(PollSlotVote.Available, merged[0].SubmittedVote);

        Assert.Equal(t2, merged[1].Start);
        Assert.Equal(t3, merged[1].End);
        Assert.Equal(PollSlotVote.Maybe, merged[1].SubmittedVote);

        Assert.Equal(t3, merged[2].Start);
        Assert.Equal(t4, merged[2].End);
        Assert.Equal(SlotEvaluationStatus.BusyConflict, merged[2].EvaluationStatus);
    }

    [Fact]
    public void IcsCalendarParser_ParseEvents_ExtractsTitlesAndAllDayFlags()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//Test//Test//EN
            BEGIN:VEVENT
            UID:ev-timed
            DTSTART:20261214T090000Z
            DTEND:20261214T100000Z
            SUMMARY:Sprint Planning
            END:VEVENT
            BEGIN:VEVENT
            UID:ev-allday
            DTSTART;VALUE=DATE:20261215
            DTEND;VALUE=DATE:20261216
            SUMMARY:Company Offsite
            END:VEVENT
            BEGIN:VEVENT
            UID:ev-free
            DTSTART:20261214T110000Z
            DTEND:20261214T120000Z
            TRANSP:TRANSPARENT
            SUMMARY:Free Reminder
            END:VEVENT
            END:VCALENDAR
            """;

        var window = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 17, 0, 0)
        );

        var parsed = IcsCalendarParser.ParseEvents(ics, window, "UTC");
        Assert.Equal(3, parsed.TotalEventsInFeed);
        Assert.Equal(2, parsed.Events.Count);

        var timed = Assert.Single(parsed.Events, e => e.Summary == "Sprint Planning");
        Assert.False(timed.IsAllDay);

        var allDay = Assert.Single(parsed.Events, e => e.Summary == "Company Offsite");
        Assert.True(allDay.IsAllDay);
    }

    [Fact]
    public void EvaluateEventsForLens_AppliesGroupCalendarSelectionAndFilterOverrides()
    {
        var workCal = new MonitoredCalendar
        {
            Id = Guid.NewGuid(),
            GoogleCalendarId = "work@group.calendar.google.com",
            Summary = "Work",
            IsEnabled = true,
        };
        var personalCal = new MonitoredCalendar
        {
            Id = Guid.NewGuid(),
            GoogleCalendarId = "personal@gmail.com",
            Summary = "Personal",
            IsEnabled = true,
        };

        var t0 = Instant.FromUtc(2026, 12, 14, 9, 0);
        var t1 = Instant.FromUtc(2026, 12, 14, 10, 0);
        var t2 = Instant.FromUtc(2026, 12, 14, 18, 0);
        var t3 = Instant.FromUtc(2026, 12, 14, 20, 0);

        var rawEvents = new List<CalendarEventSnapshot>
        {
            new(
                "1",
                "Work Standup",
                null,
                null,
                t0,
                t1,
                false,
                ScheduleEventSource.Google,
                workCal.GoogleCalendarId,
                workCal.Summary
            ),
            new(
                "2",
                "Optional Gym",
                null,
                null,
                t2,
                t3,
                false,
                ScheduleEventSource.Google,
                personalCal.GoogleCalendarId,
                personalCal.Summary
            ),
            new(
                "3",
                "Birthday Dinner",
                null,
                null,
                t2,
                t3,
                false,
                ScheduleEventSource.Google,
                personalCal.GoogleCalendarId,
                personalCal.Summary
            ),
            new(
                "4",
                "Holiday",
                null,
                null,
                Instant.FromUtc(2026, 12, 14, 0, 0),
                Instant.FromUtc(2026, 12, 15, 0, 0),
                true,
                ScheduleEventSource.Google,
                personalCal.GoogleCalendarId,
                personalCal.Summary
            ),
        };

        // Group only includes Personal calendar, excludes "Optional", and ignores all-day events
        var plan = new CalendarQueryPlan(
            UseCustomCalendarSelection: true,
            Rules:
            [
                new PollGroupCalendarRule
                {
                    SourceKind = CalendarSourceKind.Google,
                    CalendarKey = personalCal.GoogleCalendarId,
                    IsIncluded = true,
                    InheritGlobalFilter = false,
                    ExcludeEventRegex = "^Optional",
                    IgnoreAllDayEvents = true,
                },
            ]
        );

        var evaluated = CalendarScheduleService.EvaluateEventsForLens(
            rawEvents,
            [workCal, personalCal],
            [],
            plan
        );

        var workStandup = Assert.Single(evaluated, e => e.Title == "Work Standup");
        Assert.False(workStandup.CountsAsBusy);
        Assert.Equal(
            CalendarEventExclusionReason.CalendarExcludedByGroup,
            workStandup.ExclusionReason
        );

        var optionalGym = Assert.Single(evaluated, e => e.Title == "Optional Gym");
        Assert.False(optionalGym.CountsAsBusy);
        Assert.Equal(CalendarEventExclusionReason.FilteredOutByRule, optionalGym.ExclusionReason);

        var dinner = Assert.Single(evaluated, e => e.Title == "Birthday Dinner");
        Assert.True(dinner.CountsAsBusy);
        Assert.Equal(CalendarEventExclusionReason.None, dinner.ExclusionReason);

        var holiday = Assert.Single(evaluated, e => e.Title == "Holiday");
        Assert.False(holiday.CountsAsBusy);
        Assert.Equal(CalendarEventExclusionReason.AllDayIgnored, holiday.ExclusionReason);
    }

    [Fact]
    public void SyncedPoll_ResolveSlotRangeBounds_ComputesMinStartMaxEnd_AndReturnsNullWhenUnsynced()
    {
        var t0 = Instant.FromUtc(2026, 12, 20, 18, 0);
        var t1 = Instant.FromUtc(2026, 12, 20, 20, 0);
        var t2 = Instant.FromUtc(2026, 12, 18, 9, 0);
        var t3 = Instant.FromUtc(2026, 12, 18, 10, 30);

        var populated = new SyncedPoll
        {
            PollUrl = "https://timeful.app/e/abc",
            ExternalPollId = "abc",
            LastEvaluatedSlots =
            [
                new SyncedPollSlot(
                    t0,
                    t1,
                    false,
                    SlotEvaluationStatus.Available,
                    PollSlotVote.Available
                ),
                new SyncedPollSlot(
                    t2,
                    t3,
                    false,
                    SlotEvaluationStatus.BusyConflict,
                    PollSlotVote.Unavailable
                ),
            ],
        };

        Assert.Equal(t2, populated.ResolveEarliestSlotStart());
        Assert.Equal(t1, populated.ResolveLatestSlotEnd());

        var unsynced = new SyncedPoll
        {
            PollUrl = "https://timeful.app/e/unsynced",
            ExternalPollId = "unsynced",
            LatestCandidateEndAt = t1,
            LastEvaluatedSlots = null,
        };

        Assert.Null(unsynced.ResolveEarliestSlotStart());
        Assert.Null(unsynced.ResolveLatestSlotEnd());
    }
}
