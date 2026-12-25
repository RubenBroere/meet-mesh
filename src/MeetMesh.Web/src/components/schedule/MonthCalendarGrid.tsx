import { useMemo, useState } from 'react';
import type {
  DailyWorkingWindow,
  PollSlotVote,
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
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
  type SelectedScheduleItem,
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
  selectedItem?: SelectedScheduleItem | null;
  onSelectItem: (item: SelectedScheduleItem) => void;
  onFocusDayWeek: (dateKey: string) => void;
}

function votePriority(vote: PollSlotVote): number {
  if (vote === 'Available') return 3;
  if (vote === 'Maybe') return 2;
  return 1;
}

function getPollChipStyle(vote: PollSlotVote): string {
  switch (vote) {
    case 'Available':
      return 'border-available-slot-border border-l-available-bar bg-available-slot-bg text-available-ink hover:border-available-bar';
    case 'Maybe':
      return 'border-maybe-slot-border border-l-transparent bg-maybe-slot-bg text-maybe-ink maybe-left-accent hover:border-maybe-bar hover:border-l-transparent';
    case 'Unavailable':
      return 'border-conflict-slot-border border-l-conflict-bar bg-conflict-slot-bg text-conflict-ink hover:border-conflict-bar';
  }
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
  selectedItem = null,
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
    <div className="border-b border-hairline bg-canvas">
      <div className="grid grid-cols-7 border-b border-border-strong bg-surface">
        {WEEKDAY_HEADERS.map((label) => (
          <div
            key={label}
            className="border-r border-hairline px-2 py-2 text-center font-mono text-[10px] font-bold tracking-[0.07em] text-ink-muted uppercase last:border-r-0"
          >
            {label}
          </div>
        ))}
      </div>

      <div>
        {weekRows.map(
          ({ weekKey, weekDays, dayMeta, visibleBars, overflowByCol, hasAnyOverflow }) => (
            <div
              key={weekKey}
              data-testid="month-week-row"
              className="relative min-h-[116px] border-b border-hairline last:border-b-0"
            >
              {/* Background 7-column hairline cells */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 grid grid-cols-7 divide-x divide-hairline"
              >
                {dayMeta.map(({ day, workingState }) => (
                  <div
                    key={day.dateKey}
                    className={
                      day.isToday
                        ? 'border-t-2 border-t-accent bg-today'
                        : !day.inCurrentMonth
                          ? 'bg-well'
                          : workingState === 'Available'
                            ? 'bg-canvas'
                            : workingState === 'Maybe'
                              ? 'maybe-hours-hatch-subtle'
                              : 'off-hours-hatch'
                    }
                  />
                ))}
              </div>

              {/* Foreground: day numerals, spanning bars, overflow footer */}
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
                        className={`num inline-flex h-6 min-w-6 items-center justify-center rounded-[var(--radius-chip)] px-1 font-mono text-[12px] font-bold transition ${
                          day.isToday
                            ? 'text-accent-text hover:bg-elevated'
                            : day.inCurrentMonth
                              ? 'text-ink-primary hover:bg-elevated'
                              : 'text-ink-muted hover:bg-elevated'
                        }`}
                      >
                        {day.day}
                      </button>
                      {workingState === 'Maybe' && day.inCurrentMonth && (
                        <span
                          className="h-[6px] w-[6px] rounded-[var(--radius-chip)] bg-maybe-bar"
                          title="If needed working hours"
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
                        const isHighlighted =
                          highlightedPollId === poll.pollId ||
                          (selectedItem?.kind === 'pollSlot' &&
                            selectedItem.poll.pollId === poll.pollId &&
                            selectedItem.slot.start === representativeSlot.start);

                        return (
                          <button
                            key={`p-${poll.pollId}-${bar.item.dateKey}`}
                            type="button"
                            style={gridStyle}
                            onClick={() =>
                              onSelectItem({ kind: 'pollSlot', poll, slot: representativeSlot })
                            }
                            className={`mx-1 flex min-w-0 items-center gap-1 truncate rounded-[var(--radius-control)] border border-l-[3px] px-1.5 py-0.5 text-left text-[11px] font-medium transition ${getPollChipStyle(bestVote)} ${
                              isHighlighted ? 'outline-2 -outline-offset-1 outline-accent' : ''
                            } ${singleOutOfMonth ? 'opacity-55' : ''}`}
                            title={`${poll.title} · ${bestVote}`}
                          >
                            <span
                              className="h-[6px] w-[6px] shrink-0 rounded-[var(--radius-chip)]"
                              style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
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
                      const isSelected =
                        selectedItem?.kind === 'event' && selectedItem.event.id === ev.id;
                      const leftEdgeClasses = bar.continuesFromPrev
                        ? 'ml-0 rounded-l-none border-l-0'
                        : 'ml-1 rounded-l-[var(--radius-control)] border-l-[3px]';
                      const rightEdgeClasses = bar.continuesToNext
                        ? 'mr-0 rounded-r-none border-r-0'
                        : 'mr-1 rounded-r-[var(--radius-control)]';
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
                          style={{
                            ...gridStyle,
                            backgroundColor: ignored ? '#17181B' : accent.surface,
                            borderLeftColor: bar.continuesFromPrev
                              ? undefined
                              : ignored
                                ? '#898782'
                                : accent.bar,
                          }}
                          data-span-cols={bar.spanCols}
                          onClick={() => onSelectItem({ kind: 'event', event: ev })}
                          onMouseEnter={() => setHoveredEventId(ev.id)}
                          onMouseLeave={() =>
                            setHoveredEventId((cur) => (cur === ev.id ? null : cur))
                          }
                          className={`flex min-w-0 items-center justify-between gap-1 border px-1.5 py-0.5 text-left text-[11px] transition ${leftEdgeClasses} ${rightEdgeClasses} ${
                            ignored
                              ? 'border-dashed border-border-strong text-ink-muted line-through'
                              : isHovered
                                ? 'border-border-hover text-ink-primary'
                                : 'border-hairline text-ink-primary hover:border-border-hover'
                          } ${isSelected ? 'outline-2 -outline-offset-1 outline-accent' : ''} ${
                            singleOutOfMonth ? 'opacity-55' : ''
                          }`}
                          title={`${ev.title} · ${ev.calendarName} · ${formatDateTimeRange(ev.start, ev.end, ev.isAllDay, timeZone)}`}
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-1">
                            {bar.continuesFromPrev && (
                              <span
                                aria-hidden="true"
                                className="shrink-0 text-[12px] leading-none text-ink-muted"
                              >
                                ‹
                              </span>
                            )}
                            {showStartTime && (
                              <span className="num shrink-0 font-mono text-[10px] text-ink-secondary">
                                {formatTimeOnly(ev.start, timeZone)}
                              </span>
                            )}
                            <span className="truncate">{ev.title}</span>
                          </span>
                          {showEndTime && (
                            <span className="num shrink-0 font-mono text-[10px] text-ink-secondary">
                              {bar.spanCols >= 2
                                ? `Ends ${formatTimeOnly(ev.end, timeZone)}`
                                : `→ ${formatTimeOnly(ev.end, timeZone)}`}
                            </span>
                          )}
                          {bar.continuesToNext && (
                            <span
                              aria-hidden="true"
                              className="shrink-0 text-[12px] leading-none text-ink-muted"
                            >
                              ›
                            </span>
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
                              className="block w-full px-1 text-left font-mono text-[10px] font-medium text-accent-text hover:underline"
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
          ),
        )}
      </div>
    </div>
  );
}
