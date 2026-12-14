using System.Text.RegularExpressions;
using MeetMesh.Core.Entities;

namespace MeetMesh.Core.Calendar;

public sealed class CalendarEventFilter
{
    public const int MaxPatternLength = 500;
    public static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(100);

    public static readonly CalendarEventFilter None = new(null, null, CalendarEventFilterFields.SummaryOnly, false);

    private readonly Regex? _includeCompiled;
    private readonly Regex? _excludeCompiled;

    public string? IncludeRegex { get; }
    public string? ExcludeRegex { get; }
    public CalendarEventFilterFields Fields { get; }
    public bool IgnoreAllDayEvents { get; }

    public bool RequiresEventMetadata =>
        !string.IsNullOrWhiteSpace(IncludeRegex) ||
        !string.IsNullOrWhiteSpace(ExcludeRegex) ||
        IgnoreAllDayEvents;

    public CalendarEventFilter(
        string? includeRegex,
        string? excludeRegex,
        CalendarEventFilterFields fields = CalendarEventFilterFields.SummaryOnly,
        bool ignoreAllDayEvents = false)
    {
        IncludeRegex = NormalizePattern(includeRegex);
        ExcludeRegex = NormalizePattern(excludeRegex);
        Fields = fields;
        IgnoreAllDayEvents = ignoreAllDayEvents;

        _includeCompiled = CompileSafe(IncludeRegex);
        _excludeCompiled = CompileSafe(ExcludeRegex);
    }

    public static CalendarEventFilter FromCalendar(MonitoredCalendar calendar) =>
        new(calendar.IncludeEventRegex, calendar.ExcludeEventRegex, calendar.EventFilterFields, calendar.IgnoreAllDayEvents);

    public static CalendarEventFilter FromCalendar(SubscribedCalendar calendar) =>
        new(calendar.IncludeEventRegex, calendar.ExcludeEventRegex, calendar.EventFilterFields, calendar.IgnoreAllDayEvents);

    public static CalendarEventFilter FromRule(PollGroupCalendarRule rule) =>
        new(rule.IncludeEventRegex, rule.ExcludeEventRegex, rule.EventFilterFields, rule.IgnoreAllDayEvents);

    public static (bool IsValid, string? Error, string? NormalizedInclude, string? NormalizedExclude) Validate(
        string? includeRegex,
        string? excludeRegex)
    {
        var normInclude = NormalizePattern(includeRegex);
        var normExclude = NormalizePattern(excludeRegex);

        if (normInclude is not null)
        {
            if (normInclude.Length > MaxPatternLength)
            {
                return (false, $"Include regex exceeds maximum length of {MaxPatternLength} characters.", null, null);
            }

            if (!TryValidateSingle(normInclude, out var err))
            {
                return (false, $"Invalid include regex: {err}", null, null);
            }
        }

        if (normExclude is not null)
        {
            if (normExclude.Length > MaxPatternLength)
            {
                return (false, $"Exclude regex exceeds maximum length of {MaxPatternLength} characters.", null, null);
            }

            if (!TryValidateSingle(normExclude, out var err))
            {
                return (false, $"Invalid exclude regex: {err}", null, null);
            }
        }

        return (true, null, normInclude, normExclude);
    }

    public bool IsBusyMatch(
        string? summary,
        string? description,
        string? location,
        bool isAllDay)
    {
        if (IgnoreAllDayEvents && isAllDay)
        {
            return false;
        }

        if (_includeCompiled is not null && !MatchesAnyField(_includeCompiled, summary, description, location))
        {
            return false;
        }

        if (_excludeCompiled is not null && MatchesAnyField(_excludeCompiled, summary, description, location))
        {
            return false;
        }

        return true;
    }

    private bool MatchesAnyField(Regex regex, string? summary, string? description, string? location)
    {
        if (SafeIsMatch(regex, summary))
        {
            return true;
        }

        if (Fields == CalendarEventFilterFields.SummaryDescriptionLocation)
        {
            if (SafeIsMatch(regex, description) || SafeIsMatch(regex, location))
            {
                return true;
            }
        }

        return false;
    }

    private static bool SafeIsMatch(Regex regex, string? input)
    {
        if (string.IsNullOrEmpty(input))
        {
            return false;
        }

        try
        {
            return regex.IsMatch(input);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    private static string? NormalizePattern(string? pattern) =>
        string.IsNullOrWhiteSpace(pattern) ? null : pattern.Trim();

    private static Regex? CompileSafe(string? pattern)
    {
        if (string.IsNullOrWhiteSpace(pattern))
        {
            return null;
        }

        try
        {
            return new Regex(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, MatchTimeout);
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private static bool TryValidateSingle(string pattern, out string? error)
    {
        try
        {
            _ = new Regex(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, MatchTimeout);
            error = null;
            return true;
        }
        catch (ArgumentException ex)
        {
            error = ex.Message;
            return false;
        }
    }
}
