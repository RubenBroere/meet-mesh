using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Hangfire.Logging;
using MeetMesh.Api.Health;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using NodaTime;
using Xunit;

namespace MeetMesh.Api.Tests;

[Collection(ApiIntegrationCollection.Name)]
public sealed class GoogleOAuthAndPrivacyIntegrationTests(MeetMeshWebApplicationFactory factory)
{
    [Fact]
    public async Task LandingPage_IsServerRendered_WithSharedShell_AndNoSpaOrLoginForm()
    {
        using var client = factory.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
        );

        var response = await client.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("public, max-age=300", response.Headers.CacheControl?.ToString());

        var html = await response.Content.ReadAsStringAsync();
        Assert.Contains("<h1>MeetMesh</h1>", html, StringComparison.Ordinal);
        Assert.Contains("rel=\"icon\"", html, StringComparison.Ordinal);
        Assert.Contains("#D4927A", html, StringComparison.Ordinal);
        Assert.DoesNotContain("#E09132", html, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("href=\"#main-content\"", html, StringComparison.Ordinal);
        Assert.Contains(
            "/fonts/ibm-plex-sans-latin-400-normal.woff2",
            html,
            StringComparison.Ordinal
        );
        Assert.Contains(
            "/fonts/ibm-plex-mono-latin-400-normal.woff2",
            html,
            StringComparison.Ordinal
        );
        Assert.Contains(
            "https://www.googleapis.com/auth/calendar.readonly",
            html,
            StringComparison.Ordinal
        );
        Assert.Contains("Google API Services User Data Policy", html, StringComparison.Ordinal);
        Assert.Contains("class=\"footer-version\"", html, StringComparison.Ordinal);
        Assert.Contains("href=\"/privacy\"", html, StringComparison.Ordinal);
        Assert.Contains("href=\"/terms\"", html, StringComparison.Ordinal);
        Assert.Contains("https://github.com/RubenBroere/meet-mesh", html, StringComparison.Ordinal);
        Assert.Equal(1, html.Split("href=\"/login\"", StringSplitOptions.None).Length - 1);
        Assert.DoesNotContain("<div id=\"root\">", html, StringComparison.Ordinal);
        Assert.DoesNotContain("type=\"password\"", html, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task UnknownRoutes_ReturnStyled404WithoutBootingSpa_AndApiReturnsProblemDetails()
    {
        using var client = factory.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
        );

        var pageResp = await client.GetAsync("/does-not-exist");
        Assert.Equal(HttpStatusCode.NotFound, pageResp.StatusCode);
        Assert.Equal("text/html", pageResp.Content.Headers.ContentType?.MediaType);
        var pageHtml = await pageResp.Content.ReadAsStringAsync();
        Assert.Contains("Page not found", pageHtml, StringComparison.Ordinal);
        Assert.Contains("rel=\"icon\"", pageHtml, StringComparison.Ordinal);
        Assert.Contains(
            "/fonts/ibm-plex-sans-latin-400-normal.woff2",
            pageHtml,
            StringComparison.Ordinal
        );
        Assert.DoesNotContain("<div id=\"root\">", pageHtml, StringComparison.Ordinal);

        var apiResp = await client.GetAsync("/api/does-not-exist");
        Assert.Equal(HttpStatusCode.NotFound, apiResp.StatusCode);
        Assert.Equal("application/problem+json", apiResp.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task PrivacyPolicy_IsPubliclyAccessible_WithComprehensiveDisclosures_AndOptionalSupportEmail()
    {
        try
        {
            using var customFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("MeetMesh:PublicBaseUrl", "https://meet-mesh.com");
                builder.UseSetting("MeetMesh:SupportEmail", "privacy@meet-mesh.example.com");
            });

            using var client = customFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );

            var response = await client.GetAsync("/privacy");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("public, max-age=300", response.Headers.CacheControl?.ToString());

            var html = await response.Content.ReadAsStringAsync();
            Assert.Contains("MeetMesh Privacy Policy", html, StringComparison.Ordinal);
            Assert.Contains("rel=\"icon\"", html, StringComparison.Ordinal);
            Assert.Contains("#D4927A", html, StringComparison.Ordinal);
            Assert.DoesNotContain("#E09132", html, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("href=\"#main-content\"", html, StringComparison.Ordinal);
            Assert.Contains(
                "/fonts/ibm-plex-sans-latin-400-normal.woff2",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains(
                "/fonts/ibm-plex-mono-latin-400-normal.woff2",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("class=\"toc\"", html, StringComparison.Ordinal);
            Assert.Contains("class=\"footer-version\"", html, StringComparison.Ordinal);
            Assert.Contains(
                "https://github.com/RubenBroere/meet-mesh",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("Effective Date:", html, StringComparison.Ordinal);
            Assert.Contains("https://meet-mesh.com", html, StringComparison.Ordinal);
            Assert.Contains(
                "https://www.googleapis.com/auth/calendar.readonly",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("CalendarList.list", html, StringComparison.Ordinal);
            Assert.Contains("Freebusy.query", html, StringComparison.Ordinal);
            Assert.Contains("Events.list", html, StringComparison.Ordinal);
            Assert.Contains("Google API Services User Data Policy", html, StringComparison.Ordinal);
            Assert.Contains("Limited Use", html, StringComparison.Ordinal);
            Assert.Contains("artificial intelligence", html, StringComparison.OrdinalIgnoreCase);
            Assert.Contains(
                "Data Retention, Revocation &amp; Deletion",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("Delete Account", html, StringComparison.Ordinal);
            Assert.Contains("GDPR", html, StringComparison.Ordinal);
            Assert.Contains("<!--email_off-->", html, StringComparison.Ordinal);
            Assert.Contains("mailto:privacy@meet-mesh.example.com", html, StringComparison.Ordinal);
            Assert.Contains("href=\"/\"", html, StringComparison.Ordinal);
            Assert.Contains("href=\"/terms\"", html, StringComparison.Ordinal);
            Assert.Equal(1, html.Split("href=\"/login\"", StringSplitOptions.None).Length - 1);
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public async Task TermsOfService_IsPubliclyAccessible_WithExpectedLinks_AndSupportEmail()
    {
        try
        {
            using var customFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("MeetMesh:PublicBaseUrl", "https://meet-mesh.com");
                builder.UseSetting("MeetMesh:SupportEmail", "support@meet-mesh.example.com");
            });

            using var client = customFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );

            var response = await client.GetAsync("/terms");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("public, max-age=300", response.Headers.CacheControl?.ToString());

            var html = await response.Content.ReadAsStringAsync();
            Assert.Contains("MeetMesh Terms of Service", html, StringComparison.Ordinal);
            Assert.Contains("rel=\"icon\"", html, StringComparison.Ordinal);
            Assert.Contains("href=\"#main-content\"", html, StringComparison.Ordinal);
            Assert.Contains(
                "/fonts/ibm-plex-sans-latin-400-normal.woff2",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains(
                "/fonts/ibm-plex-mono-latin-400-normal.woff2",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("class=\"toc\"", html, StringComparison.Ordinal);
            Assert.Contains("href=\"#acceptance\"", html, StringComparison.Ordinal);
            Assert.Contains("href=\"#contact\"", html, StringComparison.Ordinal);
            Assert.Contains("class=\"footer-version\"", html, StringComparison.Ordinal);
            Assert.Contains(
                "https://github.com/RubenBroere/meet-mesh",
                html,
                StringComparison.Ordinal
            );
            Assert.Contains("https://meet-mesh.com", html, StringComparison.Ordinal);
            Assert.Contains("href=\"/privacy\"", html, StringComparison.Ordinal);
            Assert.Contains("href=\"/\"", html, StringComparison.Ordinal);
            Assert.Equal(1, html.Split("href=\"/login\"", StringSplitOptions.None).Length - 1);
            Assert.Contains("<!--email_off-->", html, StringComparison.Ordinal);
            Assert.Contains("mailto:support@meet-mesh.example.com", html, StringComparison.Ordinal);
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public void AppBuildInfo_FormatsReleaseAndDevDisplayLabels_MatchingFrontend()
    {
        var release = new AppBuildInfo(
            "1.2.3",
            "d7d67d4abcdef",
            "1.2.3+d7d67d4abcdef",
            "2026-12-20"
        );
        Assert.Equal("MeetMesh v1.2.3 · d7d67d4", release.FormatDisplayLabel());
        Assert.Equal("MeetMesh v1.2.3 (d7d67d4)", release.FormatDisplayTitle());

        var dev = new AppBuildInfo("0.0.0-dev", "dev", "0.0.0-dev", "unknown");
        Assert.Equal("MeetMesh dev", dev.FormatDisplayLabel());
        Assert.Equal("MeetMesh dev", dev.FormatDisplayTitle());
    }

    [Fact]
    public async Task PrivacyPolicy_IgnoresInvalidSupportEmail_AndInvalidOrigin_Safely()
    {
        try
        {
            using var customFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("MeetMesh:PublicBaseUrl", "javascript:alert(1)");
                builder.UseSetting("MeetMesh:SupportEmail", "<script>alert(1)</script>");
            });

            using var client = customFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );

            var response = await client.GetAsync("/privacy");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var html = await response.Content.ReadAsStringAsync();
            Assert.DoesNotContain("<script>", html, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("javascript:alert", html, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("instance administrator", html, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public async Task CalendarsEndpoint_ReportsIsGoogleOAuthConfigured_Accurately()
    {
        var userKey = $"oauth-cfg-{Guid.NewGuid():N}@meet-mesh.local";

        using var unconfiguredClient = factory.CreateAuthenticatedClient(userKey);
        var unconfiguredResp = await unconfiguredClient.GetAsync("/api/calendars");
        Assert.Equal(HttpStatusCode.OK, unconfiguredResp.StatusCode);

        using var unconfiguredDoc = JsonDocument.Parse(
            await unconfiguredResp.Content.ReadAsStringAsync()
        );
        Assert.False(
            unconfiguredDoc.RootElement.GetProperty("isGoogleOAuthConfigured").GetBoolean()
        );

        try
        {
            using var configuredFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("Google:ClientId", "prod-test.apps.googleusercontent.com");
                builder.UseSetting("Google:ClientSecret", "prod-test-secret");
            });

            using var configuredClient = configuredFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );
            configuredClient.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, userKey);

            var configuredResp = await configuredClient.GetAsync("/api/calendars");
            Assert.Equal(HttpStatusCode.OK, configuredResp.StatusCode);

            using var configuredDoc = JsonDocument.Parse(
                await configuredResp.Content.ReadAsStringAsync()
            );
            Assert.True(
                configuredDoc.RootElement.GetProperty("isGoogleOAuthConfigured").GetBoolean()
            );
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public async Task GoogleCalendarAuthFailure_ReturnsConflictInApi_AndMarksPollActionRequiredInWorker()
    {
        var email = $"revoked-gcal-{Guid.NewGuid():N}@meet-mesh.local";
        var user = await factory.SeedUserAsync(email, "RevokedTestPass123!", "Revoked User");

        Guid pollId;
        using (var seedScope = factory.Services.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var now = SystemClock.Instance.GetCurrentInstant();

            var connection = new UserConnection
            {
                UserId = user.Id,
                GoogleEmail = email,
                EncryptedRefreshToken = "stub-encrypted-refresh",
                ConnectedAt = now,
                UpdatedAt = now,
                MonitoredCalendars =
                [
                    new MonitoredCalendar
                    {
                        GoogleCalendarId = "primary",
                        Summary = "Primary",
                        IsPrimary = true,
                        IsEnabled = true,
                    },
                ],
            };
            db.UserConnections.Add(connection);

            var poll = new SyncedPoll
            {
                UserId = user.Id,
                Provider = PollProvider.LettuceMeet,
                PollUrl = "https://lettucemeet.com/l/revoked-test",
                ExternalPollId = "revoked-test",
                ParticipantName = "Revoked User",
                IsEnabled = true,
                SyncStatus = PollSyncStatus.Pending,
                CreatedAt = now,
                UpdatedAt = now,
            };
            db.SyncedPolls.Add(poll);
            await db.SaveChangesAsync();
            pollId = poll.Id;
        }

        try
        {
            using var revokedFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.ConfigureServices(services =>
                {
                    services.RemoveAll<ICalendarProvider>();
                    services.AddScoped<ICalendarProvider, AlwaysRevokedCalendarProvider>();
                });
            });

            // 1. API refresh/selection/renew endpoints return 409 Conflict (never 401, which would log the user out)
            using var client = revokedFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );
            client.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, email);
            client.DefaultRequestHeaders.Add("X-Requested-With", "XMLHttpRequest");

            var refreshResp = await client.PostAsync("/api/calendars/refresh", content: null);
            Assert.Equal(HttpStatusCode.Conflict, refreshResp.StatusCode);
            var refreshBody = await refreshResp.Content.ReadAsStringAsync();
            Assert.Contains(
                "reconnect Google Calendar",
                refreshBody,
                StringComparison.OrdinalIgnoreCase
            );

            var selectionResp = await client.PutAsJsonAsync(
                "/api/calendars/selection",
                new { enabledCalendarIds = new[] { "primary" } }
            );
            Assert.Equal(HttpStatusCode.Conflict, selectionResp.StatusCode);

            var renewResp = await client.PostAsync("/api/calendars/watch/renew", content: null);
            Assert.Equal(HttpStatusCode.Conflict, renewResp.StatusCode);

            // 2. Background PollSyncJob marks the poll ActionRequired + CalendarAuthFailed without throwing transient retry
            using var jobScope = revokedFactory.Services.CreateScope();
            var pollSyncJob = jobScope.ServiceProvider.GetRequiredService<IPollSyncJob>();
            await pollSyncJob.SyncPollAsync(pollId);

            var verifyDb = jobScope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var updatedPoll = await verifyDb
                .SyncedPolls.AsNoTracking()
                .SingleAsync(p => p.Id == pollId);
            Assert.Equal(PollSyncStatus.ActionRequired, updatedPoll.SyncStatus);
            Assert.Equal(PollSyncErrorCode.CalendarAuthFailed, updatedPoll.LastErrorCode);
            Assert.Contains(
                "reconnect Google Calendar",
                updatedPoll.LastErrorMessage ?? string.Empty,
                StringComparison.OrdinalIgnoreCase
            );
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    private sealed class AlwaysRevokedCalendarProvider : ICalendarProvider
    {
        private static GoogleCalendarAuthException RevokedError() =>
            new(
                "Google Calendar authorization expired or was revoked. Please reconnect Google Calendar in MeetMesh."
            );

        public Uri BuildAuthorizationUrl(string state, Uri redirectUri) =>
            new("https://accounts.google.com/o/oauth2/v2/auth?client_id=test");

        public Task<UserConnection> CompleteAuthorizationAsync(
            Guid userId,
            string code,
            Uri redirectUri,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task<IReadOnlyList<MonitoredCalendar>> RefreshCalendarListAsync(
            Guid userId,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task<IReadOnlyList<MonitoredCalendar>> UpdateCalendarSelectionAsync(
            Guid userId,
            IReadOnlyCollection<string> enabledCalendarIds,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task SyncWatchChannelsAsync(
            Guid userId,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task<int> RenewExpiringWatchesAsync(
            Guid? userId,
            Uri? webhookCallbackUrl,
            Duration renewBeforeExpiry,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task DisconnectAsync(Guid userId, CancellationToken ct = default) =>
            Task.CompletedTask;

        public Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
            Guid userId,
            Interval window,
            string fallbackTimeZoneId,
            IReadOnlyList<GoogleCalendarQuery> calendarQueries,
            CancellationToken ct = default
        ) => throw RevokedError();

        public Task<
            IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
        > GetCalendarEventsAsync(
            Guid userId,
            string fallbackTimeZoneId,
            IReadOnlyList<GoogleCalendarBucketRequest> requests,
            CancellationToken ct = default
        ) => throw RevokedError();
    }
}
