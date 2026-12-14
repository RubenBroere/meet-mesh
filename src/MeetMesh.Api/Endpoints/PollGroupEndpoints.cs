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
        List<PollGroupCalendarRule>? CalendarRules);

    public sealed record AssignPollsToGroupRequest(
        List<Guid> PollIds,
        bool KeepPollOverrides = false);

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
        int PollCount,
        Instant CreatedAt,
        Instant UpdatedAt);

    public static IEndpointRouteBuilder MapPollGroupEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/poll-groups").RequireAuthorization();

        group.MapGet("", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var groups = await db.PollGroups
                .AsNoTracking()
                .Where(g => g.UserId == user.Id)
                .OrderBy(g => g.Name)
                .Select(g => new
                {
                    Group = g,
                    PollCount = g.Polls.Count(p => p.SyncStatus != PollSyncStatus.Archived)
                })
                .ToListAsync(ct);

            return Results.Ok(groups.Select(x => ToDto(x.Group, x.PollCount)));
        });

        group.MapPost("", async (
            UpsertPollGroupRequest request,
            ClaimsPrincipal principal,
            HttpContext httpContext,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var (valid, error, normalized) = ValidateAndNormalize(request);
            if (!valid || normalized is null)
            {
                return Results.BadRequest(new { error });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var duplicateName = await db.PollGroups.AnyAsync(
                g => g.UserId == user.Id && g.Name.ToLower() == normalized.Name.ToLower(),
                ct);
            if (duplicateName)
            {
                return Results.Conflict(new { error = $"A poll group named '{normalized.Name}' already exists." });
            }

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
                DefaultMarkBufferOverlapAsMaybe = normalized.DefaultMarkBufferOverlapAsMaybe,
                ParticipantNameOverride = normalized.ParticipantNameOverride,
                ParticipantEmailOverride = normalized.ParticipantEmailOverride,
                UseCustomCalendarSelection = normalized.UseCustomCalendarSelection,
                CalendarRules = normalized.CalendarRules,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.PollGroups.Add(entity);
            await db.SaveChangesAsync(ct);

            await TrySyncWatchChannelsAsync(calendarProvider, user.Id, httpContext, options.Value, loggerFactory, ct);

            return Results.Created($"/api/poll-groups/{entity.Id}", ToDto(entity, 0));
        });

        group.MapPut("/{id:guid}", async (
            Guid id,
            UpsertPollGroupRequest request,
            ClaimsPrincipal principal,
            HttpContext httpContext,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IBackgroundJobClient backgroundJobs,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var (valid, error, normalized) = ValidateAndNormalize(request);
            if (!valid || normalized is null)
            {
                return Results.BadRequest(new { error });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var entity = await db.PollGroups.FirstOrDefaultAsync(g => g.Id == id && g.UserId == user.Id, ct);
            if (entity is null)
            {
                return Results.NotFound();
            }

            var duplicateName = await db.PollGroups.AnyAsync(
                g => g.UserId == user.Id && g.Id != id && g.Name.ToLower() == normalized.Name.ToLower(),
                ct);
            if (duplicateName)
            {
                return Results.Conflict(new { error = $"A poll group named '{normalized.Name}' already exists." });
            }

            entity.Name = normalized.Name;
            entity.Description = normalized.Description;
            entity.UseCustomWorkingHours = normalized.UseCustomWorkingHours;
            entity.WeeklyWindows = normalized.WeeklyWindows;
            entity.BufferBeforeMinutes = normalized.BufferBeforeMinutes;
            entity.BufferAfterMinutes = normalized.BufferAfterMinutes;
            entity.DefaultRespectWorkingHours = normalized.DefaultRespectWorkingHours;
            entity.DefaultMarkBufferOverlapAsMaybe = normalized.DefaultMarkBufferOverlapAsMaybe;
            entity.ParticipantNameOverride = normalized.ParticipantNameOverride;
            entity.ParticipantEmailOverride = normalized.ParticipantEmailOverride;
            entity.UseCustomCalendarSelection = normalized.UseCustomCalendarSelection;
            entity.CalendarRules = normalized.CalendarRules;
            entity.UpdatedAt = clock.GetCurrentInstant();

            await db.SaveChangesAsync(ct);

            await TrySyncWatchChannelsAsync(calendarProvider, user.Id, httpContext, options.Value, loggerFactory, ct);

            var activePollIds = await db.SyncedPolls
                .AsNoTracking()
                .Where(p => p.UserId == user.Id &&
                            p.PollGroupId == entity.Id &&
                            p.IsEnabled &&
                            p.SyncStatus != PollSyncStatus.Archived)
                .Select(p => p.Id)
                .ToListAsync(ct);

            foreach (var pollId in activePollIds)
            {
                backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(pollId, CancellationToken.None));
            }

            var pollCount = await db.SyncedPolls.CountAsync(
                p => p.UserId == user.Id && p.PollGroupId == entity.Id && p.SyncStatus != PollSyncStatus.Archived,
                ct);

            return Results.Ok(new
            {
                group = ToDto(entity, pollCount),
                resyncedPolls = activePollIds.Count
            });
        });

        group.MapDelete("/{id:guid}", async (
            Guid id,
            ClaimsPrincipal principal,
            HttpContext httpContext,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IBackgroundJobClient backgroundJobs,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var entity = await db.PollGroups.FirstOrDefaultAsync(g => g.Id == id && g.UserId == user.Id, ct);
            if (entity is null)
            {
                return Results.NotFound();
            }

            var affectedPolls = await db.SyncedPolls
                .Where(p => p.UserId == user.Id && p.PollGroupId == entity.Id)
                .ToListAsync(ct);

            var now = clock.GetCurrentInstant();
            var resyncIds = new List<Guid>();
            foreach (var poll in affectedPolls)
            {
                poll.PollGroupId = null;
                poll.UpdatedAt = now;
                if (poll.IsEnabled && poll.SyncStatus != PollSyncStatus.Archived)
                {
                    poll.SyncStatus = PollSyncStatus.Pending;
                    resyncIds.Add(poll.Id);
                }
            }

            db.PollGroups.Remove(entity);
            await db.SaveChangesAsync(ct);

            await TrySyncWatchChannelsAsync(calendarProvider, user.Id, httpContext, options.Value, loggerFactory, ct);

            foreach (var pollId in resyncIds)
            {
                backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(pollId, CancellationToken.None));
            }

            return Results.NoContent();
        });

        group.MapPost("/{id:guid}/polls", async (
            Guid id,
            AssignPollsToGroupRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var exists = await db.PollGroups.AnyAsync(g => g.Id == id && g.UserId == user.Id, ct);
            if (!exists)
            {
                return Results.NotFound();
            }

            var targetIds = (request.PollIds ?? []).Distinct().ToList();
            if (targetIds.Count == 0)
            {
                return Results.Ok(new { assigned = 0, resyncedPolls = 0 });
            }

            var polls = await db.SyncedPolls
                .Where(p => p.UserId == user.Id && targetIds.Contains(p.Id))
                .ToListAsync(ct);

            var now = clock.GetCurrentInstant();
            var resyncIds = new List<Guid>();
            foreach (var poll in polls)
            {
                poll.PollGroupId = id;
                if (!request.KeepPollOverrides)
                {
                    poll.ParticipantName = null;
                    poll.ParticipantEmail = null;
                    poll.RespectWorkingHours = null;
                    poll.MarkBufferOverlapAsMaybe = null;
                }

                poll.UpdatedAt = now;
                if (poll.IsEnabled && poll.SyncStatus != PollSyncStatus.Archived)
                {
                    poll.SyncStatus = PollSyncStatus.Pending;
                    resyncIds.Add(poll.Id);
                }
            }

            await db.SaveChangesAsync(ct);

            foreach (var pollId in resyncIds)
            {
                backgroundJobs.Enqueue<IPollSyncJob>(job => job.SyncPollAsync(pollId, CancellationToken.None));
            }

            return Results.Ok(new { assigned = polls.Count, resyncedPolls = resyncIds.Count });
        });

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
        List<PollGroupCalendarRule> CalendarRules);

    private static (bool IsValid, string? Error, NormalizedPollGroup? Normalized) ValidateAndNormalize(
        UpsertPollGroupRequest request)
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

        var description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (description is { Length: > 500 })
        {
            return (false, "Description must be 500 characters or fewer.", null);
        }

        if (request.BufferBeforeMinutes is < 0 or > 180 || request.BufferAfterMinutes is < 0 or > 180)
        {
            return (false, "Buffer minutes must be between 0 and 180.", null);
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
        if (participantEmail is { Length: > 320 })
        {
            return (false, "Participant email override must be 320 characters or fewer.", null);
        }

        var normalizedRules = new List<PollGroupCalendarRule>();
        foreach (var rawRule in request.CalendarRules ?? [])
        {
            var key = rawRule.CalendarKey?.Trim();
            if (string.IsNullOrWhiteSpace(key))
            {
                continue;
            }

            if (!Enum.IsDefined(rawRule.SourceKind))
            {
                return (false, $"Invalid calendar source kind '{rawRule.SourceKind}'.", null);
            }

            if (!Enum.IsDefined(rawRule.EventFilterFields))
            {
                return (false, $"Invalid event filter field scope '{rawRule.EventFilterFields}'.", null);
            }

            string? normInclude = null;
            string? normExclude = null;
            if (!rawRule.InheritGlobalFilter)
            {
                var (regexValid, regexError, inc, exc) = CalendarEventFilter.Validate(
                    rawRule.IncludeEventRegex,
                    rawRule.ExcludeEventRegex);
                if (!regexValid)
                {
                    return (false, $"Calendar rule '{key}': {regexError}", null);
                }

                normInclude = inc;
                normExclude = exc;
            }

            normalizedRules.Add(new PollGroupCalendarRule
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
                IgnoreAllDayEvents = !rawRule.InheritGlobalFilter && rawRule.IgnoreAllDayEvents
            });
        }

        return (true, null, new NormalizedPollGroup(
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
            normalizedRules));
    }

    private static async Task TrySyncWatchChannelsAsync(
        ICalendarProvider calendarProvider,
        Guid userId,
        HttpContext httpContext,
        MeetMeshOptions options,
        ILoggerFactory loggerFactory,
        CancellationToken ct)
    {
        try
        {
            var baseUrl = !string.IsNullOrWhiteSpace(options.PublicBaseUrl)
                ? options.PublicBaseUrl.TrimEnd('/')
                : $"{httpContext.Request.Scheme}://{httpContext.Request.Host}";
            var webhookUri = new Uri($"{baseUrl}/api/webhooks/google");
            await calendarProvider.SyncWatchChannelsAsync(userId, webhookUri, ct);
        }
        catch (Exception ex)
        {
            loggerFactory.CreateLogger("MeetMesh.PollGroups")
                .LogWarning(ex, "Could not sync Google Calendar watch channels after poll group update for user {UserId}", userId);
        }
    }

    private static PollGroupDto ToDto(PollGroup g, int pollCount) => new(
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
        pollCount,
        g.CreatedAt,
        g.UpdatedAt);
}
