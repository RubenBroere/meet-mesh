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
        var group = app.MapGroup("/api/auth");

        group.MapGet("/login", (string? returnUrl) =>
        {
            var safeReturnUrl = EndpointHelpers.IsSafeLocalUrl(returnUrl) ? returnUrl! : "/";

            return Results.Challenge(
                new AuthenticationProperties { RedirectUri = safeReturnUrl },
                [OpenIdConnectDefaults.AuthenticationScheme]);
        })
        .AllowAnonymous()
        .RequireRateLimiting("auth");

        group.MapGet("/antiforgery", (HttpContext httpContext, IAntiforgery antiforgery) =>
        {
            var tokens = antiforgery.GetAndStoreTokens(httpContext);
            return Results.Ok(new
            {
                token = tokens.RequestToken,
                formFieldName = tokens.FormFieldName
            });
        }).RequireAuthorization();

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
                    return Results.BadRequest(new { error = "Invalid or missing anti-forgery token." });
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
                : Results.Ok(new { signedOut = true });
        }).RequireAuthorization();

        group.MapGet("/me", async (
            ClaimsPrincipal principal,
            MeetMeshDbContext db,
            IClock clock,
            IOptions<KeycloakOptions> keycloakOptions,
            CancellationToken ct) =>
        {
            if (principal.Identity?.IsAuthenticated != true)
            {
                return Results.Ok(new
                {
                    authenticated = false
                });
            }

            var user = await principal.GetRequiredCurrentUserAsync(
                db,
                clock,
                allowVerifiedEmailRelink: keycloakOptions.Value.AllowVerifiedEmailRelink,
                logger: null,
                ct: ct);
            var isAdmin = principal.IsInRole(keycloakOptions.Value.AdminRole);

            return Results.Ok(new
            {
                authenticated = true,
                user = new
                {
                    id = user.Id,
                    email = user.Email,
                    displayName = user.DisplayName,
                    isAdmin
                }
            });
        }).AllowAnonymous();

        return app;
    }
}
