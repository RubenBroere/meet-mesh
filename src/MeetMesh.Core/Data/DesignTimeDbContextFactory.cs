using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace MeetMesh.Core.Data;

public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<MeetMeshDbContext>
{
    public MeetMeshDbContext CreateDbContext(string[] args)
    {
        var connectionString = Environment.GetEnvironmentVariable(
            "ConnectionStrings__DefaultConnection"
        ) ?? "Host=localhost;Port=5432;Database=meet_mesh;Username=meet_mesh;Password=meet_mesh";

        var builder = new DbContextOptionsBuilder<MeetMeshDbContext>();
        builder.UseNpgsql(connectionString, npgsql => npgsql.UseNodaTime());

        return new MeetMeshDbContext(builder.Options);
    }
}
