using System.Security.Claims;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class PollGroupEndpoints
{
    private const int MaxCalendarRulesCount = 100;
    private const int MaxCalendarKeyLength = 320;
    private const int MaxWeeklyWindowsCount = 250;
    private const int MaxBulkAssignPollsCount = 200;
    private const int MaxReorderGroupsCount = 200;

    public sealed record UpsertPollGroupRequest(
        string Name,
        string? Description,
        bool UseCustomWorkingHours,
        List<DailyWorkingWindow>? WeeklyWindows,
        int? BufferBeforeMinutes,
        int? BufferAfterMinutes,
        bool DefaultRespectWorkingHours,
        bool DefaultMarkBufferOverlapAsMaybe,
        string? ParticipantNameOverride,
        string? ParticipantEmailOverride,
        bool UseCustomCalendarSelection,
        List<PollGroupCalendarRule> CalendarRules
    );

    public sealed record AssignPollsToGroupRequest(
        List<Guid> PollIds,
        bool KeepPollOverrides = false
    );

    public sealed record ReorderPollGroupsRequest(List<Guid> GroupIds);

    public sealed record PollGroupDto(
        Guid Id,
        string Name,
        string? Description,
        bool UseCustomWorkingHours,
        List<DailyWorkingWindow>? WeeklyWindows,
        int? BufferBeforeMinutes,
        int? BufferAfterMinutes,
        bool DefaultRespectWorkingHours,
        bool DefaultMarkBufferOverlapAsMaybe,
        string? ParticipantNameOverride,
        string? ParticipantEmailOverride,
        bool UseCustomCalendarSelection,
        List<PollGroupCalendarRule> CalendarRules,
        int SortOrder,
        int PollCount,
        Instant CreatedAt,
        Instant UpdatedAt
    );

    public static IEndpointRouteBuilder MapPollGroupEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/poll-groups").RequireAuthorization().WithTags("PollGroups");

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
                    var groups = await db
                        .PollGroups.AsNoTracking()
                        .Where(g => g.UserId == user.Id)
                        .OrderBy(g => g.SortOrder)
                        .ThenBy(g => g.Name)
                        .ThenBy(g => g.Id)
                        .Select(g => new
                        {
                            Group = g,
                            PollCount = g.Polls.Count(p => p.SyncStatus != PollSyncStatus.Archived),
                        })
                        .ToListAsync(ct);

                    return Results.Ok(groups.Select(x => ToDto(x.Group, x.PollCount)).ToList());
                }
            )
            .WithName("getPollGroups")
            .WithSummary("Lists the current user's poll groups with active poll counts and rules.")
            .Produces<List<PollGroupDto>>(StatusCodes.Status200OK);

        group
            .MapPost(
                "",
                async (
                    UpsertPollGroupRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var (valid, error, normalized) = ValidateAndNormalize(request);
                    if (!valid || normalized is null)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(error ?? "Invalid poll group request.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var normalizedLowerName = normalized.Name.ToLowerInvariant();
#pragma warning disable CA1311, CA1862 // EF Core translates .ToLower() to SQL lower(name) matching ix_poll_groups_user_id_lower_name
                    var duplicateName = await db.PollGroups.AnyAsync(
                        g => g.UserId == user.Id && g.Name.ToLower() == normalizedLowerName,
                        ct
                    );
#pragma warning restore CA1311, CA1862
                    if (duplicateName)
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                $"A poll group named '{normalized.Name}' already exists."
                            )
                        );
                    }

                    var maxSortOrder = await db
                        .PollGroups.Where(g => g.UserId == user.Id)
                        .MaxAsync(g => (int?)g.SortOrder, ct);

                    var now = clock.GetCurrentInstant();
                    var entity = new PollGroup
                    {
                        UserId = user.Id,
                        Name = normalized.Name,
                        Description = normalized.Description,
                        UseCustomWorkingHours = normalized.UseCustomWorkingHours,
                        WeeklyWindows = normalized.WeeklyWindows,
                        BufferBeforeMinutes = normalized.BufferBeforeMinutes,
                        BufferAfterMinutes = normalized.BufferAfterMinutes,
                        DefaultRespectWorkingHours = normalized.DefaultRespectWorkingHours,
                        DefaultMarkBufferOverlapAsMaybe =
                            normalized.DefaultMarkBufferOverlapAsMaybe,
                        ParticipantNameOverride = normalized.ParticipantNameOverride,
                        ParticipantEmailOverride = normalized.ParticipantEmailOverride,
                        UseCustomCalendarSelection = normalized.UseCustomCalendarSelection,
                        CalendarRules = normalized.CalendarRules,
                        SortOrder = (maxSortOrder ?? -1) + 1,
                        CreatedAt = now,
                        UpdatedAt = now,
                    };

                    db.PollGroups.Add(entity);
                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                $"A poll group named '{normalized.Name}' already exists."
                            )
                        );
                    }

                    await scheduleCache.InvalidateUserAsync(user.Id, ct);
                    await TrySyncWatchChannelsAsync(
                        calendarProvider,
                        user.Id,
                        httpContext,
                        options.Value,
                        loggerFactory,
                        ct
                    );

                    return Results.Created($"/api/poll-groups/{entity.Id}", ToDto(entity, 0));
                }
            )
            .WithName("createPollGroup")
            .WithSummary(
                "Creates a new poll group with custom working hours, buffers, identity, or calendar rules."
            )
            .Produces<PollGroupDto>(StatusCodes.Status201Created)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        group
            .MapPut(
                "/{id:guid}",
                async (
                    Guid id,
                    UpsertPollGroupRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var (valid, error, normalized) = ValidateAndNormalize(request);
                    if (!valid || normalized is null)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(error ?? "Invalid poll group request.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var entity = await db.PollGroups.FirstOrDefaultAsync(
                        g => g.Id == id && g.UserId == user.Id,
                        ct
                    );
                    if (entity is null)
                    {
                        return Results.NotFound();
                    }

                    var normalizedLowerName = normalized.Name.ToLowerInvariant();
#pragma warning disable CA1311, CA1862 // EF Core translates .ToLower() to SQL lower(name) matching ix_poll_groups_user_id_lower_name
                    var duplicateName = await db.PollGroups.AnyAsync(
                        g =>
                            g.UserId == user.Id
                            && g.Id != id
                            && g.Name.ToLower() == normalizedLowerName,
                        ct
                    );
#pragma warning restore CA1311, CA1862
                    if (duplicateName)
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                $"A poll group named '{normalized.Name}' already exists."
                            )
                        );
                    }

                    entity.Name = normalized.Name;
                    entity.Description = normalized.Description;
                    entity.UseCustomWorkingHours = normalized.UseCustomWorkingHours;
                    entity.WeeklyWindows = normalized.WeeklyWindows;
                    entity.BufferBeforeMinutes = normalized.BufferBeforeMinutes;
                    entity.BufferAfterMinutes = normalized.BufferAfterMinutes;
                    entity.DefaultRespectWorkingHours = normalized.DefaultRespectWorkingHours;
                    entity.DefaultMarkBufferOverlapAsMaybe =
                        normalized.DefaultMarkBufferOverlapAsMaybe;
                    entity.ParticipantNameOverride = normalized.ParticipantNameOverride;
                    entity.ParticipantEmailOverride = normalized.ParticipantEmailOverride;
                    entity.UseCustomCalendarSelection = normalized.UseCustomCalendarSelection;
                    entity.CalendarRules = normalized.CalendarRules;
                    entity.UpdatedAt = clock.GetCurrentInstant();

                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse(
                                $"A poll group named '{normalized.Name}' already exists."
                            )
                        );
                    }

                    await scheduleCache.InvalidateUserAsync(user.Id, ct);
                    await TrySyncWatchChannelsAsync(
                        calendarProvider,
                        user.Id,
                        httpContext,
                        options.Value,
                        loggerFactory,
                        ct
                    );

                    var resyncedCount = await EndpointHelpers.EnqueueActivePollsAsync(
                        db,
                        backgroundJobs,
                        clock,
                        user.Id,
                        pollGroupId: entity.Id,
                        ct: ct
                    );

                    var pollCount = await db.SyncedPolls.CountAsync(
                        p =>
                            p.UserId == user.Id
                            && p.PollGroupId == entity.Id
                            && p.SyncStatus != PollSyncStatus.Archived,
                        ct
                    );

                    return Results.Ok(
                        new UpdatePollGroupResponse(ToDto(entity, pollCount), resyncedCount)
                    );
                }
            )
            .WithName("updatePollGroup")
            .WithSummary(
                "Updates a poll group, refreshes Google watch channels, and re-syncs member polls."
            )
            .Produces<UpdatePollGroupResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        group
            .MapDelete(
                "/{id:guid}",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var entity = await db.PollGroups.FirstOrDefaultAsync(
                        g => g.Id == id && g.UserId == user.Id,
                        ct
                    );
                    if (entity is null)
                    {
                        return Results.NotFound();
                    }

                    var affectedPolls = await db
                        .SyncedPolls.Where(p => p.UserId == user.Id && p.PollGroupId == entity.Id)
                        .OrderBy(p => p.SortOrder)
                        .ThenByDescending(p => p.UpdatedAt)
                        .ThenBy(p => p.Id)
                        .ToListAsync(ct);

                    var maxUngroupedSortOrder = await db
                        .SyncedPolls.Where(p => p.UserId == user.Id && p.PollGroupId == null)
                        .MaxAsync(p => (int?)p.SortOrder, ct);
                    var nextUngroupedSortOrder = (maxUngroupedSortOrder ?? -1) + 1;

                    var now = clock.GetCurrentInstant();
                    var resyncIds = new List<Guid>();
                    foreach (var poll in affectedPolls)
                    {
                        poll.PollGroupId = null;
                        poll.SortOrder = nextUngroupedSortOrder++;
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

                    db.PollGroups.Remove(entity);
                    await db.SaveChangesAsync(ct);
                    await scheduleCache.InvalidateUserAsync(user.Id, ct);

                    await TrySyncWatchChannelsAsync(
                        calendarProvider,
                        user.Id,
                        httpContext,
                        options.Value,
                        loggerFactory,
                        ct
                    );

                    foreach (var pollId in resyncIds)
                    {
                        backgroundJobs.Enqueue<IPollSyncJob>(job =>
                            job.SyncPollAsync(pollId, CancellationToken.None)
                        );
                    }

                    return Results.NoContent();
                }
            )
            .WithName("deletePollGroup")
            .WithSummary(
                "Deletes a poll group, detaches its polls back to global defaults, and re-syncs affected polls."
            )
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapPost(
                "/{id:guid}/polls",
                async (
                    Guid id,
                    AssignPollsToGroupRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var exists = await db.PollGroups.AnyAsync(
                        g => g.Id == id && g.UserId == user.Id,
                        ct
                    );
                    if (!exists)
                    {
                        return Results.NotFound();
                    }

                    var targetIds = (request.PollIds ?? []).Distinct().ToList();
                    if (targetIds.Count > MaxBulkAssignPollsCount)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"At most {MaxBulkAssignPollsCount} polls can be assigned at once."
                            )
                        );
                    }

                    if (targetIds.Count == 0)
                    {
                        return Results.Ok(new AssignPollsToGroupResponse(0, 0));
                    }

                    var polls = await db
                        .SyncedPolls.Where(p => p.UserId == user.Id && targetIds.Contains(p.Id))
                        .ToListAsync(ct);

                    var maxGroupSortOrder = await db
                        .SyncedPolls.Where(p => p.UserId == user.Id && p.PollGroupId == id)
                        .MaxAsync(p => (int?)p.SortOrder, ct);
                    var nextGroupSortOrder = (maxGroupSortOrder ?? -1) + 1;

                    var now = clock.GetCurrentInstant();
                    var resyncIds = new List<Guid>();
                    foreach (var poll in polls)
                    {
                        if (poll.PollGroupId != id)
                        {
                            poll.SortOrder = nextGroupSortOrder++;
                        }

                        poll.PollGroupId = id;
                        if (!request.KeepPollOverrides)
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

                    await db.SaveChangesAsync(ct);

                    foreach (var pollId in resyncIds)
                    {
                        backgroundJobs.Enqueue<IPollSyncJob>(job =>
                            job.SyncPollAsync(pollId, CancellationToken.None)
                        );
                    }

                    return Results.Ok(new AssignPollsToGroupResponse(polls.Count, resyncIds.Count));
                }
            )
            .WithName("assignPollsToGroup")
            .WithSummary("Bulk-assigns existing polls to a poll group and re-syncs affected polls.")
            .Produces<AssignPollsToGroupResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapPut(
                "/reorder",
                async (
                    ReorderPollGroupsRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var groupIds = request.GroupIds;
                    if (groupIds is null || groupIds.Count == 0)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("At least one poll group ID is required.")
                        );
                    }

                    if (groupIds.Count > MaxReorderGroupsCount)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"At most {MaxReorderGroupsCount} poll groups can be reordered at once."
                            )
                        );
                    }

                    var idSet = new HashSet<Guid>(groupIds);
                    if (idSet.Count != groupIds.Count)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Duplicate poll group IDs are not allowed.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var userGroups = await db
                        .PollGroups.Where(g => g.UserId == user.Id)
                        .OrderBy(g => g.SortOrder)
                        .ThenBy(g => g.Name)
                        .ThenBy(g => g.Id)
                        .ToListAsync(ct);

                    var groupById = userGroups.ToDictionary(g => g.Id);
                    foreach (var gid in groupIds)
                    {
                        if (!groupById.ContainsKey(gid))
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("One or more poll groups were not found.")
                            );
                        }
                    }

                    var nextOrder = 0;
                    foreach (var gid in groupIds)
                    {
                        groupById[gid].SortOrder = nextOrder++;
                    }

                    foreach (var remaining in userGroups)
                    {
                        if (!idSet.Contains(remaining.Id))
                        {
                            remaining.SortOrder = nextOrder++;
                        }
                    }

                    await db.SaveChangesAsync(ct);
                    return Results.NoContent();
                }
            )
            .WithName("reorderPollGroups")
            .WithSummary(
                "Persists custom display ordering for the current user's poll groups without re-syncing polls."
            )
            .Produces(StatusCodes.Status204NoContent)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        return app;
    }

    private sealed record NormalizedPollGroup(
        string Name,
        string? Description,
        bool UseCustomWorkingHours,
        List<DailyWorkingWindow>? WeeklyWindows,
        int? BufferBeforeMinutes,
        int? BufferAfterMinutes,
        bool DefaultRespectWorkingHours,
        bool DefaultMarkBufferOverlapAsMaybe,
        string? ParticipantNameOverride,
        string? ParticipantEmailOverride,
        bool UseCustomCalendarSelection,
        List<PollGroupCalendarRule> CalendarRules
    );

    private static (
        bool IsValid,
        string? Error,
        NormalizedPollGroup? Normalized
    ) ValidateAndNormalize(UpsertPollGroupRequest request)
    {
        var name = request.Name?.Trim();
        if (string.IsNullOrWhiteSpace(name))
        {
            return (false, "Poll group name is required.", null);
        }

        if (name.Length > 120)
        {
            return (false, "Poll group name must be 120 characters or fewer.", null);
        }

        var description = string.IsNullOrWhiteSpace(request.Description)
            ? null
            : request.Description.Trim();
        if (description is { Length: > 500 })
        {
            return (false, "Description must be 500 characters or fewer.", null);
        }

        if (
            request.BufferBeforeMinutes is < 0 or > 180
            || request.BufferAfterMinutes is < 0 or > 180
        )
        {
            return (false, "Buffer minutes must be between 0 and 180.", null);
        }

        if (request.WeeklyWindows is { Count: > MaxWeeklyWindowsCount })
        {
            return (
                false,
                $"At most {MaxWeeklyWindowsCount} working-hours entries are allowed.",
                null
            );
        }

        List<DailyWorkingWindow>? weeklyWindows = null;
        if (request.UseCustomWorkingHours)
        {
            if (!AvailabilityEngine.ValidateWeeklyWindows(request.WeeklyWindows, out var winError))
            {
                return (false, winError, null);
            }

            weeklyWindows = request.WeeklyWindows;
        }
        else if (request.WeeklyWindows is { Count: > 0 })
        {
            if (!AvailabilityEngine.ValidateWeeklyWindows(request.WeeklyWindows, out var winError))
            {
                return (false, winError, null);
            }

            weeklyWindows = request.WeeklyWindows;
        }

        var participantName = string.IsNullOrWhiteSpace(request.ParticipantNameOverride)
            ? null
            : request.ParticipantNameOverride.Trim();
        if (participantName is { Length: > 200 })
        {
            return (false, "Participant name override must be 200 characters or fewer.", null);
        }

        var participantEmail = string.IsNullOrWhiteSpace(request.ParticipantEmailOverride)
            ? null
            : request.ParticipantEmailOverride.Trim();
        if (participantEmail is not null && !EndpointHelpers.IsValidEmail(participantEmail))
        {
            return (false, "Participant email override must be a valid email address.", null);
        }

        var rawRules = request.CalendarRules ?? [];
        if (rawRules.Count > MaxCalendarRulesCount)
        {
            return (
                false,
                $"At most {MaxCalendarRulesCount} calendar rules are allowed per poll group.",
                null
            );
        }

        var normalizedRules = new List<PollGroupCalendarRule>();
        foreach (var rawRule in rawRules)
        {
            if (rawRule is null)
            {
                continue;
            }

            var key = rawRule.CalendarKey?.Trim();
            if (string.IsNullOrWhiteSpace(key))
            {
                continue;
            }

            if (key.Length > MaxCalendarKeyLength)
            {
                return (
                    false,
                    $"Calendar rule key exceeds {MaxCalendarKeyLength} characters.",
                    null
                );
            }

            if (!Enum.IsDefined(rawRule.SourceKind))
            {
                return (false, $"Invalid calendar source kind '{rawRule.SourceKind}'.", null);
            }

            if (!Enum.IsDefined(rawRule.EventFilterFields))
            {
                return (
                    false,
                    $"Invalid event filter field scope '{rawRule.EventFilterFields}'.",
                    null
                );
            }

            string? normInclude = null;
            string? normExclude = null;
            if (!rawRule.InheritGlobalFilter)
            {
                var (regexValid, regexError, inc, exc) = CalendarEventFilter.Validate(
                    rawRule.IncludeEventRegex,
                    rawRule.ExcludeEventRegex
                );
                if (!regexValid)
                {
                    return (false, $"Calendar rule '{key}': {regexError}", null);
                }

                normInclude = inc;
                normExclude = exc;
            }

            normalizedRules.Add(
                new PollGroupCalendarRule
                {
                    SourceKind = rawRule.SourceKind,
                    CalendarKey = key,
                    IsIncluded = rawRule.IsIncluded,
                    InheritGlobalFilter = rawRule.InheritGlobalFilter,
                    IncludeEventRegex = normInclude,
                    ExcludeEventRegex = normExclude,
                    EventFilterFields = rawRule.InheritGlobalFilter
                        ? CalendarEventFilterFields.SummaryOnly
                        : rawRule.EventFilterFields,
                    IgnoreAllDayEvents = !rawRule.InheritGlobalFilter && rawRule.IgnoreAllDayEvents,
                }
            );
        }

        return (
            true,
            null,
            new NormalizedPollGroup(
                name,
                description,
                request.UseCustomWorkingHours,
                weeklyWindows,
                request.BufferBeforeMinutes,
                request.BufferAfterMinutes,
                request.DefaultRespectWorkingHours,
                request.DefaultMarkBufferOverlapAsMaybe,
                participantName,
                participantEmail,
                request.UseCustomCalendarSelection,
                normalizedRules
            )
        );
    }

    private static async Task TrySyncWatchChannelsAsync(
        ICalendarProvider calendarProvider,
        Guid userId,
        HttpContext httpContext,
        MeetMeshOptions options,
        ILoggerFactory loggerFactory,
        CancellationToken ct
    )
    {
        try
        {
            var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options);
            await calendarProvider.SyncWatchChannelsAsync(userId, webhookUri, ct);
        }
        catch (Exception ex)
        {
            loggerFactory
                .CreateLogger("MeetMesh.PollGroups")
                .LogWarning(
                    ex,
                    "Could not sync Google Calendar watch channels after poll group update for user {UserId}",
                    userId
                );
        }
    }

    private static PollGroupDto ToDto(PollGroup g, int pollCount) =>
        new(
            g.Id,
            g.Name,
            g.Description,
            g.UseCustomWorkingHours,
            g.WeeklyWindows,
            g.BufferBeforeMinutes,
            g.BufferAfterMinutes,
            g.DefaultRespectWorkingHours,
            g.DefaultMarkBufferOverlapAsMaybe,
            g.ParticipantNameOverride,
            g.ParticipantEmailOverride,
            g.UseCustomCalendarSelection,
            g.CalendarRules ?? [],
            g.SortOrder,
            pollCount,
            g.CreatedAt,
            g.UpdatedAt
        );
}
