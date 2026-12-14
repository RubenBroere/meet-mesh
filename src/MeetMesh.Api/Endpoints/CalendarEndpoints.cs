using System.Security.Claims;
using System.Security.Cryptography;
using Hangfire;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class CalendarEndpoints
{
    private const string OAuthNonceCookieName = "meetmesh.gcal_oauth_nonce";
    private const int MaxEnabledCalendarsCount = 200;
    private const int MaxSubscriptionNameLength = 200;

    public sealed record UpdateCalendarSelectionRequest(List<string>? EnabledCalendarIds);
    public sealed record UpdateCalendarFilterRequest(
        string? IncludeEventRegex,
        string? ExcludeEventRegex,
        CalendarEventFilterFields EventFilterFields = CalendarEventFilterFields.SummaryOnly,
        bool IgnoreAllDayEvents = false);
    public sealed record CreateSubscriptionRequest(string? Name, string? FeedUrl);
    public sealed record UpdateSubscriptionRequest(
        string? Name = null,
        bool? IsEnabled = null,
        string? IncludeEventRegex = null,
        string? ExcludeEventRegex = null,
        CalendarEventFilterFields? EventFilterFields = null,
        bool? IgnoreAllDayEvents = null);

    public static IEndpointRouteBuilder MapCalendarEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/calendars").RequireAuthorization();

        group.MapGet("", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var connection = await db.UserConnections
                .AsNoTracking()
                .Include(c => c.MonitoredCalendars)
                .FirstOrDefaultAsync(c => c.UserId == user.Id, ct);

            var subscriptions = await db.SubscribedCalendars
                .AsNoTracking()
                .Where(s => s.UserId == user.Id)
                .OrderBy(s => s.Name)
                .Select(s => ToDto(s))
                .ToListAsync(ct);

            if (connection is null)
            {
                return Results.Ok(new CalendarConnectionSummary(false, null, null, [], subscriptions));
            }

            var calendars = connection.MonitoredCalendars
                .OrderByDescending(c => c.IsPrimary)
                .ThenBy(c => c.Summary)
                .Select(ToMonitoredDto)
                .ToList();

            return Results.Ok(new CalendarConnectionSummary(
                true,
                connection.GoogleEmail,
                connection.ConnectedAt,
                calendars,
                subscriptions));
        });

        group.MapGet("/connect", async (
            ClaimsPrincipal principal,
            HttpContext httpContext,
            IHostEnvironment environment,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IDataProtectionProvider dataProtection,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var redirectUri = EndpointHelpers.BuildCallbackUri(httpContext, options.Value);

            var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            var stateProtector = dataProtection.CreateProtector("MeetMesh.GoogleOAuthState.v1");
            var statePayload = $"{user.Id:N}|{clock.GetCurrentInstant().ToUnixTimeSeconds()}|{nonce}";
            var state = stateProtector.Protect(statePayload);

            var isDevOrTest = environment.IsDevelopment() || environment.IsEnvironment("Testing");
            httpContext.Response.Cookies.Append(OAuthNonceCookieName, nonce, new CookieOptions
            {
                HttpOnly = true,
                SameSite = SameSiteMode.Lax,
                Secure = !isDevOrTest || httpContext.Request.IsHttps,
                MaxAge = TimeSpan.FromMinutes(15),
                IsEssential = true
            });

            try
            {
                var authUrl = calendarProvider.BuildAuthorizationUrl(state, redirectUri);
                return Results.Redirect(authUrl.ToString());
            }
            catch (InvalidOperationException ex)
            {
                loggerFactory.CreateLogger("MeetMesh.GoogleOAuth")
                    .LogWarning(ex, "Google Calendar OAuth connect failed: credentials not configured.");
                return Results.Redirect("/?calendarError=not_configured");
            }
        });

        group.MapGet("/callback", async (
            string? code,
            string? state,
            string? error,
            ClaimsPrincipal principal,
            HttpContext httpContext,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IDataProtectionProvider dataProtection,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var logger = loggerFactory.CreateLogger("MeetMesh.GoogleOAuth");

            // Always consume the single-use OAuth nonce cookie
            var cookieNonce = httpContext.Request.Cookies[OAuthNonceCookieName];
            httpContext.Response.Cookies.Delete(OAuthNonceCookieName);

            if (!string.IsNullOrWhiteSpace(error))
            {
                var safeCode = string.Equals(error, "access_denied", StringComparison.OrdinalIgnoreCase)
                    ? "access_denied"
                    : "oauth_failed";
                return Results.Redirect($"/?calendarError={safeCode}");
            }

            if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(state))
            {
                return Results.Redirect("/?calendarError=missing_code");
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var stateProtector = dataProtection.CreateProtector("MeetMesh.GoogleOAuthState.v1");

            string unprotected;
            try
            {
                unprotected = stateProtector.Unprotect(state);
            }
            catch
            {
                return Results.Redirect("/?calendarError=invalid_state");
            }

            var parts = unprotected.Split('|');
            if (parts.Length != 3 ||
                !Guid.TryParseExact(parts[0], "N", out var stateUserId) ||
                stateUserId != user.Id ||
                !long.TryParse(parts[1], out var issuedUnix) ||
                clock.GetCurrentInstant().ToUnixTimeSeconds() - issuedUnix > 900 ||
                string.IsNullOrEmpty(cookieNonce) ||
                !CryptographicOperations.FixedTimeEquals(
                    System.Text.Encoding.UTF8.GetBytes(parts[2]),
                    System.Text.Encoding.UTF8.GetBytes(cookieNonce)))
            {
                return Results.Redirect("/?calendarError=expired_state");
            }

            var redirectUri = EndpointHelpers.BuildCallbackUri(httpContext, options.Value);
            var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);

            try
            {
                await calendarProvider.CompleteAuthorizationAsync(user.Id, code, redirectUri, webhookUri, ct);
                return Results.Redirect("/?calendar=connected");
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Google Calendar OAuth authorization failed for user {UserId}", user.Id);
                return Results.Redirect("/?calendarError=oauth_failed");
            }
        });

        group.MapPost("/refresh", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            try
            {
                var calendars = await calendarProvider.RefreshCalendarListAsync(user.Id, ct);
                return Results.Ok(calendars.Select(ToMonitoredDto));
            }
            catch (InvalidOperationException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }
            catch (Exception ex)
            {
                loggerFactory.CreateLogger("MeetMesh.Calendars")
                    .LogError(ex, "Failed to refresh Google Calendar list for user {UserId}", user.Id);
                return Results.Problem(
                    statusCode: StatusCodes.Status502BadGateway,
                    title: "Google Calendar Error",
                    detail: "Could not refresh calendars from Google Calendar.");
            }
        }).RequireRateLimiting("expensive");

        group.MapPut("/selection", async (
            UpdateCalendarSelectionRequest request,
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
            var ids = request.EnabledCalendarIds ?? [];
            if (ids.Count > MaxEnabledCalendarsCount)
            {
                return Results.BadRequest(new { error = $"At most {MaxEnabledCalendarsCount} calendar IDs may be selected." });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);
            try
            {
                var updated = await calendarProvider.UpdateCalendarSelectionAsync(user.Id, ids, webhookUri, ct);
                await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
                return Results.Ok(updated.Select(ToMonitoredDto));
            }
            catch (InvalidOperationException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }
            catch (Exception ex)
            {
                loggerFactory.CreateLogger("MeetMesh.Calendars")
                    .LogError(ex, "Failed to update Google Calendar selection for user {UserId}", user.Id);
                return Results.Problem(
                    statusCode: StatusCodes.Status502BadGateway,
                    title: "Google Calendar Error",
                    detail: "Could not update Google Calendar selection.");
            }
        });

        group.MapPut("/google/{id:guid}/filter", async (
            Guid id,
            UpdateCalendarFilterRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            if (!Enum.IsDefined(request.EventFilterFields))
            {
                return Results.BadRequest(new { error = $"Invalid event filter field scope '{request.EventFilterFields}'." });
            }

            var (valid, error, normInclude, normExclude) = CalendarEventFilter.Validate(
                request.IncludeEventRegex,
                request.ExcludeEventRegex);
            if (!valid)
            {
                return Results.BadRequest(new { error });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var cal = await db.MonitoredCalendars
                .Include(c => c.UserConnection)
                .FirstOrDefaultAsync(c => c.Id == id && c.UserConnection.UserId == user.Id, ct);

            if (cal is null)
            {
                return Results.NotFound();
            }

            cal.IncludeEventRegex = normInclude;
            cal.ExcludeEventRegex = normExclude;
            cal.EventFilterFields = request.EventFilterFields;
            cal.IgnoreAllDayEvents = request.IgnoreAllDayEvents;

            await db.SaveChangesAsync(ct);
            await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);

            return Results.Ok(ToMonitoredDto(cal));
        });

        group.MapPost("/watch/renew", async (
            ClaimsPrincipal principal,
            HttpContext httpContext,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IOptions<MeetMeshOptions> options,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);
            try
            {
                var renewed = await calendarProvider.RenewExpiringWatchesAsync(
                    user.Id,
                    webhookUri,
                    Duration.FromDays(30),
                    ct);
                return Results.Ok(new { renewed });
            }
            catch (Exception ex)
            {
                loggerFactory.CreateLogger("MeetMesh.Calendars")
                    .LogError(ex, "Failed to renew Google watch channels for user {UserId}", user.Id);
                return Results.Problem(
                    statusCode: StatusCodes.Status502BadGateway,
                    title: "Google Calendar Error",
                    detail: "Could not renew Google Calendar push watches.");
            }
        }).RequireRateLimiting("expensive");

        group.MapDelete("/disconnect", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ICalendarProvider calendarProvider,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            await calendarProvider.DisconnectAsync(user.Id, ct);
            await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
            return Results.NoContent();
        });

        // Subscribed URL Calendars (iCalendar / .ics / webcal:// feeds)
        var subsGroup = group.MapGroup("/subscriptions");

        subsGroup.MapGet("", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var subs = await db.SubscribedCalendars
                .AsNoTracking()
                .Where(s => s.UserId == user.Id)
                .OrderBy(s => s.Name)
                .Select(s => ToDto(s))
                .ToListAsync(ct);

            return Results.Ok(subs);
        });

        subsGroup.MapPost("", async (
            CreateSubscriptionRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ISubscribedCalendarService subscribedCalendarService,
            IBackgroundJobClient backgroundJobs,
            ILoggerFactory loggerFactory,
            IClock clock,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request.FeedUrl))
            {
                return Results.BadRequest(new { error = "Calendar feed URL is required." });
            }

            if (request.Name is { Length: > MaxSubscriptionNameLength })
            {
                return Results.BadRequest(new { error = $"Calendar name must be {MaxSubscriptionNameLength} characters or fewer." });
            }

            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            try
            {
                var created = await subscribedCalendarService.SubscribeAsync(
                    user.Id,
                    request.Name ?? string.Empty,
                    request.FeedUrl,
                    ct);

                await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
                return Results.Created($"/api/calendars/subscriptions/{created.Id}", ToDto(created));
            }
            catch (ArgumentException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }
            catch (InvalidOperationException ex) when (ex.Message.Contains("already subscribed", StringComparison.OrdinalIgnoreCase))
            {
                return Results.Conflict(new { error = ex.Message });
            }
            catch (DbUpdateException ex) when (EndpointHelpers.IsUniqueConstraintViolation(ex))
            {
                return Results.Conflict(new { error = "You are already subscribed to this calendar URL." });
            }
            catch (InvalidOperationException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }
            catch (HttpRequestException ex)
            {
                loggerFactory.CreateLogger("MeetMesh.Subscriptions")
                    .LogWarning(ex, "Failed to fetch subscribed calendar URL during subscribe for user {UserId}", user.Id);
                return Results.BadRequest(new { error = "Could not fetch the calendar feed URL. Verify the URL is reachable and returns a valid .ics feed." });
            }
        }).RequireRateLimiting("expensive");

        subsGroup.MapPatch("/{id:guid}", async (
            Guid id,
            UpdateSubscriptionRequest request,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var sub = await db.SubscribedCalendars.FirstOrDefaultAsync(s => s.Id == id && s.UserId == user.Id, ct);
            if (sub is null)
            {
                return Results.NotFound();
            }

            if (request.Name is not null)
            {
                var trimmedName = request.Name.Trim();
                if (string.IsNullOrWhiteSpace(trimmedName))
                {
                    return Results.BadRequest(new { error = "Calendar name cannot be empty." });
                }

                if (trimmedName.Length > MaxSubscriptionNameLength)
                {
                    return Results.BadRequest(new { error = $"Calendar name must be {MaxSubscriptionNameLength} characters or fewer." });
                }

                sub.Name = trimmedName;
            }

            var resyncNeeded = false;
            if (request.IsEnabled.HasValue && sub.IsEnabled != request.IsEnabled.Value)
            {
                sub.IsEnabled = request.IsEnabled.Value;
                resyncNeeded = true;
            }

            if (request.EventFilterFields.HasValue)
            {
                if (!Enum.IsDefined(request.EventFilterFields.Value))
                {
                    return Results.BadRequest(new { error = $"Invalid event filter field scope '{request.EventFilterFields.Value}'." });
                }

                if (sub.EventFilterFields != request.EventFilterFields.Value)
                {
                    sub.EventFilterFields = request.EventFilterFields.Value;
                    resyncNeeded = true;
                }
            }

            if (request.IgnoreAllDayEvents.HasValue && sub.IgnoreAllDayEvents != request.IgnoreAllDayEvents.Value)
            {
                sub.IgnoreAllDayEvents = request.IgnoreAllDayEvents.Value;
                resyncNeeded = true;
            }

            if (request.IncludeEventRegex is not null || request.ExcludeEventRegex is not null)
            {
                var nextInclude = request.IncludeEventRegex ?? sub.IncludeEventRegex;
                var nextExclude = request.ExcludeEventRegex ?? sub.ExcludeEventRegex;
                var (valid, error, normInclude, normExclude) = CalendarEventFilter.Validate(nextInclude, nextExclude);
                if (!valid)
                {
                    return Results.BadRequest(new { error });
                }

                if (sub.IncludeEventRegex != normInclude || sub.ExcludeEventRegex != normExclude)
                {
                    sub.IncludeEventRegex = normInclude;
                    sub.ExcludeEventRegex = normExclude;
                    resyncNeeded = true;
                }
            }

            sub.UpdatedAt = clock.GetCurrentInstant();
            await db.SaveChangesAsync(ct);

            if (resyncNeeded)
            {
                await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
            }

            return Results.Ok(ToDto(sub));
        });

        subsGroup.MapPost("/{id:guid}/sync", async (
            Guid id,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            ISubscribedCalendarService subscribedCalendarService,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            try
            {
                var updated = await subscribedCalendarService.RefreshAsync(user.Id, id, ct);
                if (updated.IsEnabled && updated.LastError is null)
                {
                    await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
                }

                return Results.Ok(ToDto(updated));
            }
            catch (KeyNotFoundException)
            {
                return Results.NotFound();
            }
        }).RequireRateLimiting("expensive");

        subsGroup.MapDelete("/{id:guid}", async (
            Guid id,
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IBackgroundJobClient backgroundJobs,
            IClock clock,
            CancellationToken ct) =>
        {
            var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
            var sub = await db.SubscribedCalendars.FirstOrDefaultAsync(s => s.Id == id && s.UserId == user.Id, ct);
            if (sub is null)
            {
                return Results.NotFound();
            }

            db.SubscribedCalendars.Remove(sub);
            await db.SaveChangesAsync(ct);

            await EndpointHelpers.EnqueueActivePollsAsync(db, backgroundJobs, clock, user.Id, ct: ct);
            return Results.NoContent();
        });

        return app;
    }

    private static MonitoredCalendarDto ToMonitoredDto(MonitoredCalendar c) => new(
        c.Id,
        c.GoogleCalendarId,
        c.Summary,
        c.IsPrimary,
        c.IsEnabled,
        c.IncludeEventRegex,
        c.ExcludeEventRegex,
        c.EventFilterFields,
        c.IgnoreAllDayEvents,
        !string.IsNullOrEmpty(c.WebhookChannelId),
        c.WebhookExpiresAt);

    private static SubscribedCalendarDto ToDto(SubscribedCalendar s) => new(
        s.Id,
        s.Name,
        s.FeedUrl,
        s.IsEnabled,
        s.IncludeEventRegex,
        s.ExcludeEventRegex,
        s.EventFilterFields,
        s.IgnoreAllDayEvents,
        s.LastSyncedAt,
        s.LastEventCount,
        s.LastError,
        s.CreatedAt);
}
