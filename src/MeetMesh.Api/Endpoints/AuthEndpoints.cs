using System.Security.Claims;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Security;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class AuthEndpoints
{
    public const int MaxFailedLoginAttempts = 5;
    public static readonly Duration LockoutDuration = Duration.FromMinutes(15);

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth").WithTags("Auth");

        group
            .MapGet(
                "/me",
                async (
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (principal.Identity?.IsAuthenticated != true)
                    {
                        return Results.Ok(new AuthStateDto(false));
                    }

                    try
                    {
                        var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                        return Results.Ok(
                            new AuthStateDto(
                                true,
                                new AuthUserDto(
                                    user.Id,
                                    user.Email,
                                    user.DisplayName,
                                    user.IsAdmin,
                                    user.AccentTheme
                                )
                            )
                        );
                    }
                    catch (UnauthorizedAccessException)
                    {
                        return Results.Ok(new AuthStateDto(false));
                    }
                }
            )
            .AllowAnonymous()
            .WithName("getMe")
            .WithSummary("Returns the current user's authentication state and profile.")
            .Produces<AuthStateDto>(StatusCodes.Status200OK);

        group
            .MapPost(
                "/login",
                async (
                    LoginRequest request,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    ILoggerFactory loggerFactory,
                    CancellationToken ct
                ) =>
                {
                    var logger = loggerFactory.CreateLogger("MeetMesh.Auth");
                    var normalizedEmail = request.Email?.Trim().ToLowerInvariant() ?? string.Empty;
                    var password = request.Password ?? string.Empty;

                    if (
                        string.IsNullOrWhiteSpace(normalizedEmail) || string.IsNullOrEmpty(password)
                    )
                    {
                        return Results.Json(
                            new ApiErrorResponse("Email and password are required."),
                            statusCode: StatusCodes.Status400BadRequest
                        );
                    }

                    var user = await db
                        .Users.Include(u => u.Settings)
                        .FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);

                    var now = clock.GetCurrentInstant();

                    if (user is null || !user.IsActive)
                    {
                        hasher.VerifyDummy(password);
                        return Results.Json(
                            new ApiErrorResponse("Invalid email or password."),
                            statusCode: StatusCodes.Status401Unauthorized
                        );
                    }

                    if (user.LockoutEnd.HasValue && user.LockoutEnd.Value > now)
                    {
                        logger.LogWarning(
                            "Blocked sign-in attempt for locked account {UserId}.",
                            user.Id
                        );
                        return Results.Json(
                            new ApiErrorResponse(
                                "Too many failed sign-in attempts. Please try again later."
                            ),
                            statusCode: StatusCodes.Status429TooManyRequests
                        );
                    }

                    var verification = hasher.VerifyPassword(password, user.PasswordHash);
                    if (verification == PasswordVerificationResult.Failed)
                    {
                        user.FailedLoginCount += 1;
                        if (user.FailedLoginCount >= MaxFailedLoginAttempts)
                        {
                            user.FailedLoginCount = 0;
                            user.LockoutEnd = now + LockoutDuration;
                            logger.LogWarning(
                                "Account {UserId} locked until {LockoutEnd} after {MaxAttempts} failed sign-in attempts.",
                                user.Id,
                                user.LockoutEnd,
                                MaxFailedLoginAttempts
                            );
                        }

                        await db.SaveChangesAsync(ct);

                        return Results.Json(
                            new ApiErrorResponse("Invalid email or password."),
                            statusCode: StatusCodes.Status401Unauthorized
                        );
                    }

                    user.FailedLoginCount = 0;
                    user.LockoutEnd = null;
                    user.LastLoginAt = now;

                    if (verification == PasswordVerificationResult.SuccessRehashNeeded)
                    {
                        user.PasswordHash = hasher.HashPassword(password);
                    }

                    if (user.Settings is null)
                    {
                        user.Settings = LocalAuthExtensions.CreateDefaultSettings(now, user.Id);
                    }

                    await db.SaveChangesAsync(ct);

                    await httpContext.SignInAsync(
                        CookieAuthenticationDefaults.AuthenticationScheme,
                        LocalAuthExtensions.CreatePrincipal(user),
                        new AuthenticationProperties { IsPersistent = true }
                    );

                    return Results.Ok(
                        new AuthStateDto(
                            true,
                            new AuthUserDto(
                                user.Id,
                                user.Email,
                                user.DisplayName,
                                user.IsAdmin,
                                user.AccentTheme
                            )
                        )
                    );
                }
            )
            .AllowAnonymous()
            .RequireRateLimiting("auth")
            .WithName("login")
            .WithSummary(
                "Authenticates a user with email and password and issues an HttpOnly session cookie."
            )
            .Produces<AuthStateDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status401Unauthorized)
            .Produces<ApiErrorResponse>(StatusCodes.Status429TooManyRequests);

        group
            .MapPost("/logout", async (HttpContext httpContext) =>
            {
                await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
                return Results.Ok(new LogoutResponse(true));
            })
            .RequireAuthorization()
            .WithName("logout")
            .WithSummary("Signs the current user out of MeetMesh.")
            .Produces<LogoutResponse>(StatusCodes.Status200OK);

        group
            .MapPost(
                "/tokens/validate",
                async (
                    ValidateAuthTokenRequest request,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrWhiteSpace(request.Token))
                    {
                        return Results.BadRequest(new ApiErrorResponse("Token is required."));
                    }

                    var tokenHash = hasher.HashActionToken(request.Token);
                    var now = clock.GetCurrentInstant();

                    var token = await db
                        .UserActionTokens.AsNoTracking()
                        .Include(t => t.TargetUser)
                        .FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct);

                    if (!IsTokenUsable(token, now))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("This link is invalid or has expired.")
                        );
                    }

                    if (
                        token!.Purpose == UserActionTokenPurpose.Invite
                        && await db.Users.AnyAsync(u => u.Email == token.Email, ct)
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("An account for this email already exists.")
                        );
                    }

                    if (
                        token.Purpose == UserActionTokenPurpose.PasswordReset
                        && (token.TargetUser is null || !token.TargetUser.IsActive)
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("This link is invalid or has expired.")
                        );
                    }

                    return Results.Ok(
                        new ValidateAuthTokenResponse(
                            token.Purpose,
                            token.Email,
                            token.DisplayName ?? token.TargetUser?.DisplayName,
                            token.ExpiresAt
                        )
                    );
                }
            )
            .AllowAnonymous()
            .RequireRateLimiting("auth")
            .WithName("validateAuthToken")
            .WithSummary(
                "Validates a one-time invite or password-reset token without exposing it in URL paths."
            )
            .Produces<ValidateAuthTokenResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        group
            .MapPost(
                "/invite/accept",
                async (
                    AcceptInviteRequest request,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrWhiteSpace(request.Token))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Invite token is required.")
                        );
                    }

                    var policyError = hasher.ValidatePasswordPolicy(request.Password);
                    if (policyError is not null)
                    {
                        return Results.BadRequest(new ApiErrorResponse(policyError));
                    }

                    var displayName = request.DisplayName?.Trim() ?? string.Empty;
                    if (string.IsNullOrWhiteSpace(displayName))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Display name is required.")
                        );
                    }

                    if (displayName.Length > 200)
                    {
                        displayName = displayName[..200];
                    }

                    var tokenHash = hasher.HashActionToken(request.Token);
                    var now = clock.GetCurrentInstant();

                    var token = await db.UserActionTokens.FirstOrDefaultAsync(
                        t => t.TokenHash == tokenHash && t.Purpose == UserActionTokenPurpose.Invite,
                        ct
                    );

                    if (!IsTokenUsable(token, now))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("This invite link is invalid or has expired.")
                        );
                    }

                    if (await db.Users.AnyAsync(u => u.Email == token!.Email, ct))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse("An account for this email already exists.")
                        );
                    }

                    var user = new User
                    {
                        Email = token!.Email,
                        DisplayName = displayName,
                        PasswordHash = hasher.HashPassword(request.Password),
                        IsAdmin = token.IsAdmin,
                        IsActive = true,
                        SecurityStamp = hasher.GenerateSecurityStamp(),
                        CreatedAt = now,
                        LastLoginAt = now,
                        Settings = LocalAuthExtensions.CreateDefaultSettings(now),
                    };

                    token.ConsumedAt = now;
                    db.Users.Add(user);

                    try
                    {
                        await db.SaveChangesAsync(ct);
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse("An account for this email already exists.")
                        );
                    }

                    await httpContext.SignInAsync(
                        CookieAuthenticationDefaults.AuthenticationScheme,
                        LocalAuthExtensions.CreatePrincipal(user),
                        new AuthenticationProperties { IsPersistent = true }
                    );

                    return Results.Ok(
                        new AuthStateDto(
                            true,
                            new AuthUserDto(
                                user.Id,
                                user.Email,
                                user.DisplayName,
                                user.IsAdmin,
                                user.AccentTheme
                            )
                        )
                    );
                }
            )
            .AllowAnonymous()
            .RequireRateLimiting("auth")
            .WithName("acceptInvite")
            .WithSummary(
                "Completes account creation from a one-time invite token and signs the new user in."
            )
            .Produces<AuthStateDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        group
            .MapPost(
                "/reset-password/complete",
                async (
                    CompletePasswordResetRequest request,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrWhiteSpace(request.Token))
                    {
                        return Results.BadRequest(new ApiErrorResponse("Reset token is required."));
                    }

                    var policyError = hasher.ValidatePasswordPolicy(request.NewPassword);
                    if (policyError is not null)
                    {
                        return Results.BadRequest(new ApiErrorResponse(policyError));
                    }

                    var tokenHash = hasher.HashActionToken(request.Token);
                    var now = clock.GetCurrentInstant();

                    var token = await db
                        .UserActionTokens.Include(t => t.TargetUser)
                        .FirstOrDefaultAsync(
                            t =>
                                t.TokenHash == tokenHash
                                && t.Purpose == UserActionTokenPurpose.PasswordReset,
                            ct
                        );

                    if (
                        !IsTokenUsable(token, now)
                        || token!.TargetUser is null
                        || !token.TargetUser.IsActive
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "This password reset link is invalid or has expired."
                            )
                        );
                    }

                    var user = token.TargetUser;
                    user.PasswordHash = hasher.HashPassword(request.NewPassword);
                    user.SecurityStamp = hasher.GenerateSecurityStamp();
                    user.FailedLoginCount = 0;
                    user.LockoutEnd = null;
                    token.ConsumedAt = now;

                    // Revoke any other outstanding password reset tokens for this user
                    var otherResetTokens = await db
                        .UserActionTokens.Where(t =>
                            t.TargetUserId == user.Id
                            && t.Purpose == UserActionTokenPurpose.PasswordReset
                            && t.Id != token.Id
                            && t.ConsumedAt == null
                            && t.RevokedAt == null
                        )
                        .ToListAsync(ct);

                    foreach (var other in otherResetTokens)
                    {
                        other.RevokedAt = now;
                    }

                    await db.SaveChangesAsync(ct);

                    return Results.Ok(new PasswordResetCompleteResponse(true));
                }
            )
            .AllowAnonymous()
            .RequireRateLimiting("auth")
            .WithName("completePasswordReset")
            .WithSummary(
                "Sets a new password using a one-time reset token and invalidates existing sessions."
            )
            .Produces<PasswordResetCompleteResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        var accountGroup = group.MapGroup("/account").RequireAuthorization();

        accountGroup
            .MapPut(
                "/profile",
                async (
                    UpdateAccountProfileRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var displayName = request.DisplayName?.Trim() ?? string.Empty;
                    if (string.IsNullOrWhiteSpace(displayName))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Display name is required.")
                        );
                    }

                    if (displayName.Length > 200)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Display name must be at most 200 characters.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    user.DisplayName = displayName;
                    await db.SaveChangesAsync(ct);

                    if (
                        string.Equals(
                            principal.Identity?.AuthenticationType,
                            CookieAuthenticationDefaults.AuthenticationScheme,
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        await httpContext.SignInAsync(
                            CookieAuthenticationDefaults.AuthenticationScheme,
                            LocalAuthExtensions.CreatePrincipal(user),
                            new AuthenticationProperties { IsPersistent = true }
                        );
                    }

                    return Results.Ok(
                        new AuthUserDto(
                            user.Id,
                            user.Email,
                            user.DisplayName,
                            user.IsAdmin,
                            user.AccentTheme
                        )
                    );
                }
            )
            .WithName("updateAccountProfile")
            .WithSummary("Updates the current user's display name.")
            .Produces<AuthUserDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        accountGroup
            .MapPut(
                "/theme",
                async (
                    UpdateAccountThemeRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (!Enum.IsDefined(request.AccentTheme))
                    {
                        return Results.BadRequest(new ApiErrorResponse("Invalid accent theme."));
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    user.AccentTheme = request.AccentTheme;
                    await db.SaveChangesAsync(ct);

                    return Results.Ok(
                        new AuthUserDto(
                            user.Id,
                            user.Email,
                            user.DisplayName,
                            user.IsAdmin,
                            user.AccentTheme
                        )
                    );
                }
            )
            .WithName("updateAccountTheme")
            .WithSummary("Updates the current user's workspace accent color theme.")
            .Produces<AuthUserDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        accountGroup
            .MapPost(
                "/change-password",
                async (
                    ChangePasswordRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrEmpty(request.CurrentPassword))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Current password is required.")
                        );
                    }

                    var policyError = hasher.ValidatePasswordPolicy(request.NewPassword);
                    if (policyError is not null)
                    {
                        return Results.BadRequest(new ApiErrorResponse(policyError));
                    }

                    if (
                        string.Equals(
                            request.CurrentPassword,
                            request.NewPassword,
                            StringComparison.Ordinal
                        )
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "New password must be different from your current password."
                            )
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    if (
                        hasher.VerifyPassword(request.CurrentPassword, user.PasswordHash)
                        == PasswordVerificationResult.Failed
                    )
                    {
                        return Results.Json(
                            new ApiErrorResponse("Current password is incorrect."),
                            statusCode: StatusCodes.Status400BadRequest
                        );
                    }

                    user.PasswordHash = hasher.HashPassword(request.NewPassword);
                    user.SecurityStamp = hasher.GenerateSecurityStamp();
                    await db.SaveChangesAsync(ct);

                    // Re-issue cookie for the current browser so this session stays signed in while all other sessions are revoked
                    if (
                        string.Equals(
                            principal.Identity?.AuthenticationType,
                            CookieAuthenticationDefaults.AuthenticationScheme,
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        await httpContext.SignInAsync(
                            CookieAuthenticationDefaults.AuthenticationScheme,
                            LocalAuthExtensions.CreatePrincipal(user),
                            new AuthenticationProperties { IsPersistent = true }
                        );
                    }

                    return Results.Ok(new ChangePasswordResponse(true));
                }
            )
            .RequireRateLimiting("auth")
            .WithName("changePassword")
            .WithSummary(
                "Changes the current user's password and invalidates all other active sessions."
            )
            .Produces<ChangePasswordResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        accountGroup
            .MapPost(
                "/delete",
                async (
                    DeleteAccountRequest request,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    IPasswordHashingService hasher,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    ISubscribedFeedCache feedCache,
                    IClock clock,
                    ILoggerFactory loggerFactory,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrEmpty(request.CurrentPassword))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "Current password is required to delete your account."
                            )
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    if (
                        hasher.VerifyPassword(request.CurrentPassword, user.PasswordHash)
                        == PasswordVerificationResult.Failed
                    )
                    {
                        return Results.Json(
                            new ApiErrorResponse("Current password is incorrect."),
                            statusCode: StatusCodes.Status400BadRequest
                        );
                    }

                    if (user.IsAdmin && user.IsActive)
                    {
                        var otherActiveAdmins = await db.Users.CountAsync(
                            u => u.Id != user.Id && u.IsAdmin && u.IsActive,
                            ct
                        );
                        if (otherActiveAdmins == 0)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse(
                                    "At least one active admin account must remain. Promote another user to admin before deleting this account."
                                )
                            );
                        }
                    }

                    var logger = loggerFactory.CreateLogger("MeetMesh.Auth");
                    await EndpointHelpers.DeleteUserAndCleanupAsync(
                        db,
                        calendarProvider,
                        scheduleCache,
                        feedCache,
                        logger,
                        user,
                        ct
                    );

                    if (
                        string.Equals(
                            principal.Identity?.AuthenticationType,
                            CookieAuthenticationDefaults.AuthenticationScheme,
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        await httpContext.SignOutAsync(
                            CookieAuthenticationDefaults.AuthenticationScheme
                        );
                    }

                    return Results.Ok(new DeleteAccountResponse(true));
                }
            )
            .RequireRateLimiting("auth")
            .WithName("deleteAccount")
            .WithSummary(
                "Permanently deletes the current user's account, stops Google Calendar watches, and removes all associated data."
            )
            .Produces<DeleteAccountResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        return app;
    }

    private static bool IsTokenUsable(UserActionToken? token, Instant now) =>
        token is not null
        && token.ConsumedAt is null
        && token.RevokedAt is null
        && token.ExpiresAt > now;
}
