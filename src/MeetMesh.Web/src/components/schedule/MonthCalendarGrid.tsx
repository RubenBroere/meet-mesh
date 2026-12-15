import { useMemo } from 'react';
import type {
  DailyWorkingWindow,
  PollSlotVote,
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
import type { SelectedScheduleItem } from './ScheduleItemModal';
import {
  type CalendarDayInfo,
  doesAllDayOverlapDate,
  getCalendarAccent,
  getGroupDotColor,
  getWorkingRangesForDay,
  sliceIntervalToDayMinutes,
} from './scheduleUtils';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_ITEMS_PER_CELL = 4;

interface MonthPollChip {
  poll: SchedulePollOverlayDto;
  representativeSlot: SchedulePollSlotDto;
  bestVote: PollSlotVote;
  slotCount: number;
}

interface Props {
  days: CalendarDayInfo[];
  timeZone: string;
  workingWindows: DailyWorkingWindow[];
  events: ScheduleCalendarEventDto[];
  polls: SchedulePollOverlayDto[];
  showIgnoredEvents: boolean;
  showUnavailablePollSlots: boolean;
  highlightedPollId: string | null;
  onSelectItem: (item: SelectedScheduleItem) => void;
  onFocusDayWeek: (dateKey: string) => void;
}

function votePriority(vote: PollSlotVote): number {
  if (vote === 'Available') return 3;
  if (vote === 'Maybe') return 2;
  return 1;
}

export function MonthCalendarGrid({
  days,
  timeZone,
  workingWindows,
  events,
  polls,
  showIgnoredEvents,
  showUnavailablePollSlots,
  highlightedPollId,
  onSelectItem,
  onFocusDayWeek,
}: Props) {
  const visibleEvents = useMemo(
    () => (showIgnoredEvents ? events : events.filter((e) => e.countsAsBusy)),
    [events, showIgnoredEvents],
  );

  const cells = useMemo(() => {
    return days.map((day) => {
      const hasWorkingHours =
        getWorkingRangesForDay(day.dayOfWeekName, day.prevDayOfWeekName, workingWindows).length > 0;

      const dayEvents = visibleEvents.filter((ev) =>
        ev.isAllDay
          ? doesAllDayOverlapDate(ev.start, ev.end, day.dateKey, timeZone)
          : sliceIntervalToDayMinutes(ev.start, ev.end, day.dateKey, timeZone) !== null,
      );

      const pollChips: MonthPollChip[] = [];
      for (const poll of polls) {
        const matchingSlots = poll.slots.filter((slot) => {
          if (!showUnavailablePollSlots && slot.submittedVote === 'Unavailable') {
            return false;
          }
          return slot.isAllDay
            ? doesAllDayOverlapDate(slot.start, slot.end, day.dateKey, timeZone)
            : sliceIntervalToDayMinutes(slot.start, slot.end, day.dateKey, timeZone) !== null;
        });

        if (matchingSlots.length === 0) continue;

        let best = matchingSlots[0]!;
        for (const s of matchingSlots) {
          if (votePriority(s.submittedVote) > votePriority(best.submittedVote)) {
            best = s;
          }
        }

        pollChips.push({
          poll,
          representativeSlot: best,
          bestVote: best.submittedVote,
          slotCount: matchingSlots.length,
        });
      }

      return { day, hasWorkingHours, dayEvents, pollChips };
    });
  }, [days, timeZone, workingWindows, visibleEvents, polls, showUnavailablePollSlots]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      <div className="grid grid-cols-7 border-b border-slate-800 bg-slate-900/95">
        {WEEKDAY_HEADERS.map((label) => (
          <div
            key={label}
            className="border-r border-slate-800/70 px-2 py-2 text-center text-xs font-medium text-slate-400 last:border-r-0"
          >
            {label}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 divide-x divide-y divide-slate-800/70">
        {cells.map(({ day, hasWorkingHours, dayEvents, pollChips }) => {
          type CellItem =
            | { kind: 'poll'; chip: MonthPollChip }
            | { kind: 'event'; event: ScheduleCalendarEventDto };

          const combined: CellItem[] = [
            ...pollChips.map((chip) => ({ kind: 'poll' as const, chip })),
            ...dayEvents.map((event) => ({ kind: 'event' as const, event })),
          ];
          const shown = combined.slice(0, MAX_ITEMS_PER_CELL);
          const overflowCount = combined.length - shown.length;

          return (
            <div
              key={day.dateKey}
              className={`min-h-[116px] p-1.5 transition ${
                !day.inCurrentMonth
                  ? 'bg-slate-950/90 opacity-50'
                  : hasWorkingHours
                    ? 'bg-slate-900/40'
                    : 'bg-slate-950/70'
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => onFocusDayWeek(day.dateKey)}
                  title={`Open week of ${day.dateKey}`}
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium transition ${
                    day.isToday
                      ? 'bg-indigo-600 font-semibold text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {day.day}
                </button>
                {hasWorkingHours && day.inCurrentMonth && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-slate-600"
                    title="Working day"
                    aria-hidden="true"
                  />
                )}
              </div>

              <div className="space-y-1">
                {shown.map((entry, idx) => {
                  if (entry.kind === 'poll') {
                    const { poll, representativeSlot, bestVote } = entry.chip;
                    const voteStyle =
                      bestVote === 'Available'
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        : bestVote === 'Maybe'
                          ? 'border-amber-400/50 border-dashed bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-rose-400/35 border-dotted bg-slate-800/60 text-slate-400 hover:bg-slate-800';
                    const isHighlighted = highlightedPollId === poll.pollId;

                    return (
                      <button
                        key={`p-${poll.pollId}-${idx}`}
                        type="button"
                        onClick={() =>
                          onSelectItem({ kind: 'pollSlot', poll, slot: representativeSlot })
                        }
                        className={`flex w-full items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition ${voteStyle} ${
                          isHighlighted ? 'ring-1 ring-white/80' : ''
                        }`}
                        title={`${poll.title} · ${bestVote}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{poll.title}</span>
                      </button>
                    );
                  }

                  const ev = entry.event;
                  const accent = getCalendarAccent(ev.calendarKey);
                  const ignored = !ev.countsAsBusy;

                  return (
                    <button
                      key={`e-${ev.id}`}
                      type="button"
                      onClick={() => onSelectItem({ kind: 'event', event: ev })}
                      className={`flex w-full items-center gap-1 truncate rounded border-l-2 px-1.5 py-0.5 text-left text-[11px] transition ${
                        ignored
                          ? 'border-dashed border-slate-600 bg-slate-900/60 text-slate-500 line-through opacity-60 hover:opacity-90'
                          : `${accent.border} bg-slate-800/90 text-slate-200 hover:bg-slate-700`
                      }`}
                      title={`${ev.title} (${ev.calendarName})`}
                    >
                      <span className="truncate">{ev.title}</span>
                    </button>
                  );
                })}

                {overflowCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onFocusDayWeek(day.dateKey)}
                    className="block w-full px-1 text-left text-[10px] font-medium text-indigo-400 hover:text-indigo-300"
                  >
                    +{overflowCount} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
