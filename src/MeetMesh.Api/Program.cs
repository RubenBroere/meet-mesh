using System.Net;
using System.Reflection;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Api.Endpoints;
using MeetMesh.Api.Health;
using MeetMesh.Api.OpenApi;
using MeetMesh.Core;
using MeetMesh.Core.Data;
using MeetMesh.Core.Options;
using MeetMesh.SyncWorker;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

var isOpenApiBuildGen = string.Equals(
    Assembly.GetEntryAssembly()?.GetName().Name,
    "GetDocument.Insider",
    StringComparison.Ordinal
);

if (
    isOpenApiBuildGen
    && string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("DefaultConnection"))
)
{
    builder.Configuration.AddInMemoryCollection(
        new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] =
                "Host=localhost;Port=5432;Database=meet_mesh_openapi;Username=meet_mesh;Password=meet_mesh",
            ["MeetMesh:PublicBaseUrl"] = "http://localhost:5000",
        }
    );
}

var isDevOrTest =
    builder.Environment.IsDevelopment()
    || builder.Environment.IsEnvironment("Testing")
    || isOpenApiBuildGen;

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});

builder.Services.AddProblemDetails();

if (builder.Environment.IsDevelopment() || isOpenApiBuildGen)
{
    builder.Services.AddMeetMeshOpenApi();
}

var meetMeshConfig = builder
    .Configuration.GetSection(MeetMeshOptions.SectionName)
    .Get<MeetMeshOptions>()
    ?? new MeetMeshOptions();

// Production startup security checks: fail fast on non-HTTPS origin
if (!isDevOrTest)
{
    if (
        string.IsNullOrWhiteSpace(meetMeshConfig.PublicBaseUrl)
        || !Uri.TryCreate(meetMeshConfig.PublicBaseUrl, UriKind.Absolute, out var publicUri)
        || publicUri.Scheme != Uri.UriSchemeHttps
    )
    {
        throw new InvalidOperationException(
            "MeetMesh:PublicBaseUrl must be set to a valid HTTPS origin in Production."
        );
    }
}

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders =
        ForwardedHeaders.XForwardedFor
        | ForwardedHeaders.XForwardedProto
        | ForwardedHeaders.XForwardedHost;
    options.ForwardLimit = 1;

    var hasExplicitTrusted =
        (meetMeshConfig.TrustedProxies?.Length ?? 0) > 0
        || (meetMeshConfig.TrustedNetworks?.Length ?? 0) > 0;

    if (hasExplicitTrusted)
    {
        foreach (var rawProxy in meetMeshConfig.TrustedProxies ?? [])
        {
            if (IPAddress.TryParse(rawProxy.Trim(), out var ip))
            {
                options.KnownProxies.Add(ip);
            }
        }

        foreach (var rawNetwork in meetMeshConfig.TrustedNetworks ?? [])
        {
            if (System.Net.IPNetwork.TryParse(rawNetwork.Trim(), out var network))
            {
                options.KnownIPNetworks.Add(network);
            }
        }
    }
    else
    {
        // Default: trust loopback (built-in) + private container/LAN proxy ranges (Traefik, Caddy, Nginx, Docker bridge)
        options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("10.0.0.0"), 8));
        options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("172.16.0.0"), 12));
        options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("192.168.0.0"), 16));
        options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("fc00::"), 7));
        options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("fe80::"), 10));
    }
});

builder.Services.AddAntiforgery(options =>
{
    options.Cookie.Name = "meet-mesh.antiforgery";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.Cookie.SecurePolicy = isDevOrTest
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
    options.HeaderName = "X-CSRF-TOKEN";
});

var disableRateLimiting = builder.Configuration.GetValue<bool?>("MeetMesh:DisableRateLimiting")
    ?? false;
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (ctx, ct) =>
    {
        ctx.HttpContext.Response.ContentType = "application/problem+json";
        await ctx.HttpContext.Response.WriteAsJsonAsync(
            new
            {
                title = "Too Many Requests",
                status = StatusCodes.Status429TooManyRequests,
                detail = "Rate limit exceeded. Please wait a moment before trying again.",
            },
            ct
        );
    };

    options.AddPolicy("webhook", httpContext =>
        disableRateLimiting
            ? RateLimitPartition.GetNoLimiter("disabled")
            : RateLimitPartition.GetFixedWindowLimiter(
                httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 120,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                }
            )
    );

    options.AddPolicy("auth", httpContext =>
        disableRateLimiting
            ? RateLimitPartition.GetNoLimiter("disabled")
            : RateLimitPartition.GetFixedWindowLimiter(
                httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 30,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                }
            )
    );

    options.AddPolicy("expensive", httpContext =>
        disableRateLimiting
            ? RateLimitPartition.GetNoLimiter("disabled")
            : RateLimitPartition.GetFixedWindowLimiter(
                httpContext.User.FindFirst(LocalAuthExtensions.MeetMeshUserIdClaim)?.Value
                    ?? httpContext.Connection.RemoteIpAddress?.ToString()
                    ?? "unknown",
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 30,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                }
            )
    );
});

builder.Services.AddMeetMeshCore(
    builder.Configuration,
    persistDataProtectionKeysToDb: !isOpenApiBuildGen
);

var enableHangfireServer =
    !isOpenApiBuildGen
    && (builder.Configuration.GetValue<bool?>("MeetMesh:EnableHangfireServer") ?? true);
builder.Services.AddMeetMeshSyncWorker(builder.Configuration, enableHangfireServer);

builder.Services.AddMeetMeshAuth(builder.Environment);

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
}

var buildInfo = AppBuildInfo.FromAssembly(typeof(Program).Assembly);
builder.Services.AddSingleton(buildInfo);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<HealthStartupTimestamp>();

builder
    .Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddNpgSql(connectionString, name: "postgresql", tags: ["ready"])
    .AddCheck<HangfireHealthCheck>("hangfire", tags: ["ready"])
    .AddCheck<PlaywrightHealthCheck>("playwright", tags: ["ready"]);

var app = builder.Build();

if (!isOpenApiBuildGen)
{
    app.Logger.LogInformation(
        "Starting MeetMesh {Version} (commit {Commit}, built {BuildDate})",
        buildInfo.Version,
        buildInfo.Commit,
        buildInfo.BuildDate
    );
}

if (!isDevOrTest && string.IsNullOrWhiteSpace(meetMeshConfig.DataProtectionMasterKey))
{
    app.Logger.LogWarning(
        "MeetMesh:DataProtectionMasterKey is not set. Data Protection keys in PostgreSQL are stored unencrypted at rest. "
            + "Set MeetMesh__DataProtectionMasterKey in Production to encrypt keys with AES-256-GCM."
    );
}

var googleConfig = builder
    .Configuration.GetSection(GoogleOAuthOptions.SectionName)
    .Get<GoogleOAuthOptions>()
    ?? new GoogleOAuthOptions();

if (googleConfig.IsPartiallyConfigured)
{
    app.Logger.LogWarning(
        "Google OAuth is partially configured: both Google__ClientId and Google__ClientSecret must be set to enable Google Calendar connections."
    );
}
else if (
    !isDevOrTest
    && googleConfig.IsConfigured
    && !googleConfig
        .ClientId.Trim()
        .EndsWith(".apps.googleusercontent.com", StringComparison.OrdinalIgnoreCase)
)
{
    app.Logger.LogWarning(
        "Google__ClientId does not end with '.apps.googleusercontent.com'. Verify your Production Google OAuth Web Client ID."
    );
}

app.UseForwardedHeaders();

app.UseExceptionHandler(exceptionApp =>
{
    exceptionApp.Run(async context =>
    {
        var exception = context.Features.Get<IExceptionHandlerFeature>()?.Error;
        var problemDetailsService =
            context.RequestServices.GetRequiredService<IProblemDetailsService>();

        var (status, title, detail) = exception switch
        {
            UnauthorizedAccessException => (
                StatusCodes.Status401Unauthorized,
                "Unauthorized",
                "Authentication is required."
            ),
            BadHttpRequestException badReq => (
                StatusCodes.Status400BadRequest,
                "Bad Request",
                badReq.Message
            ),
            DbUpdateException dbEx
                when dbEx.InnerException
                    is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } => (
                StatusCodes.Status409Conflict,
                "Conflict",
                "A conflicting record already exists."
            ),
            DbUpdateConcurrencyException => (
                StatusCodes.Status409Conflict,
                "Conflict",
                "The resource was modified concurrently. Please retry."
            ),
            _ => (
                StatusCodes.Status500InternalServerError,
                "Internal Server Error",
                "An unexpected error occurred."
            ),
        };

        context.Response.StatusCode = status;
        await problemDetailsService.WriteAsync(
            new ProblemDetailsContext
            {
                HttpContext = context,
                ProblemDetails =
                {
                    Status = status,
                    Title = title,
                    Detail = detail,
                },
            }
        );
    });
});

if (!isDevOrTest)
{
    app.UseHsts();
}

app.UseMiddleware<SecurityHeadersMiddleware>();

if (!isOpenApiBuildGen)
{
    // Auto-apply EF Core migrations on startup guarded by a PostgreSQL advisory lock
    await app.Services.ApplyMigrationsWithAdvisoryLockAsync();

    // Seed initial admin (or dev accounts in Development) when the users table is empty
    await app.Services.SeedInitialUsersAsync(app.Environment);

    if (enableHangfireServer)
    {
        app.Services.RegisterMeetMeshRecurringJobs(app.Configuration);
    }
}

app.UseStaticFiles();

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<CsrfProtectionMiddleware>();
app.UseAntiforgery();

if (!isOpenApiBuildGen)
{
    app.UseHangfireDashboard(
        "/hangfire",
        new DashboardOptions
        {
            Authorization = [new HangfireAdminAuthorizationFilter()],
            DashboardTitle = "MeetMesh Sync Queue",
            IgnoreAntiforgeryToken = false,
        }
    );
}

if (app.Environment.IsDevelopment() || isOpenApiBuildGen)
{
    app.MapMeetMeshDevApiDocs(includeScalarUi: app.Environment.IsDevelopment());
}

static HealthCheckOptions CreateHealthOptions(
    AppBuildInfo info,
    Func<HealthCheckRegistration, bool>? predicate = null
) =>
    new()
    {
        Predicate = predicate ?? (_ => true),
        ResponseWriter = (httpContext, report) =>
            HealthResponseWriter.WriteJsonResponseAsync(httpContext, report, info),
    };

app.MapHealthChecks("/health", CreateHealthOptions(buildInfo)).AllowAnonymous();
app.MapHealthChecks(
        "/health/live",
        CreateHealthOptions(buildInfo, check => check.Tags.Contains("live"))
    )
    .AllowAnonymous();
app.MapHealthChecks(
        "/health/ready",
        CreateHealthOptions(buildInfo, check => check.Tags.Contains("ready"))
    )
    .AllowAnonymous();
app.MapAuthEndpoints();
app.MapAdminUserEndpoints();
app.MapCalendarEndpoints();
app.MapWebhookEndpoints();
app.MapPollGroupEndpoints();
app.MapPollEndpoints();
app.MapSettingsEndpoints();
app.MapPublicPagesEndpoints();

// Return 404 ProblemDetails for nonexistent /api/* routes instead of serving HTML
app.Map("/api/{**slug}", () =>
        Results.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Not Found",
            detail: "The requested API endpoint does not exist."
        )
    )
    .AllowAnonymous()
    .ExcludeFromDescription();

// Boot the React SPA strictly for /login and /app (including /app/* subpaths)
app.MapFallbackToFile("/login", "index.html");
app.MapFallbackToFile("/app/{**slug}", "index.html");

// Styled zero-JS 404 for unknown non-file routes (never boots the SPA)
app.MapFallback("{*path:nonfile}", (HttpContext httpContext, AppBuildInfo info) =>
    {
        httpContext.Response.Headers.CacheControl = "no-store";
        var html = PublicLegalEndpoints.RenderNotFoundHtml(info);
        return Results.Content(
            html,
            "text/html; charset=utf-8",
            statusCode: StatusCodes.Status404NotFound
        );
    })
    .AllowAnonymous()
    .ExcludeFromDescription();

app.Run();

public partial class Program;
