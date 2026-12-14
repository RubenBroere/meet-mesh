using System.Security.Claims;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.SyncWorker.Jobs;
using MeetMesh.SyncWorker.Notifications;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class SettingsEndpoints
{
    public sealed record UpdateSettingsRequest(
        string TimeZoneId,
        int BufferBeforeMinutes,
        int BufferAfterMinutes,
        List<DailyWorkingWindow> WeeklyWindows,
        string? FailureWebhookUrl);

    public sealed record TestWebhookRequest(string? WebhookUrl);

    public static IEndpointRouteBuilder MapSettingsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/settings").RequireAuthorization();

        group.MapGet("", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var settings = user.Settings ?? new UserSettings { UserId = user.Id };

            return Results.Ok(new
            {
                timeZoneId = settings.TimeZoneId,
                bufferBeforeMinutes = settings.BufferBeforeMinutes,
                bufferAfterMinutes = settings.BufferAfterMinutes,
                weeklyWindows = settings.WeeklyWindows,
                failureWebhookUrl = settings.FailureWebhookUrl,
                updatedAt = settings.UpdatedAt
            });
        });

        group.MapPut("", async (
            UpdateSettingsRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IFailureWebhookNotifier webhookNotifier,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            if (DateTimeZoneProviders.Tzdb.GetZoneOrNull(request.TimeZoneId) is null)
            {
                return Results.BadRequest(new { error = $"Invalid IANA timezone ID '{request.TimeZoneId}'." });
            }

            if (request.BufferBeforeMinutes is < 0 or > 180 || request.BufferAfterMinutes is < 0 or > 180)
            {
                return Results.BadRequest(new { error = "Buffer minutes must be between 0 and 180." });
            }

            if (!AvailabilityEngine.ValidateWeeklyWindows(request.WeeklyWindows, out var windowsError))
            {
                return Results.BadRequest(new { error = windowsError });
            }

            var webhookUrl = string.IsNullOrWhiteSpace(request.FailureWebhookUrl)
                ? null
                : request.FailureWebhookUrl.Trim();

            var (webhookValid, webhookError) = await webhookNotifier.ValidateWebhookUrlAsync(webhookUrl, ct);
            if (!webhookValid)
            {
                return Results.BadRequest(new { error = webhookError });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var settings = await db.UserSettings.FirstOrDefaultAsync(s => s.UserId == user.Id, ct);
            var now = clock.GetCurrentInstant();

            if (settings is null)
            {
                settings = new UserSettings { UserId = user.Id };
                db.UserSettings.Add(settings);
            }

            settings.TimeZoneId = request.TimeZoneId;
            settings.BufferBeforeMinutes = request.BufferBeforeMinutes;
            settings.BufferAfterMinutes = request.BufferAfterMinutes;
            settings.WeeklyWindows = request.WeeklyWindows;
            settings.FailureWebhookUrl = webhookUrl;
            settings.UpdatedAt = now;

            await db.SaveChangesAsync(ct);

            // Re-sync active polls with updated working hours/buffers
            var activePollIds = await db.SyncedPolls
                .AsNoTracking()
                .Where(p => p.UserId == user.Id && p.IsEnabled && p.SyncStatus != PollSyncStatus.Archived)
                .Select(p => p.Id)
                .ToListAsync(ct);

            foreach (var pollId in activePollIds)
            {
                backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(pollId, CancellationToken.None));
            }

            return Results.Ok(new
            {
                timeZoneId = settings.TimeZoneId,
                bufferBeforeMinutes = settings.BufferBeforeMinutes,
                bufferAfterMinutes = settings.BufferAfterMinutes,
                weeklyWindows = settings.WeeklyWindows,
                failureWebhookUrl = settings.FailureWebhookUrl,
                updatedAt = settings.UpdatedAt,
                resyncedPolls = activePollIds.Count
            });
        });

        group.MapPost("/webhook/test", async (
            TestWebhookRequest? request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IFailureWebhookNotifier webhookNotifier,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var targetUrl = !string.IsNullOrWhiteSpace(request?.WebhookUrl)
                ? request.WebhookUrl.Trim()
                : user.Settings?.FailureWebhookUrl;

            if (string.IsNullOrWhiteSpace(targetUrl))
            {
                return Results.BadRequest(new { error = "Provide or save a failure notification webhook URL first." });
            }

            var (success, message) = await webhookNotifier.SendTestNotificationAsync(targetUrl, user.Email, ct);
            return success
                ? Results.Ok(new { success = true, message })
                : Results.BadRequest(new { success = false, error = message });
        });

        return app;
    }
}
