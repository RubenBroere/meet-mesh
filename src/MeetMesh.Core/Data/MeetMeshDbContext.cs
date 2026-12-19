using System.Text.Json;
using System.Text.Json.Serialization;
using MeetMesh.Core.Entities;
using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;

namespace MeetMesh.Core.Data;

public sealed class MeetMeshDbContext(DbContextOptions<MeetMeshDbContext> options)
    : DbContext(options), IDataProtectionKeyContext
{
    private static readonly JsonSerializerOptions JsonColumnOptions = CreateJsonColumnOptions();

    private static JsonSerializerOptions CreateJsonColumnOptions()
    {
        var opts = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            Converters = { new JsonStringEnumConverter() }
        };
        opts.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
        return opts;
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<UserConnection> UserConnections => Set<UserConnection>();
    public DbSet<MonitoredCalendar> MonitoredCalendars => Set<MonitoredCalendar>();
    public DbSet<UserSettings> UserSettings => Set<UserSettings>();
    public DbSet<BookingLink> BookingLinks => Set<BookingLink>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<PollGroup> PollGroups => Set<PollGroup>();
    public DbSet<SyncedPoll> SyncedPolls => Set<SyncedPoll>();
    public DbSet<PollSyncAttempt> PollSyncAttempts => Set<PollSyncAttempt>();
    public DbSet<SubscribedCalendar> SubscribedCalendars => Set<SubscribedCalendar>();
    public DbSet<UserActionToken> UserActionTokens => Set<UserActionToken>();
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.HasPostgresExtension("btree_gist");

        modelBuilder.Entity<User>(e =>
        {
            e.ToTable("users");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.Email).HasColumnName("email").HasMaxLength(320).IsRequired();
            e.Property(x => x.DisplayName).HasColumnName("display_name").HasMaxLength(200).IsRequired();
            e.Property(x => x.PasswordHash).HasColumnName("password_hash").HasMaxLength(512).IsRequired();
            e.Property(x => x.IsAdmin).HasColumnName("is_admin").HasDefaultValue(false);
            e.Property(x => x.IsActive).HasColumnName("is_active").HasDefaultValue(true);
            e.Property(x => x.SecurityStamp).HasColumnName("security_stamp").HasMaxLength(64).IsRequired();
            e.Property(x => x.FailedLoginCount).HasColumnName("failed_login_count").HasDefaultValue(0);
            e.Property(x => x.LockoutEnd).HasColumnName("lockout_end");
            e.Property(x => x.LastLoginAt).HasColumnName("last_login_at");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");

            e.HasIndex(x => x.Email).IsUnique();
        });

        modelBuilder.Entity<UserActionToken>(e =>
        {
            e.ToTable("user_action_tokens");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.TokenHash).HasColumnName("token_hash").HasMaxLength(64).IsRequired();
            e.Property(x => x.Purpose).HasColumnName("purpose").HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.Email).HasColumnName("email").HasMaxLength(320).IsRequired();
            e.Property(x => x.DisplayName).HasColumnName("display_name").HasMaxLength(200);
            e.Property(x => x.IsAdmin).HasColumnName("is_admin").HasDefaultValue(false);
            e.Property(x => x.TargetUserId).HasColumnName("target_user_id");
            e.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.ConsumedAt).HasColumnName("consumed_at");
            e.Property(x => x.RevokedAt).HasColumnName("revoked_at");

            e.HasIndex(x => x.TokenHash).IsUnique();
            e.HasIndex(x => new { x.Purpose, x.Email });
            e.HasIndex(x => x.TargetUserId);
            e.HasIndex(x => x.ExpiresAt);

            e.HasOne(x => x.TargetUser)
                .WithMany(u => u.ActionTokens)
                .HasForeignKey(x => x.TargetUserId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.CreatedByUser)
                .WithMany()
                .HasForeignKey(x => x.CreatedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<UserConnection>(e =>
        {
            e.ToTable("user_connections");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.GoogleEmail).HasColumnName("google_email").HasMaxLength(320).IsRequired();
            e.Property(x => x.EncryptedRefreshToken).HasColumnName("encrypted_refresh_token").IsRequired();
            e.Property(x => x.EncryptedAccessToken).HasColumnName("encrypted_access_token");
            e.Property(x => x.AccessTokenExpiresAt).HasColumnName("access_token_expires_at");
            e.Property(x => x.ConnectedAt).HasColumnName("connected_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.Property<uint>("xmin").IsRowVersion();

            e.HasIndex(x => x.UserId).IsUnique();
            e.HasOne(x => x.User)
                .WithOne(u => u.Connection)
                .HasForeignKey<UserConnection>(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MonitoredCalendar>(e =>
        {
            e.ToTable("monitored_calendars");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserConnectionId).HasColumnName("user_connection_id");
            e.Property(x => x.GoogleCalendarId).HasColumnName("google_calendar_id").HasMaxLength(320).IsRequired();
            e.Property(x => x.Summary).HasColumnName("summary").HasMaxLength(320).IsRequired();
            e.Property(x => x.IsPrimary).HasColumnName("is_primary");
            e.Property(x => x.IsEnabled).HasColumnName("is_enabled");
            e.Property(x => x.IncludeEventRegex).HasColumnName("include_event_regex").HasMaxLength(500);
            e.Property(x => x.ExcludeEventRegex).HasColumnName("exclude_event_regex").HasMaxLength(500);
            e.Property(x => x.EventFilterFields)
                .HasColumnName("event_filter_fields")
                .HasConversion<string>()
                .HasMaxLength(32)
                .HasDefaultValue(CalendarEventFilterFields.SummaryOnly);
            e.Property(x => x.IgnoreAllDayEvents).HasColumnName("ignore_all_day_events").HasDefaultValue(false);
            e.Property(x => x.WebhookChannelId).HasColumnName("webhook_channel_id").HasMaxLength(128);
            e.Property(x => x.WebhookResourceId).HasColumnName("webhook_resource_id").HasMaxLength(256);
            e.Property(x => x.WebhookChannelToken).HasColumnName("webhook_channel_token").HasMaxLength(256);
            e.Property(x => x.WebhookExpiresAt).HasColumnName("webhook_expires_at");

            e.HasIndex(x => new { x.UserConnectionId, x.GoogleCalendarId }).IsUnique();
            e.HasIndex(x => x.WebhookChannelId).IsUnique().HasFilter("webhook_channel_id IS NOT NULL");
            e.HasIndex(x => x.WebhookExpiresAt).HasFilter("webhook_expires_at IS NOT NULL");

            e.HasOne(x => x.UserConnection)
                .WithMany(c => c.MonitoredCalendars)
                .HasForeignKey(x => x.UserConnectionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        var windowsConverter = new ValueConverter<List<DailyWorkingWindow>, string>(
            v => JsonSerializer.Serialize(v, JsonColumnOptions),
            v => JsonSerializer.Deserialize<List<DailyWorkingWindow>>(v, JsonColumnOptions) ?? Entities.UserSettings.CreateDefaultWindows());

        var windowsComparer = new ValueComparer<List<DailyWorkingWindow>>(
            (a, b) => SequencesEqual(a, b),
            v => ComputeSequenceHash(v),
            v => v.Select(x => x.Clone()).ToList());

        modelBuilder.Entity<UserSettings>(e =>
        {
            e.ToTable("user_settings");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.TimeZoneId).HasColumnName("time_zone_id").HasMaxLength(100).IsRequired();
            e.Property(x => x.BufferBeforeMinutes).HasColumnName("buffer_before_minutes");
            e.Property(x => x.BufferAfterMinutes).HasColumnName("buffer_after_minutes");
            e.Property(x => x.WeeklyWindows)
                .HasColumnName("weekly_windows")
                .HasColumnType("jsonb")
                .HasConversion(windowsConverter, windowsComparer);
            e.Property(x => x.FailureWebhookUrl).HasColumnName("failure_webhook_url").HasMaxLength(2048);
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");

            e.HasIndex(x => x.UserId).IsUnique();
            e.HasOne(x => x.User)
                .WithOne(u => u.Settings)
                .HasForeignKey<UserSettings>(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BookingLink>(e =>
        {
            e.ToTable("booking_links");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.Slug).HasColumnName("slug").HasMaxLength(120).IsRequired();
            e.Property(x => x.Title).HasColumnName("title").HasMaxLength(200).IsRequired();
            e.Property(x => x.AllowedDurations).HasColumnName("allowed_durations").IsRequired();
            e.Property(x => x.BufferBeforeMinutes).HasColumnName("buffer_before_minutes");
            e.Property(x => x.BufferAfterMinutes).HasColumnName("buffer_after_minutes");
            e.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            e.Property(x => x.MaxUses).HasColumnName("max_uses");
            e.Property(x => x.CurrentUses).HasColumnName("current_uses");
            e.Property(x => x.IsActive).HasColumnName("is_active");
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property<uint>("xmin").IsRowVersion();

            e.HasIndex(x => x.Slug).IsUnique();
            e.HasIndex(x => x.UserId);
            e.HasOne(x => x.User)
                .WithMany(u => u.BookingLinks)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Booking>(e =>
        {
            e.ToTable("bookings");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.BookingLinkId).HasColumnName("booking_link_id");
            e.Property(x => x.GuestName).HasColumnName("guest_name").HasMaxLength(200).IsRequired();
            e.Property(x => x.GuestEmail).HasColumnName("guest_email").HasMaxLength(320).IsRequired();
            e.Property(x => x.DurationMinutes).HasColumnName("duration_minutes");
            e.Property(x => x.TimeSlot).HasColumnName("time_slot").HasColumnType("tstzrange");
            e.Property(x => x.Status).HasColumnName("status").HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.GoogleEventId).HasColumnName("google_event_id").HasMaxLength(256);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");

            e.HasIndex(x => x.UserId);
            e.HasOne(x => x.User)
                .WithMany(u => u.Bookings)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.BookingLink)
                .WithMany(l => l.Bookings)
                .HasForeignKey(x => x.BookingLinkId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        var nullableWindowsConverter = new ValueConverter<List<DailyWorkingWindow>?, string?>(
            v => v == null ? null : JsonSerializer.Serialize(v, JsonColumnOptions),
            v => string.IsNullOrEmpty(v) ? null : JsonSerializer.Deserialize<List<DailyWorkingWindow>>(v, JsonColumnOptions));

        var nullableWindowsComparer = new ValueComparer<List<DailyWorkingWindow>?>(
            (a, b) => SequencesEqual(a, b),
            v => ComputeSequenceHash(v),
            v => v == null ? null : v.Select(x => x.Clone()).ToList());

        var calendarRulesConverter = new ValueConverter<List<PollGroupCalendarRule>, string>(
            v => JsonSerializer.Serialize(v, JsonColumnOptions),
            v => JsonSerializer.Deserialize<List<PollGroupCalendarRule>>(v, JsonColumnOptions) ?? new());

        var calendarRulesComparer = new ValueComparer<List<PollGroupCalendarRule>>(
            (a, b) => SequencesEqual(a, b),
            v => ComputeSequenceHash(v),
            v => v.Select(x => x.Clone()).ToList());

        modelBuilder.Entity<PollGroup>(e =>
        {
            e.ToTable("poll_groups");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.Name).HasColumnName("name").HasMaxLength(120).IsRequired();
            e.Property(x => x.Description).HasColumnName("description").HasMaxLength(500);
            e.Property(x => x.UseCustomWorkingHours).HasColumnName("use_custom_working_hours");
            e.Property(x => x.WeeklyWindows)
                .HasColumnName("weekly_windows")
                .HasColumnType("jsonb")
                .HasConversion(nullableWindowsConverter, nullableWindowsComparer);
            e.Property(x => x.BufferBeforeMinutes).HasColumnName("buffer_before_minutes");
            e.Property(x => x.BufferAfterMinutes).HasColumnName("buffer_after_minutes");
            e.Property(x => x.DefaultRespectWorkingHours).HasColumnName("default_respect_working_hours");
            e.Property(x => x.DefaultMarkBufferOverlapAsMaybe).HasColumnName("default_mark_buffer_overlap_as_maybe");
            e.Property(x => x.ParticipantNameOverride).HasColumnName("participant_name_override").HasMaxLength(200);
            e.Property(x => x.ParticipantEmailOverride).HasColumnName("participant_email_override").HasMaxLength(320);
            e.Property(x => x.UseCustomCalendarSelection).HasColumnName("use_custom_calendar_selection");
            e.Property(x => x.CalendarRules)
                .HasColumnName("calendar_rules")
                .HasColumnType("jsonb")
                .HasConversion(calendarRulesConverter, calendarRulesComparer);
            e.Property(x => x.SortOrder).HasColumnName("sort_order").HasDefaultValue(0);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");

            // Case-insensitive uniqueness on (user_id, lower(name)) is enforced via functional unique index in migration
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => new { x.UserId, x.SortOrder });
            e.HasOne(x => x.User)
                .WithMany(u => u.PollGroups)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        var evaluatedSlotsConverter = new ValueConverter<List<SyncedPollSlot>?, string?>(
            v => v == null ? null : JsonSerializer.Serialize(v, JsonColumnOptions),
            v => string.IsNullOrEmpty(v) ? null : JsonSerializer.Deserialize<List<SyncedPollSlot>>(v, JsonColumnOptions));

        var evaluatedSlotsComparer = new ValueComparer<List<SyncedPollSlot>?>(
            (a, b) => SequencesEqual(a, b),
            v => ComputeSequenceHash(v),
            v => v == null ? null : v.ToList());

        modelBuilder.Entity<SyncedPoll>(e =>
        {
            e.ToTable("synced_polls");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.PollGroupId).HasColumnName("poll_group_id");
            e.Property(x => x.Provider).HasColumnName("provider").HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.PollUrl).HasColumnName("poll_url").HasMaxLength(2048).IsRequired();
            e.Property(x => x.ExternalPollId).HasColumnName("external_poll_id").HasMaxLength(256).IsRequired();
            e.Property(x => x.Title).HasColumnName("title").HasMaxLength(320);
            e.Property(x => x.ParticipantName).HasColumnName("participant_name").HasMaxLength(200);
            e.Property(x => x.ParticipantEmail).HasColumnName("participant_email").HasMaxLength(320);
            e.Property(x => x.ExternalResponseId).HasColumnName("external_response_id").HasMaxLength(256);
            e.Property(x => x.EncryptedProviderToken).HasColumnName("encrypted_provider_token");
            e.Property(x => x.RespectWorkingHours).HasColumnName("respect_working_hours");
            e.Property(x => x.MarkBufferOverlapAsMaybe).HasColumnName("mark_buffer_overlap_as_maybe");
            e.Property(x => x.IsEnabled).HasColumnName("is_enabled");
            e.Property(x => x.SortOrder).HasColumnName("sort_order").HasDefaultValue(0);
            e.Property(x => x.SyncStatus).HasColumnName("sync_status").HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.LastErrorCode).HasColumnName("last_error_code").HasConversion<string>().HasMaxLength(64);
            e.Property(x => x.LastErrorMessage).HasColumnName("last_error_message").HasMaxLength(2000);
            e.Property(x => x.ConsecutiveFailures).HasColumnName("consecutive_failures");
            e.Property(x => x.LatestCandidateEndAt).HasColumnName("latest_candidate_end_at");
            e.Property(x => x.LastSyncedAt).HasColumnName("last_synced_at");
            e.Property(x => x.LastEvaluatedSlots)
                .HasColumnName("last_evaluated_slots")
                .HasColumnType("jsonb")
                .HasConversion(evaluatedSlotsConverter, evaluatedSlotsComparer);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            e.Property<uint>("xmin").IsRowVersion();

            e.HasIndex(x => new { x.UserId, x.Provider, x.ExternalPollId }).IsUnique();
            e.HasIndex(x => new { x.UserId, x.SyncStatus });
            e.HasIndex(x => new { x.IsEnabled, x.SyncStatus });
            e.HasIndex(x => x.PollGroupId);
            e.HasIndex(x => new { x.UserId, x.PollGroupId, x.SortOrder });
            e.HasOne(x => x.User)
                .WithMany(u => u.SyncedPolls)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.PollGroup)
                .WithMany(g => g.Polls)
                .HasForeignKey(x => x.PollGroupId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<PollSyncAttempt>(e =>
        {
            e.ToTable("poll_sync_attempts");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.SyncedPollId).HasColumnName("synced_poll_id");
            e.Property(x => x.StartedAt).HasColumnName("started_at");
            e.Property(x => x.CompletedAt).HasColumnName("completed_at");
            e.Property(x => x.Status).HasColumnName("status").HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.SlotsEvaluated).HasColumnName("slots_evaluated");
            e.Property(x => x.SlotsMarkedAvailable).HasColumnName("slots_marked_available");
            e.Property(x => x.SlotsMarkedMaybe).HasColumnName("slots_marked_maybe");
            e.Property(x => x.ErrorCode).HasColumnName("error_code").HasConversion<string>().HasMaxLength(64);
            e.Property(x => x.ErrorMessage).HasColumnName("error_message").HasMaxLength(2000);

            e.HasIndex(x => new { x.SyncedPollId, x.StartedAt });
            e.HasOne(x => x.SyncedPoll)
                .WithMany(p => p.Attempts)
                .HasForeignKey(x => x.SyncedPollId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<SubscribedCalendar>(e =>
        {
            e.ToTable("subscribed_calendars");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.UserId).HasColumnName("user_id");
            e.Property(x => x.Name).HasColumnName("name").HasMaxLength(200).IsRequired();
            e.Property(x => x.FeedUrl).HasColumnName("feed_url").HasMaxLength(2048).IsRequired();
            e.Property(x => x.IsEnabled).HasColumnName("is_enabled");
            e.Property(x => x.IncludeEventRegex).HasColumnName("include_event_regex").HasMaxLength(500);
            e.Property(x => x.ExcludeEventRegex).HasColumnName("exclude_event_regex").HasMaxLength(500);
            e.Property(x => x.EventFilterFields)
                .HasColumnName("event_filter_fields")
                .HasConversion<string>()
                .HasMaxLength(32)
                .HasDefaultValue(CalendarEventFilterFields.SummaryOnly);
            e.Property(x => x.IgnoreAllDayEvents).HasColumnName("ignore_all_day_events").HasDefaultValue(false);
            e.Property(x => x.ETag).HasColumnName("etag").HasMaxLength(256);
            e.Property(x => x.LastModifiedHeader).HasColumnName("last_modified_header").HasMaxLength(128);
            e.Property(x => x.LastSyncedAt).HasColumnName("last_synced_at");
            e.Property(x => x.LastEventCount).HasColumnName("last_event_count");
            e.Property(x => x.LastError).HasColumnName("last_error").HasMaxLength(2000);
            e.Property(x => x.CreatedAt).HasColumnName("created_at");
            e.Property(x => x.UpdatedAt).HasColumnName("updated_at");

            e.HasIndex(x => new { x.UserId, x.FeedUrl }).IsUnique();
            e.HasOne(x => x.User)
                .WithMany(u => u.SubscribedCalendars)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<DataProtectionKey>(e =>
        {
            e.ToTable("data_protection_keys");
            e.Property(x => x.Id).HasColumnName("id");
            e.Property(x => x.FriendlyName).HasColumnName("friendly_name");
            e.Property(x => x.Xml).HasColumnName("xml");
        });
    }

    private static bool SequencesEqual<T>(List<T>? a, List<T>? b)
    {
        if (ReferenceEquals(a, b))
        {
            return true;
        }

        if (a is null || b is null || a.Count != b.Count)
        {
            return false;
        }

        return a.SequenceEqual(b);
    }

    private static int ComputeSequenceHash<T>(List<T>? list)
    {
        if (list is null || list.Count == 0)
        {
            return 0;
        }

        var hash = new HashCode();
        foreach (var item in list)
        {
            hash.Add(item);
        }

        return hash.ToHashCode();
    }
}
