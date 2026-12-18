using MeetMesh.Core.Availability;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using NodaTime;

namespace MeetMesh.Core;

public static class ServiceCollectionExtensions
{
    public const string GoogleApiHttpClientName = "MeetMesh.GoogleApi";

    public static IServiceCollection AddMeetMeshCore(
        this IServiceCollection services,
        IConfiguration configuration,
        bool persistDataProtectionKeysToDb = true)
    {
        services.Configure<MeetMeshOptions>(configuration.GetSection(MeetMeshOptions.SectionName));
        services.Configure<KeycloakOptions>(configuration.GetSection(KeycloakOptions.SectionName));
        services.Configure<GoogleOAuthOptions>(configuration.GetSection(GoogleOAuthOptions.SectionName));

        var connectionString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
        }

        services.AddDbContext<MeetMeshDbContext>(options =>
            options.UseNpgsql(connectionString, npgsql =>
            {
                npgsql.UseNodaTime();
                npgsql.MigrationsAssembly(typeof(MeetMeshDbContext).Assembly.FullName);
            }));

        var dpBuilder = services.AddDataProtection()
            .SetApplicationName("meet-mesh");

        if (persistDataProtectionKeysToDb)
        {
            dpBuilder.PersistKeysToDbContext<MeetMeshDbContext>();

            var masterKey = configuration.GetSection(MeetMeshOptions.SectionName)
                .GetValue<string>(nameof(MeetMeshOptions.DataProtectionMasterKey));
            if (!string.IsNullOrWhiteSpace(masterKey))
            {
                dpBuilder.ProtectKeysWithMeetMeshMasterKey(masterKey);
            }
        }
        else
        {
            dpBuilder.UseEphemeralDataProtectionProvider();
        }

        services.AddSingleton<IClock>(SystemClock.Instance);
        services.AddSingleton<IAvailabilityEngine, AvailabilityEngine>();
        services.AddSingleton<ITokenProtector, DataProtectionTokenProtector>();

        services.AddHttpClient(GoogleApiHttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(30);
        });

        services.AddScoped<ICalendarProvider, GoogleCalendarProvider>();

        services.AddHttpClient<ISubscribedCalendarService, SubscribedCalendarService>(client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.MaxResponseContentBufferSize = 5 * 1024 * 1024;
        }).ConfigurePrimaryHttpMessageHandler(sp =>
        {
            var opts = sp.GetRequiredService<IOptions<MeetMeshOptions>>().Value;
            return OutboundHttpClientHandlerFactory.Create(opts.AllowPrivateCalendarFeeds);
        });

        services.AddScoped<IBusyIntervalService, BusyIntervalService>();
        services.AddSingleton<ISubscribedFeedCache, SubscribedFeedCache>();
        services.AddSingleton<ICalendarScheduleCache, CalendarScheduleCache>();
        services.AddScoped<ICalendarScheduleService, CalendarScheduleService>();

        return services;
    }
}
