using System.Security.Claims;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.SyncWorker.Notifications;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class SettingsEndpoints
{
    private const int MaxWeeklyWindowsCount = 250;
    private const int MaxFailureWebhookUrlLength = 2048;

    public sealed record UpdateSettingsRequest(
        string TimeZoneId,
        int BufferBeforeMinutes,
        int BufferAfterMinutes,
        List<DailyWorkingWindow> WeeklyWindows,
        string? FailureWebhookUrl
    );

    public sealed record TestWebhookRequest(string? WebhookUrl = null);

    public static IEndpointRouteBuilder MapSettingsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/settings").RequireAuthorization().WithTags("Settings");

        group
            .MapGet(
                "",
                async (
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var settings = user.Settings ?? new UserSettings { UserId = user.Id };

                    return Results.Ok(
                        new UserSettingsDto(
                            settings.TimeZoneId,
                            settings.BufferBeforeMinutes,
                            settings.BufferAfterMinutes,
                            settings.WeeklyWindows,
                            settings.FailureWebhookUrl,
                            settings.UpdatedAt
                        )
                    );
                }
            )
            .WithName("getSettings")
            .WithSummary(
                "Gets the current user's timezone, working hours, buffers, and failure webhook settings."
            )
            .Produces<UserSettingsDto>(StatusCodes.Status200OK);

        group
            .MapPut(
                "",
                async (
                    UpdateSettingsRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarScheduleCache scheduleCache,
                    IFailureWebhookNotifier webhookNotifier,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (
                        string.IsNullOrWhiteSpace(request.TimeZoneId)
                        || request.TimeZoneId.Length > 100
                        || DateTimeZoneProviders.Tzdb.GetZoneOrNull(request.TimeZoneId) is null
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Invalid IANA timezone ID '{request.TimeZoneId}'."
                            )
                        );
                    }

                    if (
                        request.BufferBeforeMinutes is < 0 or > 180
                        || request.BufferAfterMinutes is < 0 or > 180
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Buffer minutes must be between 0 and 180.")
                        );
                    }

                    if (request.WeeklyWindows is { Count: > MaxWeeklyWindowsCount })
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"At most {MaxWeeklyWindowsCount} working-hours entries are allowed."
                            )
                        );
                    }

                    if (
                        !AvailabilityEngine.ValidateWeeklyWindows(
                            request.WeeklyWindows,
                            out var windowsError
                        )
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(windowsError ?? "Invalid weekly working windows.")
                        );
                    }

                    var webhookUrl = string.IsNullOrWhiteSpace(request.FailureWebhookUrl)
                        ? null
                        : request.FailureWebhookUrl.Trim();

                    if (webhookUrl is { Length: > MaxFailureWebhookUrlLength })
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Failure webhook URL must be {MaxFailureWebhookUrlLength} characters or fewer."
                            )
                        );
                    }

                    var (webhookValid, webhookError) =
                        await webhookNotifier.ValidateWebhookUrlAsync(webhookUrl, ct);
                    if (!webhookValid)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(webhookError ?? "Invalid failure webhook URL.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var settings = await db.UserSettings.FirstOrDefaultAsync(
                        s => s.UserId == user.Id,
                        ct
                    );
                    var now = clock.GetCurrentInstant();

                    var previousTimeZoneId = settings?.TimeZoneId;
                    if (settings is null)
                    {
                        settings = new UserSettings { UserId = user.Id };
                        db.UserSettings.Add(settings);
                    }

                    settings.TimeZoneId = request.TimeZoneId;
                    settings.BufferBeforeMinutes = request.BufferBeforeMinutes;
                    settings.BufferAfterMinutes = request.BufferAfterMinutes;
                    settings.WeeklyWindows = request.WeeklyWindows!;
                    settings.FailureWebhookUrl = webhookUrl;
                    settings.UpdatedAt = now;

                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        // Concurrent first-time insert race: detach and update the existing row
                        db.Entry(settings).State = EntityState.Detached;
                        settings = await db.UserSettings.FirstAsync(s => s.UserId == user.Id, ct);
                        settings.TimeZoneId = request.TimeZoneId;
                        settings.BufferBeforeMinutes = request.BufferBeforeMinutes;
                        settings.BufferAfterMinutes = request.BufferAfterMinutes;
                        settings.WeeklyWindows = request.WeeklyWindows!;
                        settings.FailureWebhookUrl = webhookUrl;
                        settings.UpdatedAt = now;
                        await db.SaveChangesAsync(ct);
                    }

                    if (
                        !string.Equals(
                            previousTimeZoneId,
                            settings.TimeZoneId,
                            StringComparison.Ordinal
                        )
                    )
                    {
                        await scheduleCache.InvalidateUserAsync(user.Id, ct);
                    }

                    var resyncedCount = await EndpointHelpers.EnqueueActivePollsAsync(
                        db,
                        backgroundJobs,
                        clock,
                        user.Id,
                        ct: ct
                    );

                    return Results.Ok(
                        new UpdateSettingsResponse(
                            settings.TimeZoneId,
                            settings.BufferBeforeMinutes,
                            settings.BufferAfterMinutes,
                            settings.WeeklyWindows,
                            settings.FailureWebhookUrl,
                            settings.UpdatedAt,
                            resyncedCount
                        )
                    );
                }
            )
            .WithName("updateSettings")
            .WithSummary(
                "Updates working hours, buffers, timezone, and failure webhook settings, and re-syncs active polls."
            )
            .Produces<UpdateSettingsResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        group
            .MapPost(
                "/webhook/test",
                async (
                    TestWebhookRequest? request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IFailureWebhookNotifier webhookNotifier,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var targetUrl = !string.IsNullOrWhiteSpace(request?.WebhookUrl)
                        ? request.WebhookUrl.Trim()
                        : user.Settings?.FailureWebhookUrl;

                    if (string.IsNullOrWhiteSpace(targetUrl))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "Provide or save a failure notification webhook URL first."
                            )
                        );
                    }

                    if (targetUrl.Length > MaxFailureWebhookUrlLength)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Webhook URL must be {MaxFailureWebhookUrlLength} characters or fewer."
                            )
                        );
                    }

                    var (success, message) = await webhookNotifier.SendTestNotificationAsync(
                        targetUrl,
                        user.Email,
                        ct
                    );
                    return success
                        ? Results.Ok(new TestWebhookResponse(true, message))
                        : Results.BadRequest(new TestWebhookErrorResponse(false, message));
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("testWebhook")
            .WithSummary("Sends a test failure alert payload to the provided or saved webhook URL.")
            .Produces<TestWebhookResponse>(StatusCodes.Status200OK)
            .Produces<TestWebhookErrorResponse>(StatusCodes.Status400BadRequest);

        return app;
    }
}
