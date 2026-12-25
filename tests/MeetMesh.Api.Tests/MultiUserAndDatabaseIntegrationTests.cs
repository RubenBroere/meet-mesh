using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Hangfire.Logging;
using MeetMesh.Api.Auth;
using MeetMesh.Api.Health;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Security;
using MeetMesh.SyncWorker.Jobs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Xunit;

namespace MeetMesh.Api.Tests;

[Collection(ApiIntegrationCollection.Name)]
public sealed class MultiUserAndDatabaseIntegrationTests(MeetMeshWebApplicationFactory factory)
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    [Fact]
    public async Task HealthEndpoint_ReturnsHealthyWithPostgres17()
    {
        using var client = factory.CreateClient();
        var response = await client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        Assert.True(response.Headers.CacheControl?.NoStore);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = doc.RootElement;

        Assert.Equal("Healthy", root.GetProperty("status").GetString());
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("version").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("commit").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("buildDate").GetString()));
        Assert.True(root.TryGetProperty("timestamp", out _));
        Assert.True(root.GetProperty("totalDurationMs").GetDouble() >= 0);

        var checks = root.GetProperty("checks");
        Assert.Equal("Healthy", checks.GetProperty("self").GetProperty("status").GetString());
        Assert.Equal("Healthy", checks.GetProperty("postgresql").GetProperty("status").GetString());
        Assert.Equal("Healthy", checks.GetProperty("hangfire").GetProperty("status").GetString());
        Assert.Equal("Healthy", checks.GetProperty("playwright").GetProperty("status").GetString());
    }

    [Fact]
    public async Task HealthLiveAndReadyEndpoints_FilterChecksByTag()
    {
        using var client = factory.CreateClient();

        var liveResponse = await client.GetAsync("/health/live");
        Assert.Equal(HttpStatusCode.OK, liveResponse.StatusCode);
        Assert.Equal("application/json", liveResponse.Content.Headers.ContentType?.MediaType);
        Assert.True(liveResponse.Headers.CacheControl?.NoStore);

        using (var liveDoc = JsonDocument.Parse(await liveResponse.Content.ReadAsStringAsync()))
        {
            var root = liveDoc.RootElement;
            Assert.Equal("Healthy", root.GetProperty("status").GetString());
            var checks = root.GetProperty("checks");
            Assert.Equal("Healthy", checks.GetProperty("self").GetProperty("status").GetString());
            Assert.False(checks.TryGetProperty("postgresql", out _));
            Assert.False(checks.TryGetProperty("hangfire", out _));
            Assert.False(checks.TryGetProperty("playwright", out _));
        }

        var readyResponse = await client.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.OK, readyResponse.StatusCode);
        Assert.Equal("application/json", readyResponse.Content.Headers.ContentType?.MediaType);
        Assert.True(readyResponse.Headers.CacheControl?.NoStore);

        using (var readyDoc = JsonDocument.Parse(await readyResponse.Content.ReadAsStringAsync()))
        {
            var root = readyDoc.RootElement;
            Assert.Equal("Healthy", root.GetProperty("status").GetString());
            var checks = root.GetProperty("checks");
            Assert.False(checks.TryGetProperty("self", out _));
            Assert.Equal(
                "Healthy",
                checks.GetProperty("postgresql").GetProperty("status").GetString()
            );
            Assert.Equal(
                "Healthy",
                checks.GetProperty("hangfire").GetProperty("status").GetString()
            );
            Assert.Equal(
                "Healthy",
                checks.GetProperty("playwright").GetProperty("status").GetString()
            );
        }
    }

    [Fact]
    public async Task HangfireDashboard_AllowsAdmin_DeniesRegularHostAndAnonymous()
    {
        using var anonClient = factory.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
        );
        using var bobClient = factory.CreateAuthenticatedClient("bob");
        using var aliceClient = factory.CreateAuthenticatedClient("alice");

        var anonResp = await anonClient.GetAsync("/hangfire");
        Assert.Equal(HttpStatusCode.Unauthorized, anonResp.StatusCode);

        var bobResp = await bobClient.GetAsync("/hangfire");
        Assert.Equal(HttpStatusCode.Forbidden, bobResp.StatusCode);

        var aliceResp = await aliceClient.GetAsync("/hangfire");
        Assert.Equal(HttpStatusCode.OK, aliceResp.StatusCode);
    }

    [Fact]
    public async Task UrlCalendarSubscription_MultiUserIsolation_PollSyncLifecycle_AndGoogleWebhook()
    {
        using var alice = factory.CreateAuthenticatedClient("alice");
        using var bob = factory.CreateAuthenticatedClient("bob");
        using var anon = factory.CreateClient();

        // Serve a real RFC 5545 .ics calendar feed over local HTTP for end-to-end testing
        var tomorrow = SystemClock.Instance.GetCurrentInstant().InUtc().Date.PlusDays(1);
        var dtStart = $"{tomorrow.Year:D4}{tomorrow.Month:D2}{tomorrow.Day:D2}T100000Z";
        var dtEnd = $"{tomorrow.Year:D4}{tomorrow.Month:D2}{tomorrow.Day:D2}T110000Z";
        var icsBody = $"""
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//IntegrationTest//EN
            BEGIN:VEVENT
            UID:test-busy-1@meet-mesh.local
            DTSTART:{dtStart}
            DTEND:{dtEnd}
            SUMMARY:Team Standup
            TRANSP:OPAQUE
            STATUS:CONFIRMED
            END:VEVENT
            END:VCALENDAR
            """;

        await using var icsServer = new LocalIcsFeedServer(icsBody);

        // Alice subscribes to the URL calendar
        var subResp = await alice.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Alice Work ICS", feedUrl = icsServer.FeedUrl }
        );
        Assert.Equal(HttpStatusCode.Created, subResp.StatusCode);
        var subJson = await subResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        var subId = subJson.GetProperty("id").GetGuid();
        Assert.Equal(1, subJson.GetProperty("lastEventCount").GetInt32());

        // Verify Bob cannot see or manage Alice's URL calendar subscription
        var bobCalSummary = await bob.GetFromJsonAsync<JsonElement>("/api/calendars", JsonOpts);
        Assert.Empty(bobCalSummary.GetProperty("subscriptions").EnumerateArray());
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await bob.PostAsync($"/api/calendars/subscriptions/{subId}/sync", null)).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await bob.DeleteAsync($"/api/calendars/subscriptions/{subId}")).StatusCode
        );

        // Alice adds 3 polls exercised against the test-only TestPollConnector in MeetMeshWebApplicationFactory
        var okPollResp = await alice.PostAsJsonAsync(
            "/api/polls",
            new { pollUrl = "https://lettucemeet.com/l/int-test-ok-1", respectWorkingHours = false }
        );
        Assert.Equal(HttpStatusCode.Created, okPollResp.StatusCode);
        var okPollId = (await okPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        var errPollResp = await alice.PostAsJsonAsync(
            "/api/polls",
            new
            {
                pollUrl = "https://datumprikker.nl/p/simulate-error-1",
                respectWorkingHours = true,
                markBufferOverlapAsMaybe = true,
            }
        );
        Assert.Equal(HttpStatusCode.Created, errPollResp.StatusCode);
        var errPollId = (await errPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        var expPollResp = await alice.PostAsJsonAsync(
            "/api/polls",
            new
            {
                pollUrl = "https://lettucemeet.com/l/simulate-expired-1",
                respectWorkingHours = true,
            }
        );
        Assert.Equal(HttpStatusCode.Created, expPollResp.StatusCode);
        var expPollId = (await expPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        var timefulPollResp = await alice.PostAsJsonAsync(
            "/api/polls",
            new
            {
                pollUrl = "https://timeful.app/e/int-test-tf-1",
                respectWorkingHours = false,
                markBufferOverlapAsMaybe = true,
            }
        );
        Assert.Equal(HttpStatusCode.Created, timefulPollResp.StatusCode);
        var timefulPollId = (await timefulPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Execute sync jobs directly against Alice's REAL subscribed ICS feed
        using (var scope = factory.Services.CreateScope())
        {
            var job = scope.ServiceProvider.GetRequiredService<IPollSyncJob>();
            await job.SyncPollAsync(okPollId);
            await job.SyncPollAsync(errPollId);
            await job.SyncPollAsync(expPollId);
            await job.SyncPollAsync(timefulPollId);
        }

        // Verify Alice sees Synced (with 10:00–11:00 UTC busy event + default 15m buffers excluding overlapping slots), Failed, Archived, and Timeful with Maybe slots
        var alicePolls = await alice.GetFromJsonAsync<List<JsonElement>>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        Assert.NotNull(alicePolls);
        var syncedPoll = alicePolls!.First(p => p.GetProperty("id").GetGuid() == okPollId);
        Assert.Equal("Synced", syncedPoll.GetProperty("syncStatus").GetString());
        var latestAttempt = syncedPoll.GetProperty("latestAttempt");
        Assert.Equal(4, latestAttempt.GetProperty("slotsEvaluated").GetInt32());
        Assert.Equal(1, latestAttempt.GetProperty("slotsMarkedAvailable").GetInt32());
        var timefulPoll = alicePolls.First(p => p.GetProperty("id").GetGuid() == timefulPollId);
        Assert.Equal("Timeful", timefulPoll.GetProperty("provider").GetString());
        Assert.True(timefulPoll.GetProperty("markBufferOverlapAsMaybe").GetBoolean());
        Assert.Equal("Synced", timefulPoll.GetProperty("syncStatus").GetString());
        var tfAttempt = timefulPoll.GetProperty("latestAttempt");
        Assert.Equal(4, tfAttempt.GetProperty("slotsEvaluated").GetInt32());
        Assert.Equal(1, tfAttempt.GetProperty("slotsMarkedAvailable").GetInt32());
        Assert.Equal(2, tfAttempt.GetProperty("slotsMarkedMaybe").GetInt32());
        Assert.Equal(
            "Failed",
            alicePolls
                .First(p => p.GetProperty("id").GetGuid() == errPollId)
                .GetProperty("syncStatus")
                .GetString()
        );
        Assert.Equal(
            "Archived",
            alicePolls
                .First(p => p.GetProperty("id").GetGuid() == expPollId)
                .GetProperty("syncStatus")
                .GetString()
        );

        // Verify strict multi-user isolation on polls for Bob
        var bobPolls = await bob.GetFromJsonAsync<List<JsonElement>>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        Assert.NotNull(bobPolls);
        Assert.DoesNotContain(bobPolls!, p => p.GetProperty("id").GetGuid() == okPollId);
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await bob.GetAsync($"/api/polls/{okPollId}/attempts")).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await bob.PostAsync($"/api/polls/{okPollId}/sync", null)).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await bob.DeleteAsync($"/api/polls/{okPollId}")).StatusCode
        );

        // Verify Google Calendar Webhook security + trigger against a persisted MonitoredCalendar row
        var channelId = $"test-ch-{Guid.NewGuid():N}";
        var channelToken = $"secret-tok-{Guid.NewGuid():N}";
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var protector = scope.ServiceProvider.GetRequiredService<ITokenProtector>();
            var aliceUser = await db.Users.FirstAsync(u => u.Email == "alice@meet-mesh.local");
            var now = SystemClock.Instance.GetCurrentInstant();

            var conn = new UserConnection
            {
                UserId = aliceUser.Id,
                GoogleEmail = aliceUser.Email,
                EncryptedRefreshToken = protector.Protect("test-refresh-token"),
                ConnectedAt = now,
                UpdatedAt = now,
            };
            conn.MonitoredCalendars.Add(
                new MonitoredCalendar
                {
                    UserConnection = conn,
                    GoogleCalendarId = "primary",
                    Summary = "Primary",
                    IsPrimary = true,
                    IsEnabled = true,
                    WebhookChannelId = channelId,
                    WebhookResourceId = "res-1",
                    WebhookChannelToken = channelToken,
                    WebhookExpiresAt = now + Duration.FromDays(7),
                }
            );
            db.UserConnections.Add(conn);
            await db.SaveChangesAsync();
        }

        // Bad token -> 401
        using var badReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google");
        badReq.Headers.Add("X-Goog-Channel-ID", channelId);
        badReq.Headers.Add("X-Goog-Channel-Token", "wrong-token");
        badReq.Headers.Add("X-Goog-Resource-State", "exists");
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.SendAsync(badReq)).StatusCode);

        // Valid 'sync' ping -> 200
        using var syncReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google");
        syncReq.Headers.Add("X-Goog-Channel-ID", channelId);
        syncReq.Headers.Add("X-Goog-Channel-Token", channelToken);
        syncReq.Headers.Add("X-Goog-Resource-ID", "res-1");
        syncReq.Headers.Add("X-Goog-Resource-State", "sync");
        Assert.Equal(HttpStatusCode.OK, (await anon.SendAsync(syncReq)).StatusCode);

        // Valid 'exists' push -> 200 and re-queues Alice's active polls (not archived)
        using var existsReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google");
        existsReq.Headers.Add("X-Goog-Channel-ID", channelId);
        existsReq.Headers.Add("X-Goog-Channel-Token", channelToken);
        existsReq.Headers.Add("X-Goog-Resource-ID", "res-1");
        existsReq.Headers.Add("X-Goog-Resource-State", "exists");
        var existsResp = await anon.SendAsync(existsReq);
        Assert.Equal(HttpStatusCode.OK, existsResp.StatusCode);
        var existsBody = await existsResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        Assert.True(existsBody.GetProperty("enqueued").GetInt32() >= 2);
    }

    [Fact]
    public async Task PollGroups_CrudValidationIsolation_LiveInheritance_AndCustomCalendarRegexSync()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var ownerKey = $"pg-owner-{token}";
        var otherKey = $"pg-other-{token}";

        using var ownerClient = factory.CreateAuthenticatedClient(ownerKey);
        using var otherClient = factory.CreateAuthenticatedClient(otherKey);

        // Ensure users are provisioned & set timezone to UTC with 0 buffers globally
        var initSettingsResp = await ownerClient.PutAsJsonAsync(
            "/api/settings",
            new
            {
                timeZoneId = "UTC",
                bufferBeforeMinutes = 0,
                bufferAfterMinutes = 0,
                weeklyWindows = new[]
                {
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Tuesday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Wednesday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Thursday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Friday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Saturday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Sunday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "13:00",
                    },
                },
                failureWebhookUrl = (string?)null,
            }
        );
        Assert.Equal(HttpStatusCode.OK, initSettingsResp.StatusCode);

        // Tomorrow UTC dates for deterministic TestPollConnector slots (09:00, 10:00, 11:00, 12:00 UTC)
        var tomorrow = SystemClock.Instance.GetCurrentInstant().InUtc().Date.PlusDays(1);
        var dayStamp = $"{tomorrow.Year:0000}{tomorrow.Month:00}{tomorrow.Day:00}";
        var nextDay = tomorrow.PlusDays(1);
        var nextDayStamp = $"{nextDay.Year:0000}{nextDay.Month:00}{nextDay.Day:00}";

        // Work ICS feed (enabled globally):
        // - 09:00-10:00 "Standup"
        // - 10:00-11:00 "Optional Coffee" (excluded by global exclude regex)
        var workIcs = $"""
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:work-1-{token}@meet-mesh
            DTSTART:{dayStamp}T090000Z
            DTEND:{dayStamp}T100000Z
            SUMMARY:Standup
            END:VEVENT
            BEGIN:VEVENT
            UID:work-2-{token}@meet-mesh
            DTSTART:{dayStamp}T100000Z
            DTEND:{dayStamp}T110000Z
            SUMMARY:Optional Coffee
            END:VEVENT
            END:VCALENDAR
            """;

        // Social ICS feed (disabled globally, enabled ONLY inside the Poll Group!):
        // - 11:00-12:00 "Party with Ruben"
        // - 12:00-13:00 "Other Friend Hangout" (filtered out by group IncludeRegex="Ruben")
        // - All-day event "Ruben Holiday" (ignored when group sets IgnoreAllDayEvents=true)
        var socialIcs = $"""
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh//Test//EN
            BEGIN:VEVENT
            UID:social-1-{token}@meet-mesh
            DTSTART:{dayStamp}T110000Z
            DTEND:{dayStamp}T120000Z
            SUMMARY:Party with Ruben
            END:VEVENT
            BEGIN:VEVENT
            UID:social-2-{token}@meet-mesh
            DTSTART:{dayStamp}T120000Z
            DTEND:{dayStamp}T130000Z
            SUMMARY:Other Friend Hangout
            END:VEVENT
            BEGIN:VEVENT
            UID:social-allday-{token}@meet-mesh
            DTSTART;VALUE=DATE:{dayStamp}
            DTEND;VALUE=DATE:{nextDayStamp}
            SUMMARY:Ruben Holiday
            END:VEVENT
            END:VCALENDAR
            """;

        await using var workServer = new LocalIcsFeedServer(workIcs);
        await using var socialServer = new LocalIcsFeedServer(socialIcs);

        var workSubResp = await ownerClient.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Work Feed", feedUrl = workServer.FeedUrl }
        );
        Assert.Equal(HttpStatusCode.Created, workSubResp.StatusCode);
        var workSubId = (await workSubResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Set global Exclude regex "Optional" on Work Feed (verify invalid regex rejected first)
        var badSubFilter = await ownerClient.PatchAsJsonAsync(
            $"/api/calendars/subscriptions/{workSubId}",
            new { excludeEventRegex = "[invalid(" }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badSubFilter.StatusCode);

        var okSubFilter = await ownerClient.PatchAsJsonAsync(
            $"/api/calendars/subscriptions/{workSubId}",
            new { excludeEventRegex = "Optional" }
        );
        Assert.Equal(HttpStatusCode.OK, okSubFilter.StatusCode);

        var socialSubResp = await ownerClient.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Social Feed", feedUrl = socialServer.FeedUrl }
        );
        Assert.Equal(HttpStatusCode.Created, socialSubResp.StatusCode);
        var socialSubId = (await socialSubResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Disable Social Feed globally so only the Poll Group selects it
        var disableSocialResp = await ownerClient.PatchAsJsonAsync(
            $"/api/calendars/subscriptions/{socialSubId}",
            new { isEnabled = false }
        );
        Assert.Equal(HttpStatusCode.OK, disableSocialResp.StatusCode);

        // Invalid regex in Poll Group creation must return 400
        var badGroupResp = await ownerClient.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "Bad Group",
                useCustomWorkingHours = false,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                useCustomCalendarSelection = true,
                calendarRules = new[]
                {
                    new
                    {
                        sourceKind = "Subscribed",
                        calendarKey = socialSubId.ToString("D"),
                        isIncluded = true,
                        inheritGlobalFilter = false,
                        includeEventRegex = "[bad-regex",
                        excludeEventRegex = (string?)null,
                        eventFilterFields = "SummaryOnly",
                        ignoreAllDayEvents = false,
                    },
                },
            }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badGroupResp.StatusCode);

        // Create "Social Parties" group: custom hours 10:00-13:00 (excludes 09:00 slot), selects ONLY Social Feed with Include="Ruben" & IgnoreAllDay=true
        var createGroupResp = await ownerClient.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "Social Parties",
                description = "Evening/social polls",
                useCustomWorkingHours = true,
                weeklyWindows = new[]
                {
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Tuesday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Wednesday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Thursday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Friday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Saturday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Sunday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                },
                bufferBeforeMinutes = 0,
                bufferAfterMinutes = 0,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                participantNameOverride = "Ruben Party",
                participantEmailOverride = "party@meet-mesh.local",
                useCustomCalendarSelection = true,
                calendarRules = new[]
                {
                    new
                    {
                        sourceKind = "Subscribed",
                        calendarKey = socialSubId.ToString("D"),
                        isIncluded = true,
                        inheritGlobalFilter = false,
                        includeEventRegex = "Ruben",
                        excludeEventRegex = (string?)null,
                        eventFilterFields = "SummaryOnly",
                        ignoreAllDayEvents = true,
                    },
                },
            }
        );
        Assert.Equal(HttpStatusCode.Created, createGroupResp.StatusCode);
        var groupId = (await createGroupResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Duplicate name for same user -> 409 Conflict
        var dupResp = await ownerClient.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "social parties",
                useCustomWorkingHours = false,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                useCustomCalendarSelection = false,
                calendarRules = Array.Empty<object>(),
            }
        );
        Assert.Equal(HttpStatusCode.Conflict, dupResp.StatusCode);

        // Multi-tenant isolation: another user cannot see, edit, delete, or attach a poll to owner's group
        var otherGroups = await otherClient.GetFromJsonAsync<JsonElement>(
            "/api/poll-groups",
            JsonOpts
        );
        Assert.Equal(0, otherGroups.GetArrayLength());
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await otherClient.DeleteAsync($"/api/poll-groups/{groupId}")).StatusCode
        );

        var otherPollWithOwnerGroup = await otherClient.PostAsJsonAsync(
            "/api/polls",
            new { pollUrl = $"https://lettucemeet.com/l/iso-{token}", pollGroupId = groupId }
        );
        Assert.Equal(HttpStatusCode.BadRequest, otherPollWithOwnerGroup.StatusCode);

        // Create 1 ungrouped poll & 1 grouped poll
        var ungroupedPollResp = await ownerClient.PostAsJsonAsync(
            "/api/polls",
            new
            {
                pollUrl = $"https://lettucemeet.com/l/ungrouped-{token}",
                respectWorkingHours = true,
            }
        );
        Assert.Equal(HttpStatusCode.Created, ungroupedPollResp.StatusCode);
        var ungroupedPollId = (
            await ungroupedPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts)
        )
            .GetProperty("id")
            .GetGuid();

        var groupedPollResp = await ownerClient.PostAsJsonAsync(
            "/api/polls",
            new { pollUrl = $"https://lettucemeet.com/l/grouped-{token}", pollGroupId = groupId }
        );
        Assert.Equal(HttpStatusCode.Created, groupedPollResp.StatusCode);
        var groupedPollJson = await groupedPollResp.Content.ReadFromJsonAsync<JsonElement>(
            JsonOpts
        );
        var groupedPollId = groupedPollJson.GetProperty("id").GetGuid();
        Assert.Equal("Ruben Party", groupedPollJson.GetProperty("participantName").GetString());
        Assert.False(groupedPollJson.GetProperty("hasParticipantNameOverride").GetBoolean());

        // Execute PollSyncJob directly for both polls
        using (var scope = factory.Services.CreateScope())
        {
            var job = scope.ServiceProvider.GetRequiredService<IPollSyncJob>();
            await job.SyncPollAsync(ungroupedPollId);
            await job.SyncPollAsync(groupedPollId);
        }

        // Verify sync results:
        // - Ungrouped poll uses Work Feed (09-10 Standup busy, 10-11 Optional Coffee excluded by global regex) + global hours 09-13 -> 3/4 slots available (10, 11, 12)
        // - Grouped poll uses ONLY Social Feed (11-12 Party with Ruben busy, 12-13 Other Friend excluded by Include="Ruben", All-day ignored) + custom hours 10-13 (09 excluded) -> 2/4 slots available (10, 12)
        var pollsAfterSync = await ownerClient.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        var ungroupedDto = pollsAfterSync
            .EnumerateArray()
            .Single(p => p.GetProperty("id").GetGuid() == ungroupedPollId);
        var groupedDto = pollsAfterSync
            .EnumerateArray()
            .Single(p => p.GetProperty("id").GetGuid() == groupedPollId);

        Assert.Equal(
            4,
            ungroupedDto.GetProperty("latestAttempt").GetProperty("slotsEvaluated").GetInt32()
        );
        Assert.Equal(
            3,
            ungroupedDto.GetProperty("latestAttempt").GetProperty("slotsMarkedAvailable").GetInt32()
        );

        Assert.Equal(
            4,
            groupedDto.GetProperty("latestAttempt").GetProperty("slotsEvaluated").GetInt32()
        );
        Assert.Equal(
            2,
            groupedDto.GetProperty("latestAttempt").GetProperty("slotsMarkedAvailable").GetInt32()
        );

        // Live inheritance: updating group's participant name immediately reflects on grouped poll
        var updateGroupResp = await ownerClient.PutAsJsonAsync(
            $"/api/poll-groups/{groupId}",
            new
            {
                name = "Social Parties",
                description = "Updated",
                useCustomWorkingHours = true,
                weeklyWindows = new[]
                {
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Tuesday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Wednesday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Thursday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Friday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Saturday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                    new
                    {
                        dayOfWeek = "Sunday",
                        enabled = true,
                        startTime = "10:00",
                        endTime = "13:00",
                    },
                },
                bufferBeforeMinutes = 0,
                bufferAfterMinutes = 0,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                participantNameOverride = "DJ Ruben",
                participantEmailOverride = "party@meet-mesh.local",
                useCustomCalendarSelection = true,
                calendarRules = Array.Empty<object>(),
            }
        );
        Assert.Equal(HttpStatusCode.OK, updateGroupResp.StatusCode);

        // Bulk assign ungrouped poll into group (resets overrides by default -> inherits "DJ Ruben")
        var bulkAssignResp = await ownerClient.PostAsJsonAsync(
            $"/api/poll-groups/{groupId}/polls",
            new { pollIds = new[] { ungroupedPollId }, keepPollOverrides = false }
        );
        Assert.Equal(HttpStatusCode.OK, bulkAssignResp.StatusCode);

        var pollsAfterAssign = await ownerClient.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        foreach (var p in pollsAfterAssign.EnumerateArray())
        {
            Assert.Equal(groupId, p.GetProperty("pollGroupId").GetGuid());
            Assert.Equal("DJ Ruben", p.GetProperty("participantName").GetString());
        }

        // Delete Poll Group -> polls are preserved and revert to pollGroupId = null
        var deleteResp = await ownerClient.DeleteAsync($"/api/poll-groups/{groupId}");
        Assert.Equal(HttpStatusCode.NoContent, deleteResp.StatusCode);

        var pollsAfterDelete = await ownerClient.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        Assert.Equal(2, pollsAfterDelete.GetArrayLength());
        foreach (var p in pollsAfterDelete.EnumerateArray())
        {
            Assert.Equal(JsonValueKind.Null, p.GetProperty("pollGroupId").ValueKind);
        }
    }

    [Fact]
    public async Task GoogleWebhook_EnqueuesOnlyPollsWhoseEffectiveSelectionIncludesChangedCalendar()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var userKey = $"wh-group-{token}";
        using var userClient = factory.CreateAuthenticatedClient(userKey);
        using var anonClient = factory.CreateClient();

        // Provision user
        Assert.Equal(HttpStatusCode.OK, (await userClient.GetAsync("/api/auth/me")).StatusCode);

        var channelId = $"ch-grp-{token}";
        var channelToken = $"tok-grp-{token}";
        var disabledCalGoogleId = $"personal-{token}@group.calendar.google.com";

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var user = await db.Users.SingleAsync(u => u.Email == $"{userKey}@meet-mesh.local");
            var now = SystemClock.Instance.GetCurrentInstant();

            var conn = new UserConnection
            {
                UserId = user.Id,
                GoogleEmail = user.Email,
                EncryptedRefreshToken = "encrypted-test-refresh",
                ConnectedAt = now,
                UpdatedAt = now,
                MonitoredCalendars =
                [
                    new MonitoredCalendar
                    {
                        GoogleCalendarId = disabledCalGoogleId,
                        Summary = "Personal Only",
                        IsPrimary = false,
                        IsEnabled = false, // Disabled globally!
                        WebhookChannelId = channelId,
                        WebhookResourceId = "res-1",
                        WebhookChannelToken = channelToken,
                        WebhookExpiresAt = now + Duration.FromDays(5),
                    },
                ],
            };
            db.UserConnections.Add(conn);
            await db.SaveChangesAsync();
        }

        // Create a group that specifically selects the globally-disabled Google calendar
        var groupResp = await userClient.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "Personal Group",
                useCustomWorkingHours = false,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                useCustomCalendarSelection = true,
                calendarRules = new[]
                {
                    new
                    {
                        sourceKind = "Google",
                        calendarKey = disabledCalGoogleId,
                        isIncluded = true,
                        inheritGlobalFilter = true,
                    },
                },
            }
        );
        Assert.Equal(HttpStatusCode.Created, groupResp.StatusCode);
        var groupId = (await groupResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Add 1 ungrouped poll (does NOT use disabledCalGoogleId) and 1 grouped poll (DOES use disabledCalGoogleId)
        Assert.Equal(
            HttpStatusCode.Created,
            (
                await userClient.PostAsJsonAsync(
                    "/api/polls",
                    new { pollUrl = $"https://lettucemeet.com/l/wh-ungrouped-{token}" }
                )
            ).StatusCode
        );

        Assert.Equal(
            HttpStatusCode.Created,
            (
                await userClient.PostAsJsonAsync(
                    "/api/polls",
                    new
                    {
                        pollUrl = $"https://lettucemeet.com/l/wh-grouped-{token}",
                        pollGroupId = groupId,
                    }
                )
            ).StatusCode
        );

        // Send Google webhook for disabledCalGoogleId -> should enqueue ONLY the 1 grouped poll
        using var req = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google");
        req.Headers.Add("X-Goog-Channel-ID", channelId);
        req.Headers.Add("X-Goog-Channel-Token", channelToken);
        req.Headers.Add("X-Goog-Resource-ID", "res-1");
        req.Headers.Add("X-Goog-Resource-State", "exists");

        var resp = await anonClient.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        Assert.Equal(1, body.GetProperty("enqueued").GetInt32());
    }

    [Fact]
    public async Task SecurityMiddleware_EnforcesSecurityHeaders_Csrf_AndApi404()
    {
        var alice = factory.CreateAuthenticatedClient("alice");

        // Security headers & unknown /api route -> 404 (not SPA HTML)
        var missingApiResp = await alice.GetAsync("/api/does-not-exist");
        Assert.Equal(HttpStatusCode.NotFound, missingApiResp.StatusCode);
        Assert.Equal(
            "nosniff",
            missingApiResp.Headers.GetValues("X-Content-Type-Options").Single()
        );
        Assert.Equal("DENY", missingApiResp.Headers.GetValues("X-Frame-Options").Single());
        Assert.True(missingApiResp.Headers.Contains("Content-Security-Policy"));

        // CSRF: Sec-Fetch-Site: cross-site on mutation -> 403
        using var crossSiteReq = new HttpRequestMessage(HttpMethod.Post, "/api/polls")
        {
            Content = JsonContent.Create(new { pollUrl = "https://lettucemeet.com/l/csrf1" }),
        };
        crossSiteReq.Headers.Add("Sec-Fetch-Site", "cross-site");
        var crossSiteResp = await alice.SendAsync(crossSiteReq);
        Assert.Equal(HttpStatusCode.Forbidden, crossSiteResp.StatusCode);

        // CSRF: untrusted Origin on mutation -> 403
        using var badOriginReq = new HttpRequestMessage(HttpMethod.Post, "/api/polls")
        {
            Content = JsonContent.Create(new { pollUrl = "https://lettucemeet.com/l/csrf2" }),
        };
        badOriginReq.Headers.Add("Origin", "https://evil.example");
        var badOriginResp = await alice.SendAsync(badOriginReq);
        Assert.Equal(HttpStatusCode.Forbidden, badOriginResp.StatusCode);

        // CSRF: cookie-authenticated mutation missing X-Requested-With -> 403
        using var cookieNoXrwReq = new HttpRequestMessage(HttpMethod.Post, "/api/polls")
        {
            Content = JsonContent.Create(new { pollUrl = "https://lettucemeet.com/l/csrf3" }),
        };
        cookieNoXrwReq.Headers.Add("Cookie", "meet-mesh.session=fake-cookie-value");
        var cookieNoXrwResp = await alice.SendAsync(cookieNoXrwReq);
        Assert.Equal(HttpStatusCode.Forbidden, cookieNoXrwResp.StatusCode);
    }

    [Fact]
    public async Task StrictSsrfMode_RejectsPrivateCalendarFeedsAndFailureWebhooks()
    {
        using var strictFactory = factory.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("MeetMesh:AllowPrivateCalendarFeeds", "false");
            builder.UseSetting("MeetMesh:AllowPrivateFailureWebhooks", "false");
        });

        var client = strictFactory.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
        );
        client.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, "alice");

        var privateFeedResp = await client.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Metadata Feed", feedUrl = "https://169.254.169.254/latest/meta-data/" }
        );
        Assert.Equal(HttpStatusCode.BadRequest, privateFeedResp.StatusCode);

        var httpFeedResp = await client.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Loopback Feed", feedUrl = "http://127.0.0.1:8080/feed.ics" }
        );
        Assert.Equal(HttpStatusCode.BadRequest, httpFeedResp.StatusCode);

        var settings = await client.GetFromJsonAsync<JsonElement>("/api/settings", JsonOpts);
        var badHookResp = await client.PutAsJsonAsync(
            "/api/settings",
            new
            {
                timeZoneId = settings.GetProperty("timeZoneId").GetString(),
                bufferBeforeMinutes = 15,
                bufferAfterMinutes = 15,
                failureWebhookUrl = "https://127.0.0.1/webhook",
                weeklyWindows = settings.GetProperty("weeklyWindows"),
            }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badHookResp.StatusCode);
    }

    [Fact]
    public async Task Endpoints_ValidateSettings_PatchPollOverridesAndTokens_AndRejectMissingOAuthNonce()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var client = factory.CreateAuthenticatedClient($"val-{token}");

        // Invalid settings (bad timezone, buffer > 180) -> 400
        var settings = await client.GetFromJsonAsync<JsonElement>("/api/settings", JsonOpts);
        var badTzResp = await client.PutAsJsonAsync(
            "/api/settings",
            new
            {
                timeZoneId = "Invalid/Timezone_Nope",
                bufferBeforeMinutes = 15,
                bufferAfterMinutes = 15,
                weeklyWindows = settings.GetProperty("weeklyWindows"),
            }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badTzResp.StatusCode);

        var badBufResp = await client.PutAsJsonAsync(
            "/api/settings",
            new
            {
                timeZoneId = "UTC",
                bufferBeforeMinutes = 240,
                bufferAfterMinutes = 15,
                weeklyWindows = settings.GetProperty("weeklyWindows"),
            }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badBufResp.StatusCode);

        // Create group + poll with explicit override, then move to group with keepPollOverrides=true
        var groupResp = await client.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = $"Group-{token}",
                useCustomWorkingHours = false,
                defaultRespectWorkingHours = false,
                defaultMarkBufferOverlapAsMaybe = false,
                participantNameOverride = "Group Name",
                useCustomCalendarSelection = false,
                calendarRules = Array.Empty<object>(),
            }
        );
        Assert.Equal(HttpStatusCode.Created, groupResp.StatusCode);
        var groupId = (await groupResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        var pollResp = await client.PostAsJsonAsync(
            "/api/polls",
            new
            {
                pollUrl = $"https://timeful.app/e/ov-{token}",
                participantName = "Custom Poll Name",
                respectWorkingHours = true,
                providerToken = "session=secret-1",
            }
        );
        Assert.Equal(HttpStatusCode.Created, pollResp.StatusCode);
        var createdPoll = await pollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        var pollId = createdPoll.GetProperty("id").GetGuid();
        Assert.True(createdPoll.GetProperty("hasProviderToken").GetBoolean());

        // Move to group with keepPollOverrides: true -> keeps Custom Poll Name & clears token via empty providerToken
        var patchResp = await client.PatchAsJsonAsync(
            $"/api/polls/{pollId}",
            new
            {
                pollGroupId = groupId,
                keepPollOverrides = true,
                providerToken = "",
            }
        );
        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);
        var patchedPoll = await patchResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        Assert.Equal(groupId, patchedPoll.GetProperty("pollGroupId").GetGuid());
        Assert.Equal("Custom Poll Name", patchedPoll.GetProperty("participantName").GetString());
        Assert.True(patchedPoll.GetProperty("hasParticipantNameOverride").GetBoolean());
        Assert.False(patchedPoll.GetProperty("hasProviderToken").GetBoolean());

        // Google OAuth callback without matching nonce cookie -> 302 redirect to /app?calendarError=...
        var badCallbackResp = await client.GetAsync(
            "/api/calendars/callback?code=fake-code&state=fake-state"
        );
        Assert.Equal(HttpStatusCode.Found, badCallbackResp.StatusCode);
        Assert.StartsWith(
            "/app?calendarError=",
            badCallbackResp.Headers.Location?.ToString(),
            StringComparison.Ordinal
        );
    }

    [Fact]
    public async Task GoogleWebhook_RejectsMismatchedResourceId_ExpiredChannel_AndPreservesActionRequiredStatus()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var userClient = factory.CreateAuthenticatedClient($"whsec-{token}");
        var anonClient = factory.CreateClient();

        var me = await userClient.GetFromJsonAsync<JsonElement>("/api/auth/me", JsonOpts);
        var userId = me.GetProperty("user").GetProperty("id").GetGuid();

        var activeChannelId = $"ch-ok-{token}";
        var activeChannelToken = $"tok-ok-{token}";
        var expiredChannelId = $"ch-exp-{token}";
        var expiredChannelToken = $"tok-exp-{token}";

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var clock = scope.ServiceProvider.GetRequiredService<IClock>();
            var now = clock.GetCurrentInstant();

            db.UserConnections.Add(
                new UserConnection
                {
                    UserId = userId,
                    GoogleEmail = $"whsec-{token}@gmail.com",
                    EncryptedRefreshToken = "dummy-encrypted",
                    ConnectedAt = now,
                    UpdatedAt = now,
                    MonitoredCalendars =
                    [
                        new MonitoredCalendar
                        {
                            GoogleCalendarId = $"primary-{token}@gmail.com",
                            Summary = "Primary",
                            IsPrimary = true,
                            IsEnabled = true,
                            WebhookChannelId = activeChannelId,
                            WebhookResourceId = "res-expected",
                            WebhookChannelToken = activeChannelToken,
                            WebhookExpiresAt = now + Duration.FromDays(5),
                        },
                        new MonitoredCalendar
                        {
                            GoogleCalendarId = $"expired-{token}@gmail.com",
                            Summary = "Expired",
                            IsPrimary = false,
                            IsEnabled = true,
                            WebhookChannelId = expiredChannelId,
                            WebhookResourceId = "res-exp",
                            WebhookChannelToken = expiredChannelToken,
                            WebhookExpiresAt = now - Duration.FromHours(1),
                        },
                    ],
                }
            );

            db.SyncedPolls.Add(
                new SyncedPoll
                {
                    UserId = userId,
                    Provider = PollProvider.Timeful,
                    PollUrl = $"https://timeful.app/e/ar-{token}",
                    ExternalPollId = $"ar-{token}",
                    SyncStatus = PollSyncStatus.ActionRequired,
                    LastErrorCode = PollSyncErrorCode.AuthRequired,
                    LastErrorMessage = "Session expired",
                    IsEnabled = true,
                    CreatedAt = now,
                    UpdatedAt = now,
                }
            );
            await db.SaveChangesAsync();
        }

        // Mismatched X-Goog-Resource-ID -> 401
        using (var badResReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google"))
        {
            badResReq.Headers.Add("X-Goog-Channel-ID", activeChannelId);
            badResReq.Headers.Add("X-Goog-Channel-Token", activeChannelToken);
            badResReq.Headers.Add("X-Goog-Resource-ID", "res-WRONG");
            badResReq.Headers.Add("X-Goog-Resource-State", "exists");
            Assert.Equal(
                HttpStatusCode.Unauthorized,
                (await anonClient.SendAsync(badResReq)).StatusCode
            );
        }

        // Expired channel -> 401
        using (var expReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google"))
        {
            expReq.Headers.Add("X-Goog-Channel-ID", expiredChannelId);
            expReq.Headers.Add("X-Goog-Channel-Token", expiredChannelToken);
            expReq.Headers.Add("X-Goog-Resource-ID", "res-exp");
            expReq.Headers.Add("X-Goog-Resource-State", "exists");
            Assert.Equal(
                HttpStatusCode.Unauthorized,
                (await anonClient.SendAsync(expReq)).StatusCode
            );
        }

        // Valid webhook must NOT reset ActionRequired poll to Pending
        using (var okReq = new HttpRequestMessage(HttpMethod.Post, "/api/webhooks/google"))
        {
            okReq.Headers.Add("X-Goog-Channel-ID", activeChannelId);
            okReq.Headers.Add("X-Goog-Channel-Token", activeChannelToken);
            okReq.Headers.Add("X-Goog-Resource-ID", "res-expected");
            okReq.Headers.Add("X-Goog-Resource-State", "exists");
            var okResp = await anonClient.SendAsync(okReq);
            Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
            var okBody = await okResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
            Assert.Equal(0, okBody.GetProperty("enqueued").GetInt32());
        }

        var polls = await userClient.GetFromJsonAsync<JsonElement>("/api/polls", JsonOpts);
        Assert.Equal("ActionRequired", polls[0].GetProperty("syncStatus").GetString());
    }

    [Fact]
    public async Task CalendarScheduleEndpoint_ReturnsSyncedEventsAndGroupAwarePollOverlays()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        using var userClient = factory.CreateAuthenticatedClient($"sched-{token}");
        using var otherClient = factory.CreateAuthenticatedClient($"sched-other-{token}");

        const string icsContent = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//MeetMesh Test//EN
            BEGIN:VEVENT
            UID:sched-ev-1
            DTSTART:20261221T100000Z
            DTEND:20261221T110000Z
            SUMMARY:Client Review
            END:VEVENT
            BEGIN:VEVENT
            UID:sched-ev-2
            DTSTART:20261221T120000Z
            DTEND:20261221T130000Z
            SUMMARY:Optional Lunch
            END:VEVENT
            END:VCALENDAR
            """;

        await using var icsServer = new LocalIcsFeedServer(icsContent);

        var subResp = await userClient.PostAsJsonAsync(
            "/api/calendars/subscriptions",
            new { name = "Work ICS", feedUrl = icsServer.FeedUrl }
        );
        Assert.Equal(HttpStatusCode.Created, subResp.StatusCode);
        var subId = (await subResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Create a poll group that excludes "Optional" events on Work ICS and uses custom evening hours
        var groupResp = await userClient.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "Evening Lens",
                description = (string?)null,
                useCustomWorkingHours = true,
                weeklyWindows = new[]
                {
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "18:00",
                        endTime = "22:00",
                    },
                },
                bufferBeforeMinutes = 10,
                bufferAfterMinutes = 10,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = false,
                participantNameOverride = (string?)null,
                participantEmailOverride = (string?)null,
                useCustomCalendarSelection = true,
                calendarRules = new[]
                {
                    new
                    {
                        sourceKind = "Subscribed",
                        calendarKey = subId.ToString("D"),
                        isIncluded = true,
                        inheritGlobalFilter = false,
                        includeEventRegex = (string?)null,
                        excludeEventRegex = "^Optional",
                        eventFilterFields = "SummaryOnly",
                        ignoreAllDayEvents = false,
                    },
                },
            }
        );
        Assert.Equal(HttpStatusCode.Created, groupResp.StatusCode);
        var groupId = (await groupResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        // Seed a synced poll with persisted evaluated slots inside the group
        var createPollResp = await userClient.PostAsJsonAsync(
            "/api/polls",
            new { pollUrl = $"https://lettucemeet.com/l/sched-{token}", pollGroupId = groupId }
        );
        Assert.Equal(HttpStatusCode.Created, createPollResp.StatusCode);
        var pollId = (await createPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts))
            .GetProperty("id")
            .GetGuid();

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var poll = await db.SyncedPolls.FirstAsync(p => p.Id == pollId);
            poll.Title = "Team Dinner";
            poll.SyncStatus = PollSyncStatus.Synced;
            poll.LastEvaluatedSlots =
            [
                new SyncedPollSlot(
                    Instant.FromUtc(2026, 12, 21, 18, 0),
                    Instant.FromUtc(2026, 12, 21, 20, 0),
                    IsAllDay: false,
                    SlotEvaluationStatus.Available,
                    PollSlotVote.Available
                ),
            ];
            await db.SaveChangesAsync();
        }

        // Validation: window > 62 days -> 400
        var tooWide = await userClient.GetAsync(
            "/api/calendars/schedule?start=2026-01-01T00:00:00Z&end=2026-06-01T00:00:00Z"
        );
        Assert.Equal(HttpStatusCode.BadRequest, tooWide.StatusCode);

        // Multi-user isolation: another user requesting this groupId -> 404
        var crossUser = await otherClient.GetAsync(
            $"/api/calendars/schedule?start=2026-12-20T00:00:00Z&end=2026-12-27T00:00:00Z&pollGroupId={groupId}"
        );
        Assert.Equal(HttpStatusCode.NotFound, crossUser.StatusCode);

        // Fetch schedule under Evening Lens group
        var scheduleResp = await userClient.GetAsync(
            $"/api/calendars/schedule?start=2026-12-20T00:00:00Z&end=2026-12-27T00:00:00Z&pollGroupId={groupId}"
        );
        Assert.Equal(HttpStatusCode.OK, scheduleResp.StatusCode);
        var schedule = await scheduleResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);

        Assert.Equal("Evening Lens", schedule.GetProperty("activePollGroupName").GetString());
        Assert.Equal(10, schedule.GetProperty("bufferBeforeMinutes").GetInt32());

        var events = schedule.GetProperty("events").EnumerateArray().ToList();
        var clientReview = Assert.Single(events, e =>
            e.GetProperty("title").GetString() == "Client Review"
        );
        Assert.True(clientReview.GetProperty("countsAsBusy").GetBoolean());
        Assert.Equal("None", clientReview.GetProperty("exclusionReason").GetString());

        var optLunch = Assert.Single(events, e =>
            e.GetProperty("title").GetString() == "Optional Lunch"
        );
        Assert.False(optLunch.GetProperty("countsAsBusy").GetBoolean());
        Assert.Equal("FilteredOutByRule", optLunch.GetProperty("exclusionReason").GetString());

        var polls = schedule.GetProperty("polls").EnumerateArray().ToList();
        var overlay = Assert.Single(polls, p => p.GetProperty("pollId").GetGuid() == pollId);
        Assert.True(overlay.GetProperty("hasSlotData").GetBoolean());
        Assert.Equal("2026-12-21T18:00:00Z", overlay.GetProperty("earliestSlotStart").GetString());
        Assert.Equal("2026-12-21T20:00:00Z", overlay.GetProperty("latestSlotEnd").GetString());
        var slot = Assert.Single(overlay.GetProperty("slots").EnumerateArray());
        Assert.Equal("Available", slot.GetProperty("submittedVote").GetString());

        // Schedule window outside the poll's dates still exposes earliestSlotStart / latestSlotEnd for jumping
        var outsideResp = await userClient.GetAsync(
            $"/api/calendars/schedule?start=2026-12-01T00:00:00Z&end=2026-12-08T00:00:00Z&pollGroupId={groupId}"
        );
        Assert.Equal(HttpStatusCode.OK, outsideResp.StatusCode);
        var outsideSchedule = await outsideResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        var outsideOverlay = Assert.Single(
            outsideSchedule.GetProperty("polls").EnumerateArray(),
            p => p.GetProperty("pollId").GetGuid() == pollId
        );
        Assert.Empty(outsideOverlay.GetProperty("slots").EnumerateArray());
        Assert.Equal(
            "2026-12-21T18:00:00Z",
            outsideOverlay.GetProperty("earliestSlotStart").GetString()
        );
        Assert.Equal(
            "2026-12-21T20:00:00Z",
            outsideOverlay.GetProperty("latestSlotEnd").GetString()
        );

        // /api/polls exposes earliestCandidateStartAt for jumping to the poll's range start
        var pollList = await userClient.GetFromJsonAsync<JsonElement>("/api/polls", JsonOpts);
        var pollDto = Assert.Single(pollList.EnumerateArray(), p =>
            p.GetProperty("id").GetGuid() == pollId
        );
        Assert.Equal(
            "2026-12-21T18:00:00Z",
            pollDto.GetProperty("earliestCandidateStartAt").GetString()
        );
    }

    [Fact]
    public async Task GoogleCalendarConnect_UsesIncomingHost_WhenPublicBaseUrlIsEmpty_AndRespectsExplicitOverride()
    {
        var devConfig = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.Development.json", optional: false)
            .Build();
        Assert.True(string.IsNullOrWhiteSpace(devConfig["MeetMesh:PublicBaseUrl"]));

        try
        {
            using var devFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Development");
                builder.UseSetting("MeetMesh:PublicBaseUrl", "");
                builder.UseSetting("Google:ClientId", "test-google-client-id");
                builder.UseSetting("Google:ClientSecret", "test-google-client-secret");
            });

            using var devClient = devFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );
            devClient.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, "alice");

            // Vite dev server proxies /api with changeOrigin: false, preserving Host: localhost:5173
            using (var viteReq = new HttpRequestMessage(HttpMethod.Get, "/api/calendars/connect"))
            {
                viteReq.Headers.Host = "localhost:5173";
                var viteResp = await devClient.SendAsync(viteReq);

                Assert.Equal(HttpStatusCode.Found, viteResp.StatusCode);
                var location = Assert.IsType<Uri>(viteResp.Headers.Location);
                Assert.Equal("accounts.google.com", location.Host);
                var query = QueryHelpers.ParseQuery(location.Query);
                Assert.Equal(
                    "http://localhost:5173/api/calendars/callback",
                    query["redirect_uri"].ToString()
                );
            }

            // Direct API access on localhost:5000 resolves to http://localhost:5000/api/calendars/callback
            using (var directReq = new HttpRequestMessage(HttpMethod.Get, "/api/calendars/connect"))
            {
                directReq.Headers.Host = "localhost:5000";
                var directResp = await devClient.SendAsync(directReq);

                Assert.Equal(HttpStatusCode.Found, directResp.StatusCode);
                var location = Assert.IsType<Uri>(directResp.Headers.Location);
                var query = QueryHelpers.ParseQuery(location.Query);
                Assert.Equal(
                    "http://localhost:5000/api/calendars/callback",
                    query["redirect_uri"].ToString()
                );
            }

            // Explicit MeetMesh:PublicBaseUrl still takes precedence over incoming Host
            using var overrideFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Development");
                builder.UseSetting("MeetMesh:PublicBaseUrl", "http://localhost:8080");
                builder.UseSetting("Google:ClientId", "test-google-client-id");
                builder.UseSetting("Google:ClientSecret", "test-google-client-secret");
            });

            using var overrideClient = overrideFactory.CreateClient(
                new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
            );
            overrideClient.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, "alice");

            using var overrideReq = new HttpRequestMessage(
                HttpMethod.Get,
                "/api/calendars/connect"
            );
            overrideReq.Headers.Host = "localhost:5173";
            var overrideResp = await overrideClient.SendAsync(overrideReq);

            Assert.Equal(HttpStatusCode.Found, overrideResp.StatusCode);
            var overrideLocation = Assert.IsType<Uri>(overrideResp.Headers.Location);
            var overrideQuery = QueryHelpers.ParseQuery(overrideLocation.Query);
            Assert.Equal(
                "http://localhost:8080/api/calendars/callback",
                overrideQuery["redirect_uri"].ToString()
            );
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public async Task ReorderPollGroupsAndPolls_PersistsOrderAndHandlesCrossGroupMovesAndOverrides()
    {
        var userKey = $"reorder-user-{Guid.NewGuid():N}";
        var otherKey = $"reorder-other-{Guid.NewGuid():N}";
        using var client = factory.CreateAuthenticatedClient(userKey);
        using var otherClient = factory.CreateAuthenticatedClient(otherKey);

        async Task<Guid> CreateGroupAsync(HttpClient c, string name)
        {
            var resp = await c.PostAsJsonAsync(
                "/api/poll-groups",
                new
                {
                    name,
                    useCustomWorkingHours = false,
                    defaultRespectWorkingHours = true,
                    defaultMarkBufferOverlapAsMaybe = false,
                    useCustomCalendarSelection = false,
                    calendarRules = Array.Empty<object>(),
                }
            );
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            var json = await resp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
            return json.GetProperty("id").GetGuid();
        }

        async Task<Guid> CreatePollAsync(
            HttpClient c,
            string slug,
            Guid? groupId,
            string? customName = null
        )
        {
            var resp = await c.PostAsJsonAsync(
                "/api/polls",
                new
                {
                    pollUrl = $"https://lettucemeet.com/l/{slug}",
                    pollGroupId = groupId,
                    participantName = customName,
                }
            );
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            var json = await resp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
            return json.GetProperty("id").GetGuid();
        }

        // Create 3 groups; initial order follows creation (0, 1, 2)
        var groupAlpha = await CreateGroupAsync(client, "Alpha");
        var groupBeta = await CreateGroupAsync(client, "Beta");
        var groupGamma = await CreateGroupAsync(client, "Gamma");
        var otherUserGroup = await CreateGroupAsync(otherClient, "Other User Group");

        // Reorder groups: Gamma, Alpha, Beta
        var reorderGroupsResp = await client.PutAsJsonAsync(
            "/api/poll-groups/reorder",
            new { groupIds = new[] { groupGamma, groupAlpha, groupBeta } }
        );
        Assert.Equal(HttpStatusCode.NoContent, reorderGroupsResp.StatusCode);

        var groupsAfterReorder = await client.GetFromJsonAsync<JsonElement>(
            "/api/poll-groups",
            JsonOpts
        );
        Assert.Equal(3, groupsAfterReorder.GetArrayLength());
        Assert.Equal(groupGamma, groupsAfterReorder[0].GetProperty("id").GetGuid());
        Assert.Equal(0, groupsAfterReorder[0].GetProperty("sortOrder").GetInt32());
        Assert.Equal(groupAlpha, groupsAfterReorder[1].GetProperty("id").GetGuid());
        Assert.Equal(1, groupsAfterReorder[1].GetProperty("sortOrder").GetInt32());
        Assert.Equal(groupBeta, groupsAfterReorder[2].GetProperty("id").GetGuid());
        Assert.Equal(2, groupsAfterReorder[2].GetProperty("sortOrder").GetInt32());

        // Foreign or duplicate group IDs must be rejected
        var foreignGroupResp = await client.PutAsJsonAsync(
            "/api/poll-groups/reorder",
            new { groupIds = new[] { groupGamma, otherUserGroup } }
        );
        Assert.Equal(HttpStatusCode.BadRequest, foreignGroupResp.StatusCode);

        var dupGroupResp = await client.PutAsJsonAsync(
            "/api/poll-groups/reorder",
            new { groupIds = new[] { groupGamma, groupGamma } }
        );
        Assert.Equal(HttpStatusCode.BadRequest, dupGroupResp.StatusCode);

        // Create polls in Alpha, Beta (including one Archived poll), and Ungrouped
        var pollA1 = await CreatePollAsync(
            client,
            $"a1-{Guid.NewGuid():N}"[..16],
            groupAlpha,
            customName: "Custom A1"
        );
        var pollA2 = await CreatePollAsync(
            client,
            $"a2-{Guid.NewGuid():N}"[..16],
            groupAlpha,
            customName: "Custom A2"
        );
        var pollB1 = await CreatePollAsync(client, $"b1-{Guid.NewGuid():N}"[..16], groupBeta);
        var pollBArchived = await CreatePollAsync(
            client,
            $"ba-{Guid.NewGuid():N}"[..16],
            groupBeta
        );

        // Mark polls as Synced / Archived directly in DB so we can verify which polls get queued for re-sync
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
            var dbPolls = await db
                .SyncedPolls.Where(p =>
                    p.Id == pollA1 || p.Id == pollA2 || p.Id == pollB1 || p.Id == pollBArchived
                )
                .ToListAsync();
            foreach (var p in dbPolls)
            {
                p.SyncStatus =
                    p.Id == pollBArchived ? PollSyncStatus.Archived : PollSyncStatus.Synced;
            }
            await db.SaveChangesAsync();
        }

        // 1. Reorder within Alpha (same group): should NOT re-sync any poll
        var sameGroupReorderResp = await client.PutAsJsonAsync(
            "/api/polls/reorder",
            new
            {
                targetPollGroupId = groupAlpha,
                orderedPollIds = new[] { pollA1, pollA2 },
                keepPollOverrides = false,
            }
        );
        Assert.Equal(HttpStatusCode.OK, sameGroupReorderResp.StatusCode);
        var sameGroupResult = await sameGroupReorderResp.Content.ReadFromJsonAsync<JsonElement>(
            JsonOpts
        );
        Assert.Equal(2, sameGroupResult.GetProperty("updatedPolls").GetInt32());
        Assert.Equal(0, sameGroupResult.GetProperty("resyncedPolls").GetInt32());

        var pollsAfterIntraReorder = await client.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        var alphaIds = pollsAfterIntraReorder
            .EnumerateArray()
            .Where(p =>
                p.GetProperty("pollGroupId").ValueKind == JsonValueKind.String
                && p.GetProperty("pollGroupId").GetGuid() == groupAlpha
            )
            .Select(p => p.GetProperty("id").GetGuid())
            .ToList();
        Assert.Equal(new[] { pollA1, pollA2 }, alphaIds);

        // 2. Move pollA1 from Alpha -> Beta at index 0 with keepPollOverrides = false
        //    pollBArchived is NOT included in orderedPollIds (simulating Active filter) and must stay in Beta after orderedPollIds
        var moveClearOverridesResp = await client.PutAsJsonAsync(
            "/api/polls/reorder",
            new
            {
                targetPollGroupId = groupBeta,
                orderedPollIds = new[] { pollA1, pollB1 },
                keepPollOverrides = false,
            }
        );
        Assert.Equal(HttpStatusCode.OK, moveClearOverridesResp.StatusCode);
        var moveClearResult = await moveClearOverridesResp.Content.ReadFromJsonAsync<JsonElement>(
            JsonOpts
        );
        Assert.Equal(2, moveClearResult.GetProperty("updatedPolls").GetInt32());
        Assert.Equal(1, moveClearResult.GetProperty("resyncedPolls").GetInt32());

        var pollsAfterMove1 = await client.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        var betaPolls = pollsAfterMove1
            .EnumerateArray()
            .Where(p =>
                p.GetProperty("pollGroupId").ValueKind == JsonValueKind.String
                && p.GetProperty("pollGroupId").GetGuid() == groupBeta
            )
            .ToList();
        Assert.Equal(
            new[] { pollA1, pollB1, pollBArchived },
            betaPolls.Select(p => p.GetProperty("id").GetGuid()).ToArray()
        );
        Assert.False(betaPolls[0].GetProperty("hasParticipantNameOverride").GetBoolean());
        Assert.Equal("Pending", betaPolls[0].GetProperty("syncStatus").GetString());
        Assert.Equal("Synced", betaPolls[1].GetProperty("syncStatus").GetString());
        Assert.Equal("Archived", betaPolls[2].GetProperty("syncStatus").GetString());

        // 3. Move pollA2 from Alpha -> Beta with keepPollOverrides = true
        var moveKeepOverridesResp = await client.PutAsJsonAsync(
            "/api/polls/reorder",
            new
            {
                targetPollGroupId = groupBeta,
                orderedPollIds = new[] { pollA1, pollA2, pollB1 },
                keepPollOverrides = true,
            }
        );
        Assert.Equal(HttpStatusCode.OK, moveKeepOverridesResp.StatusCode);
        var moveKeepResult = await moveKeepOverridesResp.Content.ReadFromJsonAsync<JsonElement>(
            JsonOpts
        );
        Assert.Equal(1, moveKeepResult.GetProperty("resyncedPolls").GetInt32());

        var pollsAfterMove2 = await client.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        var movedA2 = pollsAfterMove2
            .EnumerateArray()
            .First(p => p.GetProperty("id").GetGuid() == pollA2);
        Assert.Equal(groupBeta, movedA2.GetProperty("pollGroupId").GetGuid());
        Assert.True(movedA2.GetProperty("hasParticipantNameOverride").GetBoolean());
        Assert.Equal("Custom A2", movedA2.GetProperty("participantName").GetString());

        // 4. Move pollA2 from Beta -> Ungrouped (targetPollGroupId = null)
        var moveToUngroupedResp = await client.PutAsJsonAsync(
            "/api/polls/reorder",
            new
            {
                targetPollGroupId = (Guid?)null,
                orderedPollIds = new[] { pollA2 },
                keepPollOverrides = false,
            }
        );
        Assert.Equal(HttpStatusCode.OK, moveToUngroupedResp.StatusCode);

        var pollsAfterUngroup = await client.GetFromJsonAsync<JsonElement>(
            "/api/polls?includeArchived=true",
            JsonOpts
        );
        var ungroupedA2 = pollsAfterUngroup
            .EnumerateArray()
            .First(p => p.GetProperty("id").GetGuid() == pollA2);
        Assert.Equal(JsonValueKind.Null, ungroupedA2.GetProperty("pollGroupId").ValueKind);

        // Moving to a foreign group must return 404
        var foreignTargetResp = await client.PutAsJsonAsync(
            "/api/polls/reorder",
            new { targetPollGroupId = otherUserGroup, orderedPollIds = new[] { pollA2 } }
        );
        Assert.Equal(HttpStatusCode.NotFound, foreignTargetResp.StatusCode);
    }

    [Fact]
    public async Task ThreeStateWorkingHours_And_PerPollBufferOverrides_PersistAndInheritCorrectly()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        using var client = factory.CreateAuthenticatedClient($"buffers-{token}");

        // 1. Save 3-state working hours (Available + Maybe) via PUT /api/settings
        var saveSettingsResp = await client.PutAsJsonAsync(
            "/api/settings",
            new
            {
                timeZoneId = "UTC",
                bufferBeforeMinutes = 10,
                bufferAfterMinutes = 15,
                weeklyWindows = new[]
                {
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "08:00",
                        endTime = "09:00",
                        availability = "Maybe",
                    },
                    new
                    {
                        dayOfWeek = "Monday",
                        enabled = true,
                        startTime = "09:00",
                        endTime = "17:00",
                        availability = "Available",
                    },
                },
                failureWebhookUrl = (string?)null,
            }
        );
        Assert.Equal(HttpStatusCode.OK, saveSettingsResp.StatusCode);

        var fetchedSettings = await client.GetFromJsonAsync<JsonElement>("/api/settings", JsonOpts);
        var windows = fetchedSettings.GetProperty("weeklyWindows").EnumerateArray().ToList();
        Assert.Equal(2, windows.Count);
        Assert.Equal("Maybe", windows[0].GetProperty("availability").GetString());
        Assert.Equal("Available", windows[1].GetProperty("availability").GetString());

        // 2. Create a Poll Group with custom empty working hours ([]) and custom buffers (20/25)
        var createGroupResp = await client.PostAsJsonAsync(
            "/api/poll-groups",
            new
            {
                name = "Travel Meetings",
                useCustomWorkingHours = true,
                weeklyWindows = Array.Empty<object>(),
                bufferBeforeMinutes = 20,
                bufferAfterMinutes = 25,
                defaultRespectWorkingHours = true,
                defaultMarkBufferOverlapAsMaybe = true,
                useCustomCalendarSelection = false,
                calendarRules = Array.Empty<object>(),
            }
        );
        Assert.Equal(HttpStatusCode.Created, createGroupResp.StatusCode);
        var groupJson = await createGroupResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        var groupId = groupJson.GetProperty("id").GetGuid();
        Assert.Equal(0, groupJson.GetProperty("weeklyWindows").GetArrayLength());

        // 3. Create a poll with per-poll buffer override (35 before, inherit after from global 15)
        var createPollResp = await client.PostAsJsonAsync(
            "/api/polls",
            new { pollUrl = $"https://timeful.app/e/buf{token}", bufferBeforeMinutes = 35 }
        );
        Assert.Equal(HttpStatusCode.Created, createPollResp.StatusCode);
        var createdPoll = await createPollResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        var pollId = createdPoll.GetProperty("id").GetGuid();
        Assert.Equal(35, createdPoll.GetProperty("bufferBeforeMinutes").GetInt32());
        Assert.True(createdPoll.GetProperty("hasBufferBeforeOverride").GetBoolean());
        Assert.Equal(15, createdPoll.GetProperty("bufferAfterMinutes").GetInt32());
        Assert.False(createdPoll.GetProperty("hasBufferAfterOverride").GetBoolean());

        // 4. Reject invalid buffer value on PATCH
        var badPatchResp = await client.PatchAsJsonAsync(
            $"/api/polls/{pollId}",
            new { bufferBeforeMinutes = 999 }
        );
        Assert.Equal(HttpStatusCode.BadRequest, badPatchResp.StatusCode);

        // 5. Move poll to group keeping overrides -> before stays 35 (override), after inherits 25 from group
        var moveKeepResp = await client.PatchAsJsonAsync(
            $"/api/polls/{pollId}",
            new { pollGroupId = groupId, keepPollOverrides = true }
        );
        Assert.Equal(HttpStatusCode.OK, moveKeepResp.StatusCode);
        var movedKeep = await moveKeepResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        Assert.Equal(35, movedKeep.GetProperty("bufferBeforeMinutes").GetInt32());
        Assert.True(movedKeep.GetProperty("hasBufferBeforeOverride").GetBoolean());
        Assert.Equal(25, movedKeep.GetProperty("bufferAfterMinutes").GetInt32());
        Assert.False(movedKeep.GetProperty("hasBufferAfterOverride").GetBoolean());

        // 6. Clear before override -> inherits 20 from group
        var clearResp = await client.PatchAsJsonAsync(
            $"/api/polls/{pollId}",
            new { clearBufferBeforeOverride = true }
        );
        Assert.Equal(HttpStatusCode.OK, clearResp.StatusCode);
        var cleared = await clearResp.Content.ReadFromJsonAsync<JsonElement>(JsonOpts);
        Assert.Equal(20, cleared.GetProperty("bufferBeforeMinutes").GetInt32());
        Assert.False(cleared.GetProperty("hasBufferBeforeOverride").GetBoolean());
    }

    private sealed class LocalIcsFeedServer : IAsyncDisposable
    {
        private readonly HttpListener _listener = new();
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _loopTask;

        public string FeedUrl { get; }

        public LocalIcsFeedServer(string icsContent)
        {
            var port = GetFreePort();
            var prefix = $"http://127.0.0.1:{port}/";
            FeedUrl = $"{prefix}calendar.ics";
            _listener.Prefixes.Add(prefix);
            _listener.Start();

            var bytes = Encoding.UTF8.GetBytes(icsContent);
            _loopTask = Task.Run(async () =>
            {
                while (!_cts.IsCancellationRequested)
                {
                    try
                    {
                        var ctx = await _listener.GetContextAsync().WaitAsync(_cts.Token);
                        ctx.Response.StatusCode = 200;
                        ctx.Response.ContentType = "text/calendar; charset=utf-8";
                        ctx.Response.ContentLength64 = bytes.Length;
                        await ctx.Response.OutputStream.WriteAsync(bytes, _cts.Token);
                        ctx.Response.Close();
                    }
                    catch
                    {
                        break;
                    }
                }
            });
        }

        private static int GetFreePort()
        {
            using var socket = new TcpListener(IPAddress.Loopback, 0);
            socket.Start();
            return ((IPEndPoint)socket.LocalEndpoint).Port;
        }

        public async ValueTask DisposeAsync()
        {
            await _cts.CancelAsync();
            _listener.Stop();
            _listener.Close();
            try
            {
                await _loopTask;
            }
            catch { }
            _cts.Dispose();
        }
    }
}
