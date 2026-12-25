using System.Net.Mail;
using Hangfire;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;

namespace MeetMesh.Api.Endpoints;

internal static class EndpointHelpers
{
    public static Uri BuildCallbackUri(HttpContext httpContext, MeetMeshOptions options)
    {
        var baseUrl = ResolveBaseUrl(httpContext, options);
        return new Uri($"{baseUrl}/api/calendars/callback");
    }

    public static Uri BuildWebhookUri(HttpContext httpContext, MeetMeshOptions options)
    {
        var baseUrl = ResolveBaseUrl(httpContext, options);
        return new Uri($"{baseUrl}/api/webhooks/google");
    }

    public static string ResolveBaseUrl(HttpContext httpContext, MeetMeshOptions options) =>
        !string.IsNullOrWhiteSpace(options.PublicBaseUrl)
            ? options.PublicBaseUrl.TrimEnd('/')
            : $"{httpContext.Request.Scheme}://{httpContext.Request.Host}";

    /// <summary>
    /// Marks eligible active polls as Pending and enqueues them for background syncing.
    /// Excludes Archived and ActionRequired polls so broken auth/CAPTCHA polls are not repeatedly reset.
    /// </summary>
    public static async Task<int> EnqueueActivePollsAsync(
        MeetMeshDbContext db,
        IBackgroundJobClient backgroundJobs,
        IClock clock,
        Guid userId,
        Guid? pollGroupId = null,
        CancellationToken ct = default
    )
    {
        var query = db.SyncedPolls.Where(p =>
            p.UserId == userId
            && p.IsEnabled
            && p.SyncStatus != PollSyncStatus.Archived
            && p.SyncStatus != PollSyncStatus.ActionRequired
        );

        if (pollGroupId.HasValue)
        {
            query = query.Where(p => p.PollGroupId == pollGroupId.Value);
        }

        var polls = await query.ToListAsync(ct);
        if (polls.Count == 0)
        {
            return 0;
        }

        var now = clock.GetCurrentInstant();
        foreach (var poll in polls)
        {
            if (poll.SyncStatus != PollSyncStatus.Syncing)
            {
                poll.SyncStatus = PollSyncStatus.Pending;
                poll.UpdatedAt = now;
            }
        }

        await db.SaveChangesAsync(ct);

        foreach (var poll in polls)
        {
            backgroundJobs.Enqueue<IPollSyncJob>(job =>
                job.SyncPollAsync(poll.Id, CancellationToken.None)
            );
        }

        return polls.Count;
    }

    /// <summary>
    /// Re-enqueues enabled polls that were paused in ActionRequired due to Google Calendar
    /// authorization or missing-calendar errors once the user connects or reconnects Google Calendar.
    /// </summary>
    public static async Task<int> RecoverCalendarAuthPollsAsync(
        MeetMeshDbContext db,
        IBackgroundJobClient backgroundJobs,
        IClock clock,
        Guid userId,
        CancellationToken ct = default
    )
    {
        var polls = await db
            .SyncedPolls.Where(p =>
                p.UserId == userId
                && p.IsEnabled
                && p.SyncStatus == PollSyncStatus.ActionRequired
                && (
                    p.LastErrorCode == PollSyncErrorCode.CalendarAuthFailed
                    || p.LastErrorCode == PollSyncErrorCode.CalendarNotConnected
                )
            )
            .ToListAsync(ct);

        if (polls.Count == 0)
        {
            return 0;
        }

        var now = clock.GetCurrentInstant();
        foreach (var poll in polls)
        {
            poll.SyncStatus = PollSyncStatus.Pending;
            poll.UpdatedAt = now;
        }

        await db.SaveChangesAsync(ct);

        foreach (var poll in polls)
        {
            backgroundJobs.Enqueue<IPollSyncJob>(job =>
                job.SyncPollAsync(poll.Id, CancellationToken.None)
            );
        }

        return polls.Count;
    }

    public static bool IsValidEmail(string email)
    {
        if (string.IsNullOrWhiteSpace(email) || email.Length > 320)
        {
            return false;
        }

        return MailAddress.TryCreate(email, out var addr)
            && string.Equals(addr.Address, email, StringComparison.OrdinalIgnoreCase);
    }

    public static bool IsUniqueConstraintViolation(DbUpdateException ex) =>
        ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };

    /// <summary>
    /// Best-effort stops active Google push watch channels, removes the user record (cascade-deleting
    /// all associated entities in PostgreSQL), and evicts any in-memory calendar/feed caches.
    /// </summary>
    public static async Task DeleteUserAndCleanupAsync(
        MeetMeshDbContext db,
        ICalendarProvider calendarProvider,
        ICalendarScheduleCache scheduleCache,
        ISubscribedFeedCache feedCache,
        ILogger logger,
        User user,
        CancellationToken ct
    )
    {
        var userId = user.Id;
        var subscribedIds = await db
            .SubscribedCalendars.AsNoTracking()
            .Where(s => s.UserId == userId)
            .Select(s => s.Id)
            .ToListAsync(ct);

        try
        {
            await calendarProvider.DisconnectAsync(userId, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Best-effort Google Calendar disconnect failed while deleting user {UserId}",
                userId
            );
        }

        db.Users.Remove(user);
        await db.SaveChangesAsync(ct);

        await scheduleCache.InvalidateUserAsync(userId, ct);
        if (subscribedIds.Count > 0)
        {
            await feedCache.InvalidateManyAsync(subscribedIds, ct);
        }
    }
}
