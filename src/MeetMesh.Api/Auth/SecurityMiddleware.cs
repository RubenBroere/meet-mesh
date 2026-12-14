using MeetMesh.Core.Options;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Extensions.Options;

namespace MeetMesh.Api.Auth;

public sealed class SecurityHeadersMiddleware(RequestDelegate next, IHostEnvironment environment)
{
    private const string SpaCsp =
        "default-src 'self'; " +
        "script-src 'self'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; " +
        "font-src 'self'; " +
        "connect-src 'self'; " +
        "object-src 'none'; " +
        "base-uri 'self'; " +
        "frame-ancestors 'none'";

    private const string HangfireCsp =
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; " +
        "font-src 'self' data:; " +
        "connect-src 'self'; " +
        "object-src 'none'; " +
        "base-uri 'self'; " +
        "frame-ancestors 'none'";

    private const string DevApiDocsCsp =
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "font-src 'self' data: https://fonts.scalar.com; " +
        "connect-src 'self'; " +
        "worker-src 'self' blob:; " +
        "object-src 'none'; " +
        "base-uri 'self'; " +
        "frame-ancestors 'none'";

    public Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers.TryAdd("X-Content-Type-Options", "nosniff");
            headers.TryAdd("X-Frame-Options", "DENY");
            headers.TryAdd("Referrer-Policy", "strict-origin-when-cross-origin");
            headers.TryAdd("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

            var isHangfire = context.Request.Path.StartsWithSegments("/hangfire", StringComparison.OrdinalIgnoreCase);
            var isDevApiDocs = environment.IsDevelopment() &&
                               context.Request.Path.StartsWithSegments("/api-docs", StringComparison.OrdinalIgnoreCase);

            var csp = isDevApiDocs ? DevApiDocsCsp : (isHangfire ? HangfireCsp : SpaCsp);
            headers.TryAdd("Content-Security-Policy", csp);

            return Task.CompletedTask;
        });

        return next(context);
    }
}

/// <summary>
/// Defends cookie-authenticated state-changing /api/* requests against CSRF via:
/// 1) Rejecting cross-site Sec-Fetch-Site headers,
/// 2) Verifying Origin matches the app's own origin when present, and
/// 3) Requiring X-Requested-With on cookie-authenticated API mutations
///    (except /api/webhooks/* and top-level form POST /api/auth/logout, which uses ASP.NET Core Antiforgery).
/// </summary>
public sealed class CsrfProtectionMiddleware(
    RequestDelegate next,
    IOptions<MeetMeshOptions> options,
    ILogger<CsrfProtectionMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        var method = context.Request.Method;
        var isMutating = HttpMethods.IsPost(method) ||
                         HttpMethods.IsPut(method) ||
                         HttpMethods.IsPatch(method) ||
                         HttpMethods.IsDelete(method);

        if (!isMutating ||
            !context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase) ||
            context.Request.Path.StartsWithSegments("/api/webhooks", StringComparison.OrdinalIgnoreCase))
        {
            await next(context);
            return;
        }

        // 1. Check Sec-Fetch-Site when supplied by modern browsers
        var fetchSite = context.Request.Headers["Sec-Fetch-Site"].FirstOrDefault();
        if (!string.IsNullOrEmpty(fetchSite) &&
            !string.Equals(fetchSite, "same-origin", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(fetchSite, "none", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogWarning("Blocked cross-site API mutation ({Method} {Path}) with Sec-Fetch-Site={FetchSite}",
                method, context.Request.Path, fetchSite);
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(new { error = "Cross-site requests are not allowed." });
            return;
        }

        // 2. Check Origin header when present
        var origin = context.Request.Headers.Origin.FirstOrDefault();
        if (!string.IsNullOrEmpty(origin) && !IsAllowedOrigin(origin, context, options.Value))
        {
            logger.LogWarning("Blocked API mutation ({Method} {Path}) with untrusted Origin={Origin}",
                method, context.Request.Path, origin);
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(new { error = "Untrusted request origin." });
            return;
        }

        // 3. Top-level form POST to /api/auth/logout is validated by ASP.NET Core Antiforgery in the endpoint itself
        var isFormLogout = context.Request.Path.Equals("/api/auth/logout", StringComparison.OrdinalIgnoreCase) &&
                           context.Request.HasFormContentType;
        if (isFormLogout)
        {
            await next(context);
            return;
        }

        // 4. Require X-Requested-With on cookie-authenticated mutations
        var isCookieAuth = context.Request.Cookies.ContainsKey(KeycloakAuthExtensions.SessionCookieName) ||
                           string.Equals(
                               context.User.Identity?.AuthenticationType,
                               CookieAuthenticationDefaults.AuthenticationScheme,
                               StringComparison.OrdinalIgnoreCase) ||
                           string.Equals(
                               context.User.Identity?.AuthenticationType,
                               "AuthenticationTypes.Federation",
                               StringComparison.OrdinalIgnoreCase);

        if (isCookieAuth)
        {
            var requestedWith = context.Request.Headers["X-Requested-With"].FirstOrDefault();
            if (string.IsNullOrWhiteSpace(requestedWith))
            {
                logger.LogWarning("Blocked cookie-authenticated API mutation ({Method} {Path}) missing X-Requested-With header",
                    method, context.Request.Path);
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(new { error = "Missing required X-Requested-With header." });
                return;
            }
        }

        await next(context);
    }

    private static bool IsAllowedOrigin(string originHeader, HttpContext context, MeetMeshOptions opts)
    {
        if (!Uri.TryCreate(originHeader, UriKind.Absolute, out var originUri))
        {
            return false;
        }

        var requestOrigin = $"{context.Request.Scheme}://{context.Request.Host}";
        if (Uri.TryCreate(requestOrigin, UriKind.Absolute, out var reqUri) &&
            SameOrigin(originUri, reqUri))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(opts.PublicBaseUrl) &&
            Uri.TryCreate(opts.PublicBaseUrl, UriKind.Absolute, out var publicUri) &&
            SameOrigin(originUri, publicUri))
        {
            return true;
        }

        return false;
    }

    private static bool SameOrigin(Uri a, Uri b) =>
        string.Equals(a.Scheme, b.Scheme, StringComparison.OrdinalIgnoreCase) &&
        string.Equals(a.Host, b.Host, StringComparison.OrdinalIgnoreCase) &&
        a.Port == b.Port;
}
