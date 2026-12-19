using System.Net;
using MeetMesh.Core.Options;
using Microsoft.Extensions.Options;

namespace MeetMesh.Api.Endpoints;

public static class PublicLegalEndpoints
{
    public static IEndpointRouteBuilder MapPublicLegalEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/privacy", (HttpContext httpContext, IOptions<MeetMeshOptions> options) =>
        {
            httpContext.Response.Headers.CacheControl = "public, max-age=300";
            var supportEmail = options.Value.SupportEmail?.Trim();
            var html = RenderPrivacyPolicyHtml(supportEmail);
            return Results.Content(html, "text/html; charset=utf-8");
        })
        .AllowAnonymous()
        .ExcludeFromDescription();

        return app;
    }

    internal static string RenderPrivacyPolicyHtml(string? supportEmail)
    {
        var contactHtml = !string.IsNullOrWhiteSpace(supportEmail) && EndpointHelpers.IsValidEmail(supportEmail)
            ? $"If you have questions about this Privacy Policy or how your data is handled on this MeetMesh instance, contact the operator at <a href=\"mailto:{WebUtility.HtmlEncode(supportEmail)}\">{WebUtility.HtmlEncode(supportEmail)}</a>."
            : "If you have questions about this Privacy Policy or wish to request account or data deletion on this self-hosted MeetMesh instance, please contact your MeetMesh instance administrator.";

        return $$"""
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Privacy Policy — MeetMesh</title>
  <meta name="description" content="Privacy Policy and Google API Services User Data Policy disclosures for MeetMesh." />
  <style>
    :root {
      color-scheme: dark;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    body {
      margin: 0;
      background: #020617;
      color: #e2e8f0;
      line-height: 1.65;
    }
    main {
      max-width: 48rem;
      margin: 0 auto;
      padding: 3rem 1.5rem 4rem;
    }
    header {
      margin-bottom: 2rem;
      padding-bottom: 1.25rem;
      border-bottom: 1px solid #1e293b;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.875rem;
      font-weight: 600;
      color: #818cf8;
      text-decoration: none;
      margin-bottom: 0.75rem;
    }
    .brand:hover { text-decoration: underline; }
    h1 {
      margin: 0;
      font-size: 1.875rem;
      line-height: 1.2;
      color: #ffffff;
    }
    .subtitle {
      margin: 0.5rem 0 0;
      font-size: 0.9rem;
      color: #94a3b8;
    }
    section {
      margin-top: 1.75rem;
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 1.125rem;
      color: #f8fafc;
    }
    p, li {
      color: #cbd5e1;
      font-size: 0.95rem;
    }
    ul {
      padding-left: 1.25rem;
      margin: 0.5rem 0;
    }
    li { margin: 0.35rem 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.85em;
      background: #0f172a;
      border: 1px solid #1e293b;
      border-radius: 0.35rem;
      padding: 0.1rem 0.35rem;
      color: #c7d2fe;
    }
    .callout {
      margin-top: 1rem;
      padding: 1rem 1.15rem;
      border-radius: 0.75rem;
      background: rgba(49, 46, 129, 0.22);
      border: 1px solid rgba(99, 102, 241, 0.35);
    }
    a {
      color: #818cf8;
    }
    a:hover {
      color: #a5b4fc;
    }
    footer {
      margin-top: 2.5rem;
      padding-top: 1.25rem;
      border-top: 1px solid #1e293b;
      font-size: 0.85rem;
      color: #64748b;
    }
  </style>
</head>
<body>
  <main>
    <header>
      <a class="brand" href="/">&larr; Return to MeetMesh</a>
      <h1>MeetMesh Privacy Policy</h1>
      <p class="subtitle">How MeetMesh accesses, uses, stores, and protects your account and Google Calendar data.</p>
    </header>

    <section>
      <h2>1. Overview</h2>
      <p>
        MeetMesh is a self-hosted, invite-only scheduling assistant that automatically syncs your calendar availability
        onto external scheduling polls (such as LettuceMeet, Datumprikker, and Timeful). Connecting Google Calendar
        is optional and initiated explicitly by each signed-in user.
      </p>
    </section>

    <section>
      <h2>2. Google User Data Accessed</h2>
      <p>
        When you choose to connect your Google account, MeetMesh requests only the minimum read-only OAuth 2.0 scopes
        needed for calendar availability synchronization:
      </p>
      <ul>
        <li><code>openid</code> and <code>email</code> — to identify and display which Google account is connected in your MeetMesh workspace.</li>
        <li><code>https://www.googleapis.com/auth/calendar.readonly</code> — read-only access to list your Google Calendars, query free/busy intervals, read event start/end times and (when you configure event filters or open the schedule preview) event metadata such as summary, description, and location, and subscribe to Google Calendar push notifications when events change.</li>
      </ul>
      <p>
        MeetMesh <strong>never</strong> creates, modifies, or deletes events or calendars in your Google account.
      </p>
    </section>

    <section>
      <h2>3. How We Use Your Data</h2>
      <ul>
        <li>Determine whether candidate dates and times on your configured scheduling polls conflict with your calendar events, working hours, or buffer settings.</li>
        <li>Display a unified calendar and poll schedule preview inside your authenticated MeetMesh workspace.</li>
        <li>Receive real-time Google Calendar push notifications so your active scheduling polls stay up to date automatically.</li>
      </ul>
    </section>

    <section>
      <h2>4. Google API Services User Data Policy (Limited Use Disclosure)</h2>
      <div class="callout">
        <p style="margin: 0;">
          MeetMesh's use and transfer to any other app of information received from Google APIs will adhere to the
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>,
          including the Limited Use requirements.
        </p>
      </div>
      <p style="margin-top: 0.75rem;">
        Specifically, MeetMesh does <strong>not</strong> sell Google user data, does <strong>not</strong> share Google
        user data with third-party advertisers or data brokers, does <strong>not</strong> allow humans to read your
        calendar data (except when explicitly requested for troubleshooting or required by law), and does
        <strong>not</strong> use Google user data to develop, improve, or train generalized AI or machine learning models.
      </p>
    </section>

    <section>
      <h2>5. Data Storage, Security &amp; Transfers</h2>
      <ul>
        <li><strong>Encrypted OAuth Tokens:</strong> Google OAuth refresh and access tokens are encrypted using ASP.NET Core Data Protection before being stored in this instance's PostgreSQL database (with AES-256-GCM key encryption at rest when configured).</li>
        <li><strong>Minimal Retention of Calendar Events:</strong> Calendar event details are queried on demand and kept only in short-lived in-memory cache; MeetMesh does not permanently archive your Google Calendar event history in its database.</li>
        <li><strong>Poll Submissions:</strong> Only your computed availability votes (Available, Maybe, or Unavailable) and the participant name/email you configure are submitted to the scheduling poll providers you explicitly add.</li>
      </ul>
    </section>

    <section>
      <h2>6. Data Retention &amp; Revocation</h2>
      <p>
        You remain in full control of your Google Calendar connection at all times:
      </p>
      <ul>
        <li>Inside MeetMesh, open <strong>Calendar Sources &rarr; Google Calendar &rarr; Disconnect</strong> to immediately stop active Google push watch channels and permanently delete your stored OAuth tokens and monitored calendar records from the database.</li>
        <li>You may also revoke MeetMesh's access at any time from your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account Third-Party Connections</a> page.</li>
      </ul>
    </section>

    <section>
      <h2>7. Contact</h2>
      <p>{{contactHtml}}</p>
    </section>

    <footer>
      <a href="/">Back to MeetMesh</a>
    </footer>
  </main>
</body>
</html>
""";
    }
}
