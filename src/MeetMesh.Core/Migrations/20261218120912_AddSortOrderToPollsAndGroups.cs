using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddSortOrderToPollsAndGroups : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "sort_order",
                table: "synced_polls",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "sort_order",
                table: "poll_groups",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "IX_synced_polls_user_id_poll_group_id_sort_order",
                table: "synced_polls",
                columns: new[] { "user_id", "poll_group_id", "sort_order" });

            migrationBuilder.CreateIndex(
                name: "IX_poll_groups_user_id_sort_order",
                table: "poll_groups",
                columns: new[] { "user_id", "sort_order" });

            migrationBuilder.Sql("""
                WITH ranked_groups AS (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY lower(name), id) - 1 AS rn
                    FROM poll_groups
                )
                UPDATE poll_groups g
                SET sort_order = rg.rn
                FROM ranked_groups rg
                WHERE g.id = rg.id;

                WITH ranked_polls AS (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id, poll_group_id ORDER BY updated_at DESC, id) - 1 AS rn
                    FROM synced_polls
                )
                UPDATE synced_polls p
                SET sort_order = rp.rn
                FROM ranked_polls rp
                WHERE p.id = rp.id;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_synced_polls_user_id_poll_group_id_sort_order",
                table: "synced_polls");

            migrationBuilder.DropIndex(
                name: "IX_poll_groups_user_id_sort_order",
                table: "poll_groups");

            migrationBuilder.DropColumn(
                name: "sort_order",
                table: "synced_polls");

            migrationBuilder.DropColumn(
                name: "sort_order",
                table: "poll_groups");
        }
    }
}
