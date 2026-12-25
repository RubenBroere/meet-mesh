using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MeetMesh.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddUserAccentTheme : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "accent_theme",
                table: "users",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "SoftClay");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "accent_theme",
                table: "users");
        }
    }
}
