using MeetMesh.Core.Entities;

namespace MeetMesh.Core.Calendar;

public sealed record CalendarQueryPlan(
    bool UseCustomCalendarSelection,
    IReadOnlyList<PollGroupCalendarRule> Rules)
{
    public static readonly CalendarQueryPlan GlobalDefault = new(false, []);

    public static CalendarQueryPlan FromPollGroup(PollGroup? group) =>
        group is null
            ? GlobalDefault
            : new CalendarQueryPlan(group.UseCustomCalendarSelection, group.CalendarRules ?? []);
}

public sealed record GoogleCalendarQuery(
    string GoogleCalendarId,
    CalendarEventFilter Filter);

public sealed record SubscribedCalendarQuery(
    Guid SubscriptionId,
    CalendarEventFilter Filter);
