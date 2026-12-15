using System.Net;
using System.Text.Json;
using Hangfire.Logging;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace MeetMesh.Api.Tests;

[Collection(ApiIntegrationCollection.Name)]
public sealed class OpenApiDevOnlyTests(MeetMeshWebApplicationFactory factory)
{
    [Fact]
    public async Task OpenApiAndScalar_AreDisabled_OutsideDevelopment()
    {
        // MeetMeshWebApplicationFactory boots in the "Testing" environment (non-Development)
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false
        });

        var openApiResponse = await client.GetAsync("/openapi/v1.json");
        var openApiBody = await openApiResponse.Content.ReadAsStringAsync();
        Assert.NotEqual("application/json", openApiResponse.Content.Headers.ContentType?.MediaType);
        Assert.DoesNotContain("\"openapi\"", openApiBody, StringComparison.OrdinalIgnoreCase);

        var scalarResponse = await client.GetAsync("/api-docs/");
        var scalarBody = await scalarResponse.Content.ReadAsStringAsync();
        Assert.DoesNotContain("scalar", scalarBody, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task OpenApiAndScalar_AreDisabled_InProduction()
    {
        try
        {
            using var prodFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Production");
                builder.UseSetting("MeetMesh:PublicBaseUrl", "https://meet-mesh.example.com");
                builder.UseSetting("Keycloak:Authority", "https://auth.example.com/realms/meet-mesh");
                builder.UseSetting("Keycloak:ClientSecret", "prod-test-secret-not-default-value-123456");
                builder.UseSetting("Keycloak:RequireHttpsMetadata", "false");
            });

            using var client = prodFactory.CreateClient(new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false
            });

            var openApiResponse = await client.GetAsync("/openapi/v1.json");
            var openApiBody = await openApiResponse.Content.ReadAsStringAsync();
            Assert.NotEqual("application/json", openApiResponse.Content.Headers.ContentType?.MediaType);
            Assert.DoesNotContain("\"openapi\"", openApiBody, StringComparison.OrdinalIgnoreCase);

            var scalarResponse = await client.GetAsync("/api-docs/");
            var scalarBody = await scalarResponse.Content.ReadAsStringAsync();
            Assert.DoesNotContain("scalar", scalarBody, StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            // Prevent Hangfire's static LogProvider from holding a disposed LoggerFactory from prodFactory
            LogProvider.SetCurrentLogProvider(null);
        }
    }

    [Fact]
    public async Task OpenApiAndScalar_AreEnabled_InDevelopment_WithCleanNodaTimeAndNumericSchemas()
    {
        try
        {
            using var devFactory = factory.WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Development");
            });

            using var client = devFactory.CreateClient(new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = true
            });

            var openApiResponse = await client.GetAsync("/openapi/v1.json");
            Assert.Equal(HttpStatusCode.OK, openApiResponse.StatusCode);

            using var doc = JsonDocument.Parse(await openApiResponse.Content.ReadAsStringAsync());
            var root = doc.RootElement;

            Assert.True(root.TryGetProperty("openapi", out _));
            var paths = root.GetProperty("paths");
            Assert.True(paths.TryGetProperty("/api/auth/me", out _));
            Assert.True(paths.TryGetProperty("/api/calendars", out _));
            Assert.True(paths.TryGetProperty("/api/poll-groups", out _));
            Assert.True(paths.TryGetProperty("/api/polls", out _));
            Assert.True(paths.TryGetProperty("/api/settings", out _));
            Assert.False(paths.TryGetProperty("/api/{slug}", out _));

            var schemas = root.GetProperty("components").GetProperty("schemas");

            var instantSchema = schemas.GetProperty("Instant");
            Assert.Equal("string", instantSchema.GetProperty("type").GetString());
            Assert.Equal("date-time", instantSchema.GetProperty("format").GetString());

            var isoDayEnum = schemas.GetProperty("IsoDayOfWeek").GetProperty("enum")
                .EnumerateArray()
                .Select(e => e.GetString())
                .ToList();
            Assert.Equal(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], isoDayEnum);

            var consecutiveFailuresType = schemas
                .GetProperty("SyncedPollDto")
                .GetProperty("properties")
                .GetProperty("consecutiveFailures")
                .GetProperty("type");
            Assert.Equal(JsonValueKind.String, consecutiveFailuresType.ValueKind);
            Assert.Equal("integer", consecutiveFailuresType.GetString());

            var scalarResponse = await client.GetAsync("/api-docs");
            Assert.Equal(HttpStatusCode.OK, scalarResponse.StatusCode);
            var scalarHtml = await scalarResponse.Content.ReadAsStringAsync();
            Assert.Contains("scalar", scalarHtml, StringComparison.OrdinalIgnoreCase);
            Assert.True(scalarResponse.Headers.TryGetValues("Content-Security-Policy", out var cspValues));
            Assert.Contains("unsafe-inline", string.Join(" ", cspValues), StringComparison.Ordinal);
        }
        finally
        {
            LogProvider.SetCurrentLogProvider(null);
        }
    }
}
