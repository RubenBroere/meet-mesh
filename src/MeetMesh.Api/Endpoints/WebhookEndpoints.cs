using System.Security.Cryptography;
using System.Text;
using Hangfire;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class WebhookEndpoints
{
    public static IEndpointRouteBuilder MapWebhookEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost(
                "/api/webhooks/google",
                async (
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    ILoggerFactory loggerFactory,
                    CancellationToken ct
                ) =>
                {
                    var logger = loggerFactory.CreateLogger("MeetMesh.GoogleWebhook");

                    var channelId = httpContext
                        .Request.Headers["X-Goog-Channel-ID"]
                        .FirstOrDefault();
                    var channelToken = httpContext
                        .Request.Headers["X-Goog-Channel-Token"]
                        .FirstOrDefault();
                    var resourceId = httpContext
                        .Request.Headers["X-Goog-Resource-ID"]
                        .FirstOrDefault();
                    var resourceState = httpContext
                        .Request.Headers["X-Goog-Resource-State"]
                        .FirstOrDefault();

                    if (
                        string.IsNullOrWhiteSpace(channelId)
                        || string.IsNullOrWhiteSpace(channelToken)
                    )
                    {
                        return Results.Unauthorized();
                    }

                    var calendar = await db
                        .MonitoredCalendars.Include(c => c.UserConnection)
                        .FirstOrDefaultAsync(c => c.WebhookChannelId == channelId, ct);

                    if (calendar is null || string.IsNullOrEmpty(calendar.WebhookChannelToken))
                    {
                        logger.LogWarning(
                            "Received Google webhook for unknown channel ID {ChannelId}",
                            channelId
                        );
                        return Results.Unauthorized();
                    }

                    var expectedBytes = Encoding.UTF8.GetBytes(calendar.WebhookChannelToken);
                    var providedBytes = Encoding.UTF8.GetBytes(channelToken);
                    if (!CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes))
                    {
                        logger.LogWarning(
                            "Rejected Google webhook with invalid token for channel {ChannelId}",
                            channelId
                        );
                        return Results.Unauthorized();
                    }

                    if (!string.IsNullOrEmpty(calendar.WebhookResourceId))
                    {
                        if (string.IsNullOrWhiteSpace(resourceId))
                        {
                            logger.LogWarning(
                                "Rejected Google webhook missing X-Goog-Resource-ID for channel {ChannelId}",
                                channelId
                            );
                            return Results.Unauthorized();
                        }

                        var expectedResBytes = Encoding.UTF8.GetBytes(calendar.WebhookResourceId);
                        var providedResBytes = Encoding.UTF8.GetBytes(resourceId);
                        if (
                            !CryptographicOperations.FixedTimeEquals(
                                expectedResBytes,
                                providedResBytes
                            )
                        )
                        {
                            logger.LogWarning(
                                "Rejected Google webhook with mismatched resource ID for channel {ChannelId}",
                                channelId
                            );
                            return Results.Unauthorized();
                        }
                    }

                    var now = clock.GetCurrentInstant();
                    if (
                        calendar.WebhookExpiresAt.HasValue
                        && calendar.WebhookExpiresAt.Value <= now
                    )
                    {
                        logger.LogWarning(
                            "Rejected Google webhook for expired channel {ChannelId}",
                            channelId
                        );
                        return Results.Unauthorized();
                    }

                    // Initial channel verification ping from Google
                    if (string.Equals(resourceState, "sync", StringComparison.OrdinalIgnoreCase))
                    {
                        logger.LogInformation(
                            "Acknowledged Google Calendar watch sync ping for channel {ChannelId}",
                            channelId
                        );
                        return Results.Ok(
                            new GoogleWebhookResponse(Acknowledged: true, State: "sync")
                        );
                    }

                    var userId = calendar.UserConnection.UserId;
                    await scheduleCache.InvalidateCalendarAsync(
                        userId,
                        ScheduleEventSource.Google,
                        calendar.GoogleCalendarId,
                        ct
                    );
                    var candidatePolls = await db
                        .SyncedPolls.Include(p => p.PollGroup)
                        .Where(p =>
                            p.UserId == userId
                            && p.IsEnabled
                            && p.SyncStatus != PollSyncStatus.Archived
                            && p.SyncStatus != PollSyncStatus.ActionRequired
                            && p.SyncStatus != PollSyncStatus.Syncing
                        )
                        .ToListAsync(ct);

                    var activePolls = candidatePolls
                        .Where(p => PollDependsOnGoogleCalendar(p, calendar))
                        .ToList();

                    if (activePolls.Count == 0)
                    {
                        return Results.Ok(
                            new GoogleWebhookResponse(Enqueued: 0, Ignored: !calendar.IsEnabled)
                        );
                    }

                    foreach (var poll in activePolls)
                    {
                        poll.SyncStatus = PollSyncStatus.Pending;
                        poll.UpdatedAt = now;
                    }

                    await db.SaveChangesAsync(ct);

                    foreach (var poll in activePolls)
                    {
                        backgroundJobs.Enqueue<IPollSyncJob>(job =>
                            job.SyncPollAsync(poll.Id, CancellationToken.None)
                        );
                    }

                    logger.LogInformation(
                        "Google webhook ({State}) on calendar {CalendarId} enqueued {Count} poll sync job(s) for user {UserId}.",
                        resourceState,
                        calendar.GoogleCalendarId,
                        activePolls.Count,
                        userId
                    );

                    return Results.Ok(new GoogleWebhookResponse(Enqueued: activePolls.Count));
                }
            )
            .AllowAnonymous()
            .RequireRateLimiting("webhook")
            .WithTags("Webhooks")
            .WithName("receiveGoogleWebhook")
            .WithSummary(
                "Receives Google Calendar push notifications and enqueues affected poll sync jobs."
            )
            .Produces<GoogleWebhookResponse>(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status401Unauthorized);

        return app;
    }

    private static bool PollDependsOnGoogleCalendar(SyncedPoll poll, MonitoredCalendar calendar)
    {
        if (poll.PollGroup is { UseCustomCalendarSelection: true } group)
        {
            return (group.CalendarRules ?? []).Any(r =>
                r.SourceKind == CalendarSourceKind.Google
                && r.IsIncluded
                && string.Equals(
                    r.CalendarKey,
                    calendar.GoogleCalendarId,
                    StringComparison.OrdinalIgnoreCase
                )
            );
        }

        return calendar.IsEnabled;
    }
}
