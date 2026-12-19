using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class InitialCreate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "data_protection_keys",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    friendly_name = table.Column<string>(type: "text", nullable: true),
                    xml = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_data_protection_keys", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "users",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    email = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                    display_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    password_hash = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    is_admin = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    security_stamp = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    failed_login_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    lockout_end = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    last_login_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_users", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "poll_groups",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    description = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    use_custom_working_hours = table.Column<bool>(type: "boolean", nullable: false),
                    weekly_windows = table.Column<string>(type: "jsonb", nullable: true),
                    buffer_before_minutes = table.Column<int>(type: "integer", nullable: true),
                    buffer_after_minutes = table.Column<int>(type: "integer", nullable: true),
                    default_respect_working_hours = table.Column<bool>(type: "boolean", nullable: false),
                    default_mark_buffer_overlap_as_maybe = table.Column<bool>(type: "boolean", nullable: false),
                    participant_name_override = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    participant_email_override = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: true),
                    use_custom_calendar_selection = table.Column<bool>(type: "boolean", nullable: false),
                    calendar_rules = table.Column<string>(type: "jsonb", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_poll_groups", x => x.id);
                    table.ForeignKey(
                        name: "FK_poll_groups_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "subscribed_calendars",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    feed_url = table.Column<string>(type: "character varying(2048)", maxLength: 2048, nullable: false),
                    is_enabled = table.Column<bool>(type: "boolean", nullable: false),
                    include_event_regex = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    exclude_event_regex = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    event_filter_fields = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false, defaultValue: "SummaryOnly"),
                    ignore_all_day_events = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    etag = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    last_modified_header = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    last_synced_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    last_event_count = table.Column<int>(type: "integer", nullable: false),
                    last_error = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_subscribed_calendars", x => x.id);
                    table.ForeignKey(
                        name: "FK_subscribed_calendars_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "user_action_tokens",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    token_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    purpose = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    email = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                    display_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    is_admin = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    target_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_by_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    consumed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    revoked_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_user_action_tokens", x => x.id);
                    table.ForeignKey(
                        name: "FK_user_action_tokens_users_created_by_user_id",
                        column: x => x.created_by_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_user_action_tokens_users_target_user_id",
                        column: x => x.target_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "user_connections",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    google_email = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                    encrypted_refresh_token = table.Column<string>(type: "text", nullable: false),
                    encrypted_access_token = table.Column<string>(type: "text", nullable: true),
                    access_token_expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    connected_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_user_connections", x => x.id);
                    table.ForeignKey(
                        name: "FK_user_connections_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "user_settings",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    time_zone_id = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    buffer_before_minutes = table.Column<int>(type: "integer", nullable: false),
                    buffer_after_minutes = table.Column<int>(type: "integer", nullable: false),
                    weekly_windows = table.Column<string>(type: "jsonb", nullable: false),
                    failure_webhook_url = table.Column<string>(type: "character varying(2048)", maxLength: 2048, nullable: true),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_user_settings", x => x.id);
                    table.ForeignKey(
                        name: "FK_user_settings_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "synced_polls",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    poll_group_id = table.Column<Guid>(type: "uuid", nullable: true),
                    provider = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    poll_url = table.Column<string>(type: "character varying(2048)", maxLength: 2048, nullable: false),
                    external_poll_id = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: false),
                    title = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: true),
                    participant_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    participant_email = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: true),
                    external_response_id = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    encrypted_provider_token = table.Column<string>(type: "text", nullable: true),
                    respect_working_hours = table.Column<bool>(type: "boolean", nullable: true),
                    mark_buffer_overlap_as_maybe = table.Column<bool>(type: "boolean", nullable: true),
                    is_enabled = table.Column<bool>(type: "boolean", nullable: false),
                    sort_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    sync_status = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    last_error_code = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    last_error_message = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    consecutive_failures = table.Column<int>(type: "integer", nullable: false),
                    latest_candidate_end_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    last_synced_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    last_evaluated_slots = table.Column<string>(type: "jsonb", nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_synced_polls", x => x.id);
                    table.ForeignKey(
                        name: "FK_synced_polls_poll_groups_poll_group_id",
                        column: x => x.poll_group_id,
                        principalTable: "poll_groups",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_synced_polls_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "monitored_calendars",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_connection_id = table.Column<Guid>(type: "uuid", nullable: false),
                    google_calendar_id = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                    summary = table.Column<string>(type: "character varying(320)", maxLength: 320, nullable: false),
                    is_primary = table.Column<bool>(type: "boolean", nullable: false),
                    is_enabled = table.Column<bool>(type: "boolean", nullable: false),
                    include_event_regex = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    exclude_event_regex = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    event_filter_fields = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false, defaultValue: "SummaryOnly"),
                    ignore_all_day_events = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    webhook_channel_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    webhook_resource_id = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    webhook_channel_token = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    webhook_expires_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_monitored_calendars", x => x.id);
                    table.ForeignKey(
                        name: "FK_monitored_calendars_user_connections_user_connection_id",
                        column: x => x.user_connection_id,
                        principalTable: "user_connections",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "poll_sync_attempts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    synced_poll_id = table.Column<Guid>(type: "uuid", nullable: false),
                    started_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    completed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    slots_evaluated = table.Column<int>(type: "integer", nullable: false),
                    slots_marked_available = table.Column<int>(type: "integer", nullable: false),
                    slots_marked_maybe = table.Column<int>(type: "integer", nullable: false),
                    error_code = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    error_message = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_poll_sync_attempts", x => x.id);
                    table.ForeignKey(
                        name: "FK_poll_sync_attempts_synced_polls_synced_poll_id",
                        column: x => x.synced_poll_id,
                        principalTable: "synced_polls",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_monitored_calendars_user_connection_id_google_calendar_id",
                table: "monitored_calendars",
                columns: new[] { "user_connection_id", "google_calendar_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_monitored_calendars_webhook_channel_id",
                table: "monitored_calendars",
                column: "webhook_channel_id",
                unique: true,
                filter: "webhook_channel_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_monitored_calendars_webhook_expires_at",
                table: "monitored_calendars",
                column: "webhook_expires_at",
                filter: "webhook_expires_at IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id",
                table: "poll_groups",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id_sort_order",
                table: "poll_groups",
                columns: new[] { "user_id", "sort_order" });

            migrationBuilder.CreateIndex(
                name: "IX_poll_sync_attempts_synced_poll_id_started_at",
                table: "poll_sync_attempts",
                columns: new[] { "synced_poll_id", "started_at" });

            migrationBuilder.CreateIndex(
                name: "IX_subscribed_calendars_user_id_feed_url",
                table: "subscribed_calendars",
                columns: new[] { "user_id", "feed_url" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_is_enabled_sync_status",
                table: "synced_polls",
                columns: new[] { "is_enabled", "sync_status" });

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_poll_group_id",
                table: "synced_polls",
                column: "poll_group_id");

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_user_id_poll_group_id_sort_order",
                table: "synced_polls",
                columns: new[] { "user_id", "poll_group_id", "sort_order" });

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_user_id_provider_external_poll_id",
                table: "synced_polls",
                columns: new[] { "user_id", "provider", "external_poll_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_user_id_sync_status",
                table: "synced_polls",
                columns: new[] { "user_id", "sync_status" });

            migrationBuilder.CreateIndex(
                name: "IX_user_action_tokens_created_by_user_id",
                table: "user_action_tokens",
                column: "created_by_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_user_action_tokens_expires_at",
                table: "user_action_tokens",
                column: "expires_at");

            migrationBuilder.CreateIndex(
                name: "IX_user_action_tokens_purpose_email",
                table: "user_action_tokens",
                columns: new[] { "purpose", "email" });

            migrationBuilder.CreateIndex(
                name: "IX_user_action_tokens_target_user_id",
                table: "user_action_tokens",
                column: "target_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_user_action_tokens_token_hash",
                table: "user_action_tokens",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_user_connections_user_id",
                table: "user_connections",
                column: "user_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_user_settings_user_id",
                table: "user_settings",
                column: "user_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_users_email",
                table: "users",
                column: "email",
                unique: true);

            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX ix_poll_groups_user_id_lower_name ON poll_groups (user_id, lower(name));");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS ix_poll_groups_user_id_lower_name;");

            migrationBuilder.DropTable(
                name: "data_protection_keys");

            migrationBuilder.DropTable(
                name: "monitored_calendars");

            migrationBuilder.DropTable(
                name: "poll_sync_attempts");

            migrationBuilder.DropTable(
                name: "subscribed_calendars");

            migrationBuilder.DropTable(
                name: "user_action_tokens");

            migrationBuilder.DropTable(
                name: "user_settings");

            migrationBuilder.DropTable(
                name: "user_connections");

            migrationBuilder.DropTable(
                name: "synced_polls");

            migrationBuilder.DropTable(
                name: "poll_groups");

            migrationBuilder.DropTable(
                name: "users");
        }
    }
}
