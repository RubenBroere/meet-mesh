using System.Security.Claims;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Polls;
using MeetMesh.Core.Security;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class PollEndpoints
{
    public sealed record CreatePollRequest(
        string PollUrl,
        string? ParticipantName = null,
        string? ParticipantEmail = null,
        bool? RespectWorkingHours = null,
        bool? MarkBufferOverlapAsMaybe = null,
        string? ProviderToken = null,
        Guid? PollGroupId = null);

    public sealed record UpdatePollRequest(
        string? ParticipantName = null,
        string? ParticipantEmail = null,
        bool? RespectWorkingHours = null,
        bool? MarkBufferOverlapAsMaybe = null,
        bool? IsEnabled = null,
        string? ProviderToken = null,
        Guid? PollGroupId = null,
        bool ClearPollGroup = false,
        bool KeepPollOverrides = false,
        bool ClearParticipantNameOverride = false,
        bool ClearParticipantEmailOverride = false,
        bool ClearRespectWorkingHoursOverride = false,
        bool ClearMarkBufferOverlapAsMaybeOverride = false);

    public sealed record SyncedPollDto(
        Guid Id,
        Guid? PollGroupId,
        string? PollGroupName,
        PollProvider Provider,
        string PollUrl,
        string ExternalPollId,
        string? Title,
        string ParticipantName,
        string? ParticipantEmail,
        bool HasParticipantNameOverride,
        bool HasParticipantEmailOverride,
        bool HasProviderToken,
        bool RespectWorkingHours,
        bool HasRespectWorkingHoursOverride,
        bool MarkBufferOverlapAsMaybe,
        bool HasMarkBufferOverlapAsMaybeOverride,
        bool IsEnabled,
        PollSyncStatus SyncStatus,
        PollSyncErrorCode LastErrorCode,
        string? LastErrorMessage,
        int ConsecutiveFailures,
        Instant? LatestCandidateEndAt,
        Instant? LastSyncedAt,
        Instant CreatedAt,
        Instant UpdatedAt,
        PollAttemptSummaryDto? LatestAttempt);

    public sealed record PollAttemptSummaryDto(
        Guid Id,
        Instant StartedAt,
        Instant? CompletedAt,
        PollSyncStatus Status,
        int SlotsEvaluated,
        int SlotsMarkedAvailable,
        int SlotsMarkedMaybe,
        PollSyncErrorCode ErrorCode,
        string? ErrorMessage);

    public static IEndpointRouteBuilder MapPollEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/polls").RequireAuthorization();

        group.MapGet("", async (
            bool? includeArchived,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var query = db.SyncedPolls
                .AsNoTracking()
                .Include(p => p.PollGroup)
                .Where(p => p.UserId == user.Id);

            if (includeArchived != true)
            {
                query = query.Where(p => p.SyncStatus != PollSyncStatus.Archived);
            }

            var polls = await query
                .OrderByDescending(p => p.UpdatedAt)
                .Select(p => new
                {
                    Poll = p,
                    LatestAttempt = p.Attempts
                        .OrderByDescending(a => a.StartedAt)
                        .FirstOrDefault()
                })
                .ToListAsync(ct);

            return Results.Ok(polls.Select(x => ToDto(x.Poll, user, x.LatestAttempt)));
        });

        group.MapPost("", async (
            CreatePollRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ITokenProtector tokenProtector,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            if (!PollUrlParser.TryParse(request.PollUrl, out var parsed, out var parseError) || parsed is null)
            {
                return Results.BadRequest(new { error = parseError ?? "Invalid poll URL." });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var exists = await db.SyncedPolls.AnyAsync(
                p => p.UserId == user.Id &&
                     p.Provider == parsed.Provider &&
                     p.ExternalPollId == parsed.ExternalPollId,
                ct);

            if (exists)
            {
                return Results.Conflict(new { error = "This poll is already being tracked in your MeetMesh workspace." });
            }

            PollGroup? pollGroup = null;
            if (request.PollGroupId.HasValue)
            {
                pollGroup = await db.PollGroups.FirstOrDefaultAsync(
                    g => g.Id == request.PollGroupId.Value && g.UserId == user.Id,
                    ct);
                if (pollGroup is null)
                {
                    return Results.BadRequest(new { error = "Selected poll group was not found." });
                }
            }

            var now = clock.GetCurrentInstant();
            var supportsMaybe = SyncedPoll.SupportsBufferOverlapAsMaybe(parsed.Provider);

            string? participantName;
            string? participantEmail;
            bool? respectWorkingHours;
            bool? markBufferOverlapAsMaybe;

            if (pollGroup is not null)
            {
                // Leave null when omitted so the poll inherits live from its Poll Group
                participantName = string.IsNullOrWhiteSpace(request.ParticipantName)
                    ? null
                    : request.ParticipantName.Trim();
                participantEmail = string.IsNullOrWhiteSpace(request.ParticipantEmail)
                    ? null
                    : request.ParticipantEmail.Trim();
                respectWorkingHours = request.RespectWorkingHours;
                markBufferOverlapAsMaybe = supportsMaybe ? request.MarkBufferOverlapAsMaybe : null;
            }
            else
            {
                participantName = string.IsNullOrWhiteSpace(request.ParticipantName)
                    ? user.DisplayName
                    : request.ParticipantName.Trim();
                participantEmail = string.IsNullOrWhiteSpace(request.ParticipantEmail)
                    ? user.Email
                    : request.ParticipantEmail.Trim();
                respectWorkingHours = request.RespectWorkingHours ?? true;
                markBufferOverlapAsMaybe = supportsMaybe && (request.MarkBufferOverlapAsMaybe ?? false);
            }

            var poll = new SyncedPoll
            {
                UserId = user.Id,
                PollGroupId = pollGroup?.Id,
                PollGroup = pollGroup,
                Provider = parsed.Provider,
                PollUrl = parsed.NormalizedUrl,
                ExternalPollId = parsed.ExternalPollId,
                ParticipantName = participantName,
                ParticipantEmail = participantEmail,
                EncryptedProviderToken = string.IsNullOrWhiteSpace(request.ProviderToken)
                    ? null
                    : tokenProtector.Protect(request.ProviderToken.Trim()),
                RespectWorkingHours = respectWorkingHours,
                MarkBufferOverlapAsMaybe = markBufferOverlapAsMaybe,
                IsEnabled = true,
                SyncStatus = PollSyncStatus.Pending,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.SyncedPolls.Add(poll);
            await db.SaveChangesAsync(ct);

            backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(poll.Id, CancellationToken.None));

            return Results.Created($"/api/polls/{poll.Id}", ToDto(poll, user, null));
        });

        group.MapPatch("/{id:guid}", async (
            Guid id,
            UpdatePollRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ITokenProtector tokenProtector,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var poll = await db.SyncedPolls
                .Include(p => p.PollGroup)
                .FirstOrDefaultAsync(p => p.Id == id && p.UserId == user.Id, ct);
            if (poll is null)
            {
                return Results.NotFound();
            }

            var needsResync = false;

            if (request.ClearPollGroup)
            {
                if (poll.PollGroupId is not null)
                {
                    poll.PollGroupId = null;
                    poll.PollGroup = null;
                    needsResync = true;
                }
            }
            else if (request.PollGroupId.HasValue)
            {
                var targetGroup = await db.PollGroups.FirstOrDefaultAsync(
                    g => g.Id == request.PollGroupId.Value && g.UserId == user.Id,
                    ct);
                if (targetGroup is null)
                {
                    return Results.BadRequest(new { error = "Selected poll group was not found." });
                }

                if (poll.PollGroupId != targetGroup.Id)
                {
                    poll.PollGroupId = targetGroup.Id;
                    poll.PollGroup = targetGroup;
                    if (!request.KeepPollOverrides)
                    {
                        poll.ParticipantName = null;
                        poll.ParticipantEmail = null;
                        poll.RespectWorkingHours = null;
                        poll.MarkBufferOverlapAsMaybe = null;
                    }

                    needsResync = true;
                }
            }

            if (request.ClearParticipantNameOverride)
            {
                if (poll.ParticipantName is not null)
                {
                    poll.ParticipantName = null;
                    needsResync = true;
                }
            }
            else if (request.ParticipantName is not null)
            {
                var trimmed = string.IsNullOrWhiteSpace(request.ParticipantName)
                    ? null
                    : request.ParticipantName.Trim();
                if (poll.ParticipantName != trimmed)
                {
                    poll.ParticipantName = trimmed;
                    needsResync = true;
                }
            }

            if (request.ClearParticipantEmailOverride)
            {
                poll.ParticipantEmail = null;
            }
            else if (request.ParticipantEmail is not null)
            {
                poll.ParticipantEmail = string.IsNullOrWhiteSpace(request.ParticipantEmail)
                    ? null
                    : request.ParticipantEmail.Trim();
            }

            if (request.ClearRespectWorkingHoursOverride)
            {
                if (poll.RespectWorkingHours is not null)
                {
                    poll.RespectWorkingHours = null;
                    needsResync = true;
                }
            }
            else if (request.RespectWorkingHours.HasValue && poll.RespectWorkingHours != request.RespectWorkingHours.Value)
            {
                poll.RespectWorkingHours = request.RespectWorkingHours.Value;
                needsResync = true;
            }

            if (request.ClearMarkBufferOverlapAsMaybeOverride)
            {
                if (poll.MarkBufferOverlapAsMaybe is not null)
                {
                    poll.MarkBufferOverlapAsMaybe = null;
                    needsResync = true;
                }
            }
            else if (request.MarkBufferOverlapAsMaybe.HasValue &&
                     SyncedPoll.SupportsBufferOverlapAsMaybe(poll.Provider) &&
                     poll.MarkBufferOverlapAsMaybe != request.MarkBufferOverlapAsMaybe.Value)
            {
                poll.MarkBufferOverlapAsMaybe = request.MarkBufferOverlapAsMaybe.Value;
                needsResync = true;
            }

            if (request.ProviderToken is not null)
            {
                poll.EncryptedProviderToken = string.IsNullOrWhiteSpace(request.ProviderToken)
                    ? null
                    : tokenProtector.Protect(request.ProviderToken.Trim());
                needsResync = true;
            }

            if (request.IsEnabled.HasValue)
            {
                poll.IsEnabled = request.IsEnabled.Value;
                if (poll.IsEnabled && poll.SyncStatus == PollSyncStatus.Archived)
                {
                    poll.SyncStatus = PollSyncStatus.Pending;
                    poll.LatestCandidateEndAt = null;
                    needsResync = true;
                }
            }

            var now = clock.GetCurrentInstant();
            poll.UpdatedAt = now;
            if (needsResync && poll.IsEnabled)
            {
                poll.SyncStatus = PollSyncStatus.Pending;
            }

            await db.SaveChangesAsync(ct);

            if (needsResync && poll.IsEnabled)
            {
                backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(poll.Id, CancellationToken.None));
            }

            var latestAttempt = await db.PollSyncAttempts
                .AsNoTracking()
                .Where(a => a.SyncedPollId == poll.Id)
                .OrderByDescending(a => a.StartedAt)
                .FirstOrDefaultAsync(ct);

            return Results.Ok(ToDto(poll, user, latestAttempt));
        });

        group.MapPost("/{id:guid}/sync", async (
            Guid id,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var poll = await db.SyncedPolls.FirstOrDefaultAsync(p => p.Id == id && p.UserId == user.Id, ct);
            if (poll is null)
            {
                return Results.NotFound();
            }

            poll.IsEnabled = true;
            poll.SyncStatus = PollSyncStatus.Pending;
            poll.LastErrorCode = PollSyncErrorCode.None;
            poll.LastErrorMessage = null;
            poll.LatestCandidateEndAt = null; // Re-evaluate on manual retry
            poll.UpdatedAt = clock.GetCurrentInstant();
            await db.SaveChangesAsync(ct);

            var jobId = backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(poll.Id, CancellationToken.None));
            return Results.Accepted($"/api/polls/{poll.Id}", new { pollId = poll.Id, jobId, status = PollSyncStatus.Pending });
        });

        group.MapGet("/{id:guid}/attempts", async (
            Guid id,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var ownsPoll = await db.SyncedPolls.AnyAsync(p => p.Id == id && p.UserId == user.Id, ct);
            if (!ownsPoll)
            {
                return Results.NotFound();
            }

            var attempts = await db.PollSyncAttempts
                .AsNoTracking()
                .Where(a => a.SyncedPollId == id)
                .OrderByDescending(a => a.StartedAt)
                .Take(20)
                .Select(a => new PollAttemptSummaryDto(
                    a.Id,
                    a.StartedAt,
                    a.CompletedAt,
                    a.Status,
                    a.SlotsEvaluated,
                    a.SlotsMarkedAvailable,
                    a.SlotsMarkedMaybe,
                    a.ErrorCode,
                    a.ErrorMessage))
                .ToListAsync(ct);

            return Results.Ok(attempts);
        });

        group.MapDelete("/{id:guid}", async (
            Guid id,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var poll = await db.SyncedPolls.FirstOrDefaultAsync(p => p.Id == id && p.UserId == user.Id, ct);
            if (poll is null)
            {
                return Results.NotFound();
            }

            db.SyncedPolls.Remove(poll);
            await db.SaveChangesAsync(ct);
            return Results.NoContent();
        });

        return app;
    }

    private static SyncedPollDto ToDto(SyncedPoll poll, User user, PollSyncAttempt? latestAttempt) => new(
        poll.Id,
        poll.PollGroupId,
        poll.PollGroup?.Name,
        poll.Provider,
        poll.PollUrl,
        poll.ExternalPollId,
        poll.Title,
        poll.ResolveEffectiveParticipantName(user),
        poll.ResolveEffectiveParticipantEmail(user),
        !string.IsNullOrWhiteSpace(poll.ParticipantName),
        poll.ParticipantEmail is not null,
        !string.IsNullOrEmpty(poll.EncryptedProviderToken),
        poll.ResolveEffectiveRespectWorkingHours(),
        poll.RespectWorkingHours.HasValue,
        poll.ResolveEffectiveMarkBufferOverlapAsMaybe(),
        poll.MarkBufferOverlapAsMaybe.HasValue,
        poll.IsEnabled,
        poll.SyncStatus,
        poll.LastErrorCode,
        poll.LastErrorMessage,
        poll.ConsecutiveFailures,
        poll.LatestCandidateEndAt,
        poll.LastSyncedAt,
        poll.CreatedAt,
        poll.UpdatedAt,
        latestAttempt is null
            ? null
            : new PollAttemptSummaryDto(
                latestAttempt.Id,
                latestAttempt.StartedAt,
                latestAttempt.CompletedAt,
                latestAttempt.Status,
                latestAttempt.SlotsEvaluated,
                latestAttempt.SlotsMarkedAvailable,
                latestAttempt.SlotsMarkedMaybe,
                latestAttempt.ErrorCode,
                latestAttempt.ErrorMessage));
}
