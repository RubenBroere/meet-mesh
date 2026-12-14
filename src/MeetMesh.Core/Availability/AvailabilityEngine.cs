using MeetMesh.Core.Entities;
using NodaTime;
using NodaTime.Text;

namespace MeetMesh.Core.Availability;

public sealed record CandidateSlotEvaluation(
    Interval Slot,
    SlotEvaluationStatus Status);

public interface IAvailabilityEngine
{
    IReadOnlyList<CandidateSlotEvaluation> EvaluateCandidateSlots(
        IReadOnlyList<Interval> candidates,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        bool respectWorkingHours);

    SlotEvaluationStatus EvaluateWholeDay(
        LocalDate localDate,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        bool respectWorkingHours);

    IReadOnlyList<Interval> GetWorkingIntervalsForLocalDate(
        LocalDate localDate,
        DateTimeZone timeZone,
        IEnumerable<DailyWorkingWindow> windows);

    IReadOnlyList<Interval> MergeIntervals(IEnumerable<Interval> intervals);

    IReadOnlyList<Instant> ComputeBookableStartTimes(
        Interval searchRange,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        Duration meetingDuration,
        Duration? stepInterval = null,
        int? bufferBeforeOverride = null,
        int? bufferAfterOverride = null);
}

public sealed class AvailabilityEngine : IAvailabilityEngine
{
    private static readonly LocalTimePattern TimePattern = LocalTimePattern.CreateWithInvariantCulture("HH:mm");

    internal readonly record struct ParsedWorkingWindow(
        LocalTime Start,
        LocalTime End,
        bool CrossesMidnight);

    public static bool TryParseWindow(
        DailyWorkingWindow window,
        out LocalTime start,
        out LocalTime end,
        out bool crossesMidnight)
    {
        start = default;
        end = default;
        crossesMidnight = false;

        if (string.IsNullOrWhiteSpace(window.StartTime) || string.IsNullOrWhiteSpace(window.EndTime))
        {
            return false;
        }

        var startRaw = window.StartTime.Trim();
        var endRaw = window.EndTime.Trim();

        var startResult = TimePattern.Parse(startRaw);
        if (!startResult.Success)
        {
            return false;
        }

        start = startResult.Value;

        if (string.Equals(endRaw, "24:00", StringComparison.Ordinal))
        {
            end = LocalTime.Midnight;
            crossesMidnight = true;
            return true;
        }

        var endResult = TimePattern.Parse(endRaw);
        if (!endResult.Success)
        {
            return false;
        }

        end = endResult.Value;
        if (end == start)
        {
            return false;
        }

        crossesMidnight = end < start;
        return true;
    }

    public static bool ValidateWeeklyWindows(
        IReadOnlyList<DailyWorkingWindow>? windows,
        out string? error)
    {
        if (windows is null || windows.Count == 0)
        {
            error = "At least one weekly working-hours entry is required.";
            return false;
        }

        foreach (var win in windows)
        {
            if (!Enum.IsDefined(win.DayOfWeek) || win.DayOfWeek == IsoDayOfWeek.None)
            {
                error = $"Invalid day of week '{win.DayOfWeek}'.";
                return false;
            }

            if (!TryParseWindow(win, out _, out _, out _))
            {
                error = $"Invalid working-hours range for {win.DayOfWeek} ({win.StartTime} - {win.EndTime}). Start and end must be valid HH:mm values and cannot be equal.";
                return false;
            }
        }

        error = null;
        return true;
    }

    public IReadOnlyList<CandidateSlotEvaluation> EvaluateCandidateSlots(
        IReadOnlyList<Interval> candidates,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        bool respectWorkingHours)
    {
        if (candidates.Count == 0)
        {
            return [];
        }

        var mergedRawBusy = MergeIntervals(busyIntervals);
        var bufferBefore = Duration.FromMinutes(Math.Max(0, settings.BufferBeforeMinutes));
        var bufferAfter = Duration.FromMinutes(Math.Max(0, settings.BufferAfterMinutes));

        var expandedBusy = MergeIntervals(
            mergedRawBusy.Select(b => new Interval(b.Start - bufferBefore, b.End + bufferAfter)));

        IReadOnlyList<Interval>? mergedWorkingIntervals = null;
        if (respectWorkingHours)
        {
            var timeZone = ResolveTimeZone(settings.TimeZoneId);
            var windowsByDay = BuildWindowLookup(settings.WeeklyWindows);

            var minStart = candidates.Min(c => c.Start);
            var maxEnd = candidates.Max(c => c.End);
            var workingSearchRange = new Interval(
                minStart - Duration.FromDays(1),
                maxEnd + Duration.FromDays(1));

            mergedWorkingIntervals = BuildWorkingIntervalsInRange(workingSearchRange, timeZone, windowsByDay);
        }

        var results = new List<CandidateSlotEvaluation>(candidates.Count);
        foreach (var candidate in candidates)
        {
            if (candidate.Duration <= Duration.Zero)
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BusyConflict));
                continue;
            }

            if (OverlapsAny(candidate, mergedRawBusy))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BusyConflict));
                continue;
            }

            if (OverlapsAny(candidate, expandedBusy))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BufferConflict));
                continue;
            }

            if (respectWorkingHours && !IsContainedInAny(candidate, mergedWorkingIntervals!))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.OutsideWorkingHours));
                continue;
            }

            results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.Available));
        }

        return results;
    }

    public SlotEvaluationStatus EvaluateWholeDay(
        LocalDate localDate,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        bool respectWorkingHours)
    {
        var timeZone = ResolveTimeZone(settings.TimeZoneId);

        IReadOnlyList<Interval> dayWindows;
        if (respectWorkingHours)
        {
            dayWindows = GetWorkingIntervalsForLocalDate(localDate, timeZone, settings.WeeklyWindows);
            if (dayWindows.Count == 0)
            {
                return SlotEvaluationStatus.OutsideWorkingHours;
            }
        }
        else
        {
            var defaultStart = timeZone.AtLeniently(localDate + new LocalTime(9, 0)).ToInstant();
            var defaultEnd = timeZone.AtLeniently(localDate + new LocalTime(17, 0)).ToInstant();
            dayWindows = defaultEnd > defaultStart ? [new Interval(defaultStart, defaultEnd)] : [];
            if (dayWindows.Count == 0)
            {
                return SlotEvaluationStatus.BusyConflict;
            }
        }

        var mergedRawBusy = MergeIntervals(busyIntervals);
        var bufferBefore = Duration.FromMinutes(Math.Max(0, settings.BufferBeforeMinutes));
        var bufferAfter = Duration.FromMinutes(Math.Max(0, settings.BufferAfterMinutes));
        var expandedBusy = MergeIntervals(
            mergedRawBusy.Select(b => new Interval(b.Start - bufferBefore, b.End + bufferAfter)));

        var best = SlotEvaluationStatus.BusyConflict;
        foreach (var window in dayWindows)
        {
            if (window.Duration <= Duration.Zero)
            {
                continue;
            }

            if (!OverlapsAny(window, mergedRawBusy))
            {
                if (!OverlapsAny(window, expandedBusy))
                {
                    return SlotEvaluationStatus.Available;
                }

                best = SlotEvaluationStatus.BufferConflict;
            }
        }

        return best;
    }

    public IReadOnlyList<Interval> GetWorkingIntervalsForLocalDate(
        LocalDate localDate,
        DateTimeZone timeZone,
        IEnumerable<DailyWorkingWindow> windows)
    {
        var windowsByDay = BuildWindowLookup(windows);
        if (!windowsByDay.TryGetValue(localDate.DayOfWeek, out var parsedWindows) || parsedWindows.Count == 0)
        {
            return [];
        }

        var intervals = new List<Interval>(parsedWindows.Count);
        foreach (var win in parsedWindows)
        {
            var start = timeZone.AtLeniently(localDate + win.Start).ToInstant();
            var endDate = win.CrossesMidnight ? localDate.PlusDays(1) : localDate;
            var end = timeZone.AtLeniently(endDate + win.End).ToInstant();

            if (end > start)
            {
                intervals.Add(new Interval(start, end));
            }
        }

        return MergeIntervals(intervals);
    }

    public IReadOnlyList<Interval> MergeIntervals(IEnumerable<Interval> intervals)
    {
        var sorted = intervals
            .Where(i => i.HasStart && i.HasEnd && i.End > i.Start)
            .OrderBy(i => i.Start)
            .ThenBy(i => i.End)
            .ToList();

        if (sorted.Count == 0)
        {
            return [];
        }

        var merged = new List<Interval>(sorted.Count) { sorted[0] };
        for (var i = 1; i < sorted.Count; i++)
        {
            var current = sorted[i];
            var last = merged[^1];

            if (current.Start <= last.End)
            {
                var newEnd = current.End > last.End ? current.End : last.End;
                merged[^1] = new Interval(last.Start, newEnd);
            }
            else
            {
                merged.Add(current);
            }
        }

        return merged;
    }

    public IReadOnlyList<Instant> ComputeBookableStartTimes(
        Interval searchRange,
        IReadOnlyList<Interval> busyIntervals,
        UserSettings settings,
        Duration meetingDuration,
        Duration? stepInterval = null,
        int? bufferBeforeOverride = null,
        int? bufferAfterOverride = null)
    {
        if (meetingDuration <= Duration.Zero || searchRange.Duration < meetingDuration)
        {
            return [];
        }

        var step = stepInterval ?? Duration.FromMinutes(15);
        if (step <= Duration.Zero)
        {
            step = meetingDuration;
        }

        var timeZone = ResolveTimeZone(settings.TimeZoneId);
        var windowsByDay = BuildWindowLookup(settings.WeeklyWindows);

        var bufferBefore = Duration.FromMinutes(Math.Max(0, bufferBeforeOverride ?? settings.BufferBeforeMinutes));
        var bufferAfter = Duration.FromMinutes(Math.Max(0, bufferAfterOverride ?? settings.BufferAfterMinutes));

        var expandedBusy = MergeIntervals(
            MergeIntervals(busyIntervals).Select(b => new Interval(b.Start - bufferBefore, b.End + bufferAfter)));

        var workingIntervals = BuildWorkingIntervalsInRange(searchRange, timeZone, windowsByDay);
        var openIntervals = SubtractIntervals(workingIntervals, expandedBusy);

        var starts = new List<Instant>();
        foreach (var open in openIntervals)
        {
            var cursor = open.Start;
            while (cursor + meetingDuration <= open.End)
            {
                starts.Add(cursor);
                cursor += step;
            }
        }

        return starts;
    }

    private static DateTimeZone ResolveTimeZone(string timeZoneId)
    {
        return DateTimeZoneProviders.Tzdb.GetZoneOrNull(timeZoneId) ?? DateTimeZone.Utc;
    }

    private static Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>> BuildWindowLookup(
        IEnumerable<DailyWorkingWindow> windows)
    {
        var lookup = new Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>>();
        foreach (var w in windows)
        {
            if (!w.Enabled)
            {
                continue;
            }

            if (TryParseWindow(w, out var start, out var end, out var crossesMidnight))
            {
                if (!lookup.TryGetValue(w.DayOfWeek, out var dayList))
                {
                    dayList = [];
                    lookup[w.DayOfWeek] = dayList;
                }

                dayList.Add(new ParsedWorkingWindow(start, end, crossesMidnight));
            }
        }

        return lookup;
    }

    private static bool OverlapsAny(Interval candidate, IReadOnlyList<Interval> sortedDisjointBusy)
    {
        foreach (var busy in sortedDisjointBusy)
        {
            if (busy.Start >= candidate.End)
            {
                break;
            }

            if (candidate.Start < busy.End && busy.Start < candidate.End)
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsContainedInAny(Interval candidate, IReadOnlyList<Interval> sortedMergedWindows)
    {
        foreach (var win in sortedMergedWindows)
        {
            if (win.Start > candidate.Start)
            {
                break;
            }

            if (win.Start <= candidate.Start && candidate.End <= win.End)
            {
                return true;
            }
        }

        return false;
    }

    private IReadOnlyList<Interval> BuildWorkingIntervalsInRange(
        Interval searchRange,
        DateTimeZone timeZone,
        Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>> windowsByDay)
    {
        // Include startDate - 1 so overnight windows that began the previous evening cover early-morning slots
        var startDate = searchRange.Start.InZone(timeZone).Date.PlusDays(-1);
        var endDate = searchRange.End.InZone(timeZone).Date;
        var rawIntervals = new List<Interval>();

        for (var date = startDate; date <= endDate; date = date.PlusDays(1))
        {
            if (!windowsByDay.TryGetValue(date.DayOfWeek, out var windows))
            {
                continue;
            }

            foreach (var window in windows)
            {
                var winStart = timeZone.AtLeniently(date + window.Start).ToInstant();
                var winEndDate = window.CrossesMidnight ? date.PlusDays(1) : date;
                var winEnd = timeZone.AtLeniently(winEndDate + window.End).ToInstant();

                if (winEnd <= winStart)
                {
                    continue;
                }

                var clampedStart = winStart < searchRange.Start ? searchRange.Start : winStart;
                var clampedEnd = winEnd > searchRange.End ? searchRange.End : winEnd;

                if (clampedEnd > clampedStart)
                {
                    rawIntervals.Add(new Interval(clampedStart, clampedEnd));
                }
            }
        }

        return MergeIntervals(rawIntervals);
    }

    private static IReadOnlyList<Interval> SubtractIntervals(
        IReadOnlyList<Interval> openRanges,
        IReadOnlyList<Interval> sortedBusy)
    {
        var result = new List<Interval>();

        foreach (var open in openRanges)
        {
            var cursor = open.Start;
            foreach (var busy in sortedBusy)
            {
                if (busy.End <= cursor)
                {
                    continue;
                }

                if (busy.Start >= open.End)
                {
                    break;
                }

                if (busy.Start > cursor)
                {
                    result.Add(new Interval(cursor, busy.Start));
                }

                cursor = busy.End > cursor ? busy.End : cursor;
                if (cursor >= open.End)
                {
                    break;
                }
            }

            if (cursor < open.End)
            {
                result.Add(new Interval(cursor, open.End));
            }
        }

        return result;
    }
}
