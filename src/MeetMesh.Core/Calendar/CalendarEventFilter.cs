using System.Text.RegularExpressions;
using MeetMesh.Core.Entities;

namespace MeetMesh.Core.Calendar;

public sealed class CalendarEventFilter
{
    public const int MaxPatternLength = 500;
    private const int MaxEvaluatedInputLength = 10_000;
    public static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(200);
    private static readonly TimeSpan BacktrackingFallbackTimeout = TimeSpan.FromMilliseconds(50);

    public static readonly CalendarEventFilter None = new(
        null,
        null,
        CalendarEventFilterFields.SummaryOnly,
        false
    );

    private readonly Regex? _includeCompiled;
    private readonly Regex? _excludeCompiled;

    public string? IncludeRegex { get; }
    public string? ExcludeRegex { get; }
    public CalendarEventFilterFields Fields { get; }
    public bool IgnoreAllDayEvents { get; }

    public bool RequiresEventMetadata =>
        _includeCompiled is not null || _excludeCompiled is not null || IgnoreAllDayEvents;

    public CalendarEventFilter(
        string? includeRegex,
        string? excludeRegex,
        CalendarEventFilterFields fields = CalendarEventFilterFields.SummaryOnly,
        bool ignoreAllDayEvents = false
    )
    {
        IncludeRegex = NormalizePattern(includeRegex);
        ExcludeRegex = NormalizePattern(excludeRegex);
        Fields = fields;
        IgnoreAllDayEvents = ignoreAllDayEvents;

        _includeCompiled = CompileSafe(IncludeRegex);
        _excludeCompiled = CompileSafe(ExcludeRegex);
    }

    public static CalendarEventFilter FromCalendar(MonitoredCalendar calendar) =>
        new(
            calendar.IncludeEventRegex,
            calendar.ExcludeEventRegex,
            calendar.EventFilterFields,
            calendar.IgnoreAllDayEvents
        );

    public static CalendarEventFilter FromCalendar(SubscribedCalendar calendar) =>
        new(
            calendar.IncludeEventRegex,
            calendar.ExcludeEventRegex,
            calendar.EventFilterFields,
            calendar.IgnoreAllDayEvents
        );

    public static CalendarEventFilter FromRule(PollGroupCalendarRule rule) =>
        new(
            rule.IncludeEventRegex,
            rule.ExcludeEventRegex,
            rule.EventFilterFields,
            rule.IgnoreAllDayEvents
        );

    public static (
        bool IsValid,
        string? Error,
        string? NormalizedInclude,
        string? NormalizedExclude
    ) Validate(string? includeRegex, string? excludeRegex)
    {
        var normInclude = NormalizePattern(includeRegex);
        var normExclude = NormalizePattern(excludeRegex);

        if (normInclude is not null)
        {
            if (normInclude.Length > MaxPatternLength)
            {
                return (
                    false,
                    $"Include regex exceeds maximum length of {MaxPatternLength} characters.",
                    null,
                    null
                );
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
                return (
                    false,
                    $"Exclude regex exceeds maximum length of {MaxPatternLength} characters.",
                    null,
                    null
                );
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
        bool isAllDay
    ) =>
        EvaluateExclusionReason(summary, description, location, isAllDay)
        == CalendarEventExclusionReason.None;

    public CalendarEventExclusionReason EvaluateExclusionReason(
        string? summary,
        string? description,
        string? location,
        bool isAllDay
    )
    {
        if (IgnoreAllDayEvents && isAllDay)
        {
            return CalendarEventExclusionReason.AllDayIgnored;
        }

        // Fail closed (matchOnTimeout: true) for include regex so a timeout never silently drops a busy event
        if (
            _includeCompiled is not null
            && !MatchesAnyField(
                _includeCompiled,
                summary,
                description,
                location,
                matchOnTimeout: true
            )
        )
        {
            return CalendarEventExclusionReason.FilteredOutByRule;
        }

        // Fail closed (matchOnTimeout: false) for exclude regex so a timeout never silently excludes a busy event
        if (
            _excludeCompiled is not null
            && MatchesAnyField(
                _excludeCompiled,
                summary,
                description,
                location,
                matchOnTimeout: false
            )
        )
        {
            return CalendarEventExclusionReason.FilteredOutByRule;
        }

        return CalendarEventExclusionReason.None;
    }

    private bool MatchesAnyField(
        Regex regex,
        string? summary,
        string? description,
        string? location,
        bool matchOnTimeout
    )
    {
        if (SafeIsMatch(regex, summary, matchOnTimeout))
        {
            return true;
        }

        if (Fields == CalendarEventFilterFields.SummaryDescriptionLocation)
        {
            if (
                SafeIsMatch(regex, description, matchOnTimeout)
                || SafeIsMatch(regex, location, matchOnTimeout)
            )
            {
                return true;
            }
        }

        return false;
    }

    private static bool SafeIsMatch(Regex regex, string? input, bool matchOnTimeout)
    {
        if (string.IsNullOrEmpty(input))
        {
            return false;
        }

        var bounded =
            input.Length <= MaxEvaluatedInputLength ? input : input[..MaxEvaluatedInputLength];
        try
        {
            return regex.IsMatch(bounded);
        }
        catch (RegexMatchTimeoutException)
        {
            return matchOnTimeout;
        }
    }

    private static string? NormalizePattern(string? pattern) =>
        string.IsNullOrWhiteSpace(pattern) ? null : pattern.Trim();

    private static Regex? CompileSafe(string? pattern)
    {
        if (string.IsNullOrWhiteSpace(pattern) || pattern.Length > MaxPatternLength)
        {
            return null;
        }

        try
        {
            return CompilePattern(pattern);
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private static Regex CompilePattern(string pattern)
    {
        // Prefer the linear-time NonBacktracking engine to prevent ReDoS;
        // fall back to standard engine with a strict timeout only for unsupported constructs (e.g. lookarounds).
        try
        {
            return new Regex(
                pattern,
                RegexOptions.IgnoreCase
                    | RegexOptions.CultureInvariant
                    | RegexOptions.NonBacktracking,
                MatchTimeout
            );
        }
        catch (NotSupportedException)
        {
            return new Regex(
                pattern,
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
                BacktrackingFallbackTimeout
            );
        }
    }

    private static bool TryValidateSingle(string pattern, out string? error)
    {
        try
        {
            _ = CompilePattern(pattern);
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
