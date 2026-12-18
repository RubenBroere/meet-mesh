using MeetMesh.Core.Entities;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public sealed record SubscribedCalendarDto(
    Guid Id,
    string Name,
    string FeedUrl,
    bool IsEnabled,
    string? IncludeEventRegex,
    string? ExcludeEventRegex,
    CalendarEventFilterFields EventFilterFields,
    bool IgnoreAllDayEvents,
    Instant? LastSyncedAt,
    int LastEventCount,
    string? LastError,
    Instant CreatedAt);

public sealed record CalendarConnectionSummary(
    bool IsConnected,
    string? GoogleEmail,
    Instant? ConnectedAt,
    IReadOnlyList<MonitoredCalendarDto> Calendars,
    IReadOnlyList<SubscribedCalendarDto> Subscriptions);

public sealed record MonitoredCalendarDto(
    Guid Id,
    string GoogleCalendarId,
    string Summary,
    bool IsPrimary,
    bool IsEnabled,
    string? IncludeEventRegex,
    string? ExcludeEventRegex,
    CalendarEventFilterFields EventFilterFields,
    bool IgnoreAllDayEvents,
    bool HasActiveWebhook,
    Instant? WebhookExpiresAt);

public sealed record CalendarEventSnapshot(
    string EventId,
    string? Summary,
    string? Description,
    string? Location,
    Instant Start,
    Instant End,
    bool IsAllDay,
    ScheduleEventSource Source,
    string CalendarKey,
    string CalendarName);

public sealed record CalendarEventsFetchResult(
    IReadOnlyList<CalendarEventSnapshot> Events,
    IReadOnlyList<string> Warnings);

public readonly record struct CalendarBucketFetchKey(string CalendarKey, Interval Bucket);

public sealed record CalendarBucketEventsResult(
    IReadOnlyList<CalendarEventSnapshot> Events,
    string? Warning);

public sealed record GoogleCalendarBucketRequest(
    MonitoredCalendar Calendar,
    Interval Bucket);

public sealed record SubscribedCalendarBucketRequest(
    SubscribedCalendar Subscription,
    Interval Bucket);

public interface ICalendarProvider
{
    Uri BuildAuthorizationUrl(string state, Uri redirectUri);

    Task<UserConnection> CompleteAuthorizationAsync(
        Guid userId,
        string code,
        Uri redirectUri,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default);

    Task<IReadOnlyList<MonitoredCalendar>> RefreshCalendarListAsync(
        Guid userId,
        CancellationToken ct = default);

    Task<IReadOnlyList<MonitoredCalendar>> UpdateCalendarSelectionAsync(
        Guid userId,
        IReadOnlyCollection<string> enabledCalendarIds,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default);

    Task SyncWatchChannelsAsync(
        Guid userId,
        Uri? webhookCallbackUrl,
        CancellationToken ct = default);

    Task<int> RenewExpiringWatchesAsync(
        Guid? userId,
        Uri? webhookCallbackUrl,
        Duration renewBeforeExpiry,
        CancellationToken ct = default);

    Task DisconnectAsync(Guid userId, CancellationToken ct = default);

    Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        CancellationToken ct = default);

    Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
        Guid userId,
        Interval window,
        string fallbackTimeZoneId,
        IReadOnlyList<GoogleCalendarQuery>? calendarQueries,
        CancellationToken ct = default);

    Task<IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>> GetCalendarEventsAsync(
        Guid userId,
        string fallbackTimeZoneId,
        IReadOnlyList<GoogleCalendarBucketRequest> requests,
        CancellationToken ct = default);
}
