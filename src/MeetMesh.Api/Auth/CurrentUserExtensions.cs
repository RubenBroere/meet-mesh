using System.Security.Claims;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Auth;

public static class CurrentUserExtensions
{
    public static async Task<User> GetRequiredCurrentUserAsync(
        this ClaimsPrincipal principal,
        MeetMeshDbContext db,
        IClock clock,
        CancellationToken ct = default
    )
    {
        var userIdClaim = principal.FindFirst(LocalAuthExtensions.MeetMeshUserIdClaim)?.Value
            ?? principal.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        if (Guid.TryParse(userIdClaim, out var userId))
        {
            var byId = await db
                .Users.Include(u => u.Settings)
                .FirstOrDefaultAsync(u => u.Id == userId, ct);

            if (byId is not null && byId.IsActive)
            {
                if (byId.Settings is null)
                {
                    byId.Settings = LocalAuthExtensions.CreateDefaultSettings(
                        clock.GetCurrentInstant(),
                        byId.Id
                    );
                    await db.SaveChangesAsync(ct);
                }

                return byId;
            }
        }

        throw new UnauthorizedAccessException(
            "Authenticated user account was not found or is inactive."
        );
    }
}
