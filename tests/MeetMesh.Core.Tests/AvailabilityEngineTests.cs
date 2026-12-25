using MeetMesh.Core.Availability;
using MeetMesh.Core.Entities;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class AvailabilityEngineTests
{
    private readonly AvailabilityEngine _engine = new();

    private static UserSettings CreateSettings(
        string timeZone = "UTC",
        int bufferBefore = 15,
        int bufferAfter = 15
    ) =>
        new()
        {
            UserId = Guid.NewGuid(),
            TimeZoneId = timeZone,
            BufferBeforeMinutes = bufferBefore,
            BufferAfterMinutes = bufferAfter,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

    [Fact]
    public void EvaluateCandidateSlots_DistinguishesAvailable_BufferConflict_BusyConflict_AndOutsideWorkingHours()
    {
        // Monday 2026-12-14
        var monday = new LocalDate(2026, 12, 14);
        var busy = new[]
        {
            new Interval(
                monday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
        };

        var candidates = new[]
        {
            // 09:00-09:30 -> clear (ends 30m before busy, bufferBefore is 15m)
            new Interval(
                monday.At(new LocalTime(9, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(9, 30)).InUtc().ToInstant()
            ),
            // 09:30-10:00 -> overlaps 15m buffer before 10:00
            new Interval(
                monday.At(new LocalTime(9, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(10, 0)).InUtc().ToInstant()
            ),
            // 10:30-11:00 -> directly overlaps busy
            new Interval(
                monday.At(new LocalTime(10, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
            // 11:00-11:30 -> overlaps 15m buffer after 11:00
            new Interval(
                monday.At(new LocalTime(11, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(11, 30)).InUtc().ToInstant()
            ),
            // 11:15-11:45 -> clear (starts exactly at busy.End + 15m buffer)
            new Interval(
                monday.At(new LocalTime(11, 15)).InUtc().ToInstant(),
                monday.At(new LocalTime(11, 45)).InUtc().ToInstant()
            ),
            // 19:00-20:00 -> outside Mon 09:00-17:00 working hours
            new Interval(
                monday.At(new LocalTime(19, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(20, 0)).InUtc().ToInstant()
            ),
        };

        var settings = CreateSettings("UTC", bufferBefore: 15, bufferAfter: 15);
        var results = _engine.EvaluateCandidateSlots(
            candidates,
            busy,
            settings,
            respectWorkingHours: true
        );

        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.BufferConflict, results[1].Status);
        Assert.Equal(SlotEvaluationStatus.BusyConflict, results[2].Status);
        Assert.Equal(SlotEvaluationStatus.BufferConflict, results[3].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[4].Status);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[5].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_RespectWorkingHoursFalse_AllowsEveningAndWeekendSlots()
    {
        // Saturday 2026-12-19 19:00-21:00 UTC (normally disabled in weekly windows)
        var saturday = new LocalDate(2026, 12, 19);
        var dinnerSlot = new Interval(
            saturday.At(new LocalTime(19, 0)).InUtc().ToInstant(),
            saturday.At(new LocalTime(21, 0)).InUtc().ToInstant()
        );

        var settings = CreateSettings("UTC");

        var strict = _engine.EvaluateCandidateSlots(
            [dinnerSlot],
            [],
            settings,
            respectWorkingHours: true
        );
        var social = _engine.EvaluateCandidateSlots(
            [dinnerSlot],
            [],
            settings,
            respectWorkingHours: false
        );

        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, strict[0].Status);
        Assert.Equal(SlotEvaluationStatus.Available, social[0].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_RespectsTimeZoneAndDstOffset()
    {
        // Europe/Amsterdam in summer (CEST = UTC+2): 09:00-17:00 local == 07:00-15:00 UTC
        var summerMonday = new LocalDate(2026, 7, 6);
        var settings = CreateSettings("Europe/Amsterdam", 0, 0);

        var candidates = new[]
        {
            // 07:00-08:00 UTC = 09:00-10:00 CEST (within working hours)
            new Interval(
                summerMonday.At(new LocalTime(7, 0)).InUtc().ToInstant(),
                summerMonday.At(new LocalTime(8, 0)).InUtc().ToInstant()
            ),
            // 15:00-16:00 UTC = 17:00-18:00 CEST (outside working hours)
            new Interval(
                summerMonday.At(new LocalTime(15, 0)).InUtc().ToInstant(),
                summerMonday.At(new LocalTime(16, 0)).InUtc().ToInstant()
            ),
        };

        var results = _engine.EvaluateCandidateSlots(
            candidates,
            [],
            settings,
            respectWorkingHours: true
        );
        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[1].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_MultipleWindowsPerDay_AllowsBothWindowsAndBlocksGap()
    {
        var monday = new LocalDate(2026, 12, 14);
        var settings = CreateSettings("UTC", bufferBefore: 0, bufferAfter: 0);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "09:00",
                EndTime = "12:00",
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "14:00",
                EndTime = "17:00",
            },
        ];

        var candidates = new[]
        {
            new Interval(
                monday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(10, 30)).InUtc().ToInstant()
            ),
            new Interval(
                monday.At(new LocalTime(12, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(13, 0)).InUtc().ToInstant()
            ),
            new Interval(
                monday.At(new LocalTime(15, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(15, 30)).InUtc().ToInstant()
            ),
        };

        var results = _engine.EvaluateCandidateSlots(
            candidates,
            [],
            settings,
            respectWorkingHours: true
        );

        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[1].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[2].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_LateEveningAndOvernightWindows_CrossMidnightCleanly()
    {
        // Friday 2026-12-18 19:00 -> Saturday 2026-12-19 02:00
        var friday = new LocalDate(2026, 12, 18);
        var saturday = new LocalDate(2026, 12, 19);
        var settings = CreateSettings("UTC", bufferBefore: 0, bufferAfter: 0);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Friday,
                Enabled = true,
                StartTime = "19:00",
                EndTime = "02:00",
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Saturday,
                Enabled = true,
                StartTime = "18:00",
                EndTime = "00:00",
            },
        ];

        var candidates = new[]
        {
            // Fri 23:30 - Sat 00:30 (straddles midnight inside Fri 19:00-02:00)
            new Interval(
                friday.At(new LocalTime(23, 30)).InUtc().ToInstant(),
                saturday.At(new LocalTime(0, 30)).InUtc().ToInstant()
            ),
            // Sat 00:30 - Sat 01:30 (inside Fri overnight window)
            new Interval(
                saturday.At(new LocalTime(0, 30)).InUtc().ToInstant(),
                saturday.At(new LocalTime(1, 30)).InUtc().ToInstant()
            ),
            // Sat 02:00 - Sat 02:30 (just after Fri overnight window ends)
            new Interval(
                saturday.At(new LocalTime(2, 0)).InUtc().ToInstant(),
                saturday.At(new LocalTime(2, 30)).InUtc().ToInstant()
            ),
            // Sat 23:30 - Sun 00:00 (inside Sat 18:00-00:00)
            new Interval(
                saturday.At(new LocalTime(23, 30)).InUtc().ToInstant(),
                saturday.PlusDays(1).At(new LocalTime(0, 0)).InUtc().ToInstant()
            ),
        };

        var results = _engine.EvaluateCandidateSlots(
            candidates,
            [],
            settings,
            respectWorkingHours: true
        );

        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[1].Status);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[2].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[3].Status);
    }

    [Fact]
    public void EvaluateWholeDay_MultipleWindows_UsesBestWindowStatus()
    {
        var friday = new LocalDate(2026, 12, 18);
        var saturday = new LocalDate(2026, 12, 19);
        var settings = CreateSettings("UTC", bufferBefore: 15, bufferAfter: 15);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Friday,
                Enabled = true,
                StartTime = "09:00",
                EndTime = "12:00",
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Friday,
                Enabled = true,
                StartTime = "18:00",
                EndTime = "22:00",
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Saturday,
                Enabled = false,
                StartTime = "09:00",
                EndTime = "17:00",
            },
        ];

        // Morning window busy, evening window completely free -> Available
        var busyMorningOnly = new[]
        {
            new Interval(
                friday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                friday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.Available,
            _engine.EvaluateWholeDay(friday, busyMorningOnly, settings, respectWorkingHours: true)
        );

        // Morning busy, evening has buffer overlap (busy 17:50-18:00 touches 15m buffer after -> 18:15) -> BufferConflict
        var busyMorningBufferEvening = new[]
        {
            new Interval(
                friday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                friday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
            new Interval(
                friday.At(new LocalTime(17, 50)).InUtc().ToInstant(),
                friday.At(new LocalTime(18, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.BufferConflict,
            _engine.EvaluateWholeDay(
                friday,
                busyMorningBufferEvening,
                settings,
                respectWorkingHours: true
            )
        );

        // Both windows directly busy -> BusyConflict
        var bothBusy = new[]
        {
            new Interval(
                friday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                friday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
            new Interval(
                friday.At(new LocalTime(19, 0)).InUtc().ToInstant(),
                friday.At(new LocalTime(20, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.BusyConflict,
            _engine.EvaluateWholeDay(friday, bothBusy, settings, respectWorkingHours: true)
        );

        // Disabled Saturday -> OutsideWorkingHours
        Assert.Equal(
            SlotEvaluationStatus.OutsideWorkingHours,
            _engine.EvaluateWholeDay(saturday, [], settings, respectWorkingHours: true)
        );
    }

    [Fact]
    public void ValidateWeeklyWindows_Supports2400AndOvernight_RejectsEqualTimes()
    {
        Assert.True(
            AvailabilityEngine.ValidateWeeklyWindows(
                [
                    new DailyWorkingWindow
                    {
                        DayOfWeek = IsoDayOfWeek.Friday,
                        Enabled = true,
                        StartTime = "18:00",
                        EndTime = "24:00",
                    },
                    new DailyWorkingWindow
                    {
                        DayOfWeek = IsoDayOfWeek.Saturday,
                        Enabled = true,
                        StartTime = "19:00",
                        EndTime = "02:00",
                    },
                ],
                out var okErr
            )
        );
        Assert.Null(okErr);

        Assert.False(
            AvailabilityEngine.ValidateWeeklyWindows(
                [
                    new DailyWorkingWindow
                    {
                        DayOfWeek = IsoDayOfWeek.Monday,
                        Enabled = true,
                        StartTime = "09:00",
                        EndTime = "09:00",
                    },
                ],
                out var badErr
            )
        );
        Assert.NotNull(badErr);
    }

    [Fact]
    public void EvaluateCandidateSlots_OutsideWorkingHoursTakesPrecedenceOverBufferConflict()
    {
        // Monday working hours 09:00-17:00 UTC, busy 16:45-17:00 with 15m bufferAfter (extends to 17:15)
        // Candidate 17:00-17:30 is outside working hours AND overlaps bufferAfter -> must be OutsideWorkingHours, not BufferConflict (Maybe)!
        var monday = new LocalDate(2026, 12, 14);
        var busy = new[]
        {
            new Interval(
                monday.At(new LocalTime(16, 45)).InUtc().ToInstant(),
                monday.At(new LocalTime(17, 0)).InUtc().ToInstant()
            ),
        };
        var candidate = new Interval(
            monday.At(new LocalTime(17, 0)).InUtc().ToInstant(),
            monday.At(new LocalTime(17, 30)).InUtc().ToInstant()
        );

        var settings = CreateSettings("UTC", bufferBefore: 15, bufferAfter: 15);
        var results = _engine.EvaluateCandidateSlots(
            [candidate],
            busy,
            settings,
            respectWorkingHours: true
        );

        Assert.Single(results);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[0].Status);
    }

    [Fact]
    public void EvaluateWholeDay_RespectWorkingHoursFalse_EvaluatesFull24HourLocalDay()
    {
        var saturday = new LocalDate(2026, 12, 19);
        var settings = CreateSettings("UTC", bufferBefore: 0, bufferAfter: 0);

        // Busy at 02:00-03:00 UTC on Saturday (outside default 09-17) -> must block whole-day when respectWorkingHours == false
        var earlyBusy = new[]
        {
            new Interval(
                saturday.At(new LocalTime(2, 0)).InUtc().ToInstant(),
                saturday.At(new LocalTime(3, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.BusyConflict,
            _engine.EvaluateWholeDay(saturday, earlyBusy, settings, respectWorkingHours: false)
        );

        // Busy at 22:00-23:00 UTC on Saturday -> must also block whole-day
        var lateBusy = new[]
        {
            new Interval(
                saturday.At(new LocalTime(22, 0)).InUtc().ToInstant(),
                saturday.At(new LocalTime(23, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.BusyConflict,
            _engine.EvaluateWholeDay(saturday, lateBusy, settings, respectWorkingHours: false)
        );

        // No busy intervals on disabled Saturday -> Available when respectWorkingHours == false
        Assert.Equal(
            SlotEvaluationStatus.Available,
            _engine.EvaluateWholeDay(saturday, [], settings, respectWorkingHours: false)
        );
    }

    [Fact]
    public void EvaluateCandidateSlots_WideDateSpan_DoesNotIterateInterveningDecades()
    {
        // Two candidates 100 years apart: should evaluate instantly using candidate-scoped dates only
        var d1 = new LocalDate(1975, 1, 6); // Monday
        var d2 = new LocalDate(2075, 1, 7); // Monday
        var candidates = new[]
        {
            new Interval(
                d1.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                d1.At(new LocalTime(10, 30)).InUtc().ToInstant()
            ),
            new Interval(
                d2.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                d2.At(new LocalTime(10, 30)).InUtc().ToInstant()
            ),
        };

        var settings = CreateSettings("UTC", bufferBefore: 0, bufferAfter: 0);
        var results = _engine.EvaluateCandidateSlots(
            candidates,
            [],
            settings,
            respectWorkingHours: true
        );

        Assert.Equal(2, results.Count);
        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[1].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_HandlesDstSpringForwardAndFallBackTransitions()
    {
        // Europe/Amsterdam 2026:
        // Spring forward: Sunday 2026-03-29 (02:00 CET -> 03:00 CEST)
        // Fall back: Sunday 2026-10-25 (03:00 CEST -> 02:00 CET)
        var settings = CreateSettings("Europe/Amsterdam", bufferBefore: 0, bufferAfter: 0);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Sunday,
                Enabled = true,
                StartTime = "01:00",
                EndTime = "05:00",
            },
        ];

        var springSunday = new LocalDate(2026, 3, 29);
        var fallSunday = new LocalDate(2026, 10, 25);

        var candidates = new[]
        {
            // 01:30 UTC on spring Sunday = 03:30 CEST (inside 01:00-05:00 local)
            new Interval(
                springSunday.At(new LocalTime(1, 30)).InUtc().ToInstant(),
                springSunday.At(new LocalTime(2, 0)).InUtc().ToInstant()
            ),
            // 01:30 UTC on fall Sunday = 02:30 CET (second 02:30, inside 01:00-05:00 local)
            new Interval(
                fallSunday.At(new LocalTime(1, 30)).InUtc().ToInstant(),
                fallSunday.At(new LocalTime(2, 0)).InUtc().ToInstant()
            ),
        };

        var results = _engine.EvaluateCandidateSlots(
            candidates,
            [],
            settings,
            respectWorkingHours: true
        );
        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[1].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_IgnoresUnboundedBusyIntervals()
    {
        var monday = new LocalDate(2026, 12, 14);
        var candidate = new Interval(
            monday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
            monday.At(new LocalTime(10, 30)).InUtc().ToInstant()
        );
        var unboundedBusy = new Interval(null, null);

        var settings = CreateSettings("UTC", bufferBefore: 0, bufferAfter: 0);
        var results = _engine.EvaluateCandidateSlots(
            [candidate],
            [unboundedBusy],
            settings,
            respectWorkingHours: true
        );
        Assert.Equal(SlotEvaluationStatus.Available, results[0].Status);
    }

    [Fact]
    public void EvaluateCandidateSlots_ThreeStateWorkingHours_AppliesStrictPrecedence()
    {
        var monday = new LocalDate(2026, 12, 14);
        var settings = CreateSettings("UTC", bufferBefore: 15, bufferAfter: 15);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "08:00",
                EndTime = "09:00",
                Availability = WorkingWindowAvailability.Maybe,
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "09:00",
                EndTime = "12:00",
                Availability = WorkingWindowAvailability.Available,
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "12:00",
                EndTime = "13:00",
                Availability = WorkingWindowAvailability.Maybe,
            },
        ];

        // Busy event at 08:30-09:00 -> buffer before covers 08:15-08:30 (inside Maybe), buffer after covers 09:00-09:15 (inside Yes)
        var busy = new[]
        {
            new Interval(
                monday.At(new LocalTime(8, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(9, 0)).InUtc().ToInstant()
            ),
        };

        var candidates = new[]
        {
            // 07:30-08:00: outside working hours
            new Interval(
                monday.At(new LocalTime(7, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(8, 0)).InUtc().ToInstant()
            ),
            // 08:00-08:15: clean Maybe working window
            new Interval(
                monday.At(new LocalTime(8, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(8, 15)).InUtc().ToInstant()
            ),
            // 08:15-08:30: Maybe working window + buffer overlap -> BufferConflict (not WorkingHoursMaybe)
            new Interval(
                monday.At(new LocalTime(8, 15)).InUtc().ToInstant(),
                monday.At(new LocalTime(8, 30)).InUtc().ToInstant()
            ),
            // 08:30-09:00: BusyConflict
            new Interval(
                monday.At(new LocalTime(8, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(9, 0)).InUtc().ToInstant()
            ),
            // 09:30-10:00: clean Available
            new Interval(
                monday.At(new LocalTime(9, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(10, 0)).InUtc().ToInstant()
            ),
            // 11:30-12:30: spans Yes + Maybe -> WorkingHoursMaybe
            new Interval(
                monday.At(new LocalTime(11, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(12, 30)).InUtc().ToInstant()
            ),
            // 12:30-13:30: spans Maybe + No -> OutsideWorkingHours
            new Interval(
                monday.At(new LocalTime(12, 30)).InUtc().ToInstant(),
                monday.At(new LocalTime(13, 30)).InUtc().ToInstant()
            ),
        };

        var results = _engine.EvaluateCandidateSlots(
            candidates,
            busy,
            settings,
            respectWorkingHours: true
        );
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[0].Status);
        Assert.Equal(SlotEvaluationStatus.WorkingHoursMaybe, results[1].Status);
        Assert.Equal(SlotEvaluationStatus.BufferConflict, results[2].Status);
        Assert.Equal(SlotEvaluationStatus.BusyConflict, results[3].Status);
        Assert.Equal(SlotEvaluationStatus.Available, results[4].Status);
        Assert.Equal(SlotEvaluationStatus.WorkingHoursMaybe, results[5].Status);
        Assert.Equal(SlotEvaluationStatus.OutsideWorkingHours, results[6].Status);
    }

    [Fact]
    public void EvaluateWholeDay_HonorsThreeStateWindows()
    {
        var monday = new LocalDate(2026, 12, 14);
        var tuesday = new LocalDate(2026, 12, 15);
        var settings = CreateSettings("UTC", bufferBefore: 15, bufferAfter: 15);
        settings.WeeklyWindows =
        [
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "09:00",
                EndTime = "12:00",
                Availability = WorkingWindowAvailability.Available,
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Monday,
                Enabled = true,
                StartTime = "14:00",
                EndTime = "17:00",
                Availability = WorkingWindowAvailability.Maybe,
            },
            new DailyWorkingWindow
            {
                DayOfWeek = IsoDayOfWeek.Tuesday,
                Enabled = true,
                StartTime = "10:00",
                EndTime = "12:00",
                Availability = WorkingWindowAvailability.Maybe,
            },
        ];

        // Monday: free -> Available
        Assert.Equal(
            SlotEvaluationStatus.Available,
            _engine.EvaluateWholeDay(monday, [], settings, respectWorkingHours: true)
        );

        // Monday: busy covers morning Yes window -> falls back to clear afternoon Maybe window
        var morningBusy = new[]
        {
            new Interval(
                monday.At(new LocalTime(10, 0)).InUtc().ToInstant(),
                monday.At(new LocalTime(11, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.WorkingHoursMaybe,
            _engine.EvaluateWholeDay(monday, morningBusy, settings, respectWorkingHours: true)
        );

        // Tuesday: only Maybe window -> WorkingHoursMaybe when free, BufferConflict when meeting touches buffer
        Assert.Equal(
            SlotEvaluationStatus.WorkingHoursMaybe,
            _engine.EvaluateWholeDay(tuesday, [], settings, respectWorkingHours: true)
        );
        var bufferTouching = new[]
        {
            new Interval(
                tuesday.At(new LocalTime(12, 5)).InUtc().ToInstant(),
                tuesday.At(new LocalTime(13, 0)).InUtc().ToInstant()
            ),
        };
        Assert.Equal(
            SlotEvaluationStatus.BufferConflict,
            _engine.EvaluateWholeDay(tuesday, bufferTouching, settings, respectWorkingHours: true)
        );
    }

    [Fact]
    public void ValidateWeeklyWindows_AllowsEmptyListAndRejectsInvalidAvailabilityEnum()
    {
        Assert.True(AvailabilityEngine.ValidateWeeklyWindows([], out var emptyErr));
        Assert.Null(emptyErr);

        Assert.False(
            AvailabilityEngine.ValidateWeeklyWindows(
                [
                    new DailyWorkingWindow
                    {
                        DayOfWeek = IsoDayOfWeek.Monday,
                        Enabled = true,
                        StartTime = "09:00",
                        EndTime = "17:00",
                        Availability = (WorkingWindowAvailability)99,
                    },
                ],
                out var enumErr
            )
        );
        Assert.Contains("availability", enumErr!, StringComparison.OrdinalIgnoreCase);
    }
}
