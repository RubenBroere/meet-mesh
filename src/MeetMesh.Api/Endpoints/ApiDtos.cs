using System.Text.Json.Serialization;
using MeetMesh.Core.Entities;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public sealed record ApiErrorResponse(string Error);

public sealed record AuthUserDto(
    Guid Id,
    string Email,
    string DisplayName,
    bool IsAdmin,
    AccentTheme AccentTheme);

public sealed record AuthStateDto(
    bool Authenticated,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    AuthUserDto? User = null);

public sealed record LoginRequest(
    string Email,
    string Password);

public sealed record ValidateAuthTokenRequest(string Token);

public sealed record ValidateAuthTokenResponse(
    UserActionTokenPurpose Purpose,
    string Email,
    string? DisplayName,
    Instant ExpiresAt);

public sealed record AcceptInviteRequest(
    string Token,
    string DisplayName,
    string Password);

public sealed record CompletePasswordResetRequest(
    string Token,
    string NewPassword);

public sealed record PasswordResetCompleteResponse(bool Reset);

public sealed record UpdateAccountProfileRequest(string DisplayName);

public sealed record UpdateAccountThemeRequest(AccentTheme AccentTheme);

public sealed record ChangePasswordRequest(
    string CurrentPassword,
    string NewPassword);

public sealed record ChangePasswordResponse(bool Changed);

public sealed record DeleteAccountRequest(string CurrentPassword);

public sealed record DeleteAccountResponse(bool Deleted);

public sealed record LogoutResponse(bool SignedOut);

public sealed record AdminUserDto(
    Guid Id,
    string Email,
    string DisplayName,
    bool IsAdmin,
    bool IsActive,
    Instant CreatedAt,
    Instant? LastLoginAt);

public sealed record PendingInviteDto(
    Guid Id,
    string Email,
    string? DisplayName,
    bool IsAdmin,
    Instant CreatedAt,
    Instant ExpiresAt);

public sealed record AdminUsersOverviewDto(
    List<AdminUserDto> Users,
    List<PendingInviteDto> PendingInvites);

public sealed record CreateInviteRequest(
    string Email,
    string? DisplayName = null,
    bool IsAdmin = false);

public sealed record CreateInviteResponse(
    PendingInviteDto Invite,
    string InviteUrl);

public sealed record UpdateAdminUserRequest(
    bool? IsAdmin = null,
    bool? IsActive = null);

public sealed record CreatePasswordResetResponse(
    Instant ExpiresAt,
    string ResetUrl);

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
