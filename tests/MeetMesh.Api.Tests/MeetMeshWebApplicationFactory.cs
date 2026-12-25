using System.Security.Claims;
using System.Text.Encodings.Web;
using MeetMesh.Api.Auth;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Security;
using MeetMesh.SyncWorker.Connectors;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;
using Testcontainers.PostgreSql;
using Xunit;

namespace MeetMesh.Api.Tests;

[CollectionDefinition(Name)]
public sealed class ApiIntegrationCollection : ICollectionFixture<MeetMeshWebApplicationFactory>
{
    public const string Name = "ApiIntegration";
}

public sealed class MeetMeshWebApplicationFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:17-alpine")
        .WithDatabase("meet_mesh_test")
        .WithUsername("meet_mesh")
        .WithPassword("meet_mesh")
        .Build();

    public string ConnectionString => _postgres.GetConnectionString();

    public async Task InitializeAsync()
    {
        await _postgres.StartAsync();
    }

    public new async Task DisposeAsync()
    {
        await base.DisposeAsync();
        await _postgres.DisposeAsync();
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        builder.UseSetting("ConnectionStrings:DefaultConnection", ConnectionString);
        builder.UseSetting("MeetMesh:EnableHangfireServer", "false");
        builder.UseSetting("MeetMesh:AllowPrivateFailureWebhooks", "true");
        builder.UseSetting("MeetMesh:AllowPrivateCalendarFeeds", "true");
        builder.UseSetting("MeetMesh:PublicBaseUrl", "http://localhost:8080");

        builder.ConfigureServices(services =>
        {
            const string selectorScheme = "TestOrCookie";
            services
                .AddAuthentication(options =>
                {
                    options.DefaultScheme = selectorScheme;
                    options.DefaultAuthenticateScheme = selectorScheme;
                    options.DefaultChallengeScheme = selectorScheme;
                    options.DefaultForbidScheme = selectorScheme;
                })
                .AddPolicyScheme(selectorScheme, "Select TestAuth or Cookie", options =>
                {
                    options.ForwardDefaultSelector = context =>
                        context.Request.Headers.ContainsKey(TestAuthHandler.UserHeader)
                            ? TestAuthHandler.SchemeName
                            : CookieAuthenticationDefaults.AuthenticationScheme;
                })
                .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(
                    TestAuthHandler.SchemeName,
                    _ => { }
                );

            services.RemoveAll<IPollConnector>();
            services.AddScoped<IPollConnector>(sp => new TestPollConnector(
                PollProvider.LettuceMeet,
                sp.GetRequiredService<IAvailabilityEngine>(),
                sp.GetRequiredService<IClock>()
            ));
            services.AddScoped<IPollConnector>(sp => new TestPollConnector(
                PollProvider.Datumprikker,
                sp.GetRequiredService<IAvailabilityEngine>(),
                sp.GetRequiredService<IClock>()
            ));
            services.AddScoped<IPollConnector>(sp => new TestPollConnector(
                PollProvider.Timeful,
                sp.GetRequiredService<IAvailabilityEngine>(),
                sp.GetRequiredService<IClock>()
            ));
        });
    }

    public HttpClient CreateAuthenticatedClient(string userKey)
    {
        var client = CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false }
        );
        client.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, userKey);
        return client;
    }

    public HttpClient CreateCookieClient()
    {
        var client = CreateClient(
            new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false,
                HandleCookies = true,
            }
        );
        client.DefaultRequestHeaders.Add("X-Requested-With", "XMLHttpRequest");
        return client;
    }

    public async Task<User> SeedUserAsync(
        string email,
        string password,
        string displayName,
        bool isAdmin = false,
        bool isActive = true
    )
    {
        using var scope = Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
        var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHashingService>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var now = clock.GetCurrentInstant();

        var user = new User
        {
            Email = email.Trim().ToLowerInvariant(),
            DisplayName = displayName,
            PasswordHash = hasher.HashPassword(password),
            IsAdmin = isAdmin,
            IsActive = isActive,
            SecurityStamp = hasher.GenerateSecurityStamp(),
            CreatedAt = now,
            Settings = LocalAuthExtensions.CreateDefaultSettings(now),
        };

        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user;
    }
}

public sealed class TestAuthHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    MeetMeshDbContext db,
    IPasswordHashingService hasher,
    IClock clock
) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "TestAuth";
    public const string UserHeader = "X-Test-User";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (
            !Request.Headers.TryGetValue(UserHeader, out var values)
            || string.IsNullOrWhiteSpace(values.FirstOrDefault())
        )
        {
            return AuthenticateResult.NoResult();
        }

        var userKey = values.First()!.Trim().ToLowerInvariant();
        var email = $"{userKey}@meet-mesh.local";
        var isAdmin = userKey == "alice";
        var displayName = userKey switch
        {
            "alice" => "Alice Admin",
            "bob" => "Bob Host",
            _ => userKey,
        };

        var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email);
        if (user is null)
        {
            var now = clock.GetCurrentInstant();
            user = new User
            {
                Email = email,
                DisplayName = displayName,
                PasswordHash = hasher.HashPassword($"test-password-{userKey}"),
                IsAdmin = isAdmin,
                IsActive = true,
                SecurityStamp = hasher.GenerateSecurityStamp(),
                CreatedAt = now,
                Settings = LocalAuthExtensions.CreateDefaultSettings(now),
            };
            db.Users.Add(user);
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                db.Entry(user).State = EntityState.Detached;
                user = await db.Users.FirstAsync(u => u.Email == email);
            }
        }

        var claims = new List<Claim>
        {
            new(LocalAuthExtensions.MeetMeshUserIdClaim, user.Id.ToString()),
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Email, user.Email),
            new(ClaimTypes.Name, user.DisplayName),
            new(LocalAuthExtensions.SecurityStampClaim, user.SecurityStamp),
        };

        if (user.IsAdmin)
        {
            claims.Add(new Claim(ClaimTypes.Role, LocalAuthExtensions.AdminRoleName));
        }

        var identity = new ClaimsIdentity(claims, SchemeName);
        var principal = new ClaimsPrincipal(identity);
        var ticket = new AuthenticationTicket(principal, SchemeName);
        return AuthenticateResult.Success(ticket);
    }
}

file sealed class TestPollConnector(
    PollProvider provider,
    IAvailabilityEngine availabilityEngine,
    IClock clock
) : IPollConnector
{
    public PollProvider Provider => provider;

    public async Task<PollSyncResult> SyncAsync(
        PollSyncContext context,
        CancellationToken ct = default
    )
    {
        var url = context.Poll.PollUrl;
        if (url.Contains("simulate-error", StringComparison.OrdinalIgnoreCase))
        {
            return PollSyncResult.Failure(
                Provider == PollProvider.Datumprikker
                    ? PollSyncErrorCode.SelectorMismatch
                    : PollSyncErrorCode.SchemaChanged,
                "Simulated failure for integration test.",
                transient: false
            );
        }

        var now = clock.GetCurrentInstant();
        if (url.Contains("simulate-expired", StringComparison.OrdinalIgnoreCase))
        {
            return PollSyncResult.Archived(
                title: $"{Provider} Poll ({context.Poll.ExternalPollId})",
                latestEnd: now - Duration.FromDays(1),
                reason: "All candidate dates are in the past."
            );
        }

        var tomorrow = now.InUtc().Date.PlusDays(1);
        var candidates = Enumerable
            .Range(9, 4)
            .Select(hour =>
            {
                var start = tomorrow.At(new LocalTime(hour, 0)).InUtc().ToInstant();
                return new Interval(start, start + Duration.FromHours(1));
            })
            .ToList();

        var window = new Interval(
            candidates.First().Start - Duration.FromHours(1),
            candidates.Last().End + Duration.FromHours(1)
        );
        var busyIntervals = await context.FetchBusyIntervalsAsync(window, ct);

        var evaluations = availabilityEngine.EvaluateCandidateSlots(
            candidates,
            busyIntervals,
            context.Settings,
            context.RespectWorkingHours
        );

        var supportsMaybe =
            Provider is PollProvider.Datumprikker or PollProvider.Timeful
            && context.MarkBufferOverlapAsMaybe;
        var available = evaluations.Count(e => e.Status == SlotEvaluationStatus.Available);
        var maybe = supportsMaybe
            ? evaluations.Count(e => e.Status == SlotEvaluationStatus.BufferConflict)
            : 0;

        var evaluatedSlots = PollSlotSnapshotBuilder.BuildMergedSlots(
            evaluations.Select(e => new SyncedPollSlot(
                e.Slot.Start,
                e.Slot.End,
                IsAllDay: false,
                e.Status,
                e.Status == SlotEvaluationStatus.Available ? PollSlotVote.Available
                    : e.Status == SlotEvaluationStatus.BufferConflict && supportsMaybe
                        ? PollSlotVote.Maybe
                    : PollSlotVote.Unavailable
            ))
        );

        return PollSyncResult.Success(
            evaluated: evaluations.Count,
            available: available,
            maybe: maybe,
            title: context.Poll.Title ?? $"{Provider} Poll ({context.Poll.ExternalPollId})",
            responseId: context.Poll.ExternalResponseId
                ?? $"test-resp-{context.Poll.ExternalPollId}",
            latestEnd: candidates.Last().End,
            evaluatedSlots: evaluatedSlots
        );
    }
}
