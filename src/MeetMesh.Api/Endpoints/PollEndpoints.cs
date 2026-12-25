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
    private const int MaxParticipantNameLength = 200;
    private const int MaxParticipantEmailLength = 320;
    private const int MaxProviderTokenLength = 4096;
    private const int MaxListLimit = 200;

    public sealed record CreatePollRequest(
        string PollUrl,
        string? ParticipantName = null,
        string? ParticipantEmail = null,
        bool? RespectWorkingHours = null,
        bool? MarkBufferOverlapAsMaybe = null,
        int? BufferBeforeMinutes = null,
        int? BufferAfterMinutes = null,
        string? ProviderToken = null,
        Guid? PollGroupId = null
    );

    public sealed record UpdatePollRequest(
        string? ParticipantName = null,
        string? ParticipantEmail = null,
        bool? RespectWorkingHours = null,
        bool? MarkBufferOverlapAsMaybe = null,
        int? BufferBeforeMinutes = null,
        int? BufferAfterMinutes = null,
        bool? IsEnabled = null,
        string? ProviderToken = null,
        Guid? PollGroupId = null,
        bool ClearPollGroup = false,
        bool KeepPollOverrides = false,
        bool ClearParticipantNameOverride = false,
        bool ClearParticipantEmailOverride = false,
        bool ClearRespectWorkingHoursOverride = false,
        bool ClearMarkBufferOverlapAsMaybeOverride = false,
        bool ClearBufferBeforeOverride = false,
        bool ClearBufferAfterOverride = false
    );

    public sealed record ReorderPollsRequest(
        Guid? TargetPollGroupId,
        List<Guid> OrderedPollIds,
        bool KeepPollOverrides = false
    );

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
        int BufferBeforeMinutes,
        bool HasBufferBeforeOverride,
        int BufferAfterMinutes,
        bool HasBufferAfterOverride,
        bool IsEnabled,
        int SortOrder,
        PollSyncStatus SyncStatus,
        PollSyncErrorCode LastErrorCode,
        string? LastErrorMessage,
        int ConsecutiveFailures,
        Instant? EarliestCandidateStartAt,
        Instant? LatestCandidateEndAt,
        Instant? LastSyncedAt,
        Instant CreatedAt,
        Instant UpdatedAt,
        PollAttemptSummaryDto? LatestAttempt
    );

    public sealed record PollAttemptSummaryDto(
        Guid Id,
        Instant StartedAt,
        Instant? CompletedAt,
        PollSyncStatus Status,
        int SlotsEvaluated,
        int SlotsMarkedAvailable,
        int SlotsMarkedMaybe,
        PollSyncErrorCode ErrorCode,
        string? ErrorMessage
    );

    public static IEndpointRouteBuilder MapPollEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/polls").RequireAuthorization().WithTags("Polls");

        group
            .MapGet(
                "",
                async (
                    bool? includeArchived,
                    int? limit,
                    int? offset,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var query = db
                        .SyncedPolls.AsNoTracking()
                        .Include(p => p.PollGroup)
                        .Where(p => p.UserId == user.Id);

                    if (includeArchived != true)
                    {
                        query = query.Where(p => p.SyncStatus != PollSyncStatus.Archived);
                    }

                    var take = Math.Clamp(limit ?? MaxListLimit, 1, MaxListLimit);
                    var skip = Math.Max(0, offset ?? 0);

                    var polls = await query
                        .OrderBy(p => p.SortOrder)
                        .ThenByDescending(p => p.UpdatedAt)
                        .ThenBy(p => p.Id)
                        .Skip(skip)
                        .Take(take)
                        .Select(p => new
                        {
                            Poll = p,
                            LatestAttempt = p
                                .Attempts.OrderByDescending(a => a.StartedAt)
                                .FirstOrDefault(),
                        })
                        .ToListAsync(ct);

                    return Results.Ok(
                        polls.Select(x => ToDto(x.Poll, user, x.LatestAttempt)).ToList()
                    );
                }
            )
            .WithName("getPolls")
            .WithSummary(
                "Lists the current user's synced polls with effective settings and latest sync attempt."
            )
            .Produces<List<SyncedPollDto>>(StatusCodes.Status200OK);

        group
            .MapPost(
                "",
                async (
                    CreatePollRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ITokenProtector tokenProtector,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (
                        !PollUrlParser.TryParse(request.PollUrl, out var parsed, out var parseError)
                        || parsed is null
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(parseError ?? "Invalid poll URL.")
                        );
                    }

                    var validationError = ValidateParticipantAndToken(
                        request.ParticipantName,
                        request.ParticipantEmail,
                        request.ProviderToken
                    );
                    if (validationError is not null)
                    {
                        return Results.BadRequest(new ApiErrorResponse(validationError));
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

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var exists = await db.SyncedPolls.AnyAsync(
                        p =>
                            p.UserId == user.Id
                            && p.Provider == parsed.Provider
                            && p.ExternalPollId == parsed.ExternalPollId,
                        ct
                    );

                    if (exists)
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                "This poll is already being tracked in your MeetMesh workspace."
                            )
                        );
                    }

                    PollGroup? pollGroup = null;
                    if (request.PollGroupId.HasValue)
                    {
                        pollGroup = await db.PollGroups.FirstOrDefaultAsync(
                            g => g.Id == request.PollGroupId.Value && g.UserId == user.Id,
                            ct
                        );
                        if (pollGroup is null)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("Selected poll group was not found.")
                            );
                        }
                    }

                    var now = clock.GetCurrentInstant();
                    var supportsMaybe = SyncedPoll.SupportsBufferOverlapAsMaybe(parsed.Provider);

                    // Leave override properties null when omitted so polls inherit live from their group or user profile
                    var participantName = string.IsNullOrWhiteSpace(request.ParticipantName)
                        ? null
                        : request.ParticipantName.Trim();
                    var participantEmail = string.IsNullOrWhiteSpace(request.ParticipantEmail)
                        ? null
                        : request.ParticipantEmail.Trim();
                    var respectWorkingHours = request.RespectWorkingHours;
                    var markBufferOverlapAsMaybe = supportsMaybe
                        ? request.MarkBufferOverlapAsMaybe
                        : null;

                    var targetGroupId = pollGroup?.Id;
                    var existingBucketPolls = await db
                        .SyncedPolls.Where(p =>
                            p.UserId == user.Id && p.PollGroupId == targetGroupId
                        )
                        .OrderBy(p => p.SortOrder)
                        .ThenByDescending(p => p.UpdatedAt)
                        .ThenBy(p => p.Id)
                        .ToListAsync(ct);

                    for (var i = 0; i < existingBucketPolls.Count; i++)
                    {
                        existingBucketPolls[i].SortOrder = i + 1;
                    }

                    var poll = new SyncedPoll
                    {
                        UserId = user.Id,
                        PollGroupId = targetGroupId,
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
                        BufferBeforeMinutes = request.BufferBeforeMinutes,
                        BufferAfterMinutes = request.BufferAfterMinutes,
                        IsEnabled = true,
                        SortOrder = 0,
                        SyncStatus = PollSyncStatus.Pending,
                        CreatedAt = now,
                        UpdatedAt = now,
                    };

                    db.SyncedPolls.Add(poll);
                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                "This poll is already being tracked in your MeetMesh workspace."
                            )
                        );
                    }

                    backgroundJobs.Enqueue<IPollSyncJob>(job =>
                        job.SyncPollAsync(poll.Id, CancellationToken.None)
                    );

                    return Results.Created($"/api/polls/{poll.Id}", ToDto(poll, user, null));
                }
            )
            .WithName("createPoll")
            .WithSummary("Creates a new tracked poll and enqueues an immediate sync job.")
            .Produces<SyncedPollDto>(StatusCodes.Status201Created)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        group
            .MapPatch(
                "/{id:guid}",
                async (
                    Guid id,
                    UpdatePollRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ITokenProtector tokenProtector,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var validationError = ValidateParticipantAndToken(
                        request.ParticipantName,
                        request.ParticipantEmail,
                        request.ProviderToken
                    );
                    if (validationError is not null)
                    {
                        return Results.BadRequest(new ApiErrorResponse(validationError));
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

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var poll = await db
                        .SyncedPolls.Include(p => p.PollGroup)
                        .FirstOrDefaultAsync(p => p.Id == id && p.UserId == user.Id, ct);
                    if (poll is null)
                    {
                        return Results.NotFound();
                    }

                    var needsResync = false;
                    var groupChanged = false;

                    if (request.ClearPollGroup)
                    {
                        if (poll.PollGroupId is not null)
                        {
                            poll.PollGroupId = null;
                            poll.PollGroup = null;
                            needsResync = true;
                            groupChanged = true;
                        }
                    }
                    else if (request.PollGroupId.HasValue)
                    {
                        var targetGroup = await db.PollGroups.FirstOrDefaultAsync(
                            g => g.Id == request.PollGroupId.Value && g.UserId == user.Id,
                            ct
                        );
                        if (targetGroup is null)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("Selected poll group was not found.")
                            );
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
                                poll.BufferBeforeMinutes = null;
                                poll.BufferAfterMinutes = null;
                            }

                            needsResync = true;
                            groupChanged = true;
                        }
                    }

                    if (groupChanged)
                    {
                        var newBucketGroupId = poll.PollGroupId;
                        var existingTargetBucketPolls = await db
                            .SyncedPolls.Where(p =>
                                p.UserId == user.Id
                                && p.PollGroupId == newBucketGroupId
                                && p.Id != poll.Id
                            )
                            .OrderBy(p => p.SortOrder)
                            .ThenByDescending(p => p.UpdatedAt)
                            .ThenBy(p => p.Id)
                            .ToListAsync(ct);

                        poll.SortOrder = 0;
                        for (var i = 0; i < existingTargetBucketPolls.Count; i++)
                        {
                            existingTargetBucketPolls[i].SortOrder = i + 1;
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
                        if (poll.ParticipantEmail is not null)
                        {
                            poll.ParticipantEmail = null;
                            needsResync = true;
                        }
                    }
                    else if (request.ParticipantEmail is not null)
                    {
                        var trimmedEmail = string.IsNullOrWhiteSpace(request.ParticipantEmail)
                            ? null
                            : request.ParticipantEmail.Trim();
                        if (poll.ParticipantEmail != trimmedEmail)
                        {
                            poll.ParticipantEmail = trimmedEmail;
                            needsResync = true;
                        }
                    }

                    if (request.ClearRespectWorkingHoursOverride)
                    {
                        if (poll.RespectWorkingHours is not null)
                        {
                            poll.RespectWorkingHours = null;
                            needsResync = true;
                        }
                    }
                    else if (
                        request.RespectWorkingHours.HasValue
                        && poll.RespectWorkingHours != request.RespectWorkingHours.Value
                    )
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
                    else if (
                        request.MarkBufferOverlapAsMaybe.HasValue
                        && SyncedPoll.SupportsBufferOverlapAsMaybe(poll.Provider)
                        && poll.MarkBufferOverlapAsMaybe != request.MarkBufferOverlapAsMaybe.Value
                    )
                    {
                        poll.MarkBufferOverlapAsMaybe = request.MarkBufferOverlapAsMaybe.Value;
                        needsResync = true;
                    }

                    if (request.ClearBufferBeforeOverride)
                    {
                        if (poll.BufferBeforeMinutes is not null)
                        {
                            poll.BufferBeforeMinutes = null;
                            needsResync = true;
                        }
                    }
                    else if (
                        request.BufferBeforeMinutes.HasValue
                        && poll.BufferBeforeMinutes != request.BufferBeforeMinutes.Value
                    )
                    {
                        poll.BufferBeforeMinutes = request.BufferBeforeMinutes.Value;
                        needsResync = true;
                    }

                    if (request.ClearBufferAfterOverride)
                    {
                        if (poll.BufferAfterMinutes is not null)
                        {
                            poll.BufferAfterMinutes = null;
                            needsResync = true;
                        }
                    }
                    else if (
                        request.BufferAfterMinutes.HasValue
                        && poll.BufferAfterMinutes != request.BufferAfterMinutes.Value
                    )
                    {
                        poll.BufferAfterMinutes = request.BufferAfterMinutes.Value;
                        needsResync = true;
                    }

                    if (request.ProviderToken is not null)
                    {
                        poll.EncryptedProviderToken = string.IsNullOrWhiteSpace(
                            request.ProviderToken
                        )
                            ? null
                            : tokenProtector.Protect(request.ProviderToken.Trim());
                        needsResync = true;
                    }

                    if (request.IsEnabled.HasValue && poll.IsEnabled != request.IsEnabled.Value)
                    {
                        poll.IsEnabled = request.IsEnabled.Value;
                        if (poll.IsEnabled)
                        {
                            if (poll.SyncStatus == PollSyncStatus.Archived)
                            {
                                poll.LatestCandidateEndAt = null;
                            }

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
                        backgroundJobs.Enqueue<IPollSyncJob>(job =>
                            job.SyncPollAsync(poll.Id, CancellationToken.None)
                        );
                    }

                    var latestAttempt = await db
                        .PollSyncAttempts.AsNoTracking()
                        .Where(a => a.SyncedPollId == poll.Id)
                        .OrderByDescending(a => a.StartedAt)
                        .FirstOrDefaultAsync(ct);

                    return Results.Ok(ToDto(poll, user, latestAttempt));
                }
            )
            .WithName("updatePoll")
            .WithSummary(
                "Updates a tracked poll's group membership, overrides, enabled state, or provider token."
            )
            .Produces<SyncedPollDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapPost(
                "/{id:guid}/sync",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var poll = await db.SyncedPolls.FirstOrDefaultAsync(
                        p => p.Id == id && p.UserId == user.Id,
                        ct
                    );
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

                    var jobId = backgroundJobs.Enqueue<IPollSyncJob>(job =>
                        job.SyncPollAsync(poll.Id, CancellationToken.None)
                    );
                    return Results.Accepted(
                        $"/api/polls/{poll.Id}",
                        new TriggerPollSyncResponse(poll.Id, jobId, PollSyncStatus.Pending)
                    );
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("retrySyncPoll")
            .WithSummary(
                "Resets error state and enqueues an immediate background sync job for a poll."
            )
            .Produces<TriggerPollSyncResponse>(StatusCodes.Status202Accepted)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapGet(
                "/{id:guid}/attempts",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var ownsPoll = await db.SyncedPolls.AnyAsync(
                        p => p.Id == id && p.UserId == user.Id,
                        ct
                    );
                    if (!ownsPoll)
                    {
                        return Results.NotFound();
                    }

                    var attempts = await db
                        .PollSyncAttempts.AsNoTracking()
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
                            a.ErrorMessage
                        ))
                        .ToListAsync(ct);

                    return Results.Ok(attempts);
                }
            )
            .WithName("getPollAttempts")
            .WithSummary("Returns the 20 most recent sync attempts for a poll.")
            .Produces<List<PollAttemptSummaryDto>>(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapDelete(
                "/{id:guid}",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var poll = await db.SyncedPolls.FirstOrDefaultAsync(
                        p => p.Id == id && p.UserId == user.Id,
                        ct
                    );
                    if (poll is null)
                    {
                        return Results.NotFound();
                    }

                    db.SyncedPolls.Remove(poll);
                    await db.SaveChangesAsync(ct);
                    return Results.NoContent();
                }
            )
            .WithName("deletePoll")
            .WithSummary("Deletes a tracked poll and its sync history.")
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapPut(
                "/reorder",
                async (
                    ReorderPollsRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var orderedIds = request.OrderedPollIds;
                    if (orderedIds is null || orderedIds.Count == 0)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("At least one poll ID is required.")
                        );
                    }

                    if (orderedIds.Count > MaxListLimit)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"At most {MaxListLimit} polls can be reordered at once."
                            )
                        );
                    }

                    var idSet = new HashSet<Guid>(orderedIds);
                    if (idSet.Count != orderedIds.Count)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Duplicate poll IDs are not allowed.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var targetGroupId = request.TargetPollGroupId;
                    if (targetGroupId.HasValue)
                    {
                        var groupExists = await db.PollGroups.AnyAsync(
                            g => g.Id == targetGroupId.Value && g.UserId == user.Id,
                            ct
                        );
                        if (!groupExists)
                        {
                            return Results.NotFound();
                        }
                    }

                    var relevantPolls = await db
                        .SyncedPolls.Where(p =>
                            p.UserId == user.Id
                            && (orderedIds.Contains(p.Id) || p.PollGroupId == targetGroupId)
                        )
                        .ToListAsync(ct);

                    var pollById = relevantPolls.ToDictionary(p => p.Id);
                    foreach (var pid in orderedIds)
                    {
                        if (!pollById.ContainsKey(pid))
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("One or more polls were not found.")
                            );
                        }
                    }

                    var now = clock.GetCurrentInstant();
                    var resyncIds = new List<Guid>();

                    for (var i = 0; i < orderedIds.Count; i++)
                    {
                        var poll = pollById[orderedIds[i]];
                        poll.SortOrder = i;

                        if (poll.PollGroupId != targetGroupId)
                        {
                            poll.PollGroupId = targetGroupId;
                            if (targetGroupId.HasValue && !request.KeepPollOverrides)
                            {
                                poll.ParticipantName = null;
                                poll.ParticipantEmail = null;
                                poll.RespectWorkingHours = null;
                                poll.MarkBufferOverlapAsMaybe = null;
                                poll.BufferBeforeMinutes = null;
                                poll.BufferAfterMinutes = null;
                            }

                            poll.UpdatedAt = now;
                            if (
                                poll.IsEnabled
                                && poll.SyncStatus != PollSyncStatus.Archived
                                && poll.SyncStatus != PollSyncStatus.ActionRequired
                            )
                            {
                                poll.SyncStatus = PollSyncStatus.Pending;
                                resyncIds.Add(poll.Id);
                            }
                        }
                    }

                    var remainingBucketPolls = relevantPolls
                        .Where(p => p.PollGroupId == targetGroupId && !idSet.Contains(p.Id))
                        .OrderBy(p => p.SortOrder)
                        .ThenByDescending(p => p.UpdatedAt)
                        .ThenBy(p => p.Id)
                        .ToList();

                    var nextSortOrder = orderedIds.Count;
                    foreach (var remaining in remainingBucketPolls)
                    {
                        remaining.SortOrder = nextSortOrder++;
                    }

                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateConcurrencyException)
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                "Poll order changed concurrently. Please refresh and try again."
                            )
                        );
                    }

                    foreach (var pollId in resyncIds)
                    {
                        backgroundJobs.Enqueue<IPollSyncJob>(job =>
                            job.SyncPollAsync(pollId, CancellationToken.None)
                        );
                    }

                    return Results.Ok(new ReorderPollsResponse(orderedIds.Count, resyncIds.Count));
                }
            )
            .WithName("reorderPolls")
            .WithSummary(
                "Reorders polls within a group or Ungrouped, moving any cross-group polls atomically and re-syncing only moved polls."
            )
            .Produces<ReorderPollsResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        return app;
    }

    private static string? ValidateParticipantAndToken(
        string? participantName,
        string? participantEmail,
        string? providerToken
    )
    {
        if (
            !string.IsNullOrWhiteSpace(participantName)
            && participantName.Trim().Length > MaxParticipantNameLength
        )
        {
            return $"Participant name must be {MaxParticipantNameLength} characters or fewer.";
        }

        if (!string.IsNullOrWhiteSpace(participantEmail))
        {
            var trimmedEmail = participantEmail.Trim();
            if (
                trimmedEmail.Length > MaxParticipantEmailLength
                || !EndpointHelpers.IsValidEmail(trimmedEmail)
            )
            {
                return "Participant email must be a valid email address.";
            }
        }

        if (
            !string.IsNullOrWhiteSpace(providerToken)
            && providerToken.Trim().Length > MaxProviderTokenLength
        )
        {
            return $"Provider token must be {MaxProviderTokenLength} characters or fewer.";
        }

        return null;
    }

    private static SyncedPollDto ToDto(SyncedPoll poll, User user, PollSyncAttempt? latestAttempt)
    {
        var userSettings = user.Settings ?? new UserSettings { UserId = user.Id };
        return new(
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
            !string.IsNullOrWhiteSpace(poll.ParticipantEmail),
            !string.IsNullOrEmpty(poll.EncryptedProviderToken),
            poll.ResolveEffectiveRespectWorkingHours(),
            poll.RespectWorkingHours.HasValue,
            poll.ResolveEffectiveMarkBufferOverlapAsMaybe(),
            poll.MarkBufferOverlapAsMaybe.HasValue,
            poll.ResolveEffectiveBufferBeforeMinutes(userSettings),
            poll.BufferBeforeMinutes.HasValue,
            poll.ResolveEffectiveBufferAfterMinutes(userSettings),
            poll.BufferAfterMinutes.HasValue,
            poll.IsEnabled,
            poll.SortOrder,
            poll.SyncStatus,
            poll.LastErrorCode,
            poll.LastErrorMessage,
            poll.ConsecutiveFailures,
            poll.ResolveEarliestSlotStart(),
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
                    latestAttempt.ErrorMessage
                )
        );
    }
}
