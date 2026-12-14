using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddPollGroupsAndCalendarEventFilters : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<bool>(
                name: "respect_working_hours",
                table: "synced_polls",
                type: "boolean",
                nullable: true,
                oldClrType: typeof(bool),
                oldType: "boolean");

            migrationBuilder.AlterColumn<string>(
                name: "participant_name",
                table: "synced_polls",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(200)",
                oldMaxLength: 200);

            migrationBuilder.AlterColumn<bool>(
                name: "mark_buffer_overlap_as_maybe",
                table: "synced_polls",
                type: "boolean",
                nullable: true,
                oldClrType: typeof(bool),
                oldType: "boolean");

            migrationBuilder.AddColumn<Guid>(
                name: "poll_group_id",
                table: "synced_polls",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "event_filter_fields",
                table: "subscribed_calendars",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "SummaryOnly");

            migrationBuilder.AddColumn<string>(
                name: "exclude_event_regex",
                table: "subscribed_calendars",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ignore_all_day_events",
                table: "subscribed_calendars",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "include_event_regex",
                table: "subscribed_calendars",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "event_filter_fields",
                table: "monitored_calendars",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "SummaryOnly");

            migrationBuilder.AddColumn<string>(
                name: "exclude_event_regex",
                table: "monitored_calendars",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ignore_all_day_events",
                table: "monitored_calendars",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "include_event_regex",
                table: "monitored_calendars",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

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

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_poll_group_id",
                table: "synced_polls",
                column: "poll_group_id");

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id_name",
                table: "poll_groups",
                columns: new[] { "user_id", "name" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_synced_polls_poll_groups_poll_group_id",
                table: "synced_polls",
                column: "poll_group_id",
                principalTable: "poll_groups",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_synced_polls_poll_groups_poll_group_id",
                table: "synced_polls");

            migrationBuilder.DropTable(
                name: "poll_groups");

            migrationBuilder.DropIndex(
                name: "IX_synced_polls_poll_group_id",
                table: "synced_polls");

            migrationBuilder.DropColumn(
                name: "poll_group_id",
                table: "synced_polls");

            migrationBuilder.DropColumn(
                name: "event_filter_fields",
                table: "subscribed_calendars");

            migrationBuilder.DropColumn(
                name: "exclude_event_regex",
                table: "subscribed_calendars");

            migrationBuilder.DropColumn(
                name: "ignore_all_day_events",
                table: "subscribed_calendars");

            migrationBuilder.DropColumn(
                name: "include_event_regex",
                table: "subscribed_calendars");

            migrationBuilder.DropColumn(
                name: "event_filter_fields",
                table: "monitored_calendars");

            migrationBuilder.DropColumn(
                name: "exclude_event_regex",
                table: "monitored_calendars");

            migrationBuilder.DropColumn(
                name: "ignore_all_day_events",
                table: "monitored_calendars");

            migrationBuilder.DropColumn(
                name: "include_event_regex",
                table: "monitored_calendars");

            migrationBuilder.AlterColumn<bool>(
                name: "respect_working_hours",
                table: "synced_polls",
                type: "boolean",
                nullable: false,
                defaultValue: false,
                oldClrType: typeof(bool),
                oldType: "boolean",
                oldNullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "participant_name",
                table: "synced_polls",
                type: "character varying(200)",
                maxLength: 200,
                nullable: false,
                defaultValue: "",
                oldClrType: typeof(string),
                oldType: "character varying(200)",
                oldMaxLength: 200,
                oldNullable: true);

            migrationBuilder.AlterColumn<bool>(
                name: "mark_buffer_overlap_as_maybe",
                table: "synced_polls",
                type: "boolean",
                nullable: false,
                defaultValue: false,
                oldClrType: typeof(bool),
                oldType: "boolean",
                oldNullable: true);
        }
    }
}
