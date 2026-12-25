using Hangfire;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.SyncWorker.Jobs;

public sealed class WebhookRenewalJob(
    ICalendarProvider calendarProvider,
    IOptions<MeetMeshOptions> options,
    ILogger<WebhookRenewalJob> logger
)
{
    public const string JobId = "meet-mesh-webhook-renewal";

    public async Task RenewExpiringWatchesAsync(CancellationToken ct = default)
    {
        var baseUrl = options.Value.PublicBaseUrl.TrimEnd('/');
        if (
            !Uri.TryCreate($"{baseUrl}/api/webhooks/google", UriKind.Absolute, out var callbackUri)
            || callbackUri.Scheme != Uri.UriSchemeHttps
        )
        {
            logger.LogWarning(
                "Skipping Google Calendar watch channel renewal: MeetMesh:PublicBaseUrl ('{BaseUrl}') is empty or not HTTPS.",
                options.Value.PublicBaseUrl
            );
            return;
        }

        var renewed = await calendarProvider.RenewExpiringWatchesAsync(
            userId: null,
            webhookCallbackUrl: callbackUri,
            renewBeforeExpiry: Duration.FromHours(24),
            ct: ct
        );

        if (renewed > 0)
        {
            logger.LogInformation(
                "Renewed {Count} expiring Google Calendar watch channel(s).",
                renewed
            );
        }
    }
}

public sealed class PeriodicPollSyncJob(
    MeetMeshDbContext db,
    IBackgroundJobClient backgroundJobs,
    IClock clock,
    ILogger<PeriodicPollSyncJob> logger
)
{
    public const string JobId = "meet-mesh-periodic-poll-sync";
    private const int BatchSize = 200;

    public async Task EnqueueActivePollsAsync(CancellationToken ct = default)
    {
        var now = clock.GetCurrentInstant();
        var archivedCount = 0;
        var enqueuedCount = 0;
        Guid? lastId = null;

        while (true)
        {
            ct.ThrowIfCancellationRequested();

            var query = db.SyncedPolls.Where(p =>
                p.IsEnabled
                && p.SyncStatus != PollSyncStatus.Archived
                && p.SyncStatus != PollSyncStatus.ActionRequired
                && p.SyncStatus != PollSyncStatus.Pending
                && p.SyncStatus != PollSyncStatus.Syncing
            );

            if (lastId.HasValue)
            {
                query = query.Where(p => p.Id.CompareTo(lastId.Value) > 0);
            }

            var batch = await query.OrderBy(p => p.Id).Take(BatchSize).ToListAsync(ct);

            if (batch.Count == 0)
            {
                break;
            }

            lastId = batch[^1].Id;
            var batchModified = false;

            foreach (var poll in batch)
            {
                if (poll.LatestCandidateEndAt.HasValue && poll.LatestCandidateEndAt.Value <= now)
                {
                    poll.SyncStatus = PollSyncStatus.Archived;
                    poll.IsEnabled = false;
                    poll.UpdatedAt = now;
                    archivedCount++;
                    batchModified = true;
                    continue;
                }

                poll.SyncStatus = PollSyncStatus.Pending;
                poll.UpdatedAt = now;
                batchModified = true;
                backgroundJobs.Enqueue<IPollSyncJob>(job =>
                    job.SyncPollAsync(poll.Id, CancellationToken.None)
                );
                enqueuedCount++;
            }

            if (batchModified)
            {
                await db.SaveChangesAsync(ct);
            }

            if (batch.Count < BatchSize)
            {
                break;
            }
        }

        logger.LogInformation(
            "Periodic poll sync complete: enqueued {Enqueued}, auto-archived {Archived}.",
            enqueuedCount,
            archivedCount
        );
    }
}

public sealed class SyncMaintenanceJob(
    MeetMeshDbContext db,
    IClock clock,
    ILogger<SyncMaintenanceJob> logger
)
{
    public const string JobId = "meet-mesh-sync-maintenance";
    private static readonly Duration StaleSyncingThreshold = Duration.FromMinutes(15);
    private static readonly Duration AttemptRetentionPeriod = Duration.FromDays(30);

    public async Task RunMaintenanceAsync(CancellationToken ct = default)
    {
        var now = clock.GetCurrentInstant();
        var staleCutoff = now - StaleSyncingThreshold;

        var recoveredPolls = await db
            .SyncedPolls.Where(p =>
                p.SyncStatus == PollSyncStatus.Syncing && p.UpdatedAt < staleCutoff
            )
            .ExecuteUpdateAsync(
                setters =>
                    setters
                        .SetProperty(p => p.SyncStatus, PollSyncStatus.Pending)
                        .SetProperty(p => p.UpdatedAt, now),
                ct
            );

        var recoveredAttempts = await db
            .PollSyncAttempts.Where(a =>
                a.Status == PollSyncStatus.Syncing && a.StartedAt < staleCutoff
            )
            .ExecuteUpdateAsync(
                setters =>
                    setters
                        .SetProperty(a => a.Status, PollSyncStatus.Failed)
                        .SetProperty(a => a.CompletedAt, now)
                        .SetProperty(a => a.ErrorCode, PollSyncErrorCode.UnexpectedError)
                        .SetProperty(
                            a => a.ErrorMessage,
                            "Sync timed out or worker restarted before completion."
                        ),
                ct
            );

        var retentionCutoff = now - AttemptRetentionPeriod;
        var prunedAttempts = await db
            .PollSyncAttempts.Where(a => a.StartedAt < retentionCutoff)
            .ExecuteDeleteAsync(ct);

        if (recoveredPolls > 0 || recoveredAttempts > 0 || prunedAttempts > 0)
        {
            logger.LogInformation(
                "Sync maintenance complete: recovered {Polls} stale poll(s), closed {Attempts} stale attempt(s), pruned {Pruned} old attempt(s).",
                recoveredPolls,
                recoveredAttempts,
                prunedAttempts
            );
        }
    }
}
