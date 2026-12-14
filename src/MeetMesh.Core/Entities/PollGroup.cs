using NodaTime;

namespace MeetMesh.Core.Entities;

public sealed class PollGroup
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public required string Name { get; set; }
    public string? Description { get; set; }

    public bool UseCustomWorkingHours { get; set; } = true;
    public List<DailyWorkingWindow>? WeeklyWindows { get; set; }

    public int? BufferBeforeMinutes { get; set; }
    public int? BufferAfterMinutes { get; set; }

    public bool DefaultRespectWorkingHours { get; set; } = true;
    public bool DefaultMarkBufferOverlapAsMaybe { get; set; } = false;

    public string? ParticipantNameOverride { get; set; }
    public string? ParticipantEmailOverride { get; set; }

    public bool UseCustomCalendarSelection { get; set; } = false;
    public List<PollGroupCalendarRule> CalendarRules { get; set; } = [];

    public Instant CreatedAt { get; set; }
    public Instant UpdatedAt { get; set; }

    public User User { get; set; } = null!;
    public ICollection<SyncedPoll> Polls { get; set; } = [];
}

public sealed class PollGroupCalendarRule
{
    public CalendarSourceKind SourceKind { get; set; }

    // For Google: MonitoredCalendar.GoogleCalendarId; For Subscribed: SubscribedCalendar.Id.ToString("D")
    public required string CalendarKey { get; set; }

    public bool IsIncluded { get; set; } = true;
    public bool InheritGlobalFilter { get; set; } = true;
    public string? IncludeEventRegex { get; set; }
    public string? ExcludeEventRegex { get; set; }
    public CalendarEventFilterFields EventFilterFields { get; set; } = CalendarEventFilterFields.SummaryOnly;
    public bool IgnoreAllDayEvents { get; set; } = false;
}
