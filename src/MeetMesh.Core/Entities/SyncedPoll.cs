using NodaTime;

namespace MeetMesh.Core.Entities;

public sealed class SyncedPoll
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid? PollGroupId { get; set; }
    public PollProvider Provider { get; set; }
    public required string PollUrl { get; set; }
    public required string ExternalPollId { get; set; }
    public string? Title { get; set; }

    // Nullable per-poll overrides: null means inherit live from PollGroup (or User/global defaults when ungrouped)
    public string? ParticipantName { get; set; }
    public string? ParticipantEmail { get; set; }
    public string? ExternalResponseId { get; set; }
    public string? EncryptedProviderToken { get; set; }

    public bool? RespectWorkingHours { get; set; }
    public bool? MarkBufferOverlapAsMaybe { get; set; }
    public int? BufferBeforeMinutes { get; set; }
    public int? BufferAfterMinutes { get; set; }
    public bool IsEnabled { get; set; } = true;
    public int SortOrder { get; set; }

    public PollSyncStatus SyncStatus { get; set; } = PollSyncStatus.Pending;
    public PollSyncErrorCode LastErrorCode { get; set; } = PollSyncErrorCode.None;
    public string? LastErrorMessage { get; set; }
    public int ConsecutiveFailures { get; set; }
    public Instant? LatestCandidateEndAt { get; set; }
    public Instant? LastSyncedAt { get; set; }
    public List<SyncedPollSlot>? LastEvaluatedSlots { get; set; }
    public Instant CreatedAt { get; set; }
    public Instant UpdatedAt { get; set; }

    public User User { get; set; } = null!;
    public PollGroup? PollGroup { get; set; }
    public ICollection<PollSyncAttempt> Attempts { get; set; } = [];

    public static bool SupportsBufferOverlapAsMaybe(PollProvider provider) =>
        provider is PollProvider.Datumprikker or PollProvider.Timeful;

    public string ResolveEffectiveParticipantName(User user)
    {
        if (!string.IsNullOrWhiteSpace(ParticipantName))
        {
            return ParticipantName;
        }

        if (!string.IsNullOrWhiteSpace(PollGroup?.ParticipantNameOverride))
        {
            return PollGroup.ParticipantNameOverride;
        }

        return user.DisplayName;
    }

    public string? ResolveEffectiveParticipantEmail(User user)
    {
        if (ParticipantEmail is not null)
        {
            return string.IsNullOrWhiteSpace(ParticipantEmail) ? null : ParticipantEmail;
        }

        if (PollGroup?.ParticipantEmailOverride is not null)
        {
            return string.IsNullOrWhiteSpace(PollGroup.ParticipantEmailOverride)
                ? null
                : PollGroup.ParticipantEmailOverride;
        }

        return user.Email;
    }

    public bool ResolveEffectiveRespectWorkingHours() =>
        RespectWorkingHours ?? PollGroup?.DefaultRespectWorkingHours ?? true;

    public bool ResolveEffectiveMarkBufferOverlapAsMaybe() =>
        SupportsBufferOverlapAsMaybe(Provider) &&
        (MarkBufferOverlapAsMaybe ?? PollGroup?.DefaultMarkBufferOverlapAsMaybe ?? false);

    public int ResolveEffectiveBufferBeforeMinutes(UserSettings settings) =>
        BufferBeforeMinutes ?? PollGroup?.BufferBeforeMinutes ?? settings.BufferBeforeMinutes;

    public int ResolveEffectiveBufferAfterMinutes(UserSettings settings) =>
        BufferAfterMinutes ?? PollGroup?.BufferAfterMinutes ?? settings.BufferAfterMinutes;

    public Instant? ResolveEarliestSlotStart() =>
        LastEvaluatedSlots is { Count: > 0 }
            ? LastEvaluatedSlots.Min(s => s.Start)
            : null;

    public Instant? ResolveLatestSlotEnd() =>
        LastEvaluatedSlots is { Count: > 0 }
            ? LastEvaluatedSlots.Max(s => s.End)
            : null;
}

public sealed class PollSyncAttempt
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SyncedPollId { get; set; }
    public Instant StartedAt { get; set; }
    public Instant? CompletedAt { get; set; }
    public PollSyncStatus Status { get; set; }
    public int SlotsEvaluated { get; set; }
    public int SlotsMarkedAvailable { get; set; }
    public int SlotsMarkedMaybe { get; set; }
    public PollSyncErrorCode ErrorCode { get; set; } = PollSyncErrorCode.None;
    public string? ErrorMessage { get; set; }

    public SyncedPoll SyncedPoll { get; set; } = null!;
}
