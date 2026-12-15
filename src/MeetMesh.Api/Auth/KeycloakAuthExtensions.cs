using System.Security.Claims;
using System.Text.Json;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using NodaTime;
using Npgsql;

namespace MeetMesh.Api.Auth;

public static class KeycloakAuthExtensions
{
    public const string AdminPolicy = "MeetMeshAdmin";
    public const string MeetMeshUserIdClaim = "meet_mesh_user_id";
    public const string SessionCookieName = "meet-mesh.session";

    public static IServiceCollection AddMeetMeshKeycloakAuth(
        this IServiceCollection services,
        IConfiguration configuration,
        IHostEnvironment environment)
    {
        var keycloak = configuration.GetSection(KeycloakOptions.SectionName).Get<KeycloakOptions>()
            ?? new KeycloakOptions();

        var requireSecureCookies = !environment.IsDevelopment() && !environment.IsEnvironment("Testing");

        services.AddAuthentication(options =>
        {
            options.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            options.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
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

            options.Events.OnRedirectToLogin = ctx =>
            {
                if (ctx.Request.Path.StartsWithSegments("/api"))
                {
                    ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    return Task.CompletedTask;
                }

                ctx.Response.Redirect(ctx.RedirectUri);
                return Task.CompletedTask;
            };

            options.Events.OnRedirectToAccessDenied = ctx =>
            {
                if (ctx.Request.Path.StartsWithSegments("/api") || ctx.Request.Path.StartsWithSegments("/hangfire"))
                {
                    ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return Task.CompletedTask;
                }

                ctx.Response.Redirect(ctx.RedirectUri);
                return Task.CompletedTask;
            };
        })
        .AddOpenIdConnect(OpenIdConnectDefaults.AuthenticationScheme, options =>
        {
            options.Authority = keycloak.Authority;
            if (!string.IsNullOrWhiteSpace(keycloak.MetadataAddress))
            {
                options.MetadataAddress = keycloak.MetadataAddress;
            }

            options.ClientId = keycloak.ClientId;
            options.ClientSecret = keycloak.ClientSecret;
            options.RequireHttpsMetadata = keycloak.RequireHttpsMetadata;
            options.ResponseType = OpenIdConnectResponseType.Code;
            options.UsePkce = true;
            options.SaveTokens = true;
            options.GetClaimsFromUserInfoEndpoint = true;
            options.MapInboundClaims = false;

            options.Scope.Clear();
            options.Scope.Add("openid");
            options.Scope.Add("profile");
            options.Scope.Add("email");

            options.TokenValidationParameters = new TokenValidationParameters
            {
                NameClaimType = "name",
                RoleClaimType = ClaimTypes.Role,
                ValidateIssuer = true,
                ValidIssuer = keycloak.Authority.TrimEnd('/')
            };

            options.Events = new OpenIdConnectEvents
            {
                OnTokenValidated = async ctx =>
                {
                    if (ctx.Principal?.Identity is not ClaimsIdentity identity)
                    {
                        return;
                    }

                    MapKeycloakRoles(identity);

                    var sub = identity.FindFirst("sub")?.Value
                        ?? identity.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                    if (string.IsNullOrWhiteSpace(sub))
                    {
                        ctx.Fail("OIDC token missing required 'sub' claim.");
                        return;
                    }

                    var emailClaim = identity.FindFirst("email")?.Value
                        ?? identity.FindFirst(ClaimTypes.Email)?.Value;
                    var hasEmailClaim = !string.IsNullOrWhiteSpace(emailClaim);
                    var email = hasEmailClaim ? emailClaim! : $"{sub}@meet-mesh.local";
                    var emailVerified = hasEmailClaim && string.Equals(
                        identity.FindFirst("email_verified")?.Value,
                        "true",
                        StringComparison.OrdinalIgnoreCase);

                    var displayName = identity.FindFirst("name")?.Value
                        ?? identity.FindFirst("preferred_username")?.Value
                        ?? email;

                    var db = ctx.HttpContext.RequestServices.GetRequiredService<MeetMeshDbContext>();
                    var clock = ctx.HttpContext.RequestServices.GetRequiredService<IClock>();
                    var kcOpts = ctx.HttpContext.RequestServices.GetRequiredService<IOptions<KeycloakOptions>>().Value;
                    var logger = ctx.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>()
                        .CreateLogger("MeetMesh.KeycloakAuth");

                    try
                    {
                        var user = await UpsertUserAsync(
                            db,
                            clock,
                            sub,
                            email,
                            displayName,
                            emailVerified,
                            kcOpts.AllowVerifiedEmailRelink,
                            logger,
                            ctx.HttpContext.RequestAborted);
                        identity.AddClaim(new Claim(MeetMeshUserIdClaim, user.Id.ToString()));
                    }
                    catch (InvalidOperationException ex)
                    {
                        ctx.Fail(ex);
                    }
                },
                OnTicketReceived = ctx =>
                {
                    // Keep only id_token (needed for OIDC RP-initiated logout) and discard unused access/refresh tokens
                    // so the encrypted session cookie stays compact and avoids carrying unnecessary bearer tokens.
                    if (ctx.Properties is not null)
                    {
                        var idToken = ctx.Properties.GetTokenValue("id_token");
                        if (!string.IsNullOrEmpty(idToken))
                        {
                            ctx.Properties.StoreTokens([new AuthenticationToken { Name = "id_token", Value = idToken }]);
                        }
                        else
                        {
                            ctx.Properties.StoreTokens([]);
                        }
                    }

                    return Task.CompletedTask;
                },
                OnRedirectToIdentityProvider = ctx =>
                {
                    if (ctx.Request.Path.StartsWithSegments("/api") &&
                        !ctx.Request.Path.Equals("/api/auth/login", StringComparison.OrdinalIgnoreCase))
                    {
                        ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                        ctx.HandleResponse();
                    }

                    return Task.CompletedTask;
                }
            };
        });

        services.AddAuthorizationBuilder()
            .AddPolicy(AdminPolicy, policy =>
            {
                policy.RequireAuthenticatedUser();
                policy.RequireRole(keycloak.AdminRole);
            });

        return services;
    }

    public static Task<User> UpsertUserAsync(
        MeetMeshDbContext db,
        IClock clock,
        string keycloakSubject,
        string email,
        string displayName,
        CancellationToken ct = default) =>
        UpsertUserAsync(db, clock, keycloakSubject, email, displayName, emailVerified: false, allowVerifiedEmailRelink: false, logger: null, ct);

    public static Task<User> UpsertUserAsync(
        MeetMeshDbContext db,
        IClock clock,
        string keycloakSubject,
        string email,
        string displayName,
        bool emailVerified,
        CancellationToken ct = default) =>
        UpsertUserAsync(db, clock, keycloakSubject, email, displayName, emailVerified, allowVerifiedEmailRelink: false, logger: null, ct);

    public static async Task<User> UpsertUserAsync(
        MeetMeshDbContext db,
        IClock clock,
        string keycloakSubject,
        string email,
        string displayName,
        bool emailVerified,
        bool allowVerifiedEmailRelink,
        ILogger? logger = null,
        CancellationToken ct = default)
    {
        var now = clock.GetCurrentInstant();
        var normalizedEmail = email.Trim().ToLowerInvariant();
        var normalizedDisplayName = string.IsNullOrWhiteSpace(displayName)
            ? normalizedEmail
            : displayName.Trim();

        if (normalizedDisplayName.Length > 200)
        {
            normalizedDisplayName = normalizedDisplayName[..200];
        }

        var user = await db.Users
            .Include(u => u.Settings)
            .FirstOrDefaultAsync(u => u.KeycloakSubject == keycloakSubject, ct);

        if (user is null)
        {
#pragma warning disable CA1311, CA1862 // EF Core translates .ToLower() to SQL lower(...)
            var existingByEmail = await db.Users
                .Include(u => u.Settings)
                .FirstOrDefaultAsync(u => u.Email.ToLower() == normalizedEmail, ct);
#pragma warning restore CA1311, CA1862

            if (existingByEmail is not null)
            {
                if (string.Equals(existingByEmail.KeycloakSubject, keycloakSubject, StringComparison.Ordinal))
                {
                    user = existingByEmail;
                }
                else
                {
                    if (!emailVerified || !allowVerifiedEmailRelink)
                    {
                        throw new InvalidOperationException(
                            $"Cannot link email '{normalizedEmail}' to an existing account with a different identity subject.");
                    }

                    logger?.LogWarning(
                        "Security audit: relinking MeetMesh user {UserId} ({Email}) from Keycloak subject '{OldSub}' to '{NewSub}' via verified email.",
                        existingByEmail.Id,
                        normalizedEmail,
                        existingByEmail.KeycloakSubject,
                        keycloakSubject);
                    user = existingByEmail;
                }
            }
        }

        if (user is null)
        {
            user = new User
            {
                KeycloakSubject = keycloakSubject,
                Email = normalizedEmail,
                DisplayName = normalizedDisplayName,
                CreatedAt = now,
                Settings = CreateDefaultSettings(now)
            };
            db.Users.Add(user);

            try
            {
                await db.SaveChangesAsync(ct);
                return user;
            }
            catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
            {
                if (user.Settings is not null)
                {
                    db.Entry(user.Settings).State = EntityState.Detached;
                }
                db.Entry(user).State = EntityState.Detached;

                user = await db.Users
                    .Include(u => u.Settings)
                    .FirstOrDefaultAsync(u => u.KeycloakSubject == keycloakSubject, ct);

                if (user is null && emailVerified && allowVerifiedEmailRelink)
                {
#pragma warning disable CA1311, CA1862 // EF Core translates .ToLower() to SQL lower(...)
                    user = await db.Users
                        .Include(u => u.Settings)
                        .FirstOrDefaultAsync(u => u.Email.ToLower() == normalizedEmail, ct);
#pragma warning restore CA1311, CA1862
                }

                if (user is null)
                {
                    throw new InvalidOperationException(
                        $"Account conflict for email '{normalizedEmail}'. Please contact an administrator.",
                        ex);
                }
            }
        }

        var dirty = false;
        if (!string.Equals(user.KeycloakSubject, keycloakSubject, StringComparison.Ordinal))
        {
            user.KeycloakSubject = keycloakSubject;
            dirty = true;
        }

        if (!string.Equals(user.Email, normalizedEmail, StringComparison.Ordinal))
        {
            user.Email = normalizedEmail;
            dirty = true;
        }

        if (!string.Equals(user.DisplayName, normalizedDisplayName, StringComparison.Ordinal))
        {
            user.DisplayName = normalizedDisplayName;
            dirty = true;
        }

        if (user.Settings is null)
        {
            user.Settings = CreateDefaultSettings(now, user.Id);
            dirty = true;
        }

        if (dirty)
        {
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
            {
                throw new InvalidOperationException(
                    $"Cannot update profile email to '{normalizedEmail}' because it is already in use by another account.",
                    ex);
            }
        }

        return user;
    }

    private static UserSettings CreateDefaultSettings(Instant now, Guid? userId = null) =>
        new()
        {
            UserId = userId ?? Guid.Empty,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 15,
            BufferAfterMinutes = 15,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
            UpdatedAt = now
        };

    private static bool IsUniqueConstraintViolation(DbUpdateException ex) =>
        ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };

    internal static void MapKeycloakRoles(ClaimsIdentity identity)
    {
        var existingRoles = identity.FindAll(ClaimTypes.Role).Select(c => c.Value).ToHashSet(StringComparer.Ordinal);

        // 1. Direct multivalued 'roles' claim (from meet-mesh-realm protocol mapper)
        foreach (var roleClaim in identity.FindAll("roles").ToList())
        {
            if (existingRoles.Add(roleClaim.Value))
            {
                identity.AddClaim(new Claim(ClaimTypes.Role, roleClaim.Value));
            }
        }

        // 2. Fallback: Keycloak standard nested 'realm_access': { "roles": [...] }
        var realmAccess = identity.FindFirst("realm_access")?.Value;
        if (!string.IsNullOrWhiteSpace(realmAccess))
        {
            try
            {
                using var doc = JsonDocument.Parse(realmAccess);
                if (doc.RootElement.TryGetProperty("roles", out var rolesEl) && rolesEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var role in rolesEl.EnumerateArray())
                    {
                        var val = role.GetString();
                        if (!string.IsNullOrWhiteSpace(val) && existingRoles.Add(val))
                        {
                            identity.AddClaim(new Claim(ClaimTypes.Role, val));
                        }
                    }
                }
            }
            catch (JsonException)
            {
                // Ignore malformed claim
            }
        }
    }
}
