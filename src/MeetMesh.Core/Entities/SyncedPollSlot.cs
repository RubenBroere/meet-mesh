using NodaTime;

namespace MeetMesh.Core.Entities;

public sealed record SyncedPollSlot(
    Instant Start,
    Instant End,
    bool IsAllDay,
    SlotEvaluationStatus EvaluationStatus,
    PollSlotVote SubmittedVote
);

public static class PollSlotSnapshotBuilder
{
    public const int MaxPersistedSlots = 2_000;

    public static List<SyncedPollSlot> BuildMergedSlots(IEnumerable<SyncedPollSlot> rawSlots)
    {
        var sorted = rawSlots
            .Where(s => s.End > s.Start)
            .OrderBy(s => s.Start)
            .ThenBy(s => s.End)
            .ThenBy(s => s.IsAllDay)
            .ToList();

        if (sorted.Count == 0)
        {
            return [];
        }

        var merged = new List<SyncedPollSlot>(Math.Min(sorted.Count, MaxPersistedSlots));

        foreach (var slot in sorted)
        {
            if (merged.Count > 0)
            {
                var last = merged[^1];
                if (
                    !last.IsAllDay
                    && !slot.IsAllDay
                    && last.EvaluationStatus == slot.EvaluationStatus
                    && last.SubmittedVote == slot.SubmittedVote
                    && slot.Start <= last.End
                )
                {
                    var nextEnd = slot.End > last.End ? slot.End : last.End;
                    merged[^1] = last with { End = nextEnd };
                    continue;
                }

                if (
                    last.IsAllDay
                    && slot.IsAllDay
                    && last.Start == slot.Start
                    && last.End == slot.End
                    && last.EvaluationStatus == slot.EvaluationStatus
                    && last.SubmittedVote == slot.SubmittedVote
                )
                {
                    continue;
                }
            }

            if (merged.Count >= MaxPersistedSlots)
            {
                break;
            }

            merged.Add(slot);
        }

        return merged;
    }
}
