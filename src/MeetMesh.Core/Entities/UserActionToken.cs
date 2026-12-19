using NodaTime;

namespace MeetMesh.Core.Entities;

public sealed class UserActionToken
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string TokenHash { get; set; }
    public UserActionTokenPurpose Purpose { get; set; }
    public required string Email { get; set; }
    public string? DisplayName { get; set; }
    public bool IsAdmin { get; set; }
    public Guid? TargetUserId { get; set; }
    public Guid? CreatedByUserId { get; set; }
    public Instant CreatedAt { get; set; }
    public Instant ExpiresAt { get; set; }
    public Instant? ConsumedAt { get; set; }
    public Instant? RevokedAt { get; set; }

    public User? TargetUser { get; set; }
    public User? CreatedByUser { get; set; }
}
