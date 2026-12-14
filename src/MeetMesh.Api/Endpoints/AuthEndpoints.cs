using System.Security.Claims;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Data;
using MeetMesh.Core.Options;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Api.Endpoints;

public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth").WithTags("Auth");

        group.MapGet("/login", (string? returnUrl) =>
        {
            var safeReturnUrl = EndpointHelpers.IsSafeLocalUrl(returnUrl) ? returnUrl! : "/";

            return Results.Challenge(
                new AuthenticationProperties { RedirectUri = safeReturnUrl },
                [OpenIdConnectDefaults.AuthenticationScheme]);
        })
        .AllowAnonymous()
        .RequireRateLimiting("auth")
        .WithName("login")
        .WithSummary("Starts the Keycloak OIDC Authorization Code + PKCE login flow.")
        .Produces(StatusCodes.Status302Found);

        group.MapGet("/antiforgery", (HttpContext httpContext, IAntiforgery antiforgery) =>
        {
            var tokens = antiforgery.GetAndStoreTokens(httpContext);
            return Results.Ok(new AntiforgeryTokenDto(
                tokens.RequestToken ?? string.Empty,
                tokens.FormFieldName));
        })
        .RequireAuthorization()
        .WithName("getAntiforgeryToken")
        .WithSummary("Returns an ASP.NET Core anti-forgery token for top-level form posts.")
        .Produces<AntiforgeryTokenDto>(StatusCodes.Status200OK);

        group.MapPost("/logout", async (HttpContext httpContext, IAntiforgery antiforgery) =>
        {
            var isFormPost = httpContext.Request.HasFormContentType;
            if (isFormPost)
            {
                try
                {
                    await antiforgery.ValidateRequestAsync(httpContext);
                }
                catch (AntiforgeryValidationException)
                {
                    return Results.BadRequest(new ApiErrorResponse("Invalid or missing anti-forgery token."));
                }
            }

            // Read id_token BEFORE signing out of the cookie scheme so OIDC RP-initiated logout can end Keycloak SSO
            var idToken = await httpContext.GetTokenAsync(
                CookieAuthenticationDefaults.AuthenticationScheme,
                "id_token");

            if (isFormPost && !string.IsNullOrEmpty(idToken))
            {
                return Results.SignOut(
                    new AuthenticationProperties { RedirectUri = "/" },
                    [CookieAuthenticationDefaults.AuthenticationScheme, OpenIdConnectDefaults.AuthenticationScheme]);
            }

            await httpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return isFormPost
                ? Results.Redirect("/")
                : Results.Ok(new LogoutResponse(true));
        })
        .RequireAuthorization()
        .WithName("logout")
        .WithSummary("Signs the current user out of MeetMesh (and Keycloak OIDC for form POSTs).")
        .Produces<LogoutResponse>(StatusCodes.Status200OK)
        .Produces<ApiErrorResponse>(StatusCodes.Status400BadRequest);

        group.MapGet("/me", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            IOptions<KeycloakOptions> keycloakOptions,
            CancellationToken ct) =>
        {
            if (principal.Identity?.IsAuthenticated != true)
            {
                return Results.Ok(new AuthStateDto(false));
            }

            var user = await principal.GetRequiredCurrentUserAsync(
                db,
                clock,
                allowVerifiedEmailRelink: keycloakOptions.Value.AllowVerifiedEmailRelink,
                logger: null,
                ct: ct);
            var isAdmin = principal.IsInRole(keycloakOptions.Value.AdminRole);

            return Results.Ok(new AuthStateDto(
                true,
                new AuthUserDto(user.Id, user.Email, user.DisplayName, isAdmin)));
        })
        .AllowAnonymous()
        .WithName("getMe")
        .WithSummary("Returns the current user's authentication state and profile.")
        .Produces<AuthStateDto>(StatusCodes.Status200OK);

        return app;
    }
}
