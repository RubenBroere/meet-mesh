using Hangfire;
using Hangfire.PostgreSql;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using MeetMesh.SyncWorker.Connectors;
using MeetMesh.SyncWorker.Jobs;
using MeetMesh.SyncWorker.Notifications;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace MeetMesh.SyncWorker;

public static class ServiceCollectionExtensions
{
    private const long MaxConnectorResponseBytes = 2 * 1024 * 1024; // 2 MB

    public static IServiceCollection AddMeetMeshSyncWorker(
        this IServiceCollection services,
        IConfiguration configuration,
        bool enableHangfireServer = true
    )
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
        }

        services.AddHangfire(config =>
            config
                .SetDataCompatibilityLevel(CompatibilityLevel.Version_180)
                .UseSimpleAssemblyNameTypeSerializer()
                .UseRecommendedSerializerSettings()
                .UsePostgreSqlStorage(
                    opts => opts.UseNpgsqlConnection(connectionString),
                    new PostgreSqlStorageOptions
                    {
                        SchemaName = "hangfire",
                        PrepareSchemaIfNecessary = true,
                    }
                )
        );

        if (enableHangfireServer)
        {
            services.AddHangfireServer(options =>
            {
                options.WorkerCount = Math.Clamp(Environment.ProcessorCount, 2, 4);
                options.Queues = ["default"];
            });
        }

        services.AddSingleton<ProviderRateLimiterRegistry>();
        services.AddSingleton<IPollSyncLockProvider, HangfirePollSyncLockProvider>();
        services.AddSingleton<IPlaywrightBrowserPool, PlaywrightBrowserPool>();

        services
            .AddHttpClient<IFailureWebhookNotifier, FailureWebhookNotifier>(client =>
            {
                client.Timeout = TimeSpan.FromSeconds(10);
                client.MaxResponseContentBufferSize = 64 * 1024; // 64 KB cap (never buffer large untrusted bodies)
            })
            .ConfigurePrimaryHttpMessageHandler(sp =>
            {
                var opts = sp.GetRequiredService<IOptions<MeetMeshOptions>>().Value;
                return OutboundHttpClientHandlerFactory.Create(opts.AllowPrivateFailureWebhooks);
            });

        services.AddHttpClient<LettuceMeetConnector>(client =>
        {
            client.Timeout = TimeSpan.FromSeconds(20);
            client.MaxResponseContentBufferSize = MaxConnectorResponseBytes;
        });
        services.AddScoped<IPollConnector>(sp => sp.GetRequiredService<LettuceMeetConnector>());

        services
            .AddHttpClient<TimefulConnector>(client =>
            {
                client.Timeout = TimeSpan.FromSeconds(20);
                client.MaxResponseContentBufferSize = MaxConnectorResponseBytes;
            })
            .ConfigurePrimaryHttpMessageHandler(() =>
                new SocketsHttpHandler { UseCookies = false }
            );
        services.AddScoped<IPollConnector>(sp => sp.GetRequiredService<TimefulConnector>());

        services.AddScoped<IPollConnector, DatumprikkerConnector>();

        services.AddScoped<IPollSyncJob, PollSyncJob>();
        services.AddScoped<WebhookRenewalJob>();
        services.AddScoped<PeriodicPollSyncJob>();
        services.AddScoped<SyncMaintenanceJob>();

        return services;
    }

    public static void RegisterMeetMeshRecurringJobs(
        this IServiceProvider services,
        IConfiguration configuration
    )
    {
        var recurringJobs = services.GetRequiredService<IRecurringJobManager>();
        var intervalMinutes = Math.Clamp(
            configuration.GetValue<int?>(
                $"{MeetMeshOptions.SectionName}:PeriodicSyncIntervalMinutes"
            ) ?? 30,
            5,
            360
        );

        recurringJobs.AddOrUpdate<WebhookRenewalJob>(
            WebhookRenewalJob.JobId,
            job => job.RenewExpiringWatchesAsync(CancellationToken.None),
            "0 */12 * * *"
        );

        recurringJobs.AddOrUpdate<PeriodicPollSyncJob>(
            PeriodicPollSyncJob.JobId,
            job => job.EnqueueActivePollsAsync(CancellationToken.None),
            BuildPeriodicSyncCron(intervalMinutes)
        );

        recurringJobs.AddOrUpdate<SyncMaintenanceJob>(
            SyncMaintenanceJob.JobId,
            job => job.RunMaintenanceAsync(CancellationToken.None),
            "*/15 * * * *"
        );
    }

    internal static string BuildPeriodicSyncCron(int intervalMinutes)
    {
        var clamped = Math.Clamp(intervalMinutes, 5, 360);
        if (clamped < 60)
        {
            return $"*/{clamped} * * * *";
        }

        var hours = Math.Clamp(clamped / 60, 1, 23);
        return $"0 */{hours} * * *";
    }
}
