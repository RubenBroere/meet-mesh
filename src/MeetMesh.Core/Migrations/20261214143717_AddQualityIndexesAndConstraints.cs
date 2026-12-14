using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddQualityIndexesAndConstraints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_bookings_booking_links_booking_link_id",
                table: "bookings");

            migrationBuilder.DropIndex(
                name: "IX_poll_groups_user_id_name",
                table: "poll_groups");

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "user_connections",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "synced_polls",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "booking_links",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_is_enabled_sync_status",
                table: "synced_polls",
                columns: new[] { "is_enabled", "sync_status" });

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id",
                table: "poll_groups",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "IX_monitored_calendars_webhook_expires_at",
                table: "monitored_calendars",
                column: "webhook_expires_at",
                filter: "webhook_expires_at IS NOT NULL");

            migrationBuilder.AddForeignKey(
                name: "FK_bookings_booking_links_booking_link_id",
                table: "bookings",
                column: "booking_link_id",
                principalTable: "booking_links",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql(
                "CREATE UNIQUE INDEX ix_poll_groups_user_id_lower_name ON poll_groups (user_id, lower(name));");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP INDEX IF EXISTS ix_poll_groups_user_id_lower_name;");

            migrationBuilder.DropForeignKey(
                name: "FK_bookings_booking_links_booking_link_id",
                table: "bookings");

            migrationBuilder.DropIndex(
                name: "IX_synced_polls_is_enabled_sync_status",
                table: "synced_polls");

            migrationBuilder.DropIndex(
                name: "IX_poll_groups_user_id",
                table: "poll_groups");

            migrationBuilder.DropIndex(
                name: "IX_monitored_calendars_webhook_expires_at",
                table: "monitored_calendars");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "user_connections");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "synced_polls");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "booking_links");

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id_name",
                table: "poll_groups",
                columns: new[] { "user_id", "name" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_bookings_booking_links_booking_link_id",
                table: "bookings",
                column: "booking_link_id",
                principalTable: "booking_links",
                principalColumn: "id",
                onDelete: ReferentialAction.Cascade);
        }
    }
}
