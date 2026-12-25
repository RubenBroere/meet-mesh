using System.Collections.Concurrent;
using System.Threading.RateLimiting;
using Hangfire;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Security;
using MeetMesh.SyncWorker.Connectors;
using MeetMesh.SyncWorker.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace MeetMesh.SyncWorker.Jobs;

public interface IPollSyncJob
{
    Task SyncPollAsync(Guid syncedPollId, CancellationToken ct = default);
}

public interface IPollSyncLockProvider
{
    Task<IDisposable> AcquireAsync(Guid syncedPollId, TimeSpan timeout, CancellationToken ct);
}

public sealed class HangfirePollSyncLockProvider(IServiceProvider serviceProvider)
    : IPollSyncLockProvider
{
    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _localLocks = new();

    public async Task<IDisposable> AcquireAsync(
        Guid syncedPollId,
        TimeSpan timeout,
        CancellationToken ct
    )
    {
        var storage = serviceProvider.GetService<JobStorage>();
        if (storage is not null)
        {
            var connection = storage.GetConnection();
            try
            {
                var distributedLock = connection.AcquireDistributedLock(
                    $"meet-mesh:poll-sync:{syncedPollId:N}",
                    timeout
                );
                return new CompositeDisposable(distributedLock, connection);
            }
            catch
            {
                connection.Dispose();
                throw;
            }
        }

        // Fallback for isolated unit tests running without Hangfire JobStorage
        var semaphore = _localLocks.GetOrAdd(syncedPollId, static _ => new SemaphoreSlim(1, 1));
        if (!await semaphore.WaitAsync(timeout, ct))
        {
            throw new TimeoutException($"Timed out acquiring sync lock for poll {syncedPollId}.");
        }

        return new SemaphoreReleaser(semaphore);
    }

    private sealed class CompositeDisposable(IDisposable primary, IDisposable secondary)
        : IDisposable
    {
        public void Dispose()
        {
            try
            {
                primary.Dispose();
            }
            finally
            {
                secondary.Dispose();
            }
        }
    }

    private sealed class SemaphoreReleaser(SemaphoreSlim semaphore) : IDisposable
    {
        public void Dispose() => semaphore.Release();
    }
}

public sealed class ProviderRateLimiterRegistry : IDisposable
{
    private readonly ConcurrentDictionary<PollProvider, TokenBucketRateLimiter> _limiters = new();

    public ValueTask<RateLimitLease> AcquireAsync(PollProvider provider, CancellationToken ct)
    {
        var limiter = _limiters.GetOrAdd(provider, p =>
        {
            var (tokenLimit, tokensPerPeriod) = p switch
            {
                PollProvider.Datumprikker => (3, 2),
                PollProvider.LettuceMeet => (10, 5),
                PollProvider.Timeful => (10, 5),
                _ => (10, 5),
            };

            return new TokenBucketRateLimiter(
                new TokenBucketRateLimiterOptions
                {
                    TokenLimit = tokenLimit,
                    TokensPerPeriod = tokensPerPeriod,
                    ReplenishmentPeriod = TimeSpan.FromSeconds(5),
                    QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                    QueueLimit = 50,
                    AutoReplenishment = true,
                }
            );
        });

        return limiter.AcquireAsync(1, ct);
    }

    public void Dispose()
    {
        foreach (var limiter in _limiters.Values)
        {
            limiter.Dispose();
        }
    }
}

public sealed class PollSyncJob(
    MeetMeshDbContext db,
    IBusyIntervalService busyIntervalService,
    IEnumerable<IPollConnector> connectors,
    ITokenProtector tokenProtector,
    IFailureWebhookNotifier failureWebhookNotifier,
    ProviderRateLimiterRegistry rateLimiters,
    IPollSyncLockProvider lockProvider,
    IClock clock,
    ILogger<PollSyncJob> logger
) : IPollSyncJob
{
    private const int MaxTitleLength = 320;
    private const int MaxExternalResponseIdLength = 256;
    private const int MaxErrorMessageLength = 2000;
    private const int TransientWebhookFailureThreshold = 4; // Initial attempt + 3 Hangfire retries
    private static readonly TimeSpan PerPollLockTimeout = TimeSpan.FromSeconds(60);

    [AutomaticRetry(Attempts = 3, DelaysInSeconds = [30, 120, 300])]
    public async Task SyncPollAsync(Guid syncedPollId, CancellationToken ct = default)
    {
        // Lock per poll ID (never globally) so different users/polls sync concurrently
        using var pollLock = await lockProvider.AcquireAsync(syncedPollId, PerPollLockTimeout, ct);

        var poll = await db
            .SyncedPolls.Include(p => p.PollGroup)
            .Include(p => p.User)
                .ThenInclude(u => u.Settings)
            .Include(p => p.User)
                .ThenInclude(u => u.Connection)
            .FirstOrDefaultAsync(p => p.Id == syncedPollId, ct);

        if (poll is null || !poll.IsEnabled)
        {
            logger.LogInformation(
                "Skipping sync for poll {PollId}: not found or disabled.",
                syncedPollId
            );
            return;
        }

        var now = clock.GetCurrentInstant();
        if (poll.LatestCandidateEndAt.HasValue && poll.LatestCandidateEndAt.Value <= now)
        {
            poll.SyncStatus = PollSyncStatus.Archived;
            poll.IsEnabled = false;
            poll.UpdatedAt = now;
            await db.SaveChangesAsync(ct);
            return;
        }

        var userSettings = poll.User.Settings ?? new UserSettings { UserId = poll.UserId };
        var effectiveSettings = ResolveEffectiveSettings(userSettings, poll);
        var queryPlan = CalendarQueryPlan.FromPollGroup(poll.PollGroup);

        // Acquire provider rate limit before writing Syncing/PollSyncAttempt so saturated queues never leave stale Syncing rows
        using var lease = await rateLimiters.AcquireAsync(poll.Provider, ct);
        if (!lease.IsAcquired)
        {
            throw new TransientPollSyncException(
                $"Rate limit queue saturated for {poll.Provider}; retrying via Hangfire."
            );
        }

        var attempt = new PollSyncAttempt
        {
            SyncedPollId = poll.Id,
            StartedAt = now,
            Status = PollSyncStatus.Syncing,
        };

        poll.SyncStatus = PollSyncStatus.Syncing;
        poll.UpdatedAt = now;
        db.PollSyncAttempts.Add(attempt);
        await db.SaveChangesAsync(ct);

        try
        {
            var hasCalendarSource = await busyIntervalService.HasAnyCalendarSourceAsync(
                poll.UserId,
                queryPlan,
                ct
            );
            if (!hasCalendarSource)
            {
                await RecordOutcomeAsync(
                    poll,
                    attempt,
                    userSettings,
                    PollSyncResult.ActionRequired(
                        PollSyncErrorCode.CalendarNotConnected,
                        "Connect Google Calendar or subscribe to a URL calendar (.ics) before syncing external polls."
                    ),
                    ct
                );
                return;
            }

            var connector = connectors.FirstOrDefault(c => c.Provider == poll.Provider);
            if (connector is null)
            {
                await RecordOutcomeAsync(
                    poll,
                    attempt,
                    userSettings,
                    PollSyncResult.Failure(
                        PollSyncErrorCode.UnexpectedError,
                        $"No connector registered for provider {poll.Provider}."
                    ),
                    ct
                );
                return;
            }

            string? decryptedToken = null;
            if (!string.IsNullOrEmpty(poll.EncryptedProviderToken))
            {
                try
                {
                    decryptedToken = tokenProtector.Unprotect(poll.EncryptedProviderToken);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(
                        ex,
                        "Could not decrypt provider token for poll {PollId}; failing closed with ActionRequired.",
                        poll.Id
                    );
                    await RecordOutcomeAsync(
                        poll,
                        attempt,
                        userSettings,
                        PollSyncResult.ActionRequired(
                            PollSyncErrorCode.AuthRequired,
                            "Stored provider token could not be decrypted. Please re-enter or clear your session token for this poll."
                        ),
                        ct
                    );
                    return;
                }
            }

            PollSyncResult result;
            try
            {
                var syncContext = new PollSyncContext(
                    poll,
                    effectiveSettings,
                    decryptedToken,
                    (window, token) =>
                        busyIntervalService.GetBusyIntervalsAsync(
                            poll.UserId,
                            window,
                            effectiveSettings.TimeZoneId,
                            queryPlan,
                            token
                        ),
                    ParticipantName: poll.ResolveEffectiveParticipantName(poll.User),
                    ParticipantEmail: poll.ResolveEffectiveParticipantEmail(poll.User),
                    RespectWorkingHours: poll.ResolveEffectiveRespectWorkingHours(),
                    MarkBufferOverlapAsMaybe: poll.ResolveEffectiveMarkBufferOverlapAsMaybe(),
                    PersistExternalResponseIdAsync: async (newResponseId, token) =>
                    {
                        var safeId = TruncateOrNull(newResponseId, MaxExternalResponseIdLength);
                        var updateNow = clock.GetCurrentInstant();
                        poll.ExternalResponseId = safeId;
                        poll.UpdatedAt = updateNow;
                        await db
                            .SyncedPolls.Where(p => p.Id == poll.Id)
                            .ExecuteUpdateAsync(
                                setters =>
                                    setters
                                        .SetProperty(p => p.ExternalResponseId, safeId)
                                        .SetProperty(p => p.UpdatedAt, updateNow),
                                token
                            );
                    }
                );

                result = await connector.SyncAsync(syncContext, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (GoogleCalendarAuthException ex)
            {
                logger.LogWarning(
                    ex,
                    "Google Calendar authorization failed while syncing poll {PollId}; marking ActionRequired.",
                    poll.Id
                );
                result = PollSyncResult.ActionRequired(
                    PollSyncErrorCode.CalendarAuthFailed,
                    ex.Message
                );
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Unhandled exception while syncing poll {PollId}", poll.Id);
                result = PollSyncResult.Failure(
                    PollSyncErrorCode.UnexpectedError,
                    ex.Message,
                    transient: true
                );
            }

            await RecordOutcomeAsync(poll, attempt, userSettings, result, ct);

            if (result.Status == PollSyncStatus.Failed && result.IsTransientFailure)
            {
                // Surface exception to Hangfire so exponential retry kicks in for transient errors
                throw new TransientPollSyncException(
                    result.ErrorMessage ?? "Transient poll sync failure."
                );
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            logger.LogInformation(
                "Poll sync {PollId} canceled due to worker shutdown; resetting status to Pending.",
                poll.Id
            );
            await ResetCanceledAttemptAsync(poll, attempt);
            throw;
        }
    }

    private async Task ResetCanceledAttemptAsync(SyncedPoll poll, PollSyncAttempt attempt)
    {
        try
        {
            using var cleanupCts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var canceledAt = clock.GetCurrentInstant();
            attempt.CompletedAt = canceledAt;
            attempt.Status = PollSyncStatus.Pending;
            attempt.ErrorMessage = "Sync interrupted by worker shutdown and queued for retry.";
            poll.SyncStatus = PollSyncStatus.Pending;
            poll.UpdatedAt = canceledAt;
            await db.SaveChangesAsync(cleanupCts.Token);
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Could not reset Syncing state for canceled poll {PollId}; maintenance job will recover it.",
                poll.Id
            );
        }
    }

    internal static UserSettings ResolveEffectiveSettings(
        UserSettings userSettings,
        SyncedPoll poll
    )
    {
        var group = poll.PollGroup;
        if (
            group is null
            && !poll.BufferBeforeMinutes.HasValue
            && !poll.BufferAfterMinutes.HasValue
        )
        {
            return userSettings;
        }

        var windows = group is { UseCustomWorkingHours: true, WeeklyWindows: not null }
            ? group.WeeklyWindows
            : userSettings.WeeklyWindows;

        return new UserSettings
        {
            Id = userSettings.Id,
            UserId = userSettings.UserId,
            TimeZoneId = userSettings.TimeZoneId,
            BufferBeforeMinutes = poll.ResolveEffectiveBufferBeforeMinutes(userSettings),
            BufferAfterMinutes = poll.ResolveEffectiveBufferAfterMinutes(userSettings),
            WeeklyWindows = windows,
            FailureWebhookUrl = userSettings.FailureWebhookUrl,
            UpdatedAt = userSettings.UpdatedAt,
        };
    }

    private async Task RecordOutcomeAsync(
        SyncedPoll poll,
        PollSyncAttempt attempt,
        UserSettings settings,
        PollSyncResult result,
        CancellationToken ct
    )
    {
        var completedAt = clock.GetCurrentInstant();
        var safeError = TruncateOrNull(result.ErrorMessage, MaxErrorMessageLength);

        attempt.CompletedAt = completedAt;
        attempt.Status = result.Status;
        attempt.SlotsEvaluated = result.SlotsEvaluated;
        attempt.SlotsMarkedAvailable = result.SlotsMarkedAvailable;
        attempt.SlotsMarkedMaybe = result.SlotsMarkedMaybe;
        attempt.ErrorCode = result.ErrorCode;
        attempt.ErrorMessage = safeError;

        poll.SyncStatus = result.Status;
        poll.UpdatedAt = completedAt;

        if (!string.IsNullOrWhiteSpace(result.PollTitle))
        {
            poll.Title = TruncateOrNull(result.PollTitle.Trim(), MaxTitleLength);
        }

        if (!string.IsNullOrWhiteSpace(result.ExternalResponseId))
        {
            poll.ExternalResponseId = TruncateOrNull(
                result.ExternalResponseId.Trim(),
                MaxExternalResponseIdLength
            );
        }

        if (result.LatestCandidateEndAt.HasValue)
        {
            poll.LatestCandidateEndAt = result.LatestCandidateEndAt;
        }

        switch (result.Status)
        {
            case PollSyncStatus.Synced:
                poll.LastSyncedAt = completedAt;
                poll.LastErrorCode = PollSyncErrorCode.None;
                poll.LastErrorMessage = null;
                poll.ConsecutiveFailures = 0;
                if (result.EvaluatedSlots is not null)
                {
                    poll.LastEvaluatedSlots = result.EvaluatedSlots.ToList();
                }
                break;

            case PollSyncStatus.Archived:
                poll.IsEnabled = false;
                poll.LastErrorCode = PollSyncErrorCode.None;
                poll.LastErrorMessage = safeError;
                poll.ConsecutiveFailures = 0;
                break;

            case PollSyncStatus.Failed:
            case PollSyncStatus.ActionRequired:
                poll.LastErrorCode = result.ErrorCode;
                poll.LastErrorMessage = safeError;
                poll.ConsecutiveFailures++;
                break;
        }

        await db.SaveChangesAsync(ct);

        // Deduplicate failure webhooks: notify immediately on non-transient/ActionRequired errors,
        // and only once Hangfire retries are exhausted (every Nth failure) for transient errors.
        var shouldNotify =
            result.Status is PollSyncStatus.Failed or PollSyncStatus.ActionRequired
            && !string.IsNullOrWhiteSpace(settings.FailureWebhookUrl)
            && (
                !result.IsTransientFailure
                || (
                    poll.ConsecutiveFailures > 0
                    && poll.ConsecutiveFailures % TransientWebhookFailureThreshold == 0
                )
            );

        if (shouldNotify)
        {
            await failureWebhookNotifier.NotifyPollFailureAsync(
                settings.FailureWebhookUrl!,
                poll,
                result.ErrorCode,
                safeError ?? "Poll sync failed.",
                ct
            );
        }
    }

    private static string? TruncateOrNull(string? s, int max)
    {
        if (string.IsNullOrEmpty(s))
        {
            return s;
        }

        if (s.Length <= max)
        {
            return s;
        }

        return max <= 3 ? s[..max] : s[..(max - 3)] + "...";
    }
}

public sealed class TransientPollSyncException(string message) : Exception(message);
