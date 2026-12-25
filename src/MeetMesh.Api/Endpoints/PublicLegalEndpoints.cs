using System.Net;
using MeetMesh.Api.Health;
using MeetMesh.Core.Options;
using Microsoft.Extensions.Options;

namespace MeetMesh.Api.Endpoints;

public static class PublicLegalEndpoints
{
    internal const string PolicyEffectiveDate = "December 19, 2026";
    private const string FaviconHref =
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='4' fill='%23D4927A'/%3E%3Cpath d='M8 23V9h3.4l4.6 8.4L20.6 9H24v14h-2.9v-8.8L17.2 21h-2.4l-3.9-6.8V23H8z' fill='%23111214'/%3E%3C/svg%3E";

    public static IEndpointRouteBuilder MapPublicPagesEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/", (HttpContext httpContext, AppBuildInfo buildInfo) =>
            {
                httpContext.Response.Headers.CacheControl = "public, max-age=300";
                var html = RenderLandingPageHtml(buildInfo);
                return Results.Content(html, "text/html; charset=utf-8");
            })
            .AllowAnonymous()
            .ExcludeFromDescription();

        app.MapGet(
                "/privacy",
                (
                    HttpContext httpContext,
                    IOptions<MeetMeshOptions> options,
                    AppBuildInfo buildInfo
                ) =>
                {
                    httpContext.Response.Headers.CacheControl = "public, max-age=300";
                    var supportEmail = options.Value.SupportEmail?.Trim();
                    var siteOrigin = ResolveSafeDisplayOrigin(httpContext, options.Value);
                    var html = RenderPrivacyPolicyHtml(supportEmail, siteOrigin, buildInfo);
                    return Results.Content(html, "text/html; charset=utf-8");
                }
            )
            .AllowAnonymous()
            .ExcludeFromDescription();

        app.MapGet(
                "/terms",
                (
                    HttpContext httpContext,
                    IOptions<MeetMeshOptions> options,
                    AppBuildInfo buildInfo
                ) =>
                {
                    httpContext.Response.Headers.CacheControl = "public, max-age=300";
                    var supportEmail = options.Value.SupportEmail?.Trim();
                    var siteOrigin = ResolveSafeDisplayOrigin(httpContext, options.Value);
                    var html = RenderTermsOfServiceHtml(supportEmail, siteOrigin, buildInfo);
                    return Results.Content(html, "text/html; charset=utf-8");
                }
            )
            .AllowAnonymous()
            .ExcludeFromDescription();

        return app;
    }

    internal static string? ResolveSafeDisplayOrigin(
        HttpContext httpContext,
        MeetMeshOptions options
    )
    {
        var candidate = EndpointHelpers.ResolveBaseUrl(httpContext, options);
        return NormalizeSafeOrigin(candidate);
    }

    internal static string? NormalizeSafeOrigin(string? rawOrigin)
    {
        if (string.IsNullOrWhiteSpace(rawOrigin))
        {
            return null;
        }

        if (!Uri.TryCreate(rawOrigin.Trim(), UriKind.Absolute, out var uri))
        {
            return null;
        }

        if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)
        {
            return null;
        }

        return uri.GetLeftPart(UriPartial.Authority);
    }

    private static string BuildContactHtml(string? supportEmail, string contextPhrase)
    {
        if (!string.IsNullOrWhiteSpace(supportEmail) && EndpointHelpers.IsValidEmail(supportEmail))
        {
            var encoded = WebUtility.HtmlEncode(supportEmail);
            return $"<!--email_off-->If you have questions about {contextPhrase}, or wish to exercise your privacy rights or request assistance with account or data deletion, contact the operator at <a href=\"mailto:{encoded}\">{encoded}</a>.<!--/email_off-->";
        }

        return $"If you have questions about {contextPhrase}, or wish to exercise your privacy rights or request account or data deletion on this MeetMesh instance, please contact your MeetMesh instance administrator.";
    }

    private static string BuildSharedStyles() => """
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 400;
      src: url("/fonts/ibm-plex-sans-latin-ext-400-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 400;
      src: url("/fonts/ibm-plex-sans-latin-400-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 500;
      src: url("/fonts/ibm-plex-sans-latin-ext-500-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 500;
      src: url("/fonts/ibm-plex-sans-latin-500-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 700;
      src: url("/fonts/ibm-plex-sans-latin-ext-700-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Sans";
      font-style: normal;
      font-display: swap;
      font-weight: 700;
      src: url("/fonts/ibm-plex-sans-latin-700-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 400;
      src: url("/fonts/ibm-plex-mono-latin-ext-400-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 400;
      src: url("/fonts/ibm-plex-mono-latin-400-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 500;
      src: url("/fonts/ibm-plex-mono-latin-ext-500-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 500;
      src: url("/fonts/ibm-plex-mono-latin-500-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 700;
      src: url("/fonts/ibm-plex-mono-latin-ext-700-normal.woff2") format("woff2");
      unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF;
    }
    @font-face {
      font-family: "IBM Plex Mono";
      font-style: normal;
      font-display: swap;
      font-weight: 700;
      src: url("/fonts/ibm-plex-mono-latin-700-normal.woff2") format("woff2");
      unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
    }
    :root {
      color-scheme: dark;
      --font-sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html {
      scrollbar-gutter: stable;
    }
    body {
      margin: 0;
      min-height: 100vh;
      background: #111214;
      color: #DEDCD7;
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 23px;
      -webkit-font-smoothing: antialiased;
    }
    a:focus-visible, button:focus-visible {
      outline: 2px solid #D4927A;
      outline-offset: 2px;
    }
    .skip-link {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
      text-decoration: none;
    }
    .skip-link:focus {
      position: fixed;
      top: 8px;
      left: 8px;
      z-index: 50;
      width: auto;
      height: auto;
      margin: 0;
      overflow: visible;
      clip: auto;
      white-space: normal;
      border-radius: 4px;
      background: #D4927A;
      padding: 8px 12px;
      font-size: 12px;
      line-height: 1;
      font-weight: 700;
      color: #111214;
      text-decoration: none;
    }
    .topbar {
      min-height: 48px;
      border-bottom: 1px solid #23252A;
      background: #17181B;
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .topbar-inner {
      max-width: 760px;
      min-height: 48px;
      margin: 0 auto;
      padding: 8px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-weight: 700;
      color: #DEDCD7;
      text-decoration: none;
    }
    .brand:hover {
      text-decoration: none;
    }
    .brand-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      flex-shrink: 0;
      border-radius: 2px;
      background: #D4927A;
      color: #111214;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1;
      font-weight: 700;
    }
    .brand-name {
      font-size: 13px;
      line-height: 19px;
      letter-spacing: -0.025em;
    }
    .nav-links {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
      font-size: 13px;
      line-height: 19px;
    }
    .nav-links a {
      color: #9C9A95;
      text-decoration: none;
      transition: color 120ms ease;
    }
    .nav-links a:hover {
      color: #DEDCD7;
      text-decoration: none;
    }
    .nav-links a[aria-current="page"] {
      color: #DEDCD7;
      font-weight: 500;
      text-decoration: none;
    }
    .nav-links a.nav-cta {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 26px;
      padding: 0 8px;
      border-radius: 4px;
      border: 1px solid #D4927A;
      background: #D4927A;
      color: #111214;
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      white-space: nowrap;
      text-decoration: none;
      transition: background-color 120ms ease, border-color 120ms ease;
    }
    .nav-links a.nav-cta:hover {
      background: #DFA38D;
      border-color: #DFA38D;
      color: #111214;
      text-decoration: none;
    }
    main {
      max-width: 760px;
      margin: 0 auto;
      padding: 36px 24px 56px;
    }
    header.doc-header {
      margin-bottom: 32px;
      padding-bottom: 24px;
      border-bottom: 1px solid #23252A;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      line-height: 28px;
      font-weight: 700;
      color: #DEDCD7;
    }
    .subtitle {
      margin: 8px 0 0;
      font-size: 14px;
      line-height: 23px;
      color: #9C9A95;
    }
    .meta {
      margin-top: 12px;
      display: flex;
      flex-wrap: wrap;
      gap: 6px 20px;
      font-size: 12px;
      line-height: 18px;
      color: #898782;
      font-variant-numeric: tabular-nums lining-nums;
    }
    .meta strong {
      font-weight: 500;
      color: #9C9A95;
    }
    .toc {
      margin: 20px 0 28px;
      padding: 14px 16px;
      border-radius: 6px;
      background: #17181B;
      border: 1px solid #32353C;
    }
    .toc-title {
      margin: 0 0 8px;
      font-family: var(--font-mono);
      font-size: 10px;
      line-height: 14px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: #898782;
    }
    .toc ol {
      margin: 0;
      padding-left: 20px;
      columns: 2;
      column-gap: 28px;
      font-size: 13px;
    }
    @media (max-width: 640px) {
      .toc ol { columns: 1; }
    }
    .toc li {
      margin: 0;
      font-size: 13px;
      line-height: 22px;
    }
    .toc li + li {
      margin-top: 3px;
    }
    section {
      margin-top: 32px;
      scroll-margin-top: 64px;
    }
    h2 {
      margin: 0 0 12px;
      font-size: 16px;
      line-height: 22px;
      font-weight: 700;
      color: #DEDCD7;
      padding-bottom: 6px;
      border-bottom: 1px solid #23252A;
    }
    h3 {
      margin: 18px 0 6px;
      font-size: 14px;
      line-height: 20px;
      font-weight: 700;
      color: #DEDCD7;
    }
    p, li {
      color: #9C9A95;
      font-size: 14px;
      line-height: 23px;
    }
    strong {
      font-weight: 500;
      color: #DEDCD7;
    }
    p { margin: 10px 0; }
    ul, ol {
      padding-left: 20px;
      margin: 12px 0;
    }
    li { margin: 0; }
    li + li { margin-top: 8px; }
    li ul, li ol { margin: 6px 0; }
    code {
      font-family: var(--font-mono);
      font-size: 12px;
      background: #0C0D0F;
      border: 1px solid #23252A;
      border-radius: 2px;
      padding: 2px 6px;
      color: #DEDCD7;
      word-break: break-word;
    }
    .callout {
      margin: 16px 0;
      padding: 14px 16px;
      border-radius: 4px;
      background: #17181B;
      border: 1px solid #32353C;
      border-left: 3px solid #D4927A;
    }
    .callout p { margin: 0; color: #DEDCD7; }
    .table-wrap {
      overflow-x: auto;
      margin: 16px 0;
      border-radius: 6px;
      border: 1px solid #32353C;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      background: #17181B;
    }
    th, td {
      text-align: left;
      padding: 10px 12px;
      border-bottom: 1px solid #23252A;
      vertical-align: top;
      color: #9C9A95;
    }
    th {
      background: #0C0D0F;
      color: #898782;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.07em;
    }
    tr:last-child td { border-bottom: none; }
    a {
      color: #E8B6A3;
      text-decoration: none;
      text-underline-offset: 2px;
    }
    a:hover { text-decoration: underline; }
    .ext-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .ext-arrow {
      font-size: 12px;
      color: #898782;
    }
    footer {
      margin-top: 40px;
      padding-top: 16px;
      border-top: 1px solid #23252A;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12px;
      line-height: 18px;
      color: #898782;
    }
    .footer-version {
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums lining-nums;
    }
    .footer-links {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
    }
""";

    private static (string EncodedLabel, string EncodedTitle) FormatVersionHtml(
        AppBuildInfo? buildInfo
    )
    {
        var effective = buildInfo
            ?? AppBuildInfo.FromAssembly(typeof(PublicLegalEndpoints).Assembly);
        return (
            WebUtility.HtmlEncode(effective.FormatDisplayLabel()),
            WebUtility.HtmlEncode(effective.FormatDisplayTitle())
        );
    }

    private static string RenderDocumentShell(
        string? activePath,
        string title,
        string description,
        string mainHtml,
        AppBuildInfo? buildInfo
    )
    {
        var (versionLabel, versionTitle) = FormatVersionHtml(buildInfo);
        var homeCurrent = activePath == "/" ? " aria-current=\"page\"" : string.Empty;
        var privacyCurrent = activePath == "/privacy" ? " aria-current=\"page\"" : string.Empty;
        var termsCurrent = activePath == "/terms" ? " aria-current=\"page\"" : string.Empty;

        var footerLinks = new List<string>(4);
        if (activePath != "/")
        {
            footerLinks.Add("<a href=\"/\">Home</a>");
        }

        if (activePath != "/privacy")
        {
            footerLinks.Add("<a href=\"/privacy\">Privacy Policy</a>");
        }

        if (activePath != "/terms")
        {
            footerLinks.Add("<a href=\"/terms\">Terms of Service</a>");
        }

        footerLinks.Add(
            "<a href=\"https://github.com/RubenBroere/meet-mesh\" target=\"_blank\" rel=\"noopener noreferrer\">GitHub</a>"
        );
        var footerLinksHtml = string.Join("\n        ", footerLinks);

        return $$"""
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" type="image/svg+xml" href="{{FaviconHref}}" />
  <title>{{title}}</title>
  <meta name="description" content="{{description}}" />
  <style>
{{BuildSharedStyles()}}
  </style>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  <nav class="topbar" aria-label="Primary navigation">
    <div class="topbar-inner">
      <a class="brand" href="/">
        <span class="brand-badge" aria-hidden="true">M</span>
        <span class="brand-name">MeetMesh</span>
      </a>
      <div class="nav-links">
        <a href="/"{{homeCurrent}}>Home</a>
        <a href="/privacy"{{privacyCurrent}}>Privacy Policy</a>
        <a href="/terms"{{termsCurrent}}>Terms of Service</a>
        <a class="nav-cta" href="/login">Sign in</a>
      </div>
    </div>
  </nav>

  <main id="main-content">
{{mainHtml}}

    <footer>
      <span class="footer-version" title="{{versionTitle}}">{{versionLabel}}</span>
      <div class="footer-links">
        {{footerLinksHtml}}
      </div>
    </footer>
  </main>
</body>
</html>
""";
    }

    internal static string RenderLandingPageHtml(AppBuildInfo? buildInfo = null)
    {
        const string mainHtml = """
    <header class="doc-header">
      <h1>MeetMesh</h1>
      <p class="subtitle">
        Invite-only, open-source calendar availability sync for scheduling polls.
      </p>
      <div class="meta">
        <a class="ext-link" href="https://github.com/RubenBroere/meet-mesh" target="_blank" rel="noopener noreferrer">
          Source on GitHub
          <span aria-hidden="true" class="ext-arrow">&#8599;</span>
        </a>
      </div>
    </header>

    <section id="overview">
      <h2>Overview</h2>
      <p>
        MeetMesh keeps your scheduling polls automatically in sync with your calendars. It connects to
        your Google Calendar (strictly read-only) and subscribed iCalendar (<code>.ics</code>) feeds,
        applies your working hours and meeting buffers, and mirrors your availability onto LettuceMeet,
        Datumprikker, and Timeful.
      </p>
      <ul>
        <li>
          <strong>Calendars:</strong> Selectable Google Calendars via read-only OAuth 2.0 or any
          <code>.ics</code> / <code>webcal://</code> feed.
        </li>
        <li>
          <strong>Availability rules:</strong> IANA timezone working hours, pre/post meeting buffers,
          poll groups, and per-calendar regex or all-day filters.
        </li>
        <li>
          <strong>Automatic sync:</strong> Google Calendar push notifications re-sync affected polls
          whenever your schedule changes.
        </li>
      </ul>
    </section>

    <section id="google-privacy">
      <h2>Google Calendar &amp; Privacy</h2>
      <p>
        Connecting Google Calendar is optional. When connected, MeetMesh requests only
        <code>openid</code>, <code>email</code>, and
        <code>https://www.googleapis.com/auth/calendar.readonly</code>. MeetMesh never creates, edits,
        or deletes calendar events and never shares raw event details with poll providers. You can
        disconnect Google Calendar or delete your account at any time from Settings.
      </p>

      <div class="callout">
        <p>
          MeetMesh&rsquo;s use and transfer to any other app of information received from Google APIs
          adheres to the
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>,
          including the Limited Use requirements.
        </p>
      </div>

      <p>
        For full details on data handling, retention, and deletion, read our
        <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a>.
      </p>
    </section>
""";

        return RenderDocumentShell(
            activePath: "/",
            title: "MeetMesh — Calendar &amp; Poll Auto-Sync",
            description: "MeetMesh is an invite-only, open-source scheduling assistant that reads your Google Calendar (read-only) and subscribed .ics feeds to automatically sync availability onto LettuceMeet, Datumprikker, and Timeful polls.",
            mainHtml: mainHtml,
            buildInfo: buildInfo
        );
    }

    internal static string RenderNotFoundHtml(AppBuildInfo? buildInfo = null)
    {
        const string mainHtml = """
    <header class="doc-header">
      <h1>Page not found</h1>
      <p class="subtitle">
        The page you requested does not exist on this MeetMesh instance.
      </p>
    </header>

    <section>
      <p>
        Return to the <a href="/">MeetMesh home page</a> or <a href="/login">sign in</a> to open your workspace.
      </p>
    </section>
""";

        return RenderDocumentShell(
            activePath: null,
            title: "Page Not Found — MeetMesh",
            description: "The requested page could not be found on MeetMesh.",
            mainHtml: mainHtml,
            buildInfo: buildInfo
        );
    }

    internal static string RenderPrivacyPolicyHtml(
        string? supportEmail,
        string? siteOrigin = null,
        AppBuildInfo? buildInfo = null
    )
    {
        var safeOrigin = NormalizeSafeOrigin(siteOrigin);
        var originClause = safeOrigin is not null
            ? $" (accessible at <a href=\"{WebUtility.HtmlEncode(safeOrigin)}\">{WebUtility.HtmlEncode(safeOrigin)}</a>)"
            : string.Empty;
        var originMeta = safeOrigin is not null
            ? $"<span><strong>Service URL:</strong> {WebUtility.HtmlEncode(safeOrigin)}</span>"
            : string.Empty;
        var contactHtml = BuildContactHtml(
            supportEmail,
            "this Privacy Policy or how your data is handled on MeetMesh"
        );

        var mainHtml = $$"""
    <header class="doc-header">
      <h1>MeetMesh Privacy Policy</h1>
      <p class="subtitle">
        How MeetMesh collects, accesses, uses, stores, shares, and protects your account information,
        Google Calendar data, subscribed calendar feeds, and scheduling poll preferences.
      </p>
      <div class="meta">
        <span><strong>Effective Date:</strong> {{PolicyEffectiveDate}}</span>
        <span><strong>Last Updated:</strong> {{PolicyEffectiveDate}}</span>
        {{originMeta}}
      </div>
    </header>

    <nav class="toc" aria-label="Table of contents">
      <p class="toc-title">Contents</p>
      <ol>
        <li><a href="#introduction">Introduction &amp; Scope</a></li>
        <li><a href="#data-collected">Information We Collect</a></li>
        <li><a href="#how-we-use">How We Use Your Information</a></li>
        <li><a href="#google-limited-use">Google API Services User Data Policy (Limited Use)</a></li>
        <li><a href="#data-sharing">Data Sharing &amp; Third-Party Services</a></li>
        <li><a href="#security">Data Storage &amp; Security Safeguards</a></li>
        <li><a href="#retention-deletion">Data Retention, Revocation &amp; Deletion</a></li>
        <li><a href="#privacy-rights">Your Privacy Rights (Including EU/EEA GDPR)</a></li>
        <li><a href="#children">Children&rsquo;s Privacy</a></li>
        <li><a href="#changes">Changes to This Privacy Policy</a></li>
        <li><a href="#contact">Contact Information</a></li>
      </ol>
    </nav>

    <section id="introduction">
      <h2>1. Introduction &amp; Scope</h2>
      <p>
        This Privacy Policy explains how <strong>MeetMesh</strong>{{originClause}} and its operator collect,
        access, use, store, share, and protect personal data when you visit the public website, sign in to an
        invited MeetMesh workspace, or optionally connect Google Calendar or external iCalendar (<code>.ics</code>)
        feeds.
      </p>
      <p>
        MeetMesh is an invite-only calendar availability and scheduling poll auto-sync assistant. It compares
        your calendar busy intervals, configured working hours, and meeting buffers against candidate time slots
        on external scheduling polls (such as LettuceMeet, Datumprikker, and Timeful) so your poll availability
        stays accurate automatically.
      </p>
      <p>
        Connecting a Google account is completely optional and is initiated only when an authenticated user
        explicitly clicks <strong>Connect Google Calendar</strong> and grants OAuth 2.0 consent. MeetMesh can
        also be used solely with subscribed <code>.ics</code> / <code>webcal://</code> feeds without connecting
        Google.
      </p>
    </section>

    <section id="data-collected">
      <h2>2. Information We Collect</h2>

      <h3>2.1 Account &amp; Profile Information</h3>
      <p>When an administrator invites you and you create or use a MeetMesh account, we collect and store:</p>
      <ul>
        <li><strong>Identity details:</strong> Your email address and display name.</li>
        <li><strong>Authentication credentials &amp; security state:</strong> A one-way cryptographic password hash (<code>PBKDF2-HMAC-SHA256</code> with 210,000 iterations and a unique 16-byte random salt — plaintext passwords are never stored), a session revocation <code>SecurityStamp</code>, account role/active status, account creation and last-login timestamps, and failed-login lockout counters.</li>
        <li><strong>One-time invite &amp; password-reset tokens:</strong> Stored exclusively as SHA-256 hashes along with expiry and consumption timestamps.</li>
      </ul>

      <h3>2.2 Google User Data Accessed via Google OAuth 2.0</h3>
      <p>
        When you choose to connect your Google account, MeetMesh requests only the minimum read-only OAuth 2.0
        scopes necessary to synchronize calendar availability:
      </p>
      <ul>
        <li>
          <code>openid</code> and <code>email</code> — used solely to identify which Google account is linked
          and display the connected Google email address inside your MeetMesh workspace.
        </li>
        <li>
          <code>https://www.googleapis.com/auth/calendar.readonly</code> — strictly read-only access to the
          Google Calendar API:
          <ul>
            <li><strong>Calendar list metadata (<code>CalendarList.list</code>):</strong> Calendar IDs, calendar titles (summaries), and primary-calendar indicators so you can select which calendars count toward busy conflicts.</li>
            <li><strong>Free/busy availability (<code>Freebusy.query</code>):</strong> Busy start/end time intervals for selected calendars when no per-calendar text filter is configured.</li>
            <li><strong>Calendar event metadata (<code>Events.list</code>):</strong> Event start and end timestamps, all-day indicators, free/busy transparency, cancellation status, and — when you configure per-calendar include/exclude regex filters or open the in-app calendar schedule preview — event summary (title), description, and location.</li>
            <li><strong>Push notification watch channels (<code>Events.watch</code> &amp; <code>Channels.stop</code>):</strong> Channel IDs, resource IDs, verification tokens, and expiration timestamps used solely to receive real-time change pings from Google when events change.</li>
          </ul>
        </li>
      </ul>
      <p>
        <strong>Read-only guarantee:</strong> MeetMesh requests no write scopes and <strong>never</strong>
        creates, modifies, or deletes events, calendars, reminders, or attendees in your Google account.
      </p>

      <h3>2.3 Subscribed iCalendar (<code>.ics</code> / <code>webcal://</code>) Feeds</h3>
      <p>
        If you subscribe to external iCalendar feeds (such as Outlook, Apple iCloud, Fastmail, or Nextcloud),
        we store the feed URL, your chosen label, and per-calendar filter rules (regex and all-day settings),
        and fetch event intervals on demand to compute availability.
      </p>

      <h3>2.4 Scheduling Preferences &amp; Poll Configuration</h3>
      <p>
        To evaluate availability and update your configured polls, we store your IANA timezone, weekly working-hours
        windows, pre- and post-meeting buffer durations, poll group inheritance rules, external poll URLs
        (LettuceMeet, Datumprikker, Timeful), configured participant name and optional email, optional encrypted
        poll-provider tokens, candidate slot snapshots, sync status/attempt logs, and any optional failure-alert
        webhook URL you configure (such as Discord, Slack, or ntfy).
      </p>

      <h3>2.5 Strictly Necessary Cookies &amp; Operational Logs</h3>
      <ul>
        <li><code>meet-mesh.session</code> (<code>HttpOnly</code>, <code>Secure</code>, <code>SameSite=Lax</code>, 12-hour sliding expiration): Maintains your authenticated session and verifies your <code>SecurityStamp</code>.</li>
        <li><code>meet-mesh.antiforgery</code> (<code>HttpOnly</code>, <code>Secure</code>, <code>SameSite=Lax</code>): Protects state-changing requests against cross-site request forgery (CSRF).</li>
        <li><strong>Temporary OAuth state cookie:</strong> Short-lived <code>HttpOnly</code> nonce cookie used during Google OAuth authorization to prevent OAuth CSRF/state tampering.</li>
        <li><strong>Operational &amp; security logs:</strong> IP addresses (used transiently for rate limiting and abuse prevention), HTTP status codes, and background sync error diagnostics.</li>
      </ul>
      <p>
        MeetMesh uses <strong>no third-party advertising cookies, behavioral analytics trackers, or cross-site tracking pixels</strong>.
      </p>
    </section>

    <section id="how-we-use">
      <h2>3. How We Use Your Information</h2>
      <p>We use your personal data strictly to operate and secure the scheduling features you configure:</p>
      <ul>
        <li><strong>Availability calculation:</strong> Combine busy intervals from your selected Google Calendars and subscribed <code>.ics</code> feeds with your timezone, working hours, meeting buffers, and event filters to determine whether each candidate poll slot is <em>Available</em>, <em>If Needed / Maybe</em>, or <em>Unavailable</em>.</li>
        <li><strong>Automated poll synchronization:</strong> Submit your computed availability choices to the specific external scheduling polls you add in MeetMesh.</li>
        <li><strong>Unified schedule preview:</strong> Render your calendar events overlaid with your active scheduling polls inside your authenticated MeetMesh dashboard.</li>
        <li><strong>Real-time calendar updates:</strong> Process Google Calendar push notifications so affected polls re-sync automatically when your schedule changes.</li>
        <li><strong>Authentication, security &amp; diagnostics:</strong> Authenticate sign-ins, enforce per-IP rate limits and brute-force account lockouts, deliver optional failure webhook alerts you configure, and troubleshoot sync failures.</li>
      </ul>
    </section>

    <section id="google-limited-use">
      <h2>4. Google API Services User Data Policy (Limited Use Disclosure)</h2>
      <div class="callout">
        <p>
          MeetMesh&rsquo;s use and transfer to any other app of information received from Google APIs will adhere
          to the
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>,
          including the Limited Use requirements.
        </p>
      </div>
      <p>In strict compliance with Google&rsquo;s Limited Use requirements:</p>
      <ul>
        <li><strong>No Sale or Advertising:</strong> MeetMesh does <strong>not</strong> sell, rent, or trade Google user data, and does <strong>not</strong> use Google user data for targeted advertising, personalized marketing, or data brokering.</li>
        <li><strong>No Generalized AI / Machine Learning Training:</strong> MeetMesh does <strong>not</strong> use Google user data or Google Workspace API data to develop, improve, or train generalized artificial intelligence (AI) or machine learning (ML) models.</li>
        <li><strong>No Unauthorized Human Reading:</strong> Humans do not access or read your Google Calendar data unless (a) you explicitly grant affirmative consent to investigate a specific technical issue you report, (b) access is necessary for security purposes such as investigating abuse, or (c) disclosure is required to comply with applicable law.</li>
        <li><strong>Minimal, Purpose-Bound Transfers:</strong> Google user data is never transferred to third parties except as strictly necessary to provide the user-initiated scheduling poll sync feature (where only computed availability states — never raw Google event titles, descriptions, locations, or attendees — are submitted to poll providers), to operate secure hosting infrastructure, or to comply with applicable law.</li>
      </ul>
    </section>

    <section id="data-sharing">
      <h2>5. Data Sharing &amp; Third-Party Services</h2>
      <p>We do not sell your personal information. Data is shared only in the following limited, transparent contexts:</p>
      <ul>
        <li>
          <strong>External Scheduling Poll Providers (User-Initiated):</strong> When you register a poll URL
          from LettuceMeet, Datumprikker, or Timeful, MeetMesh transmits <strong>only</strong> your computed
          availability vote per candidate slot (<em>Available</em>, <em>Maybe / If Needed</em>, or
          <em>Unavailable</em>) along with the participant name and optional email you configured for that poll.
          Raw Google Calendar event titles, descriptions, locations, and attendees are <strong>never</strong>
          sent to poll providers.
        </li>
        <li>
          <strong>Optional Failure Alert Webhooks (User-Initiated):</strong> If you configure a Discord, Slack,
          ntfy, or custom webhook URL under Settings, MeetMesh sends only sync failure notifications (poll title,
          poll URL, and error summary — never calendar event contents or OAuth tokens).
        </li>
        <li>
          <strong>Hosting &amp; Network Security Infrastructure:</strong> MeetMesh runs on managed/self-hosted
          server infrastructure with PostgreSQL storage and HTTPS/TLS reverse-proxy protection (such as
          Cloudflare) solely to deliver and secure the service.
        </li>
        <li>
          <strong>Legal Obligations:</strong> We may disclose information only if required to do so by law or
          valid legal process, or to protect the security and integrity of the service.
        </li>
      </ul>
    </section>

    <section id="security">
      <h2>6. Data Storage &amp; Security Safeguards</h2>
      <p>MeetMesh applies defense-in-depth security controls to protect your account and calendar data:</p>
      <ul>
        <li><strong>Encryption in Transit:</strong> All browser sessions, API requests, webhook callbacks, and Google Calendar API calls are encrypted using HTTPS/TLS, with HTTP Strict Transport Security (HSTS) enforced in production.</li>
        <li><strong>Encrypted Token Storage at Rest:</strong> Google OAuth refresh and access tokens (as well as optional poll provider tokens) are encrypted using ASP.NET Core Data Protection before being stored in PostgreSQL. When configured with a production master key, persisted Data Protection keys are further encrypted at rest with AES-256-GCM (HKDF-SHA256 derived).</li>
        <li><strong>Ephemeral Calendar Event Caching:</strong> Google Calendar event details and subscribed <code>.ics</code> payloads are queried on demand and held only in bounded, short-lived in-memory caches (5-minute TTL) to reduce API calls and latency. MeetMesh does <strong>not</strong> permanently archive your Google Calendar event history in its database.</li>
        <li><strong>Password &amp; Session Hardening:</strong> Passwords are hashed with <code>PBKDF2-HMAC-SHA256</code> (210,000 iterations), protected by rate limiting and account lockout. Changing or resetting a password, or deleting an account, rotates/invalidates sessions immediately via <code>SecurityStamp</code> verification.</li>
        <li><strong>Web &amp; Outbound Defenses:</strong> Strict Content-Security-Policy (CSP), CSRF origin and header checks, and DNS-pinning outbound SSRF validation protect against common web and network attacks.</li>
      </ul>
    </section>

    <section id="retention-deletion">
      <h2>7. Data Retention, Revocation &amp; Deletion</h2>
      <p>We retain personal data only for as long as needed to provide the service you configured:</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Data Category</th>
              <th>Retention Period</th>
              <th>Deletion Method</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Google OAuth tokens &amp; monitored calendar list</td>
              <td>While your Google Calendar connection remains active</td>
              <td>Deleted immediately when you disconnect Google Calendar or delete your account</td>
            </tr>
            <tr>
              <td>Google Calendar events &amp; <code>.ics</code> payloads</td>
              <td>In-memory cache only (up to 5 minutes); never permanently stored in PostgreSQL</td>
              <td>Evicted automatically on TTL expiry, refresh, disconnect, or account deletion</td>
            </tr>
            <tr>
              <td>Google Calendar push watch channels</td>
              <td>~7-day Google channel lifetime (auto-renewed while enabled)</td>
              <td>Stopped immediately via Google <code>Channels.stop</code> on calendar disable, disconnect, or account deletion</td>
            </tr>
            <tr>
              <td>Account profile, settings, poll groups, polls &amp; sync history</td>
              <td>While your MeetMesh account remains active</td>
              <td>Permanently cascade-deleted immediately upon account deletion</td>
            </tr>
            <tr>
              <td>One-time invite &amp; password-reset token hashes</td>
              <td>72 hours (invites) or 24 hours (password resets)</td>
              <td>Invalidated immediately on use/revocation and removed with account deletion</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>How to Revoke Access or Permanently Delete Your Data</h3>
      <ul>
        <li>
          <strong>Disconnect Google Calendar (Self-Service):</strong> Sign in to MeetMesh and open
          <strong>Settings &rarr; Calendars &rarr; Google Calendar &rarr; Disconnect</strong>.
          This immediately stops active Google push notification watches, clears cached calendar events, and
          permanently deletes your stored Google OAuth tokens and monitored calendar records from PostgreSQL.
        </li>
        <li>
          <strong>Revoke Access via Google:</strong> You can revoke MeetMesh&rsquo;s access at any time from your
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account Third-Party Connections</a>
          page.
        </li>
        <li>
          <strong>Delete Your MeetMesh Account &amp; All Data (Self-Service):</strong> Sign in and open
          <strong>Settings &rarr; Account &rarr; Delete Account</strong>, confirm your current password, and
          permanently delete your account. MeetMesh immediately stops any active Google watch channels, clears
          in-memory caches, revokes your session, and permanently deletes your user profile, settings, calendars,
          poll groups, and poll history from the database.
        </li>
        <li>
          <strong>Operator-Assisted Deletion:</strong> If you cannot sign in (or are the sole administrator of an
          instance), contact the operator using the contact details below and we will fulfill your deletion
          request promptly (within 30 days).
        </li>
      </ul>
    </section>

    <section id="privacy-rights">
      <h2>8. Your Privacy Rights (Including EU/EEA GDPR)</h2>
      <p>
        Depending on your location — including if you are in the European Economic Area (EEA), the United
        Kingdom, or Switzerland under the GDPR / UK GDPR — you have the following rights regarding your personal
        data:
      </p>
      <ul>
        <li><strong>Legal bases for processing:</strong> We process account and scheduling configuration data to provide the service you requested (performance of a contract), optional Google Calendar data strictly based on your explicit OAuth consent (which you may withdraw at any time), and security logs/rate limits under legitimate interest in protecting the service against abuse.</li>
        <li><strong>Access &amp; review:</strong> View your profile, connected calendars, subscribed feeds, poll groups, and sync history directly inside your MeetMesh workspace, or request a copy from the operator.</li>
        <li><strong>Rectification:</strong> Update your display name, password, calendar selections, filters, and scheduling preferences at any time inside MeetMesh.</li>
        <li><strong>Erasure (&ldquo;Right to be Forgotten&rdquo;):</strong> Disconnect Google Calendar or permanently delete your entire account directly under <strong>Settings &rarr; Account</strong>, or submit a deletion request to the operator.</li>
        <li><strong>Restriction, objection &amp; portability:</strong> Contact the operator to request restriction of processing, object to processing based on legitimate interest, or request an export of your stored data.</li>
        <li><strong>Supervisory authority:</strong> If you are in the EEA/UK and believe your data protection rights have been infringed, you have the right to lodge a complaint with your local data protection authority.</li>
      </ul>
    </section>

    <section id="children">
      <h2>9. Children&rsquo;s Privacy</h2>
      <p>
        MeetMesh is not intended for or directed to individuals under the age of 16 (or the applicable age of
        digital consent in your jurisdiction). We do not knowingly collect personal data from children. If you
        believe a child has provided personal data to this MeetMesh instance, please contact the operator so the
        data can be promptly removed.
      </p>
    </section>

    <section id="changes">
      <h2>10. Changes to This Privacy Policy</h2>
      <p>
        We may update this Privacy Policy from time to time to reflect changes in MeetMesh&rsquo;s features,
        security practices, or applicable legal and Google API requirements. When we make changes, we will update
        the <strong>Last Updated</strong> date at the top of this page. Continued use of MeetMesh after updates
        take effect constitutes acknowledgment of the revised policy.
      </p>
    </section>

    <section id="contact">
      <h2>11. Contact Information</h2>
      <p>{{contactHtml}}</p>
    </section>
""";

        return RenderDocumentShell(
            activePath: "/privacy",
            title: "Privacy Policy — MeetMesh",
            description: "Comprehensive Privacy Policy, GDPR disclosures, and Google API Services User Data Policy (Limited Use) compliance statement for MeetMesh.",
            mainHtml: mainHtml,
            buildInfo: buildInfo
        );
    }

    internal static string RenderTermsOfServiceHtml(
        string? supportEmail,
        string? siteOrigin = null,
        AppBuildInfo? buildInfo = null
    )
    {
        var safeOrigin = NormalizeSafeOrigin(siteOrigin);
        var originClause = safeOrigin is not null
            ? $" (<a href=\"{WebUtility.HtmlEncode(safeOrigin)}\">{WebUtility.HtmlEncode(safeOrigin)}</a>)"
            : string.Empty;
        var originMeta = safeOrigin is not null
            ? $"<span><strong>Service URL:</strong> {WebUtility.HtmlEncode(safeOrigin)}</span>"
            : string.Empty;
        var contactHtml = BuildContactHtml(supportEmail, "these Terms of Service");

        var mainHtml = $$"""
    <header class="doc-header">
      <h1>MeetMesh Terms of Service</h1>
      <p class="subtitle">
        Terms governing access to and use of MeetMesh and its optional calendar and scheduling poll integrations.
      </p>
      <div class="meta">
        <span><strong>Effective Date:</strong> {{PolicyEffectiveDate}}</span>
        <span><strong>Last Updated:</strong> {{PolicyEffectiveDate}}</span>
        {{originMeta}}
      </div>
    </header>

    <nav class="toc" aria-label="Table of contents">
      <p class="toc-title">Contents</p>
      <ol>
        <li><a href="#acceptance">Acceptance of Terms</a></li>
        <li><a href="#accounts">Invite-Only Accounts &amp; Security</a></li>
        <li><a href="#integrations">Third-Party Calendar &amp; Poll Integrations</a></li>
        <li><a href="#acceptable-use">Acceptable Use</a></li>
        <li><a href="#availability">Service Availability &amp; Disclaimer</a></li>
        <li><a href="#termination">Account Termination &amp; Self-Deletion</a></li>
        <li><a href="#changes">Changes to These Terms</a></li>
        <li><a href="#contact">Contact</a></li>
      </ol>
    </nav>

    <section id="acceptance">
      <h2>1. Acceptance of Terms</h2>
      <p>
        By accessing or using <strong>MeetMesh</strong>{{originClause}}, you agree to these Terms of Service and
        our <a href="/privacy">Privacy Policy</a>. If you do not agree, do not use the service.
      </p>
    </section>

    <section id="accounts">
      <h2>2. Invite-Only Accounts &amp; Security</h2>
      <ul>
        <li>Accounts on this MeetMesh instance are provisioned by invitation only. You are responsible for keeping your password confidential and for all activity performed under your account.</li>
        <li>You must provide accurate account information and use a strong password meeting MeetMesh&rsquo;s security requirements.</li>
        <li>Notify the operator promptly if you suspect unauthorized access to your account.</li>
      </ul>
    </section>

    <section id="integrations">
      <h2>3. Third-Party Calendar &amp; Poll Integrations</h2>
      <ul>
        <li><strong>Google Calendar (Optional, Read-Only):</strong> If you connect Google Calendar via OAuth 2.0, you authorize MeetMesh to read calendar metadata, free/busy intervals, event details needed for your configured filters/preview, and push change notifications solely to provide availability syncing. You may disconnect Google Calendar at any time inside MeetMesh or from your Google Account settings.</li>
        <li><strong>Subscribed <code>.ics</code> Feeds &amp; External Polls:</strong> You are responsible for ensuring you have the right to connect any iCalendar feed URL or external scheduling poll (LettuceMeet, Datumprikker, Timeful) you add to MeetMesh, and for complying with those third-party providers&rsquo; respective terms.</li>
        <li><strong>Automated Availability Submissions:</strong> MeetMesh submits availability votes on your behalf according to your configured calendar rules, working hours, and buffers. You remain responsible for verifying critical scheduling commitments.</li>
      </ul>
    </section>

    <section id="acceptable-use">
      <h2>4. Acceptable Use</h2>
      <p>You agree not to misuse MeetMesh, including by:</p>
      <ul>
        <li>Attempting to bypass authentication, rate limits, SSRF protections, or access another user&rsquo;s data.</li>
        <li>Using MeetMesh to spam, disrupt, or overload external scheduling poll platforms or calendar servers.</li>
        <li>Submitting unlawful, abusive, or malicious URLs or payloads through calendar feeds, polls, or webhooks.</li>
      </ul>
    </section>

    <section id="availability">
      <h2>5. Service Availability &amp; Disclaimer</h2>
      <p>
        MeetMesh is open-source software (source available at
        <a href="https://github.com/RubenBroere/meet-mesh" target="_blank" rel="noopener noreferrer">github.com/RubenBroere/meet-mesh</a>)
        provided on an <strong>&ldquo;as is&rdquo;</strong> and <strong>&ldquo;as available&rdquo;</strong> basis
        without warranties of any kind, express or implied. External poll providers or third-party calendar APIs
        may change or experience downtime outside MeetMesh&rsquo;s control. To the fullest extent permitted by
        applicable law, the operator is not liable for missed meetings, inaccurate third-party poll updates, or
        indirect or consequential damages arising from use of the service.
      </p>
    </section>

    <section id="termination">
      <h2>6. Account Termination &amp; Self-Deletion</h2>
      <p>
        You may permanently delete your account and all associated data at any time from
        <strong>Settings &rarr; Account &rarr; Delete Account</strong> (or by contacting the operator). The
        operator reserves the right to suspend or terminate accounts that violate these Terms or pose a security
        risk to the instance.
      </p>
    </section>

    <section id="changes">
      <h2>7. Changes to These Terms</h2>
      <p>
        We may update these Terms of Service periodically and reflect updates via the <strong>Last Updated</strong>
        date above. Continued use of MeetMesh after changes take effect constitutes acceptance of the revised Terms.
      </p>
    </section>

    <section id="contact">
      <h2>8. Contact</h2>
      <p>{{contactHtml}}</p>
    </section>
""";

        return RenderDocumentShell(
            activePath: "/terms",
            title: "Terms of Service — MeetMesh",
            description: "Terms of Service for using MeetMesh calendar and scheduling poll auto-sync.",
            mainHtml: mainHtml,
            buildInfo: buildInfo
        );
    }
}
