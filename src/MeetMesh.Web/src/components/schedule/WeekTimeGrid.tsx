import { useEffect, useMemo, useRef } from 'react';
import type {
  DailyWorkingWindow,
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
import type { SelectedScheduleItem } from './ScheduleItemModal';
import {
  type CalendarDayInfo,
  doesAllDayOverlapDate,
  formatTimeRange,
  getCalendarAccent,
  getEarliestWorkingHour,
  getGroupDotColor,
  getWorkingRangesForDay,
  getZonedParts,
  packOverlappingBlocks,
  sliceIntervalToDayMinutes,
} from './scheduleUtils';

const HOUR_HEIGHT_PX = 52;
const DAY_HEIGHT_PX = HOUR_HEIGHT_PX * 24;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

interface PollOverlayEntry {
  poll: SchedulePollOverlayDto;
  slot: SchedulePollSlotDto;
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
}

export function WeekTimeGrid({
  days,
  timeZone,
  workingWindows,
  events,
  polls,
  showIgnoredEvents,
  showUnavailablePollSlots,
  highlightedPollId,
  onSelectItem,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasScrolledRef = useRef(false);
  const lastScrolledHighlightRef = useRef<string | null>(null);

  const earliestWorkingHour = useMemo(
    () => getEarliestWorkingHour(workingWindows),
    [workingWindows],
  );

  const highlightedPollEarliestHour = useMemo(() => {
    if (!highlightedPollId) return null;
    const targetPoll = polls.find((p) => p.pollId === highlightedPollId);
    if (!targetPoll) return null;

    let earliestMin: number | null = null;
    for (const day of days) {
      for (const slot of targetPoll.slots) {
        if (slot.isAllDay) continue;
        if (!showUnavailablePollSlots && slot.submittedVote === 'Unavailable') continue;
        const slice = sliceIntervalToDayMinutes(slot.start, slot.end, day.dateKey, timeZone);
        if (slice && (earliestMin === null || slice.startMin < earliestMin)) {
          earliestMin = slice.startMin;
        }
      }
    }

    if (earliestMin === null) return null;
    return Math.max(0, Math.min(18, Math.floor(earliestMin / 60) - 1));
  }, [highlightedPollId, polls, days, showUnavailablePollSlots, timeZone]);

  useEffect(() => {
    if (!scrollRef.current) return;

    if (highlightedPollId && highlightedPollEarliestHour !== null) {
      if (lastScrolledHighlightRef.current !== highlightedPollId) {
        scrollRef.current.scrollTop = highlightedPollEarliestHour * HOUR_HEIGHT_PX;
        lastScrolledHighlightRef.current = highlightedPollId;
        hasScrolledRef.current = true;
      }
      return;
    }

    if (!highlightedPollId) {
      lastScrolledHighlightRef.current = null;
    }

    if (!hasScrolledRef.current) {
      scrollRef.current.scrollTop = earliestWorkingHour * HOUR_HEIGHT_PX;
      hasScrolledRef.current = true;
    }
  }, [earliestWorkingHour, highlightedPollId, highlightedPollEarliestHour]);

  const visibleEvents = useMemo(
    () => (showIgnoredEvents ? events : events.filter((e) => e.countsAsBusy)),
    [events, showIgnoredEvents],
  );

  const dayColumns = useMemo(() => {
    return days.map((day) => {
      const workingRanges = getWorkingRangesForDay(
        day.dayOfWeekName,
        day.prevDayOfWeekName,
        workingWindows,
      );

      const allDayEvents: ScheduleCalendarEventDto[] = [];
      const timedEventRaw: Array<{ item: ScheduleCalendarEventDto; startMin: number; endMin: number }> =
        [];

      for (const ev of visibleEvents) {
        if (ev.isAllDay) {
          if (doesAllDayOverlapDate(ev.start, ev.end, day.dateKey, timeZone)) {
            allDayEvents.push(ev);
          }
          continue;
        }
        const slice = sliceIntervalToDayMinutes(ev.start, ev.end, day.dateKey, timeZone);
        if (slice) {
          timedEventRaw.push({ item: ev, startMin: slice.startMin, endMin: slice.endMin });
        }
      }

      const allDayPollSlots: PollOverlayEntry[] = [];
      const timedPollRaw: Array<{ item: PollOverlayEntry; startMin: number; endMin: number }> = [];

      for (const poll of polls) {
        for (const slot of poll.slots) {
          if (!showUnavailablePollSlots && slot.submittedVote === 'Unavailable') {
            continue;
          }

          if (slot.isAllDay) {
            if (doesAllDayOverlapDate(slot.start, slot.end, day.dateKey, timeZone)) {
              allDayPollSlots.push({ poll, slot });
            }
            continue;
          }

          const slice = sliceIntervalToDayMinutes(slot.start, slot.end, day.dateKey, timeZone);
          if (slice) {
            timedPollRaw.push({
              item: { poll, slot },
              startMin: slice.startMin,
              endMin: slice.endMin,
            });
          }
        }
      }

      return {
        day,
        workingRanges,
        allDayEvents,
        allDayPollSlots,
        timedEvents: packOverlappingBlocks(timedEventRaw),
        timedPollSlots: packOverlappingBlocks(timedPollRaw),
      };
    });
  }, [days, timeZone, workingWindows, visibleEvents, polls, showUnavailablePollSlots]);

  const hasAnyAllDay = dayColumns.some(
    (col) => col.allDayEvents.length > 0 || col.allDayPollSlots.length > 0,
  );

  const nowParts = getZonedParts(new Date(), timeZone);
  const nowMinutes = nowParts.hour * 60 + nowParts.minute;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      <div className="overflow-x-auto">
        <div className="min-w-[740px]">
          {/* Sticky Day Headers */}
          <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-slate-800 bg-slate-900/95">
            <div className="border-r border-slate-800/80 px-2 py-2.5 text-[10px] font-medium text-slate-500">
              {timeZone.split('/').pop()?.replace(/_/g, ' ')}
            </div>
            {days.map((day) => (
              <div
                key={day.dateKey}
                className={`flex items-center justify-center gap-1.5 border-r border-slate-800/70 px-2 py-2.5 text-xs last:border-r-0 ${
                  day.isToday ? 'bg-indigo-500/10' : ''
                }`}
              >
                <span className={day.isToday ? 'font-semibold text-indigo-300' : 'text-slate-400'}>
                  {day.shortLabel}
                </span>
                <span
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                    day.isToday
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-200'
                  }`}
                >
                  {day.day}
                </span>
              </div>
            ))}
          </div>

          {/* All-day & Whole-day Poll Strip */}
          {hasAnyAllDay && (
            <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-start justify-end border-r border-slate-800/80 px-2 py-1.5 text-[10px] font-medium text-slate-500">
                All day
              </div>
              {dayColumns.map((col) => (
                <div
                  key={col.day.dateKey}
                  className="space-y-1 border-r border-slate-800/70 p-1 last:border-r-0"
                >
                  {col.allDayEvents.map((ev) => {
                    const accent = getCalendarAccent(ev.calendarKey);
                    const ignored = !ev.countsAsBusy;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onSelectItem({ kind: 'event', event: ev })}
                        className={`block w-full truncate rounded border-l-2 px-1.5 py-0.5 text-left text-[11px] font-medium transition ${
                          ignored
                            ? 'border-dashed border-slate-600 bg-slate-900/60 text-slate-500 line-through opacity-65 hover:opacity-90'
                            : `${accent.border} bg-slate-800/95 text-slate-100 hover:bg-slate-700`
                        }`}
                        title={`${ev.title} (${ev.calendarName})`}
                      >
                        {ev.title}
                      </button>
                    );
                  })}

                  {col.allDayPollSlots.map(({ poll, slot }, idx) => {
                    const voteClasses =
                      slot.submittedVote === 'Available'
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        : slot.submittedVote === 'Maybe'
                          ? 'border-amber-400/60 border-dashed bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-rose-400/40 border-dotted bg-slate-800/60 text-slate-400 hover:bg-slate-800';
                    const isHighlighted = highlightedPollId === poll.pollId;
                    return (
                      <button
                        key={`${poll.pollId}-${slot.start}-${idx}`}
                        type="button"
                        onClick={() => onSelectItem({ kind: 'pollSlot', poll, slot })}
                        className={`flex w-full items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition ${voteClasses} ${
                          isHighlighted ? 'ring-1 ring-white/80' : ''
                        }`}
                        title={`${poll.title} · ${slot.submittedVote}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{poll.title}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Scrollable 24-Hour Grid */}
          <div ref={scrollRef} className="max-h-[66vh] overflow-y-auto">
            <div
              className="relative grid grid-cols-[56px_repeat(7,minmax(0,1fr))]"
              style={{ height: `${DAY_HEIGHT_PX}px` }}
            >
              {/* Time Axis */}
              <div className="relative border-r border-slate-800/80 bg-slate-950/50">
                {HOURS.map((hour) => (
                  <div
                    key={hour}
                    className="absolute right-2 -translate-y-1/2 text-[10px] font-medium text-slate-500 tabular-nums"
                    style={{ top: `${hour * HOUR_HEIGHT_PX}px` }}
                  >
                    {hour > 0 ? `${String(hour).padStart(2, '0')}:00` : ''}
                  </div>
                ))}
              </div>

              {/* 7 Day Columns */}
              {dayColumns.map((col) => {
                const hasPollsOnDay = col.timedPollSlots.length > 0;
                return (
                  <div
                    key={col.day.dateKey}
                    className="relative border-r border-slate-800/70 bg-slate-950/75 last:border-r-0"
                    style={{ height: `${DAY_HEIGHT_PX}px` }}
                  >
                    {/* Working-hours highlights */}
                    {col.workingRanges.map((range, idx) => (
                      <div
                        key={idx}
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 left-0 bg-slate-800/35"
                        style={{
                          top: `${(range.startMin / 60) * HOUR_HEIGHT_PX}px`,
                          height: `${((range.endMin - range.startMin) / 60) * HOUR_HEIGHT_PX}px`,
                        }}
                      />
                    ))}

                    {/* Hourly horizontal gridlines */}
                    {HOURS.map((hour) => (
                      <div
                        key={hour}
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 left-0 border-t border-slate-800/50"
                        style={{ top: `${hour * HOUR_HEIGHT_PX}px` }}
                      />
                    ))}

                    {/* Layer 1: Poll Availability Overlay Bands */}
                    {col.timedPollSlots.map((block, idx) => {
                      const { poll, slot } = block.item;
                      const topPx = (block.startMin / 60) * HOUR_HEIGHT_PX;
                      const heightPx = Math.max(
                        18,
                        ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT_PX,
                      );
                      const widthPct = 100 / block.totalColumns;
                      const leftPct = block.column * widthPct;
                      const isHighlighted = highlightedPollId === poll.pollId;

                      const styleByVote =
                        slot.submittedVote === 'Available'
                          ? 'border-emerald-400/55 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/22'
                          : slot.submittedVote === 'Maybe'
                            ? 'border-amber-400/60 border-dashed bg-amber-500/14 text-amber-200 hover:bg-amber-500/24'
                            : 'border-rose-400/35 border-dotted bg-rose-950/20 text-slate-400 hover:bg-rose-950/35';

                      const barByVote =
                        slot.submittedVote === 'Available'
                          ? 'border-l-emerald-400'
                          : slot.submittedVote === 'Maybe'
                            ? 'border-l-amber-400'
                            : 'border-l-rose-400/60';

                      return (
                        <button
                          key={`poll-${poll.pollId}-${slot.start}-${idx}`}
                          type="button"
                          onClick={() => onSelectItem({ kind: 'pollSlot', poll, slot })}
                          style={{
                            top: `${topPx + 1}px`,
                            height: `${heightPx - 2}px`,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                          }}
                          title={`${poll.title} (${slot.submittedVote}) · ${formatTimeRange(slot.start, slot.end, timeZone)}`}
                          className={`absolute z-10 overflow-hidden rounded-md border border-l-[3px] px-1.5 py-0.5 text-left transition ${styleByVote} ${barByVote} ${
                            isHighlighted ? 'z-30 ring-2 ring-white/80' : ''
                          }`}
                        >
                          <div className="flex items-center gap-1 truncate text-[10px] leading-tight font-semibold">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{poll.title}</span>
                          </div>
                          {heightPx >= 34 && (
                            <div className="truncate text-[10px] leading-tight opacity-75">
                              {slot.submittedVote === 'Available'
                                ? 'Available'
                                : slot.submittedVote === 'Maybe'
                                  ? 'If needed'
                                  : 'Unavailable'}
                            </div>
                          )}
                        </button>
                      );
                    })}

                    {/* Layer 2: Synced Calendar Events */}
                    {col.timedEvents.map((block) => {
                      const ev = block.item;
                      const accent = getCalendarAccent(ev.calendarKey);
                      const ignored = !ev.countsAsBusy;
                      const topPx = (block.startMin / 60) * HOUR_HEIGHT_PX;
                      const heightPx = Math.max(
                        20,
                        ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT_PX,
                      );
                      // Leave a slim right edge when polls exist on the same day so underlying poll overlays stay visible & clickable
                      const rightReservePx = hasPollsOnDay ? 12 : 4;
                      const widthPct = 100 / block.totalColumns;
                      const leftPct = block.column * widthPct;

                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectItem({ kind: 'event', event: ev })}
                          style={{
                            top: `${topPx + 1}px`,
                            height: `${heightPx - 2}px`,
                            left: `calc(${leftPct}% + 3px)`,
                            width: `calc(${widthPct}% - ${block.column === block.totalColumns - 1 ? rightReservePx + 3 : 5}px)`,
                          }}
                          title={`${ev.title} · ${ev.calendarName} · ${formatTimeRange(ev.start, ev.end, timeZone)}`}
                          className={`absolute z-20 overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left shadow-sm transition ${
                            ignored
                              ? 'border border-dashed border-slate-600/80 bg-slate-900/75 text-slate-400 line-through opacity-55 hover:opacity-90'
                              : `${accent.border} border border-slate-700/80 bg-slate-800/95 text-slate-100 hover:bg-slate-700/95`
                          }`}
                        >
                          <div className="truncate text-[11px] leading-tight font-medium">
                            {ev.title}
                          </div>
                          {heightPx >= 36 && (
                            <div className="truncate text-[10px] leading-tight text-slate-400">
                              {formatTimeRange(ev.start, ev.end, timeZone)}
                            </div>
                          )}
                        </button>
                      );
                    })}

                    {/* Current-time indicator line */}
                    {col.day.isToday && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 left-0 z-30 flex items-center"
                        style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT_PX}px` }}
                      >
                        <span className="-ml-1 h-2 w-2 rounded-full bg-indigo-400" />
                        <span className="h-[1.5px] flex-1 bg-indigo-400/90" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
