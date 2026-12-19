using NodaTime;

namespace MeetMesh.Core.Entities;

public sealed class User
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Email { get; set; }
    public required string DisplayName { get; set; }
    public required string PasswordHash { get; set; }
    public bool IsAdmin { get; set; }
    public bool IsActive { get; set; } = true;
    public required string SecurityStamp { get; set; }
    public int FailedLoginCount { get; set; }
    public Instant? LockoutEnd { get; set; }
    public Instant? LastLoginAt { get; set; }
    public Instant CreatedAt { get; set; }

    public UserConnection? Connection { get; set; }
    public UserSettings? Settings { get; set; }
    public ICollection<SubscribedCalendar> SubscribedCalendars { get; set; } = [];
    public ICollection<BookingLink> BookingLinks { get; set; } = [];
    public ICollection<Booking> Bookings { get; set; } = [];
    public ICollection<PollGroup> PollGroups { get; set; } = [];
    public ICollection<SyncedPoll> SyncedPolls { get; set; } = [];
    public ICollection<UserActionToken> ActionTokens { get; set; } = [];
}
