using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Hangfire;
using MeetMesh.Core.Options;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Options;

namespace MeetMesh.Api.Health;

public sealed record AppBuildInfo(
    string Version,
    string Commit,
    string InformationalVersion,
    string BuildDate)
{
    public static AppBuildInfo FromAssembly(Assembly? assembly)
    {
        var informationalVersion = assembly?
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
            .InformationalVersion;

        if (string.IsNullOrWhiteSpace(informationalVersion))
        {
            informationalVersion = "0.0.0-dev";
        }

        var parts = informationalVersion.Split('+', 2);
        var version = string.IsNullOrWhiteSpace(parts[0]) ? "0.0.0-dev" : parts[0];
        var rawCommit = parts.Length > 1 ? parts[1].Trim() : string.Empty;
        var commit = rawCommit.Length > 0
            ? rawCommit[..Math.Min(7, rawCommit.Length)]
            : "dev";

        var buildDate = assembly?
            .GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => string.Equals(a.Key, "BuildDate", StringComparison.Ordinal))?
            .Value;

        return new AppBuildInfo(
            Version: version,
            Commit: commit,
            InformationalVersion: informationalVersion,
            BuildDate: string.IsNullOrWhiteSpace(buildDate) ? "unknown" : buildDate);
    }
}

public sealed class HangfireHealthCheck(
    JobStorage jobStorage,
    IConfiguration configuration) : IHealthCheck
{
    public Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            var monitoring = jobStorage.GetMonitoringApi();
            _ = monitoring.GetStatistics();

            var workerEnabled = configuration.GetValue<bool?>("MeetMesh:EnableHangfireServer") ?? true;
            return Task.FromResult(workerEnabled
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Healthy("Storage reachable (worker disabled)"));
        }
        catch (Exception)
        {
            return Task.FromResult(HealthCheckResult.Unhealthy("Hangfire storage unreachable"));
        }
    }
}

public sealed class KeycloakHealthCheck(
    IHttpClientFactory httpClientFactory,
    IOptions<KeycloakOptions> keycloakOptions) : IHealthCheck
{
    public const string HttpClientName = "KeycloakHealthCheck";
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(3);

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        var options = keycloakOptions.Value;
        var discoveryUrl = !string.IsNullOrWhiteSpace(options.MetadataAddress)
            ? options.MetadataAddress.Trim()
            : !string.IsNullOrWhiteSpace(options.Authority)
                ? $"{options.Authority.Trim().TrimEnd('/')}/.well-known/openid-configuration"
                : string.Empty;

        if (string.IsNullOrWhiteSpace(discoveryUrl) || !Uri.TryCreate(discoveryUrl, UriKind.Absolute, out var uri))
        {
            return HealthCheckResult.Degraded("OIDC discovery URL is not configured");
        }

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(ProbeTimeout);

        try
        {
            var client = httpClientFactory.CreateClient(HttpClientName);
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cts.Token);

            return response.IsSuccessStatusCode
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Degraded($"OIDC discovery returned HTTP {(int)response.StatusCode}");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return HealthCheckResult.Degraded("OIDC discovery timed out");
        }
        catch (Exception)
        {
            return HealthCheckResult.Degraded("OIDC discovery unreachable");
        }
    }
}

public static class HealthResponseWriter
{
    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static Task WriteJsonResponseAsync(
        HttpContext httpContext,
        HealthReport report,
        AppBuildInfo buildInfo)
    {
        httpContext.Response.Headers.CacheControl = "no-store";
        httpContext.Response.ContentType = "application/json; charset=utf-8";

        var checks = new Dictionary<string, HealthCheckEntryDto>(report.Entries.Count, StringComparer.Ordinal);
        foreach (var (name, entry) in report.Entries)
        {
            // Never leak raw exception messages or internal details from third-party checks
            string? safeDescription = entry.Exception is not null
                ? "Dependency unavailable"
                : string.IsNullOrWhiteSpace(entry.Description)
                    ? null
                    : entry.Description;

            checks[name] = new HealthCheckEntryDto(
                Status: entry.Status.ToString(),
                DurationMs: Math.Round(entry.Duration.TotalMilliseconds, 1),
                Description: safeDescription);
        }

        var payload = new HealthResponseDto(
            Status: report.Status.ToString(),
            Version: buildInfo.Version,
            Commit: buildInfo.Commit,
            BuildDate: buildInfo.BuildDate,
            Timestamp: DateTimeOffset.UtcNow,
            TotalDurationMs: Math.Round(report.TotalDuration.TotalMilliseconds, 1),
            Checks: checks);

        return JsonSerializer.SerializeAsync(
            httpContext.Response.Body,
            payload,
            SerializerOptions,
            httpContext.RequestAborted);
    }

    private sealed record HealthResponseDto(
        string Status,
        string Version,
        string Commit,
        string BuildDate,
        DateTimeOffset Timestamp,
        double TotalDurationMs,
        IReadOnlyDictionary<string, HealthCheckEntryDto> Checks);

    private sealed record HealthCheckEntryDto(
        string Status,
        double DurationMs,
        string? Description);
}
