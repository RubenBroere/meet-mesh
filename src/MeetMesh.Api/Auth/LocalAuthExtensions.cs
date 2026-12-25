using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using MeetMesh.Api.Endpoints;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Api.Auth;

public static class LocalAuthExtensions
{
    public const string AdminPolicy = "MeetMeshAdmin";
    public const string AdminRoleName = "admin";
    public const string MeetMeshUserIdClaim = "meet_mesh_user_id";
    public const string SecurityStampClaim = "meet_mesh_security_stamp";
    public const string SessionCookieName = "meet-mesh.session";

    public const string DevAdminEmail = "alice@meet-mesh.local";
    public const string DevAdminPassword = "alice-dev-password";
    public const string DevUserEmail = "bob@meet-mesh.local";
    public const string DevUserPassword = "bob-dev-password";

    private const long SeedAdvisoryLockKey = 738291046L;

    public static IServiceCollection AddMeetMeshAuth(
        this IServiceCollection services,
        IHostEnvironment environment
    )
    {
        var requireSecureCookies =
            !environment.IsDevelopment() && !environment.IsEnvironment("Testing");

        services
            .AddAuthentication(options =>
            {
                options.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
                options.DefaultChallengeScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            })
            .AddCookie(CookieAuthenticationDefaults.AuthenticationScheme, options =>
            {
                options.Cookie.Name = SessionCookieName;
                options.Cookie.HttpOnly = true;
                options.Cookie.SameSite = SameSiteMode.Lax;
                options.Cookie.SecurePolicy = requireSecureCookies
                    ? CookieSecurePolicy.Always
                    : CookieSecurePolicy.SameAsRequest;
                options.SlidingExpiration = true;
                options.ExpireTimeSpan = TimeSpan.FromHours(12);

                options.Events.OnValidatePrincipal = async ctx =>
                {
                    var userIdRaw = ctx.Principal?.FindFirst(MeetMeshUserIdClaim)?.Value;
                    var stampClaim = ctx.Principal?.FindFirst(SecurityStampClaim)?.Value;

                    if (
                        !Guid.TryParse(userIdRaw, out var userId)
                        || string.IsNullOrWhiteSpace(stampClaim)
                    )
                    {
                        ctx.RejectPrincipal();
                        await ctx.HttpContext.SignOutAsync(
                            CookieAuthenticationDefaults.AuthenticationScheme
                        );
                        return;
                    }

                    var db =
                        ctx.HttpContext.RequestServices.GetRequiredService<MeetMeshDbContext>();
                    var record = await db
                        .Users.AsNoTracking()
                        .Where(u => u.Id == userId)
                        .Select(u => new
                        {
                            u.Id,
                            u.Email,
                            u.DisplayName,
                            u.IsActive,
                            u.IsAdmin,
                            u.SecurityStamp,
                        })
                        .FirstOrDefaultAsync(ctx.HttpContext.RequestAborted);

                    if (
                        record is null
                        || !record.IsActive
                        || !FixedTimeEqualsUtf8(stampClaim, record.SecurityStamp)
                    )
                    {
                        ctx.RejectPrincipal();
                        await ctx.HttpContext.SignOutAsync(
                            CookieAuthenticationDefaults.AuthenticationScheme
                        );
                        return;
                    }

                    // Keep role/profile claims synchronized if updated without rotating stamp
                    var claimIsAdmin = ctx.Principal!.IsInRole(AdminRoleName);
                    var claimName = ctx.Principal.FindFirst(ClaimTypes.Name)?.Value;
                    if (
                        claimIsAdmin != record.IsAdmin
                        || !string.Equals(claimName, record.DisplayName, StringComparison.Ordinal)
                    )
                    {
                        ctx.ReplacePrincipal(
                            CreatePrincipal(
                                record.Id,
                                record.Email,
                                record.DisplayName,
                                record.IsAdmin,
                                record.SecurityStamp
                            )
                        );
                        ctx.ShouldRenew = true;
                    }
                };

                options.Events.OnRedirectToLogin = ctx =>
                {
                    if (
                        ctx.Request.Path.StartsWithSegments(
                            "/api",
                            StringComparison.OrdinalIgnoreCase
                        )
                        || ctx.Request.Path.StartsWithSegments(
                            "/hangfire",
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                        return Task.CompletedTask;
                    }

                    ctx.Response.Redirect("/login");
                    return Task.CompletedTask;
                };

                options.Events.OnRedirectToAccessDenied = ctx =>
                {
                    if (
                        ctx.Request.Path.StartsWithSegments(
                            "/api",
                            StringComparison.OrdinalIgnoreCase
                        )
                        || ctx.Request.Path.StartsWithSegments(
                            "/hangfire",
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                        return Task.CompletedTask;
                    }

                    ctx.Response.Redirect("/");
                    return Task.CompletedTask;
                };
            });

        services
            .AddAuthorizationBuilder()
            .AddPolicy(AdminPolicy, policy =>
            {
                policy.RequireAuthenticatedUser();
                policy.RequireRole(AdminRoleName);
            });

        return services;
    }

    public static ClaimsPrincipal CreatePrincipal(User user) =>
        CreatePrincipal(user.Id, user.Email, user.DisplayName, user.IsAdmin, user.SecurityStamp);

    public static ClaimsPrincipal CreatePrincipal(
        Guid userId,
        string email,
        string displayName,
        bool isAdmin,
        string securityStamp
    )
    {
        var claims = new List<Claim>
        {
            new(MeetMeshUserIdClaim, userId.ToString()),
            new(ClaimTypes.NameIdentifier, userId.ToString()),
            new(ClaimTypes.Email, email),
            new(ClaimTypes.Name, displayName),
            new(SecurityStampClaim, securityStamp),
        };

        if (isAdmin)
        {
            claims.Add(new Claim(ClaimTypes.Role, AdminRoleName));
        }

        var identity = new ClaimsIdentity(
            claims,
            CookieAuthenticationDefaults.AuthenticationScheme
        );
        return new ClaimsPrincipal(identity);
    }

    public static UserSettings CreateDefaultSettings(Instant now, Guid? userId = null) =>
        new()
        {
            UserId = userId ?? Guid.Empty,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 15,
            BufferAfterMinutes = 15,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
            UpdatedAt = now,
        };

    /// <summary>
    /// Seeds the initial user account(s) when the users table is completely empty.
    /// Safe across concurrent container starts via a PostgreSQL advisory lock.
    /// Once any user exists in the database, bootstrap configuration is ignored.
    /// </summary>
    public static async Task SeedInitialUsersAsync(
        this IServiceProvider services,
        IHostEnvironment environment,
        CancellationToken cancellationToken = default
    )
    {
        if (environment.IsEnvironment("Testing"))
        {
            return;
        }

        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
        var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHashingService>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var options = scope.ServiceProvider.GetRequiredService<IOptions<MeetMeshOptions>>().Value;
        var logger = scope
            .ServiceProvider.GetRequiredService<ILoggerFactory>()
            .CreateLogger("MeetMesh.UserBootstrap");

        await db.Database.OpenConnectionAsync(cancellationToken);
        var lockAcquired = false;
        try
        {
            await db.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_lock({SeedAdvisoryLockKey})",
                cancellationToken
            );
            lockAcquired = true;

            if (await db.Users.AnyAsync(cancellationToken))
            {
                return;
            }

            var now = clock.GetCurrentInstant();
            var bootstrapEmail = options.BootstrapAdminEmail?.Trim();
            var bootstrapPassword = options.BootstrapAdminPassword;
            var hasBootstrapEmail = !string.IsNullOrWhiteSpace(bootstrapEmail);
            var hasBootstrapPassword = !string.IsNullOrEmpty(bootstrapPassword);

            if (hasBootstrapEmail || hasBootstrapPassword)
            {
                if (!hasBootstrapEmail || !hasBootstrapPassword)
                {
                    throw new InvalidOperationException(
                        "Both MeetMesh:BootstrapAdminEmail and MeetMesh:BootstrapAdminPassword must be set together when bootstrapping the initial admin."
                    );
                }

                var normalizedEmail = bootstrapEmail!.ToLowerInvariant();
                if (!EndpointHelpers.IsValidEmail(normalizedEmail))
                {
                    throw new InvalidOperationException(
                        $"MeetMesh:BootstrapAdminEmail ('{normalizedEmail}') is not a valid email address."
                    );
                }

                var policyError = hasher.ValidatePasswordPolicy(bootstrapPassword);
                if (policyError is not null)
                {
                    throw new InvalidOperationException(
                        $"MeetMesh:BootstrapAdminPassword does not meet password policy: {policyError}"
                    );
                }

                var displayName = string.IsNullOrWhiteSpace(options.BootstrapAdminName)
                    ? "Admin"
                    : options.BootstrapAdminName.Trim();
                if (displayName.Length > 200)
                {
                    displayName = displayName[..200];
                }

                var admin = new User
                {
                    Email = normalizedEmail,
                    DisplayName = displayName,
                    PasswordHash = hasher.HashPassword(bootstrapPassword!),
                    IsAdmin = true,
                    IsActive = true,
                    SecurityStamp = hasher.GenerateSecurityStamp(),
                    CreatedAt = now,
                    Settings = CreateDefaultSettings(now),
                };

                db.Users.Add(admin);
                await db.SaveChangesAsync(cancellationToken);

                logger.LogInformation(
                    "Seeded initial admin account '{Email}'. You may now remove MeetMesh__BootstrapAdminPassword from your environment.",
                    normalizedEmail
                );
                return;
            }

            if (environment.IsDevelopment())
            {
                var alice = new User
                {
                    Email = DevAdminEmail,
                    DisplayName = "Alice Admin",
                    PasswordHash = hasher.HashPassword(DevAdminPassword),
                    IsAdmin = true,
                    IsActive = true,
                    SecurityStamp = hasher.GenerateSecurityStamp(),
                    CreatedAt = now,
                    Settings = CreateDefaultSettings(now),
                };

                var bob = new User
                {
                    Email = DevUserEmail,
                    DisplayName = "Bob Host",
                    PasswordHash = hasher.HashPassword(DevUserPassword),
                    IsAdmin = false,
                    IsActive = true,
                    SecurityStamp = hasher.GenerateSecurityStamp(),
                    CreatedAt = now,
                    Settings = CreateDefaultSettings(now),
                };

                db.Users.AddRange(alice, bob);
                await db.SaveChangesAsync(cancellationToken);

                logger.LogInformation(
                    "Seeded Development accounts: {AdminEmail} (admin) and {UserEmail} (user).",
                    DevAdminEmail,
                    DevUserEmail
                );
                return;
            }

            logger.LogWarning(
                "No users exist in the database and MeetMesh__BootstrapAdminEmail / MeetMesh__BootstrapAdminPassword are not set. "
                    + "Configure those variables and restart once to create the initial admin account."
            );
        }
        finally
        {
            if (lockAcquired)
            {
                try
                {
                    await db.Database.ExecuteSqlAsync(
                        $"SELECT pg_advisory_unlock({SeedAdvisoryLockKey})",
                        CancellationToken.None
                    );
                }
                catch (Exception ex)
                {
                    logger.LogWarning(
                        ex,
                        "Failed to explicitly release user bootstrap advisory lock."
                    );
                }
            }

            await db.Database.CloseConnectionAsync();
        }
    }

    private static bool FixedTimeEqualsUtf8(string a, string b)
    {
        var bytesA = Encoding.UTF8.GetBytes(a);
        var bytesB = Encoding.UTF8.GetBytes(b);
        return bytesA.Length == bytesB.Length
            && CryptographicOperations.FixedTimeEquals(bytesA, bytesB);
    }
}
