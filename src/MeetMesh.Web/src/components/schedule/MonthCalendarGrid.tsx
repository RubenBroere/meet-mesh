import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  type EventDateSpan,
  formatDateTimeRange,
  formatTimeOnly,
  getCalendarAccent,
  getEventDateSpan,
  getGroupDotColor,
  getWorkingRangesForDay,
  layoutSpanningBars,
  sliceIntervalToDayMinutes,
  type SpanningBarInput,
} from './scheduleUtils';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_VISIBLE_LANES = 4;

interface MonthPollChip {
  poll: SchedulePollOverlayDto;
  representativeSlot: SchedulePollSlotDto;
  bestVote: PollSlotVote;
  slotCount: number;
}

type MonthBarItem =
  | { kind: 'event'; event: ScheduleCalendarEventDto; span: EventDateSpan }
  | { kind: 'poll'; chip: MonthPollChip; dateKey: string };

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
  const [hoveredEventId, setHoveredEventId] = useState<string | null>(null);

  const visibleEvents = useMemo(
    () => (showIgnoredEvents ? events : events.filter((e) => e.countsAsBusy)),
    [events, showIgnoredEvents],
  );

  const eventSpans = useMemo(() => {
    const resolved: Array<{ event: ScheduleCalendarEventDto; span: EventDateSpan }> = [];
    for (const ev of visibleEvents) {
      const span = getEventDateSpan(ev.start, ev.end, timeZone);
      if (span) {
        resolved.push({ event: ev, span });
      }
    }
    return resolved;
  }, [visibleEvents, timeZone]);

  const weekRows = useMemo(() => {
    const rows: CalendarDayInfo[][] = [];
    for (let i = 0; i < days.length; i += 7) {
      rows.push(days.slice(i, i + 7));
    }

    return rows.map((weekDays) => {
      const dayMeta = weekDays.map((day) => {
        const ranges = getWorkingRangesForDay(
          day.dayOfWeekName,
          day.prevDayOfWeekName,
          workingWindows,
        );
        const workingState: 'Available' | 'Maybe' | 'None' = ranges.some(
          (r) => r.availability === 'Available',
        )
          ? 'Available'
          : ranges.some((r) => r.availability === 'Maybe')
            ? 'Maybe'
            : 'None';
        return {
          day,
          workingState,
        };
      });

      const inputs: SpanningBarInput<MonthBarItem>[] = [];

      for (const { event, span } of eventSpans) {
        const isSpanningOrAllDay = event.isAllDay || span.spansMultipleDays;
        inputs.push({
          item: { kind: 'event', event, span },
          startDateKey: span.startDateKey,
          endDateKey: span.endDateKey,
          sortPriority: isSpanningOrAllDay ? 0 : 2,
        });
      }

      for (const day of weekDays) {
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

          inputs.push({
            item: {
              kind: 'poll',
              dateKey: day.dateKey,
              chip: {
                poll,
                representativeSlot: best,
                bestVote: best.submittedVote,
                slotCount: matchingSlots.length,
              },
            },
            startDateKey: day.dateKey,
            endDateKey: day.dateKey,
            sortPriority: 1,
          });
        }
      }

      const layout = layoutSpanningBars(weekDays, inputs);
      const visibleBars = layout.bars.filter((bar) => bar.lane < MAX_VISIBLE_LANES);
      const overflowByCol = Array.from({ length: weekDays.length }, () => 0);
      for (const bar of layout.bars) {
        if (bar.lane >= MAX_VISIBLE_LANES) {
          for (let c = bar.startCol; c < bar.startCol + bar.spanCols; c++) {
            overflowByCol[c] = (overflowByCol[c] ?? 0) + 1;
          }
        }
      }
      const hasAnyOverflow = overflowByCol.some((count) => count > 0);

      return {
        weekKey: weekDays[0]?.dateKey ?? '',
        weekDays,
        dayMeta,
        visibleBars,
        overflowByCol,
        hasAnyOverflow,
      };
    });
  }, [days, timeZone, workingWindows, eventSpans, polls, showUnavailablePollSlots]);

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

      <div>
        {weekRows.map(({ weekKey, weekDays, dayMeta, visibleBars, overflowByCol, hasAnyOverflow }) => (
          <div
            key={weekKey}
            data-testid="month-week-row"
            className="relative min-h-[116px] border-b border-slate-800/70 last:border-b-0"
          >
            {/* Background 7-column day cells */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid grid-cols-7 divide-x divide-slate-800/70"
            >
              {dayMeta.map(({ day, workingState }) => (
                <div
                  key={day.dateKey}
                  className={
                    !day.inCurrentMonth
                      ? 'bg-slate-950/90 opacity-50'
                      : workingState === 'Available'
                        ? 'bg-slate-900/40'
                        : workingState === 'Maybe'
                          ? 'bg-amber-950/15'
                          : 'bg-slate-950/70'
                  }
                />
              ))}
            </div>

            {/* Foreground: day headers, spanning bars, overflow footer */}
            <div className="relative z-10 flex flex-col pb-1.5">
              <div className="grid grid-cols-7">
                {dayMeta.map(({ day, workingState }) => (
                  <div
                    key={day.dateKey}
                    className={`flex items-center justify-between px-1.5 pt-1.5 pb-1 ${
                      !day.inCurrentMonth ? 'opacity-50' : ''
                    }`}
                  >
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
                    {workingState !== 'None' && day.inCurrentMonth && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          workingState === 'Maybe' ? 'bg-amber-400/80' : 'bg-slate-600'
                        }`}
                        title={
                          workingState === 'Maybe' ? 'If needed working hours' : 'Working day'
                        }
                        aria-hidden="true"
                      />
                    )}
                  </div>
                ))}
              </div>

              {visibleBars.length > 0 && (
                <div className="grid grid-cols-7 gap-y-1">
                  {visibleBars.map((bar) => {
                    const gridStyle = {
                      gridColumn: `${bar.startCol + 1} / span ${bar.spanCols}`,
                      gridRow: bar.lane + 1,
                    };
                    const singleOutOfMonth =
                      bar.spanCols === 1 &&
                      !bar.continuesFromPrev &&
                      !bar.continuesToNext &&
                      !weekDays[bar.startCol]?.inCurrentMonth;

                    if (bar.item.kind === 'poll') {
                      const { poll, representativeSlot, bestVote } = bar.item.chip;
                      const voteStyle =
                        bestVote === 'Available'
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                          : bestVote === 'Maybe'
                            ? 'border-amber-400/50 border-dashed bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                            : 'border-rose-400/35 border-dotted bg-slate-800/60 text-slate-400 hover:bg-slate-800';
                      const isHighlighted = highlightedPollId === poll.pollId;

                      return (
                        <button
                          key={`p-${poll.pollId}-${bar.item.dateKey}`}
                          type="button"
                          style={gridStyle}
                          onClick={() =>
                            onSelectItem({ kind: 'pollSlot', poll, slot: representativeSlot })
                          }
                          className={`mx-1.5 flex min-w-0 items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition ${voteStyle} ${
                            isHighlighted ? 'ring-1 ring-white/80' : ''
                          } ${singleOutOfMonth ? 'opacity-55' : ''}`}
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

                    const { event: ev, span } = bar.item;
                    const accent = getCalendarAccent(ev.calendarKey);
                    const ignored = !ev.countsAsBusy;
                    const isHovered = hoveredEventId === ev.id;
                    const leftEdgeClasses = bar.continuesFromPrev
                      ? 'ml-0 rounded-l-none border-l-0'
                      : ignored
                        ? 'ml-1.5 rounded-l border-l-2 border-dashed'
                        : `ml-1.5 rounded-l border-l-2 ${accent.border}`;
                    const rightEdgeClasses = bar.continuesToNext
                      ? 'mr-0 rounded-r-none border-r-0'
                      : 'mr-1.5 rounded-r';
                    const showStartTime =
                      !ev.isAllDay && !bar.continuesFromPrev && span.startMinutes > 0;
                    const showEndTime =
                      !ev.isAllDay &&
                      span.spansMultipleDays &&
                      !bar.continuesToNext &&
                      span.endMinutes < 1440 &&
                      (bar.spanCols >= 2 || bar.continuesFromPrev);

                    return (
                      <button
                        key={`e-${ev.id}-${weekKey}`}
                        type="button"
                        style={gridStyle}
                        data-span-cols={bar.spanCols}
                        onClick={() => onSelectItem({ kind: 'event', event: ev })}
                        onMouseEnter={() => setHoveredEventId(ev.id)}
                        onMouseLeave={() =>
                          setHoveredEventId((cur) => (cur === ev.id ? null : cur))
                        }
                        className={`flex min-w-0 items-center justify-between gap-1 border border-slate-700/50 px-1.5 py-0.5 text-left text-[11px] transition ${leftEdgeClasses} ${rightEdgeClasses} ${
                          ignored
                            ? 'border-dashed border-slate-600 bg-slate-900/60 text-slate-500 line-through opacity-60 hover:opacity-90'
                            : isHovered
                              ? 'bg-slate-700 text-white ring-1 ring-white/40'
                              : 'bg-slate-800/90 text-slate-200 hover:bg-slate-700'
                        } ${singleOutOfMonth ? 'opacity-55' : ''}`}
                        title={`${ev.title} · ${ev.calendarName} · ${formatDateTimeRange(ev.start, ev.end, ev.isAllDay, timeZone)}`}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-1">
                          {bar.continuesFromPrev && (
                            <ChevronLeft
                              className="h-3 w-3 shrink-0 opacity-65"
                              aria-hidden="true"
                            />
                          )}
                          {showStartTime && (
                            <span className="shrink-0 text-[10px] tabular-nums opacity-75">
                              {formatTimeOnly(ev.start, timeZone)}
                            </span>
                          )}
                          <span className="truncate">{ev.title}</span>
                        </span>
                        {showEndTime && (
                          <span className="shrink-0 text-[10px] tabular-nums opacity-75">
                            {bar.spanCols >= 2
                              ? `Ends ${formatTimeOnly(ev.end, timeZone)}`
                              : `→ ${formatTimeOnly(ev.end, timeZone)}`}
                          </span>
                        )}
                        {bar.continuesToNext && (
                          <ChevronRight
                            className="h-3 w-3 shrink-0 opacity-65"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {hasAnyOverflow && (
                <div className="mt-1 grid grid-cols-7">
                  {weekDays.map((day, colIdx) => {
                    const overflowCount = overflowByCol[colIdx] ?? 0;
                    return (
                      <div key={day.dateKey} className="px-1.5">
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
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
