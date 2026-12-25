using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Hangfire;
using MeetMesh.SyncWorker.Connectors;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace MeetMesh.Api.Health;

public sealed record AppBuildInfo(
    string Version,
    string Commit,
    string InformationalVersion,
    string BuildDate
)
{
    public static AppBuildInfo FromAssembly(Assembly? assembly)
    {
        var informationalVersion = assembly
            ?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()
            ?.InformationalVersion;

        if (string.IsNullOrWhiteSpace(informationalVersion))
        {
            informationalVersion = "0.0.0-dev";
        }

        var parts = informationalVersion.Split('+', 2);
        var version = string.IsNullOrWhiteSpace(parts[0]) ? "0.0.0-dev" : parts[0];
        var rawCommit = parts.Length > 1 ? parts[1].Trim() : string.Empty;
        var commit = rawCommit.Length > 0 ? rawCommit[..Math.Min(7, rawCommit.Length)] : "dev";

        var buildDate = assembly
            ?.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => string.Equals(a.Key, "BuildDate", StringComparison.Ordinal))
            ?.Value;

        return new AppBuildInfo(
            Version: version,
            Commit: commit,
            InformationalVersion: informationalVersion,
            BuildDate: string.IsNullOrWhiteSpace(buildDate) ? "unknown" : buildDate
        );
    }

    public string FormatDisplayLabel()
    {
        var (label, commit) = ResolveDisplayParts();
        return commit is not null ? $"MeetMesh {label} · {commit}" : $"MeetMesh {label}";
    }

    public string FormatDisplayTitle()
    {
        var (label, commit) = ResolveDisplayParts();
        return commit is not null ? $"MeetMesh {label} ({commit})" : $"MeetMesh {label}";
    }

    private (string Label, string? Commit) ResolveDisplayParts()
    {
        var trimmedVersion = Version?.Trim() ?? string.Empty;
        var isReleaseVersion =
            trimmedVersion.Length > 0
            && !string.Equals(trimmedVersion, "0.0.0-dev", StringComparison.Ordinal)
            && !string.Equals(trimmedVersion, "dev", StringComparison.OrdinalIgnoreCase);

        var label = isReleaseVersion
            ? (trimmedVersion.StartsWith('v') ? trimmedVersion : $"v{trimmedVersion}")
            : "dev";

        var trimmedCommit = Commit?.Trim() ?? string.Empty;
        string? commit =
            trimmedCommit.Length > 0
            && !string.Equals(trimmedCommit, "dev", StringComparison.OrdinalIgnoreCase)
                ? trimmedCommit[..Math.Min(7, trimmedCommit.Length)]
                : null;

        return (label, commit);
    }
}

public sealed class HealthStartupTimestamp(TimeProvider timeProvider)
{
    public DateTimeOffset StartedAt { get; } = timeProvider.GetUtcNow();
}

public sealed class HangfireHealthCheck(
    JobStorage jobStorage,
    IConfiguration configuration,
    TimeProvider timeProvider,
    HealthStartupTimestamp startupTimestamp
) : IHealthCheck
{
    internal static readonly TimeSpan StartupGracePeriod = TimeSpan.FromSeconds(30);

    public Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default
    )
    {
        try
        {
            var monitoring = jobStorage.GetMonitoringApi();
            _ = monitoring.GetStatistics();

            var workerEnabled = configuration.GetValue<bool?>("MeetMesh:EnableHangfireServer")
                ?? true;
            if (!workerEnabled)
            {
                return Task.FromResult(
                    HealthCheckResult.Healthy("Storage reachable (worker disabled)")
                );
            }

            var servers = monitoring.Servers();
            if (servers.Count > 0)
            {
                return Task.FromResult(
                    HealthCheckResult.Healthy(
                        $"Storage reachable ({servers.Count} active worker server(s))"
                    )
                );
            }

            if (timeProvider.GetUtcNow() - startupTimestamp.StartedAt < StartupGracePeriod)
            {
                return Task.FromResult(
                    HealthCheckResult.Healthy("Storage reachable (worker starting)")
                );
            }

            return Task.FromResult(
                HealthCheckResult.Degraded("Hangfire storage reachable, no active worker servers")
            );
        }
        catch (Exception)
        {
            return Task.FromResult(HealthCheckResult.Unhealthy("Hangfire storage unreachable"));
        }
    }
}

public sealed class PlaywrightHealthCheck(
    IPlaywrightBrowserPool browserPool,
    IConfiguration configuration
) : IHealthCheck
{
    public Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default
    )
    {
        var snapshot = browserPool.GetHealthSnapshot();

        if (snapshot.IsDisposed)
        {
            return Task.FromResult(HealthCheckResult.Unhealthy("Browser pool disposed"));
        }

        if (snapshot.IsBrowserConnected)
        {
            return Task.FromResult(
                HealthCheckResult.Healthy(
                    $"Chromium connected ({snapshot.ActiveContexts}/{snapshot.MaxConcurrentContexts} active)"
                )
            );
        }

        var workerEnabled = configuration.GetValue<bool?>("MeetMesh:EnableHangfireServer") ?? true;
        if (!workerEnabled)
        {
            return Task.FromResult(
                HealthCheckResult.Healthy("Browser pool standby (worker disabled)")
            );
        }

        if (snapshot.IsChromiumInstalled)
        {
            return Task.FromResult(
                HealthCheckResult.Healthy(
                    $"Chromium ready (lazy-loaded, {snapshot.ActiveContexts}/{snapshot.MaxConcurrentContexts} active)"
                )
            );
        }

        return Task.FromResult(
            HealthCheckResult.Degraded(
                "Chromium executable not found; browser-based poll connectors unavailable"
            )
        );
    }
}

public static class HealthResponseWriter
{
    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static Task WriteJsonResponseAsync(
        HttpContext httpContext,
        HealthReport report,
        AppBuildInfo buildInfo
    )
    {
        httpContext.Response.Headers.CacheControl = "no-store";
        httpContext.Response.ContentType = "application/json; charset=utf-8";

        var checks = new Dictionary<string, HealthCheckEntryDto>(
            report.Entries.Count,
            StringComparer.Ordinal
        );
        foreach (var (name, entry) in report.Entries)
        {
            // Never leak raw exception messages or internal details from third-party checks
            string? safeDescription =
                entry.Exception is not null ? "Dependency unavailable"
                : string.IsNullOrWhiteSpace(entry.Description) ? null
                : entry.Description;

            checks[name] = new HealthCheckEntryDto(
                Status: entry.Status.ToString(),
                DurationMs: Math.Round(entry.Duration.TotalMilliseconds, 1),
                Description: safeDescription
            );
        }

        var payload = new HealthResponseDto(
            Status: report.Status.ToString(),
            Version: buildInfo.Version,
            Commit: buildInfo.Commit,
            BuildDate: buildInfo.BuildDate,
            Timestamp: DateTimeOffset.UtcNow,
            TotalDurationMs: Math.Round(report.TotalDuration.TotalMilliseconds, 1),
            Checks: checks
        );

        return JsonSerializer.SerializeAsync(
            httpContext.Response.Body,
            payload,
            SerializerOptions,
            httpContext.RequestAborted
        );
    }

    private sealed record HealthResponseDto(
        string Status,
        string Version,
        string Commit,
        string BuildDate,
        DateTimeOffset Timestamp,
        double TotalDurationMs,
        IReadOnlyDictionary<string, HealthCheckEntryDto> Checks
    );

    private sealed record HealthCheckEntryDto(
        string Status,
        double DurationMs,
        string? Description
    );
}
