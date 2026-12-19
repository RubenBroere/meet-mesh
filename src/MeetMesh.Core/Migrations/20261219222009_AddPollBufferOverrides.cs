using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddPollBufferOverrides : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "buffer_after_minutes",
                table: "synced_polls",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "buffer_before_minutes",
                table: "synced_polls",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "buffer_after_minutes",
                table: "synced_polls");

            migrationBuilder.DropColumn(
                name: "buffer_before_minutes",
                table: "synced_polls");
        }
    }
}
