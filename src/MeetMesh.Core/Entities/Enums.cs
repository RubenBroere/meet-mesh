namespace MeetMesh.Core.Entities;

public enum PollProvider
{
    LettuceMeet = 0,
    Datumprikker = 1,
    Timeful = 2,
}

public enum PollSyncStatus
{
    Pending = 0,
    Syncing = 1,
    Synced = 2,
    Failed = 3,
    ActionRequired = 4,
    Archived = 5,
}

public enum PollSyncErrorCode
{
    None = 0,
    CalendarNotConnected = 1,
    CalendarAuthFailed = 2,
    PollNotFound = 3,
    SchemaChanged = 4,
    SelectorMismatch = 5,
    AntiBotChallenge = 6,
    AuthRequired = 7,
    RateLimited = 8,
    NetworkError = 9,
    UnexpectedError = 10,
}

public enum WorkingWindowAvailability
{
    Available = 0,
    Maybe = 1,
}

public enum SlotEvaluationStatus
{
    Available = 0,
    BufferConflict = 1,
    BusyConflict = 2,
    OutsideWorkingHours = 3,
    WorkingHoursMaybe = 4,
}

public enum CalendarEventFilterFields
{
    SummaryOnly = 0,
    SummaryDescriptionLocation = 1,
}

public enum CalendarSourceKind
{
    Google = 0,
    Subscribed = 1,
}

public enum PollSlotVote
{
    Unavailable = 0,
    Maybe = 1,
    Available = 2,
}

public enum ScheduleEventSource
{
    Google = 0,
    Subscribed = 1,
}

public enum CalendarEventExclusionReason
{
    None = 0,
    CalendarDisabled = 1,
    CalendarExcludedByGroup = 2,
    FilteredOutByRule = 3,
    AllDayIgnored = 4,
}

public enum UserActionTokenPurpose
{
    Invite = 0,
    PasswordReset = 1,
}

public enum AccentTheme
{
    SoftClay = 0,
    OliveSage = 1,
    WarmSand = 2,
    MutedCitrine = 3,
    DustyRose = 4,
    Alabaster = 5,
    SteelBlue = 6,
    SlateCyan = 7,
    SeafoamTeal = 8,
    WarmAmber = 9,
}
