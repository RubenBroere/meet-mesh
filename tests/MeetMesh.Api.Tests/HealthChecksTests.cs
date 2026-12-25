using Hangfire;
using Hangfire.Storage;
using Hangfire.Storage.Monitoring;
using MeetMesh.Api.Health;
using MeetMesh.SyncWorker.Connectors;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Playwright;
using Xunit;

namespace MeetMesh.Api.Tests;

public sealed class HealthChecksTests
{
    [Fact]
    public async Task HangfireHealthCheck_ReturnsHealthy_WhenActiveServerPresent()
    {
        var time = new MutableTimeProvider(
            new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero)
        );
        var startup = new HealthStartupTimestamp(time);
        time.Advance(TimeSpan.FromMinutes(5));

        var storage = new StubJobStorage(serverCount: 1);
        var config = CreateConfig(enableHangfireServer: true);
        var check = new HangfireHealthCheck(storage, config, time, startup);

        var result = await check.CheckHealthAsync(new HealthCheckContext());

        Assert.Equal(HealthStatus.Healthy, result.Status);
        Assert.Contains("1 active worker server", result.Description);
    }

    [Fact]
    public async Task HangfireHealthCheck_ReturnsHealthyDuringStartupGracePeriod_ThenDegradedWhenNoServers()
    {
        var time = new MutableTimeProvider(
            new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero)
        );
        var startup = new HealthStartupTimestamp(time);

        var storage = new StubJobStorage(serverCount: 0);
        var config = CreateConfig(enableHangfireServer: true);
        var check = new HangfireHealthCheck(storage, config, time, startup);

        time.Advance(TimeSpan.FromSeconds(10));
        var startingResult = await check.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Healthy, startingResult.Status);
        Assert.Contains("worker starting", startingResult.Description);

        time.Advance(TimeSpan.FromSeconds(25));
        var degradedResult = await check.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Degraded, degradedResult.Status);
        Assert.Contains("no active worker servers", degradedResult.Description);
    }

    [Fact]
    public async Task HangfireHealthCheck_ReturnsHealthy_WhenWorkerDisabled()
    {
        var time = new MutableTimeProvider(
            new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero)
        );
        var startup = new HealthStartupTimestamp(time);
        time.Advance(TimeSpan.FromMinutes(5));

        var storage = new StubJobStorage(serverCount: 0);
        var config = CreateConfig(enableHangfireServer: false);
        var check = new HangfireHealthCheck(storage, config, time, startup);

        var result = await check.CheckHealthAsync(new HealthCheckContext());

        Assert.Equal(HealthStatus.Healthy, result.Status);
        Assert.Contains("worker disabled", result.Description);
    }

    [Fact]
    public async Task HangfireHealthCheck_ReturnsUnhealthy_WhenStorageThrows()
    {
        var time = new MutableTimeProvider(
            new DateTimeOffset(2026, 12, 19, 12, 0, 0, TimeSpan.Zero)
        );
        var startup = new HealthStartupTimestamp(time);

        var storage = new StubJobStorage(throwOnAccess: true);
        var config = CreateConfig(enableHangfireServer: true);
        var check = new HangfireHealthCheck(storage, config, time, startup);

        var result = await check.CheckHealthAsync(new HealthCheckContext());

        Assert.Equal(HealthStatus.Unhealthy, result.Status);
        Assert.Equal("Hangfire storage unreachable", result.Description);
    }

    [Fact]
    public async Task PlaywrightHealthCheck_ReturnsExpectedStatusesForPoolStates()
    {
        var enabledConfig = CreateConfig(enableHangfireServer: true);
        var disabledConfig = CreateConfig(enableHangfireServer: false);

        var disposedCheck = new PlaywrightHealthCheck(
            new StubPlaywrightBrowserPool(
                new PlaywrightPoolHealthSnapshot(
                    IsDisposed: true,
                    IsBrowserConnected: false,
                    ActiveContexts: 0,
                    MaxConcurrentContexts: 2,
                    IsChromiumInstalled: true
                )
            ),
            enabledConfig
        );
        Assert.Equal(
            HealthStatus.Unhealthy,
            (await disposedCheck.CheckHealthAsync(new HealthCheckContext())).Status
        );

        var connectedCheck = new PlaywrightHealthCheck(
            new StubPlaywrightBrowserPool(
                new PlaywrightPoolHealthSnapshot(
                    IsDisposed: false,
                    IsBrowserConnected: true,
                    ActiveContexts: 1,
                    MaxConcurrentContexts: 2,
                    IsChromiumInstalled: true
                )
            ),
            enabledConfig
        );
        var connectedResult = await connectedCheck.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Healthy, connectedResult.Status);
        Assert.Contains("1/2 active", connectedResult.Description);

        var standbyCheck = new PlaywrightHealthCheck(
            new StubPlaywrightBrowserPool(
                new PlaywrightPoolHealthSnapshot(
                    IsDisposed: false,
                    IsBrowserConnected: false,
                    ActiveContexts: 0,
                    MaxConcurrentContexts: 2,
                    IsChromiumInstalled: false
                )
            ),
            disabledConfig
        );
        var standbyResult = await standbyCheck.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Healthy, standbyResult.Status);
        Assert.Contains("worker disabled", standbyResult.Description);

        var readyCheck = new PlaywrightHealthCheck(
            new StubPlaywrightBrowserPool(
                new PlaywrightPoolHealthSnapshot(
                    IsDisposed: false,
                    IsBrowserConnected: false,
                    ActiveContexts: 0,
                    MaxConcurrentContexts: 2,
                    IsChromiumInstalled: true
                )
            ),
            enabledConfig
        );
        var readyResult = await readyCheck.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Healthy, readyResult.Status);
        Assert.Contains("lazy-loaded", readyResult.Description);

        var missingBinaryCheck = new PlaywrightHealthCheck(
            new StubPlaywrightBrowserPool(
                new PlaywrightPoolHealthSnapshot(
                    IsDisposed: false,
                    IsBrowserConnected: false,
                    ActiveContexts: 0,
                    MaxConcurrentContexts: 2,
                    IsChromiumInstalled: false
                )
            ),
            enabledConfig
        );
        var missingResult = await missingBinaryCheck.CheckHealthAsync(new HealthCheckContext());
        Assert.Equal(HealthStatus.Degraded, missingResult.Status);
        Assert.Contains("Chromium executable not found", missingResult.Description);
    }

    private static IConfiguration CreateConfig(bool enableHangfireServer) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["MeetMesh:EnableHangfireServer"] = enableHangfireServer.ToString(),
                }
            )
            .Build();

    private sealed class MutableTimeProvider(DateTimeOffset initialUtcNow) : TimeProvider
    {
        private DateTimeOffset _utcNow = initialUtcNow;

        public override DateTimeOffset GetUtcNow() => _utcNow;

        public void Advance(TimeSpan delta) => _utcNow = _utcNow.Add(delta);
    }

    private sealed class StubPlaywrightBrowserPool(PlaywrightPoolHealthSnapshot snapshot)
        : IPlaywrightBrowserPool
    {
        public PlaywrightPoolHealthSnapshot GetHealthSnapshot() => snapshot;

        public Task<TResult> ExecuteInIsolatedContextAsync<TResult>(
            Func<IBrowserContext, Task<TResult>> action,
            CancellationToken ct = default
        ) => throw new NotSupportedException();

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class StubJobStorage(int serverCount = 1, bool throwOnAccess = false)
        : JobStorage
    {
        public override IMonitoringApi GetMonitoringApi()
        {
            if (throwOnAccess)
            {
                throw new InvalidOperationException("Simulated storage outage");
            }

            return new StubMonitoringApi(serverCount);
        }

        public override IStorageConnection GetConnection() => throw new NotSupportedException();
    }

    private sealed class StubMonitoringApi(int serverCount) : IMonitoringApi
    {
        public StatisticsDto GetStatistics() => new();

        public IList<ServerDto> Servers() =>
            Enumerable
                .Range(0, serverCount)
                .Select(i => new ServerDto { Name = $"worker-{i}" })
                .ToList();

        public IList<QueueWithTopEnqueuedJobsDto> Queues() => throw new NotSupportedException();

        public JobList<EnqueuedJobDto> EnqueuedJobs(string queue, int from, int perPage) =>
            throw new NotSupportedException();

        public JobList<FetchedJobDto> FetchedJobs(string queue, int from, int perPage) =>
            throw new NotSupportedException();

        public JobList<ProcessingJobDto> ProcessingJobs(int from, int count) =>
            throw new NotSupportedException();

        public JobList<ScheduledJobDto> ScheduledJobs(int from, int count) =>
            throw new NotSupportedException();

        public JobList<SucceededJobDto> SucceededJobs(int from, int count) =>
            throw new NotSupportedException();

        public JobList<FailedJobDto> FailedJobs(int from, int count) =>
            throw new NotSupportedException();

        public JobList<DeletedJobDto> DeletedJobs(int from, int count) =>
            throw new NotSupportedException();

        public long ScheduledCount() => throw new NotSupportedException();

        public long EnqueuedCount(string queue) => throw new NotSupportedException();

        public long FetchedCount(string queue) => throw new NotSupportedException();

        public long FailedCount() => throw new NotSupportedException();

        public long ProcessingCount() => throw new NotSupportedException();

        public long SucceededListCount() => throw new NotSupportedException();

        public long DeletedListCount() => throw new NotSupportedException();

        public IDictionary<DateTime, long> SucceededByDatesCount() =>
            throw new NotSupportedException();

        public IDictionary<DateTime, long> FailedByDatesCount() =>
            throw new NotSupportedException();

        public IDictionary<DateTime, long> HourlySucceededJobs() =>
            throw new NotSupportedException();

        public IDictionary<DateTime, long> HourlyFailedJobs() => throw new NotSupportedException();

        public JobDetailsDto JobDetails(string jobId) => throw new NotSupportedException();
    }
}
