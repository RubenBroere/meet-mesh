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
    private const int MaxBookableSearchDays = 366;
    private static readonly LocalTimePattern TimePattern = LocalTimePattern.CreateWithInvariantCulture("HH:mm");

    internal readonly record struct ParsedWorkingWindow(
        LocalTime Start,
        LocalTime End,
        bool CrossesMidnight);

    public static bool TryParseWindow(
        DailyWorkingWindow? window,
        out LocalTime start,
        out LocalTime end,
        out bool crossesMidnight)
    {
        start = default;
        end = default;
        crossesMidnight = false;

        if (window is null || string.IsNullOrWhiteSpace(window.StartTime) || string.IsNullOrWhiteSpace(window.EndTime))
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
            if (win is null)
            {
                error = "Working-hours entry cannot be null.";
                return false;
            }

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
            mergedWorkingIntervals = BuildWorkingIntervalsForCandidates(candidates, timeZone, windowsByDay);
        }

        var results = new List<CandidateSlotEvaluation>(candidates.Count);
        foreach (var candidate in candidates)
        {
            if (!candidate.HasStart || !candidate.HasEnd || candidate.Duration <= Duration.Zero)
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BusyConflict));
                continue;
            }

            if (OverlapsAny(candidate, mergedRawBusy))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BusyConflict));
                continue;
            }

            // Working hours must be checked before buffer overlap so after-hours slots
            // touching an in-hours meeting buffer are never promoted to "Maybe".
            if (respectWorkingHours && !IsContainedInAny(candidate, mergedWorkingIntervals!))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.OutsideWorkingHours));
                continue;
            }

            if (OverlapsAny(candidate, expandedBusy))
            {
                results.Add(new CandidateSlotEvaluation(candidate, SlotEvaluationStatus.BufferConflict));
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
            // When working hours are disabled, evaluate the full 24-hour local day
            var dayStart = timeZone.AtStartOfDay(localDate).ToInstant();
            var dayEnd = timeZone.AtStartOfDay(localDate.PlusDays(1)).ToInstant();
            dayWindows = dayEnd > dayStart ? [new Interval(dayStart, dayEnd)] : [];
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
        if (!searchRange.HasStart || !searchRange.HasEnd ||
            meetingDuration <= Duration.Zero ||
            searchRange.Duration < meetingDuration)
        {
            return [];
        }

        if (searchRange.Duration > Duration.FromDays(MaxBookableSearchDays))
        {
            throw new ArgumentOutOfRangeException(
                nameof(searchRange),
                $"Search range cannot exceed {MaxBookableSearchDays} days.");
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
            busyIntervals
                .Where(b => b.HasStart && b.HasEnd && b.End > b.Start)
                .Select(b => new Interval(b.Start - bufferBefore, b.End + bufferAfter)));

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

    private static DateTimeZone ResolveTimeZone(string? timeZoneId)
    {
        if (string.IsNullOrWhiteSpace(timeZoneId))
        {
            return DateTimeZone.Utc;
        }

        return DateTimeZoneProviders.Tzdb.GetZoneOrNull(timeZoneId) ?? DateTimeZone.Utc;
    }

    private static Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>> BuildWindowLookup(
        IEnumerable<DailyWorkingWindow>? windows)
    {
        var lookup = new Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>>();
        if (windows is null)
        {
            return lookup;
        }

        foreach (var w in windows)
        {
            if (w is null || !w.Enabled)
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

    private IReadOnlyList<Interval> BuildWorkingIntervalsForCandidates(
        IReadOnlyList<Interval> candidates,
        DateTimeZone timeZone,
        Dictionary<IsoDayOfWeek, List<ParsedWorkingWindow>> windowsByDay)
    {
        if (windowsByDay.Count == 0)
        {
            return [];
        }

        // Collect only the distinct local dates touched by candidates (plus previous day for overnight windows)
        // to avoid iterating decades when untrusted polls contain sparse distant dates.
        var dates = new HashSet<LocalDate>();
        foreach (var candidate in candidates)
        {
            if (!candidate.HasStart || !candidate.HasEnd || candidate.End <= candidate.Start)
            {
                continue;
            }

            var startDate = candidate.Start.InZone(timeZone).Date;
            var endDate = candidate.End.InZone(timeZone).Date;

            if (startDate > LocalDate.MinIsoValue)
            {
                dates.Add(startDate.PlusDays(-1));
            }

            // Cap per-candidate day expansion to avoid pathological multi-year single candidates
            var spanDays = Period.DaysBetween(startDate, endDate);
            var boundedEnd = spanDays > MaxBookableSearchDays ? startDate.PlusDays(MaxBookableSearchDays) : endDate;
            for (var d = startDate; d <= boundedEnd; d = d.PlusDays(1))
            {
                dates.Add(d);
            }
        }

        var rawIntervals = new List<Interval>(dates.Count);
        foreach (var date in dates)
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

                if (winEnd > winStart)
                {
                    rawIntervals.Add(new Interval(winStart, winEnd));
                }
            }
        }

        return MergeIntervals(rawIntervals);
    }

    private static bool OverlapsAny(Interval candidate, IReadOnlyList<Interval> sortedDisjointBusy)
    {
        // Binary search for first interval with End > candidate.Start
        int lo = 0, hi = sortedDisjointBusy.Count - 1;
        while (lo <= hi)
        {
            var mid = lo + ((hi - lo) / 2);
            var busy = sortedDisjointBusy[mid];
            if (busy.End <= candidate.Start)
            {
                lo = mid + 1;
            }
            else if (busy.Start >= candidate.End)
            {
                hi = mid - 1;
            }
            else
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsContainedInAny(Interval candidate, IReadOnlyList<Interval> sortedMergedWindows)
    {
        int lo = 0, hi = sortedMergedWindows.Count - 1;
        while (lo <= hi)
        {
            var mid = lo + ((hi - lo) / 2);
            var win = sortedMergedWindows[mid];
            if (win.End < candidate.End)
            {
                lo = mid + 1;
            }
            else if (win.Start > candidate.Start)
            {
                hi = mid - 1;
            }
            else
            {
                return win.Start <= candidate.Start && candidate.End <= win.End;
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
        var startDate = searchRange.Start.InZone(timeZone).Date;
        if (startDate > LocalDate.MinIsoValue)
        {
            startDate = startDate.PlusDays(-1);
        }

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
