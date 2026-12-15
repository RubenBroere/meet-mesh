using System.Security.Claims;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace MeetMesh.Api.Auth;

public static class CurrentUserExtensions
{
    public static Task<User> GetRequiredCurrentUserAsync(
        this ClaimsPrincipal principal,
        MeetMeshDbContext db,
        IClock clock,
        CancellationToken ct = default) =>
        principal.GetRequiredCurrentUserAsync(db, clock, allowVerifiedEmailRelink: false, logger: null, ct);

    public static async Task<User> GetRequiredCurrentUserAsync(
        this ClaimsPrincipal principal,
        MeetMeshDbContext db,
        IClock clock,
        bool allowVerifiedEmailRelink,
        ILogger? logger = null,
        CancellationToken ct = default)
    {
        var userIdClaim = principal.FindFirst(KeycloakAuthExtensions.MeetMeshUserIdClaim)?.Value;
        if (Guid.TryParse(userIdClaim, out var userId))
        {
            var byId = await db.Users.Include(u => u.Settings).FirstOrDefaultAsync(u => u.Id == userId, ct);
            if (byId is not null)
            {
                return byId;
            }
        }

        var sub = principal.FindFirst("sub")?.Value
            ?? principal.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? throw new UnauthorizedAccessException("Authenticated principal is missing subject claim.");

        var emailClaim = principal.FindFirst("email")?.Value
            ?? principal.FindFirst(ClaimTypes.Email)?.Value;
        var hasEmailClaim = !string.IsNullOrWhiteSpace(emailClaim);
        var email = hasEmailClaim ? emailClaim! : $"{sub}@meet-mesh.local";
        var emailVerified = hasEmailClaim && string.Equals(
            principal.FindFirst("email_verified")?.Value,
            "true",
            StringComparison.OrdinalIgnoreCase);

        var displayName = principal.FindFirst("name")?.Value
            ?? principal.FindFirst("preferred_username")?.Value
            ?? email;

        return await KeycloakAuthExtensions.UpsertUserAsync(
            db, clock, sub, email, displayName, emailVerified, allowVerifiedEmailRelink, logger, ct);
    }
}
