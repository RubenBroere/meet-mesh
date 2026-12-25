using System.Globalization;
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
using NodaTime.Text;

namespace MeetMesh.Api.Endpoints;

public static class CalendarEndpoints
{
    private const string OAuthNonceCookieName = "meet-mesh.gcal_oauth_nonce";
    private const int MaxEnabledCalendarsCount = 200;
    private const int MaxSubscriptionNameLength = 200;

    public sealed record UpdateCalendarSelectionRequest(List<string> EnabledCalendarIds);

    public sealed record UpdateCalendarFilterRequest(
        string? IncludeEventRegex,
        string? ExcludeEventRegex,
        CalendarEventFilterFields EventFilterFields = CalendarEventFilterFields.SummaryOnly,
        bool IgnoreAllDayEvents = false
    );

    public sealed record CreateSubscriptionRequest(string Name, string FeedUrl);

    public sealed record UpdateSubscriptionRequest(
        string? Name = null,
        bool? IsEnabled = null,
        string? IncludeEventRegex = null,
        string? ExcludeEventRegex = null,
        CalendarEventFilterFields? EventFilterFields = null,
        bool? IgnoreAllDayEvents = null
    );

    public static IEndpointRouteBuilder MapCalendarEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/calendars").RequireAuthorization().WithTags("Calendars");

        group
            .MapGet(
                "",
                async (
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    IOptions<GoogleOAuthOptions> googleOptions,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var connection = await db
                        .UserConnections.AsNoTracking()
                        .Include(c => c.MonitoredCalendars)
                        .FirstOrDefaultAsync(c => c.UserId == user.Id, ct);

                    var subscriptions = await db
                        .SubscribedCalendars.AsNoTracking()
                        .Where(s => s.UserId == user.Id)
                        .OrderBy(s => s.Name)
                        .Select(s => ToDto(s))
                        .ToListAsync(ct);

                    var isGoogleOAuthConfigured = googleOptions.Value.IsConfigured;

                    if (connection is null)
                    {
                        return Results.Ok(
                            new CalendarConnectionSummary(
                                false,
                                null,
                                null,
                                [],
                                subscriptions,
                                isGoogleOAuthConfigured
                            )
                        );
                    }

                    var calendars = connection
                        .MonitoredCalendars.OrderByDescending(c => c.IsPrimary)
                        .ThenBy(c => c.Summary)
                        .Select(ToMonitoredDto)
                        .ToList();

                    return Results.Ok(
                        new CalendarConnectionSummary(
                            true,
                            connection.GoogleEmail,
                            connection.ConnectedAt,
                            calendars,
                            subscriptions,
                            isGoogleOAuthConfigured
                        )
                    );
                }
            )
            .WithName("getCalendars")
            .WithSummary(
                "Gets Google Calendar connection status, monitored calendars, and subscribed URL feeds."
            )
            .Produces<CalendarConnectionSummary>(StatusCodes.Status200OK);

        group
            .MapGet(
                "/schedule",
                async (
                    string start,
                    string end,
                    Guid? pollGroupId,
                    bool? ungroupedOnly,
                    bool? refresh,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarScheduleService scheduleService,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (
                        !TryParseIsoInstant(start, out var startInstant)
                        || !TryParseIsoInstant(end, out var endInstant)
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "Invalid start or end timestamp. Use ISO-8601 UTC format."
                            )
                        );
                    }

                    if (endInstant <= startInstant)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Schedule end must be after start.")
                        );
                    }

                    if (
                        endInstant - startInstant
                        > Duration.FromDays(CalendarScheduleService.MaxWindowDays)
                    )
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Schedule window cannot exceed {CalendarScheduleService.MaxWindowDays} days."
                            )
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    try
                    {
                        var schedule = await scheduleService.GetScheduleAsync(
                            user.Id,
                            new Interval(startInstant, endInstant),
                            pollGroupId,
                            ungroupedOnly == true,
                            bypassCache: refresh == true,
                            ct
                        );

                        return Results.Ok(schedule);
                    }
                    catch (KeyNotFoundException ex)
                    {
                        return Results.NotFound(new ApiErrorResponse(ex.Message));
                    }
                    catch (ArgumentException ex)
                    {
                        return Results.BadRequest(new ApiErrorResponse(ex.Message));
                    }
                }
            )
            .WithName("getCalendarSchedule")
            .WithSummary(
                "Returns synced calendar events and overlayed poll slots for a date range, evaluated under an optional poll group lens."
            )
            .Produces<CalendarScheduleDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status404NotFound);

        group
            .MapGet(
                "/connect",
                async (
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    IHostEnvironment environment,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    IDataProtectionProvider dataProtection,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var redirectUri = EndpointHelpers.BuildCallbackUri(httpContext, options.Value);

                    var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
                    var stateProtector = dataProtection.CreateProtector(
                        "meet-mesh.google-oauth-state.v1"
                    );
                    var statePayload =
                        $"{user.Id:N}|{clock.GetCurrentInstant().ToUnixTimeSeconds()}|{nonce}";
                    var state = stateProtector.Protect(statePayload);

                    var isDevOrTest =
                        environment.IsDevelopment() || environment.IsEnvironment("Testing");
                    httpContext.Response.Cookies.Append(
                        OAuthNonceCookieName,
                        nonce,
                        new CookieOptions
                        {
                            HttpOnly = true,
                            SameSite = SameSiteMode.Lax,
                            Secure = !isDevOrTest || httpContext.Request.IsHttps,
                            MaxAge = TimeSpan.FromMinutes(15),
                            IsEssential = true,
                        }
                    );

                    try
                    {
                        var authUrl = calendarProvider.BuildAuthorizationUrl(state, redirectUri);
                        return Results.Redirect(authUrl.ToString());
                    }
                    catch (InvalidOperationException ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.GoogleOAuth")
                            .LogWarning(
                                ex,
                                "Google Calendar OAuth connect failed: credentials not configured."
                            );
                        return Results.Redirect("/app?calendarError=not_configured");
                    }
                }
            )
            .WithName("connectGoogleCalendar")
            .WithSummary("Starts the Google Calendar OAuth 2.0 authorization redirect.")
            .Produces(StatusCodes.Status302Found);

        group
            .MapGet(
                "/callback",
                async (
                    string? code,
                    string? state,
                    string? error,
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IDataProtectionProvider dataProtection,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var logger = loggerFactory.CreateLogger("MeetMesh.GoogleOAuth");

                    // Always consume the single-use OAuth nonce cookie
                    var cookieNonce = httpContext.Request.Cookies[OAuthNonceCookieName];
                    httpContext.Response.Cookies.Delete(OAuthNonceCookieName);

                    if (!string.IsNullOrWhiteSpace(error))
                    {
                        var safeCode = string.Equals(
                            error,
                            "access_denied",
                            StringComparison.OrdinalIgnoreCase
                        )
                            ? "access_denied"
                            : "oauth_failed";
                        return Results.Redirect($"/app?calendarError={safeCode}");
                    }

                    if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(state))
                    {
                        return Results.Redirect("/app?calendarError=missing_code");
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var stateProtector = dataProtection.CreateProtector(
                        "meet-mesh.google-oauth-state.v1"
                    );

                    string unprotected;
                    try
                    {
                        unprotected = stateProtector.Unprotect(state);
                    }
                    catch
                    {
                        return Results.Redirect("/app?calendarError=invalid_state");
                    }

                    var parts = unprotected.Split('|');
                    if (
                        parts.Length != 3
                        || !Guid.TryParseExact(parts[0], "N", out var stateUserId)
                        || stateUserId != user.Id
                        || !long.TryParse(parts[1], out var issuedUnix)
                        || clock.GetCurrentInstant().ToUnixTimeSeconds() - issuedUnix > 900
                        || string.IsNullOrEmpty(cookieNonce)
                        || !CryptographicOperations.FixedTimeEquals(
                            System.Text.Encoding.UTF8.GetBytes(parts[2]),
                            System.Text.Encoding.UTF8.GetBytes(cookieNonce)
                        )
                    )
                    {
                        return Results.Redirect("/app?calendarError=expired_state");
                    }

                    var redirectUri = EndpointHelpers.BuildCallbackUri(httpContext, options.Value);
                    var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);

                    try
                    {
                        await calendarProvider.CompleteAuthorizationAsync(
                            user.Id,
                            code,
                            redirectUri,
                            webhookUri,
                            ct
                        );
                        await scheduleCache.InvalidateUserAsync(user.Id, ct);
                        await EndpointHelpers.RecoverCalendarAuthPollsAsync(
                            db,
                            backgroundJobs,
                            clock,
                            user.Id,
                            ct
                        );
                        return Results.Redirect("/app?calendar=connected");
                    }
                    catch (Exception ex)
                    {
                        logger.LogError(
                            ex,
                            "Google Calendar OAuth authorization failed for user {UserId}",
                            user.Id
                        );
                        return Results.Redirect("/app?calendarError=oauth_failed");
                    }
                }
            )
            .WithName("googleCalendarCallback")
            .WithSummary(
                "Handles the Google Calendar OAuth 2.0 callback and redirects back to the UI."
            )
            .Produces(StatusCodes.Status302Found);

        group
            .MapPost(
                "/refresh",
                async (
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    try
                    {
                        var calendars = await calendarProvider.RefreshCalendarListAsync(
                            user.Id,
                            ct
                        );
                        await scheduleCache.InvalidateUserAsync(user.Id, ct);
                        return Results.Ok(calendars.Select(ToMonitoredDto).ToList());
                    }
                    catch (GoogleCalendarAuthException ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogWarning(
                                ex,
                                "Google Calendar authorization failed while refreshing calendar list for user {UserId}",
                                user.Id
                            );
                        return Results.Conflict(new ApiErrorResponse(ex.Message));
                    }
                    catch (InvalidOperationException ex)
                    {
                        return Results.BadRequest(new ApiErrorResponse(ex.Message));
                    }
                    catch (Exception ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogError(
                                ex,
                                "Failed to refresh Google Calendar list for user {UserId}",
                                user.Id
                            );
                        return Results.Problem(
                            statusCode: StatusCodes.Status502BadGateway,
                            title: "Google Calendar Error",
                            detail: "Could not refresh calendars from Google Calendar."
                        );
                    }
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("refreshCalendars")
            .WithSummary("Refreshes the user's monitored Google Calendar list from Google.")
            .Produces<List<MonitoredCalendarDto>>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status502BadGateway);

        group
            .MapPut(
                "/selection",
                async (
                    UpdateCalendarSelectionRequest request,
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
                    var ids = request.EnabledCalendarIds ?? [];
                    if (ids.Count > MaxEnabledCalendarsCount)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"At most {MaxEnabledCalendarsCount} calendar IDs may be selected."
                            )
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);
                    try
                    {
                        var updated = await calendarProvider.UpdateCalendarSelectionAsync(
                            user.Id,
                            ids,
                            webhookUri,
                            ct
                        );
                        await scheduleCache.InvalidateUserAsync(user.Id, ct);
                        await EndpointHelpers.EnqueueActivePollsAsync(
                            db,
                            backgroundJobs,
                            clock,
                            user.Id,
                            ct: ct
                        );
                        return Results.Ok(updated.Select(ToMonitoredDto).ToList());
                    }
                    catch (GoogleCalendarAuthException ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogWarning(
                                ex,
                                "Google Calendar authorization failed while updating selection for user {UserId}",
                                user.Id
                            );
                        return Results.Conflict(new ApiErrorResponse(ex.Message));
                    }
                    catch (InvalidOperationException ex)
                    {
                        return Results.BadRequest(new ApiErrorResponse(ex.Message));
                    }
                    catch (Exception ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogError(
                                ex,
                                "Failed to update Google Calendar selection for user {UserId}",
                                user.Id
                            );
                        return Results.Problem(
                            statusCode: StatusCodes.Status502BadGateway,
                            title: "Google Calendar Error",
                            detail: "Could not update Google Calendar selection."
                        );
                    }
                }
            )
            .WithName("updateCalendarSelection")
            .WithSummary(
                "Updates which Google calendars count toward busy conflicts and re-syncs active polls."
            )
            .Produces<List<MonitoredCalendarDto>>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status502BadGateway);

        group
            .MapPut(
                "/google/{id:guid}/filter",
                async (
                    Guid id,
                    UpdateCalendarFilterRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (!Enum.IsDefined(request.EventFilterFields))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Invalid event filter field scope '{request.EventFilterFields}'."
                            )
                        );
                    }

                    var (valid, error, normInclude, normExclude) = CalendarEventFilter.Validate(
                        request.IncludeEventRegex,
                        request.ExcludeEventRegex
                    );
                    if (!valid)
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(error ?? "Invalid event filter regex.")
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var cal = await db
                        .MonitoredCalendars.Include(c => c.UserConnection)
                        .FirstOrDefaultAsync(
                            c => c.Id == id && c.UserConnection.UserId == user.Id,
                            ct
                        );

                    if (cal is null)
                    {
                        return Results.NotFound();
                    }

                    cal.IncludeEventRegex = normInclude;
                    cal.ExcludeEventRegex = normExclude;
                    cal.EventFilterFields = request.EventFilterFields;
                    cal.IgnoreAllDayEvents = request.IgnoreAllDayEvents;

                    await db.SaveChangesAsync(ct);
                    await scheduleCache.InvalidateCalendarAsync(
                        user.Id,
                        ScheduleEventSource.Google,
                        cal.GoogleCalendarId,
                        ct
                    );
                    await EndpointHelpers.EnqueueActivePollsAsync(
                        db,
                        backgroundJobs,
                        clock,
                        user.Id,
                        ct: ct
                    );

                    return Results.Ok(ToMonitoredDto(cal));
                }
            )
            .WithName("updateGoogleCalendarFilter")
            .WithSummary(
                "Updates per-calendar include/exclude regex and all-day event filters for a Google calendar."
            )
            .Produces<MonitoredCalendarDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        group
            .MapPost(
                "/watch/renew",
                async (
                    ClaimsPrincipal principal,
                    HttpContext httpContext,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    IOptions<MeetMeshOptions> options,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var webhookUri = EndpointHelpers.BuildWebhookUri(httpContext, options.Value);
                    try
                    {
                        var renewed = await calendarProvider.RenewExpiringWatchesAsync(
                            user.Id,
                            webhookUri,
                            Duration.FromDays(30),
                            ct
                        );
                        return Results.Ok(new RenewWatchesResponse(renewed));
                    }
                    catch (GoogleCalendarAuthException ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogWarning(
                                ex,
                                "Google Calendar authorization failed while renewing watch channels for user {UserId}",
                                user.Id
                            );
                        return Results.Conflict(new ApiErrorResponse(ex.Message));
                    }
                    catch (Exception ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Calendars")
                            .LogError(
                                ex,
                                "Failed to renew Google watch channels for user {UserId}",
                                user.Id
                            );
                        return Results.Problem(
                            statusCode: StatusCodes.Status502BadGateway,
                            title: "Google Calendar Error",
                            detail: "Could not renew Google Calendar push watches."
                        );
                    }
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("renewWatches")
            .WithSummary(
                "Renews Google Calendar push notification watch channels for the current user."
            )
            .Produces<RenewWatchesResponse>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status502BadGateway);

        group
            .MapDelete(
                "/disconnect",
                async (
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarProvider calendarProvider,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    await calendarProvider.DisconnectAsync(user.Id, ct);
                    await scheduleCache.InvalidateUserAsync(user.Id, ct);
                    await EndpointHelpers.EnqueueActivePollsAsync(
                        db,
                        backgroundJobs,
                        clock,
                        user.Id,
                        ct: ct
                    );
                    return Results.NoContent();
                }
            )
            .WithName("disconnectCalendar")
            .WithSummary(
                "Stops active Google watch channels, disconnects Google Calendar, and re-syncs active polls."
            )
            .Produces(StatusCodes.Status204NoContent);

        // Subscribed URL Calendars (iCalendar / .ics / webcal:// feeds)
        var subsGroup = group.MapGroup("/subscriptions");

        subsGroup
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
                    var subs = await db
                        .SubscribedCalendars.AsNoTracking()
                        .Where(s => s.UserId == user.Id)
                        .OrderBy(s => s.Name)
                        .Select(s => ToDto(s))
                        .ToListAsync(ct);

                    return Results.Ok(subs);
                }
            )
            .WithName("getSubscriptions")
            .WithSummary("Lists the current user's subscribed iCalendar (.ics) URL feeds.")
            .Produces<List<SubscribedCalendarDto>>(StatusCodes.Status200OK);

        subsGroup
            .MapPost(
                "",
                async (
                    CreateSubscriptionRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ISubscribedCalendarService subscribedCalendarService,
                    ICalendarScheduleCache scheduleCache,
                    IBackgroundJobClient backgroundJobs,
                    ILoggerFactory loggerFactory,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    if (string.IsNullOrWhiteSpace(request.FeedUrl))
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse("Calendar feed URL is required.")
                        );
                    }

                    if (request.Name is { Length: > MaxSubscriptionNameLength })
                    {
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                $"Calendar name must be {MaxSubscriptionNameLength} characters or fewer."
                            )
                        );
                    }

                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    try
                    {
                        var created = await subscribedCalendarService.SubscribeAsync(
                            user.Id,
                            request.Name ?? string.Empty,
                            request.FeedUrl,
                            ct
                        );

                        await scheduleCache.InvalidateCalendarAsync(
                            user.Id,
                            ScheduleEventSource.Subscribed,
                            created.Id.ToString("D"),
                            ct
                        );
                        await EndpointHelpers.EnqueueActivePollsAsync(
                            db,
                            backgroundJobs,
                            clock,
                            user.Id,
                            ct: ct
                        );
                        return Results.Created(
                            $"/api/calendars/subscriptions/{created.Id}",
                            ToDto(created)
                        );
                    }
                    catch (ArgumentException ex)
                    {
                        return Results.BadRequest(new ApiErrorResponse(ex.Message));
                    }
                    catch (InvalidOperationException ex)
                        when (ex.Message.Contains(
                                "already subscribed",
                                StringComparison.OrdinalIgnoreCase
                            )
                        )
                    {
                        return Results.Conflict(new ApiErrorResponse(ex.Message));
                    }
                    catch (DbUpdateException ex)
                        when (EndpointHelpers.IsUniqueConstraintViolation(ex))
                    {
                        return Results.Conflict(
                            new ApiErrorResponse("You are already subscribed to this calendar URL.")
                        );
                    }
                    catch (InvalidOperationException ex)
                    {
                        return Results.BadRequest(new ApiErrorResponse(ex.Message));
                    }
                    catch (HttpRequestException ex)
                    {
                        loggerFactory
                            .CreateLogger("MeetMesh.Subscriptions")
                            .LogWarning(
                                ex,
                                "Failed to fetch subscribed calendar URL during subscribe for user {UserId}",
                                user.Id
                            );
                        return Results.BadRequest(
                            new ApiErrorResponse(
                                "Could not fetch the calendar feed URL. Verify the URL is reachable and returns a valid .ics feed."
                            )
                        );
                    }
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("createSubscription")
            .WithSummary(
                "Subscribes to an iCalendar (.ics / webcal://) URL feed and re-syncs active polls."
            )
            .Produces<SubscribedCalendarDto>(StatusCodes.Status201Created)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces<ApiErrorResponse>(StatusCodes.Status409Conflict);

        subsGroup
            .MapPatch(
                "/{id:guid}",
                async (
                    Guid id,
                    UpdateSubscriptionRequest request,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarScheduleCache scheduleCache,
                    ISubscribedFeedCache feedCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var sub = await db.SubscribedCalendars.FirstOrDefaultAsync(
                        s => s.Id == id && s.UserId == user.Id,
                        ct
                    );
                    if (sub is null)
                    {
                        return Results.NotFound();
                    }

                    if (request.Name is not null)
                    {
                        var trimmedName = request.Name.Trim();
                        if (string.IsNullOrWhiteSpace(trimmedName))
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse("Calendar name cannot be empty.")
                            );
                        }

                        if (trimmedName.Length > MaxSubscriptionNameLength)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse(
                                    $"Calendar name must be {MaxSubscriptionNameLength} characters or fewer."
                                )
                            );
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
                            return Results.BadRequest(
                                new ApiErrorResponse(
                                    $"Invalid event filter field scope '{request.EventFilterFields.Value}'."
                                )
                            );
                        }

                        if (sub.EventFilterFields != request.EventFilterFields.Value)
                        {
                            sub.EventFilterFields = request.EventFilterFields.Value;
                            resyncNeeded = true;
                        }
                    }

                    if (
                        request.IgnoreAllDayEvents.HasValue
                        && sub.IgnoreAllDayEvents != request.IgnoreAllDayEvents.Value
                    )
                    {
                        sub.IgnoreAllDayEvents = request.IgnoreAllDayEvents.Value;
                        resyncNeeded = true;
                    }

                    if (
                        request.IncludeEventRegex is not null
                        || request.ExcludeEventRegex is not null
                    )
                    {
                        var nextInclude = request.IncludeEventRegex ?? sub.IncludeEventRegex;
                        var nextExclude = request.ExcludeEventRegex ?? sub.ExcludeEventRegex;
                        var (valid, error, normInclude, normExclude) = CalendarEventFilter.Validate(
                            nextInclude,
                            nextExclude
                        );
                        if (!valid)
                        {
                            return Results.BadRequest(
                                new ApiErrorResponse(error ?? "Invalid event filter regex.")
                            );
                        }

                        if (
                            sub.IncludeEventRegex != normInclude
                            || sub.ExcludeEventRegex != normExclude
                        )
                        {
                            sub.IncludeEventRegex = normInclude;
                            sub.ExcludeEventRegex = normExclude;
                            resyncNeeded = true;
                        }
                    }

                    sub.UpdatedAt = clock.GetCurrentInstant();
                    await db.SaveChangesAsync(ct);
                    await feedCache.InvalidateAsync(sub.Id, ct);
                    await scheduleCache.InvalidateCalendarAsync(
                        user.Id,
                        ScheduleEventSource.Subscribed,
                        sub.Id.ToString("D"),
                        ct
                    );

                    if (resyncNeeded)
                    {
                        await EndpointHelpers.EnqueueActivePollsAsync(
                            db,
                            backgroundJobs,
                            clock,
                            user.Id,
                            ct: ct
                        );
                    }

                    return Results.Ok(ToDto(sub));
                }
            )
            .WithName("updateSubscription")
            .WithSummary(
                "Updates a subscribed URL calendar's name, enabled state, or event filters."
            )
            .Produces<SubscribedCalendarDto>(StatusCodes.Status200OK)
            .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        subsGroup
            .MapPost(
                "/{id:guid}/sync",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ISubscribedCalendarService subscribedCalendarService,
                    ICalendarScheduleCache scheduleCache,
                    ISubscribedFeedCache feedCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    try
                    {
                        var updated = await subscribedCalendarService.RefreshAsync(user.Id, id, ct);
                        if (updated.LastError is not null)
                        {
                            await feedCache.InvalidateAsync(id, ct);
                        }

                        await scheduleCache.InvalidateCalendarAsync(
                            user.Id,
                            ScheduleEventSource.Subscribed,
                            id.ToString("D"),
                            ct
                        );
                        if (updated.IsEnabled && updated.LastError is null)
                        {
                            await EndpointHelpers.EnqueueActivePollsAsync(
                                db,
                                backgroundJobs,
                                clock,
                                user.Id,
                                ct: ct
                            );
                        }

                        return Results.Ok(ToDto(updated));
                    }
                    catch (KeyNotFoundException)
                    {
                        return Results.NotFound();
                    }
                }
            )
            .RequireRateLimiting("expensive")
            .WithName("syncSubscription")
            .WithSummary("Immediately re-fetches a subscribed .ics feed and re-syncs active polls.")
            .Produces<SubscribedCalendarDto>(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);

        subsGroup
            .MapDelete(
                "/{id:guid}",
                async (
                    Guid id,
                    ClaimsPrincipal principal,
                    MeetMeshDbContext db,
                    ICalendarScheduleCache scheduleCache,
                    ISubscribedFeedCache feedCache,
                    IBackgroundJobClient backgroundJobs,
                    IClock clock,
                    CancellationToken ct
                ) =>
                {
                    var user = await principal.GetRequiredCurrentUserAsync(db, clock, ct);
                    var sub = await db.SubscribedCalendars.FirstOrDefaultAsync(
                        s => s.Id == id && s.UserId == user.Id,
                        ct
                    );
                    if (sub is null)
                    {
                        return Results.NotFound();
                    }

                    db.SubscribedCalendars.Remove(sub);
                    await db.SaveChangesAsync(ct);
                    await feedCache.InvalidateAsync(sub.Id, ct);
                    await scheduleCache.InvalidateCalendarAsync(
                        user.Id,
                        ScheduleEventSource.Subscribed,
                        sub.Id.ToString("D"),
                        ct
                    );

                    await EndpointHelpers.EnqueueActivePollsAsync(
                        db,
                        backgroundJobs,
                        clock,
                        user.Id,
                        ct: ct
                    );
                    return Results.NoContent();
                }
            )
            .WithName("deleteSubscription")
            .WithSummary("Deletes a subscribed URL calendar and re-syncs active polls.")
            .Produces(StatusCodes.Status204NoContent)
            .Produces(StatusCodes.Status404NotFound);

        return app;
    }

    private static bool TryParseIsoInstant(string? raw, out Instant instant)
    {
        instant = default;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        var extended = InstantPattern.ExtendedIso.Parse(trimmed);
        if (extended.Success)
        {
            instant = extended.Value;
            return true;
        }

        var general = InstantPattern.General.Parse(trimmed);
        if (general.Success)
        {
            instant = general.Value;
            return true;
        }

        if (
            DateTimeOffset.TryParse(
                trimmed,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out var dto
            )
        )
        {
            instant = Instant.FromDateTimeOffset(dto);
            return true;
        }

        return false;
    }

    private static MonitoredCalendarDto ToMonitoredDto(MonitoredCalendar c) =>
        new(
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
            c.WebhookExpiresAt
        );

    private static SubscribedCalendarDto ToDto(SubscribedCalendar s) =>
        new(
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
            s.CreatedAt
        );
}
