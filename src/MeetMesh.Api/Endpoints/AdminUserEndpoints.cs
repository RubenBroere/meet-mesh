using System.Security.Claims;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class AdminUserEndpoints
{
    public static IEndpointRouteBuilder MapAdminUserEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/admin/users")
            .WithTags("AdminUsers")
            .RequireAuthorization(LocalAuthExtensions.AdminPolicy);

        group
            .MapGet("/", async (MeetMeshDbContext db, IClock clock, CancellationToken ct) =>
            {
                var now = clock.GetCurrentInstant();

                var users = await db
                    .Users.AsNoTracking()
                    .OrderBy(u => u.CreatedAt)
                    .Select(u => new AdminUserDto(
                        u.Id,
                        u.Email,
                        u.DisplayName,
                        u.IsAdmin,
                        u.IsActive,
                        u.CreatedAt,
                        u.LastLoginAt
                    ))
                    .ToListAsync(ct);

                var pendingInvites = await db
                    .UserActionTokens.AsNoTracking()
                    .Where(t =>
                        t.Purpose == UserActionTokenPurpose.Invite
                        && t.ConsumedAt == null
                        && t.RevokedAt == null
                        && t.ExpiresAt > now
                    )
                    .OrderByDescending(t => t.CreatedAt)
                    .Select(t => new PendingInviteDto(
                        t.Id,
                        t.Email,
                        t.DisplayName,
                        t.IsAdmin,
                        t.CreatedAt,
                        t.ExpiresAt
                    ))
                    .ToListAsync(ct);

                return Results.Ok(new AdminUsersOverviewDto(users, pendingInvites));
            })
            .WithName("getAdminUsers")
            .WithSummary(
                "Lists all MeetMesh user accounts and active pending invitations (admin only)."
            )
            .Produces<AdminUsersOverviewDto>(StatusCodes.Status200OK);

        group
            .MapPost(
                "/invites",
                async (
                    CreateInviteRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IOptions<MeetMeshOptions> options,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var admin = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var normalizedEmail = request.Email?.Trim().ToLowerInvariant() ?? string.Empty;

                    if (!EndpointHelpers.IsValidEmail(normalizedEmail))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Please enter a valid email address.")
                        );
                    }

                    if (await db.Users.AnyAsync(u => u.Email == normalizedEmail, ct))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse("A user with this email address already exists.")
                        );
                    }

                    var displayName = string.IsNullOrWhiteSpace(request.DisplayName)
                        ? null
                        : request.DisplayName.Trim();
                    if (displayName is not null && displayName.Length > 200)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Display name must be at most 200 characters.")
                        );
                    }

                    var now = clock.GetCurrentInstant();
                    var expiryHours = Math.Clamp(options.Value.InviteTokenExpiryHours, 1, 720);

                    // Revoke any older unconsumed invites for the same email
                    var existingInvites = await db
                        .UserActionTokens.Where(t =>
                            t.Purpose == UserActionTokenPurpose.Invite
                            && t.Email == normalizedEmail
                            && t.ConsumedAt == null
                            && t.RevokedAt == null
                        )
                        .ToListAsync(ct);

                    foreach (var old in existingInvites)
                    {
                        old.RevokedAt = now;
                    }

                    var (plainToken, tokenHash) = hasher.GenerateActionToken();
                    var invite = new UserActionToken
                    {
                        TokenHash = tokenHash,
                        Purpose = UserActionTokenPurpose.Invite,
                        Email = normalizedEmail,
                        DisplayName = displayName,
                        IsAdmin = request.IsAdmin,
                        CreatedByUserId = admin.Id,
                        CreatedAt = now,
                        ExpiresAt = now + Duration.FromHours(expiryHours),
                    };

                    db.UserActionTokens.Add(invite);
                    await db.SaveChangesAsync(ct);

                    var baseUrl = EndpointHelpers.ResolveBaseUrl(httpContext, options.Value);
                    var inviteUrl = $"{baseUrl}/login#invite={Uri.EscapeDataString(plainToken)}";

                    return Results.Created(
                        $"/api/admin/users/invites/{invite.Id}",
                        new CreateInviteResponse(
                            new PendingInviteDto(
                                invite.Id,
                                invite.Email,
                                invite.DisplayName,
                                invite.IsAdmin,
                                invite.CreatedAt,
                                invite.ExpiresAt
                            ),
                            inviteUrl
                        )
                    );
                }
            )
            .WithName("createUserInvite")
            .WithSummary("Creates a single-use expiring invite link for a new user (admin only).")
            .Produces<CreateInviteResponse>(StatusCodes.Status201Created)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        group
            .MapDelete(
                "/invites/{inviteId:guid}",
                async (Guid inviteId, MeetMeshDbContext db, IClock clock, CancellationToken ct) =>
                {
                    var invite = await db.UserActionTokens.FirstOrDefaultAsync(
                        t => t.Id == inviteId && t.Purpose == UserActionTokenPurpose.Invite,
                        ct
                    );

                    if (invite is null)
                    {
                        return Results.NotFound(new ApiErrorResponse("Invite not found."));
                    }

                    if (invite.ConsumedAt is null && invite.RevokedAt is null)
                    {
                        invite.RevokedAt = clock.GetCurrentInstant();
                        await db.SaveChangesAsync(ct);
                    }

                    return Results.NoContent();
                }
            )
            .WithName("revokeUserInvite")
            .WithSummary("Revokes a pending user invitation (admin only).")
            .Produces(StatusCodes.Status204NoContent)
            .Produces<ApiErrorResponse>(StatusCodes.Status404NotFound);

        group
            .MapPatch(
                "/{userId:guid}",
                async (
                    Guid userId,
                    UpdateAdminUserRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var currentAdmin = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var target = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
                    if (target is null)
                    {
                        return Results.NotFound(new ApiErrorResponse("User not found."));
                    }

                    var nextIsAdmin = request.IsAdmin ?? target.IsAdmin;
                    var nextIsActive = request.IsActive ?? target.IsActive;

                    if (target.Id == currentAdmin.Id)
                    {
                        if (!nextIsActive)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("You cannot disable your own account.")
                            );
                        }

                        if (!nextIsAdmin)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("You cannot remove your own admin role.")
                            );
                        }
                    }

                    var removingActiveAdmin =
                        target.IsAdmin && target.IsActive && (!nextIsAdmin || !nextIsActive);
                    if (removingActiveAdmin)
                    {
                        var otherActiveAdmins = await db.Users.CountAsync(
                            u => u.Id != target.Id && u.IsAdmin && u.IsActive,
                            ct
                        );
                        if (otherActiveAdmins == 0)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse(
                                    "At least one active admin account must remain."
                                )
                            );
                        }
                    }

                    var changed = target.IsAdmin != nextIsAdmin || target.IsActive != nextIsActive;
                    if (changed)
                    {
                        target.IsAdmin = nextIsAdmin;
                        target.IsActive = nextIsActive;
                        target.SecurityStamp = hasher.GenerateSecurityStamp();
                        await db.SaveChangesAsync(ct);
                    }

                    return Results.Ok(
                        new AdminUserDto(
                            target.Id,
                            target.Email,
                            target.DisplayName,
                            target.IsAdmin,
                            target.IsActive,
                            target.CreatedAt,
                            target.LastLoginAt
                        )
                    );
                }
            )
            .WithName("updateAdminUser")
            .WithSummary(
                "Updates a user's admin role or active status, immediately revoking sessions on change (admin only)."
            )
            .Produces<AdminUserDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status404NotFound);

        group
            .MapPost(
                "/{userId:guid}/reset-password",
                async (
                    Guid userId,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IOptions<MeetMeshOptions> options,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var admin = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var target = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
                    if (target is null)
                    {
                        return Results.NotFound(new ApiErrorResponse("User not found."));
                    }

                    if (!target.IsActive)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "Enable this account before generating a password reset link."
                            )
                        );
                    }

                    var now = clock.GetCurrentInstant();
                    var expiryHours = Math.Clamp(
                        options.Value.PasswordResetTokenExpiryHours,
                        1,
                        168
                    );

                    var existingResets = await db
                        .UserActionTokens.Where(t =>
                            t.TargetUserId == target.Id
                            && t.Purpose == UserActionTokenPurpose.PasswordReset
                            && t.ConsumedAt == null
                            && t.RevokedAt == null
                        )
                        .ToListAsync(ct);

                    foreach (var old in existingResets)
                    {
                        old.RevokedAt = now;
                    }

                    var (plainToken, tokenHash) = hasher.GenerateActionToken();
                    var resetToken = new UserActionToken
                    {
                        TokenHash = tokenHash,
                        Purpose = UserActionTokenPurpose.PasswordReset,
                        Email = target.Email,
                        DisplayName = target.DisplayName,
                        TargetUserId = target.Id,
                        CreatedByUserId = admin.Id,
                        CreatedAt = now,
                        ExpiresAt = now + Duration.FromHours(expiryHours),
                    };

                    db.UserActionTokens.Add(resetToken);
                    await db.SaveChangesAsync(ct);

                    var baseUrl = EndpointHelpers.ResolveBaseUrl(httpContext, options.Value);
                    var resetUrl = $"{baseUrl}/login#reset={Uri.EscapeDataString(plainToken)}";

                    return Results.Ok(
                        new CreatePasswordResetResponse(resetToken.ExpiresAt, resetUrl)
                    );
                }
            )
            .WithName("createUserPasswordReset")
            .WithSummary(
                "Generates a one-time expiring password reset link for a user (admin only)."
            )
            .Produces<CreatePasswordResetResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status404NotFound);

        group
            .MapDelete(
                "/{userId:guid}",
                async (
                    Guid userId,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    ISubscribedFeedCache feedCache,
                    IClock clock,
                    ILoggerFactory loggerFactory,
                    CancellationToken ct
                ) =>
                {
                    var currentAdmin = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var target = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
                    if (target is null)
                    {
                        return Results.NotFound(new ApiErrorResponse("User not found."));
                    }

                    if (target.Id == currentAdmin.Id)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("You cannot delete your own account.")
                        );
                    }

                    if (target.IsAdmin && target.IsActive)
                    {
                        var otherActiveAdmins = await db.Users.CountAsync(
                            u => u.Id != target.Id && u.IsAdmin && u.IsActive,
                            ct
                        );
                        if (otherActiveAdmins == 0)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse(
                                    "At least one active admin account must remain."
                                )
                            );
                        }
                    }

                    var logger = loggerFactory.CreateLogger("MeetMesh.AdminUsers");
                    await EndpointHelpers.DeleteUserAndCleanupAsync(
                        db,
                        calendarProvider,
                        scheduleCache,
                        feedCache,
                        logger,
                        target,
                        ct
                    );

                    return Results.NoContent();
                }
            )
            .WithName("deleteAdminUser")
            .WithSummary("Deletes a user account and all associated data (admin only).")
            .Produces(StatusCodes.Status204NoContent)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status404NotFound);

        return app;
    }
}
