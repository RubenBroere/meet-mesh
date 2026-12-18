using System.Text.Json.Serialization;
using MeetMesh.Core.Entities;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public sealed record ApiErrorResponse(string Error);

public sealed record AuthUserDto(
    Guid Id,
    string Email,
    string DisplayName,
    bool IsAdmin);

public sealed record AuthStateDto(
    bool Authenticated,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    AuthUserDto? User = null);

public sealed record AntiforgeryTokenDto(
    string Token,
    string FormFieldName);

public sealed record LogoutResponse(bool SignedOut);

public sealed record RenewWatchesResponse(int Renewed);

public sealed record UpdatePollGroupResponse(
    PollGroupEndpoints.PollGroupDto Group,
    int ResyncedPolls);

public sealed record AssignPollsToGroupResponse(
    int Assigned,
    int ResyncedPolls);

public sealed record ReorderPollsResponse(
    int UpdatedPolls,
    int ResyncedPolls);

public sealed record TriggerPollSyncResponse(
    Guid PollId,
    string JobId,
    PollSyncStatus Status);

public sealed record UserSettingsDto(
    string TimeZoneId,
    int BufferBeforeMinutes,
    int BufferAfterMinutes,
    List<DailyWorkingWindow> WeeklyWindows,
    string? FailureWebhookUrl,
    Instant UpdatedAt);

public sealed record UpdateSettingsResponse(
    string TimeZoneId,
    int BufferBeforeMinutes,
    int BufferAfterMinutes,
    List<DailyWorkingWindow> WeeklyWindows,
    string? FailureWebhookUrl,
    Instant UpdatedAt,
    int ResyncedPolls);

public sealed record TestWebhookResponse(
    bool Success,
    string Message);

public sealed record TestWebhookErrorResponse(
    bool Success,
    string Error);

public sealed record GoogleWebhookResponse(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    bool? Acknowledged = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? State = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? Enqueued = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    bool? Ignored = null);
