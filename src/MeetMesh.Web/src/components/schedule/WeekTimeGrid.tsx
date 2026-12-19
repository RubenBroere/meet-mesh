import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  DailyWorkingWindow,
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
import type { SelectedScheduleItem } from './ScheduleItemModal';
import {
  type CalendarDayInfo,
  type EventDateSpan,
  formatDateTimeRange,
  formatTimeOnly,
  formatTimeRange,
  getCalendarAccent,
  getEarliestWorkingHour,
  getEventBufferRangesForDay,
  getEventDateSpan,
  getGroupDotColor,
  getTimedEventDaySlice,
  getWorkingRangesForDay,
  getZonedParts,
  isBannerSpan,
  layoutSpanningBars,
  packOverlappingBlocks,
  sliceIntervalToDayMinutes,
  type SpanningBarInput,
  type TimedEventSegmentKind,
} from './scheduleUtils';

const HOUR_HEIGHT_PX = 52;
const DAY_HEIGHT_PX = HOUR_HEIGHT_PX * 24;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

interface PollOverlayEntry {
  poll: SchedulePollOverlayDto;
  slot: SchedulePollSlotDto;
}

interface TimedEventEntry {
  event: ScheduleCalendarEventDto;
  kind: TimedEventSegmentKind;
}

type BannerItem =
  | { kind: 'event'; event: ScheduleCalendarEventDto; span: EventDateSpan }
  | { kind: 'pollSlot'; poll: SchedulePollOverlayDto; slot: SchedulePollSlotDto; keySuffix: string };

interface Props {
  days: CalendarDayInfo[];
  timeZone: string;
  workingWindows: DailyWorkingWindow[];
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  showEventBuffers?: boolean;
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
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  showEventBuffers = true,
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
  const [hoveredEventId, setHoveredEventId] = useState<string | null>(null);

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

  const bannerLayout = useMemo(() => {
    const inputs: SpanningBarInput<BannerItem>[] = [];

    for (const ev of visibleEvents) {
      const span = getEventDateSpan(ev.start, ev.end, timeZone);
      if (!span || !isBannerSpan(ev.isAllDay, span)) continue;
      inputs.push({
        item: { kind: 'event', event: ev, span },
        startDateKey: span.startDateKey,
        endDateKey: span.endDateKey,
        sortPriority: span.spansMultipleDays ? 0 : 1,
      });
    }

    for (const poll of polls) {
      poll.slots.forEach((slot, idx) => {
        if (!slot.isAllDay) return;
        if (!showUnavailablePollSlots && slot.submittedVote === 'Unavailable') return;
        const span = getEventDateSpan(slot.start, slot.end, timeZone);
        if (!span) return;
        inputs.push({
          item: {
            kind: 'pollSlot',
            poll,
            slot,
            keySuffix: `${poll.pollId}-${slot.start}-${idx}`,
          },
          startDateKey: span.startDateKey,
          endDateKey: span.endDateKey,
          sortPriority: span.spansMultipleDays ? 0 : 2,
        });
      });
    }

    return layoutSpanningBars(days, inputs);
  }, [days, timeZone, visibleEvents, polls, showUnavailablePollSlots]);

  const dayColumns = useMemo(() => {
    return days.map((day) => {
      const workingRanges = getWorkingRangesForDay(
        day.dayOfWeekName,
        day.prevDayOfWeekName,
        workingWindows,
      );

      const eventBufferRanges = showEventBuffers
        ? getEventBufferRangesForDay(
            events,
            day.dateKey,
            timeZone,
            bufferBeforeMinutes,
            bufferAfterMinutes,
          )
        : [];

      const timedEventRaw: Array<{ item: TimedEventEntry; startMin: number; endMin: number }> = [];

      for (const ev of visibleEvents) {
        const slice = getTimedEventDaySlice(ev.start, ev.end, ev.isAllDay, day.dateKey, timeZone);
        if (slice) {
          timedEventRaw.push({
            item: { event: ev, kind: slice.kind },
            startMin: slice.startMin,
            endMin: slice.endMin,
          });
        }
      }

      const timedPollRaw: Array<{ item: PollOverlayEntry; startMin: number; endMin: number }> = [];

      for (const poll of polls) {
        for (const slot of poll.slots) {
          if (slot.isAllDay) continue;
          if (!showUnavailablePollSlots && slot.submittedVote === 'Unavailable') {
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
        eventBufferRanges,
        timedEvents: packOverlappingBlocks(timedEventRaw),
        timedPollSlots: packOverlappingBlocks(timedPollRaw),
      };
    });
  }, [
    days,
    timeZone,
    workingWindows,
    events,
    visibleEvents,
    polls,
    showUnavailablePollSlots,
    showEventBuffers,
    bufferBeforeMinutes,
    bufferAfterMinutes,
  ]);

  const hasAnyAllDay = bannerLayout.bars.length > 0;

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

          {/* All-day, Multi-day & Whole-day Poll Strip */}
          {hasAnyAllDay && (
            <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-start justify-end border-r border-slate-800/80 px-2 py-1.5 text-[10px] font-medium text-slate-500">
                All day
              </div>
              <div className="relative col-span-7 max-h-36 overflow-y-auto">
                {/* Background vertical day dividers */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 grid grid-cols-7"
                >
                  {days.map((day) => (
                    <div
                      key={day.dateKey}
                      className={`border-r border-slate-800/70 last:border-r-0 ${
                        day.isToday ? 'bg-indigo-500/5' : ''
                      }`}
                    />
                  ))}
                </div>

                {/* Connected spanning bars */}
                <div
                  data-testid="week-all-day-grid"
                  className="relative grid grid-cols-7 gap-y-1 py-1"
                >
                  {bannerLayout.bars.map((bar) => {
                    const gridStyle = {
                      gridColumn: `${bar.startCol + 1} / span ${bar.spanCols}`,
                      gridRow: bar.lane + 1,
                    };
                    const leftEdgeClasses = bar.continuesFromPrev
                      ? 'ml-0 rounded-l-none'
                      : 'ml-1 rounded-l';
                    const rightEdgeClasses = bar.continuesToNext
                      ? 'mr-0 rounded-r-none'
                      : 'mr-1 rounded-r';

                    if (bar.item.kind === 'event') {
                      const { event: ev, span } = bar.item;
                      const accent = getCalendarAccent(ev.calendarKey);
                      const ignored = !ev.countsAsBusy;
                      const isHovered = hoveredEventId === ev.id;
                      const isTimedMultiDay = !ev.isAllDay;
                      const showStartTime =
                        isTimedMultiDay && !bar.continuesFromPrev && span.startMinutes > 0;
                      const showEndTime =
                        isTimedMultiDay && !bar.continuesToNext && span.endMinutes < 1440;
                      const leftAccentClass = bar.continuesFromPrev
                        ? 'border-l-0'
                        : ignored
                          ? 'border-l-2 border-dashed'
                          : `border-l-2 ${accent.border}`;

                      return (
                        <button
                          key={`banner-ev-${ev.id}`}
                          type="button"
                          style={gridStyle}
                          data-span-cols={bar.spanCols}
                          onClick={() => onSelectItem({ kind: 'event', event: ev })}
                          onMouseEnter={() => setHoveredEventId(ev.id)}
                          onMouseLeave={() =>
                            setHoveredEventId((cur) => (cur === ev.id ? null : cur))
                          }
                          className={`flex min-w-0 items-center justify-between gap-1.5 border border-slate-700/60 px-1.5 py-0.5 text-left text-[11px] font-medium transition ${leftEdgeClasses} ${rightEdgeClasses} ${leftAccentClass} ${
                            bar.continuesToNext ? 'border-r-0' : ''
                          } ${
                            ignored
                              ? 'border-dashed border-slate-600 bg-slate-900/60 text-slate-500 line-through opacity-65 hover:opacity-90'
                              : isHovered
                                ? 'bg-slate-700 text-white ring-1 ring-white/40'
                                : 'bg-slate-800/95 text-slate-100 hover:bg-slate-700'
                          }`}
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
                              <span className="shrink-0 text-[10px] font-normal tabular-nums opacity-75">
                                {formatTimeOnly(ev.start, timeZone)}
                              </span>
                            )}
                            <span className="truncate">{ev.title}</span>
                          </span>
                          {showEndTime && (bar.spanCols >= 2 || !showStartTime) && (
                            <span className="shrink-0 text-[10px] font-normal tabular-nums opacity-75">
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
                    }

                    const { poll, slot, keySuffix } = bar.item;
                    const voteClasses =
                      slot.submittedVote === 'Available'
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        : slot.submittedVote === 'Maybe'
                          ? 'border-amber-400/60 border-dashed bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-rose-400/40 border-dotted bg-slate-800/60 text-slate-400 hover:bg-slate-800';
                    const isHighlighted = highlightedPollId === poll.pollId;

                    return (
                      <button
                        key={`banner-poll-${keySuffix}`}
                        type="button"
                        style={gridStyle}
                        data-span-cols={bar.spanCols}
                        onClick={() => onSelectItem({ kind: 'pollSlot', poll, slot })}
                        className={`flex min-w-0 items-center gap-1 border px-1.5 py-0.5 text-left text-[11px] font-medium transition ${leftEdgeClasses} ${rightEdgeClasses} ${voteClasses} ${
                          isHighlighted ? 'ring-1 ring-white/80' : ''
                        }`}
                        title={`${poll.title} · ${slot.submittedVote}`}
                      >
                        {bar.continuesFromPrev && (
                          <ChevronLeft className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
                        )}
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{poll.title}</span>
                        {bar.continuesToNext && (
                          <ChevronRight
                            className="ml-auto h-3 w-3 shrink-0 opacity-65"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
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
                    {/* Working-hours highlights (Yes vs. Maybe) */}
                    {col.workingRanges.map((range, idx) => (
                      <div
                        key={idx}
                        aria-hidden="true"
                        data-testid="working-hours-band"
                        data-working-availability={range.availability}
                        className={`pointer-events-none absolute right-0 left-0 ${
                          range.availability === 'Maybe'
                            ? 'bg-hatch-maybe-subtle border-y border-amber-400/20'
                            : 'bg-slate-800/35'
                        }`}
                        style={{
                          top: `${(range.startMin / 60) * HOUR_HEIGHT_PX}px`,
                          height: `${((range.endMin - range.startMin) / 60) * HOUR_HEIGHT_PX}px`,
                        }}
                      />
                    ))}

                    {/* In-between-events buffer zones */}
                    {col.eventBufferRanges.map((range, idx) => (
                      <div
                        key={`buf-${idx}`}
                        aria-hidden="true"
                        data-testid="event-buffer-band"
                        className="bg-hatch-buffer pointer-events-none absolute right-0 left-0 z-[5] border-y border-dashed border-slate-500/35"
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
                      const { event: ev, kind } = block.item;
                      const accent = getCalendarAccent(ev.calendarKey);
                      const ignored = !ev.countsAsBusy;
                      const isHovered = hoveredEventId === ev.id;
                      const isStartContinuation =
                        kind === 'multiDayStart' || kind === 'overnightStart';
                      const isEndContinuation = kind === 'multiDayEnd' || kind === 'overnightEnd';
                      const topPx = (block.startMin / 60) * HOUR_HEIGHT_PX;
                      const heightPx = Math.max(
                        20,
                        ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT_PX,
                      );
                      const adjustedTopPx = isEndContinuation ? topPx : topPx + 1;
                      const adjustedHeightPx =
                        isStartContinuation || isEndContinuation ? heightPx - 1 : heightPx - 2;
                      // Leave a slim right edge when polls exist on the same day so underlying poll overlays stay visible & clickable
                      const rightReservePx = hasPollsOnDay ? 12 : 4;
                      const widthPct = 100 / block.totalColumns;
                      const leftPct = block.column * widthPct;

                      const edgeShapeClasses = isStartContinuation
                        ? 'rounded-t-md rounded-b-none border-b-0'
                        : isEndContinuation
                          ? 'rounded-b-md rounded-t-none border-t-0'
                          : 'rounded-md';

                      const timeLabel =
                        kind === 'multiDayStart'
                          ? `Starts ${formatTimeOnly(ev.start, timeZone)} →`
                          : kind === 'multiDayEnd'
                            ? `→ Ends ${formatTimeOnly(ev.end, timeZone)}`
                            : kind === 'overnightStart'
                              ? `${formatTimeOnly(ev.start, timeZone)} →`
                              : kind === 'overnightEnd'
                                ? `→ ${formatTimeOnly(ev.end, timeZone)}`
                                : formatTimeRange(ev.start, ev.end, timeZone);

                      return (
                        <button
                          key={`timed-ev-${ev.id}-${col.day.dateKey}`}
                          type="button"
                          data-segment-kind={kind}
                          onClick={() => onSelectItem({ kind: 'event', event: ev })}
                          onMouseEnter={() => setHoveredEventId(ev.id)}
                          onMouseLeave={() =>
                            setHoveredEventId((cur) => (cur === ev.id ? null : cur))
                          }
                          style={{
                            top: `${adjustedTopPx}px`,
                            height: `${adjustedHeightPx}px`,
                            left: `calc(${leftPct}% + 3px)`,
                            width: `calc(${widthPct}% - ${block.column === block.totalColumns - 1 ? rightReservePx + 3 : 5}px)`,
                          }}
                          title={`${ev.title} · ${ev.calendarName} · ${formatDateTimeRange(ev.start, ev.end, ev.isAllDay, timeZone)}`}
                          className={`absolute z-20 flex flex-col justify-start overflow-clip border-l-[3px] px-1.5 py-0.5 text-left shadow-sm transition ${edgeShapeClasses} ${
                            ignored
                              ? 'border border-dashed border-slate-600/80 bg-slate-900/75 text-slate-400 line-through opacity-55 hover:opacity-90'
                              : isHovered
                                ? `${accent.border} border border-slate-500 bg-slate-700/95 text-white ring-1 ring-white/40`
                                : `${accent.border} border border-slate-700/80 bg-slate-800/95 text-slate-100 hover:bg-slate-700/95`
                          }`}
                        >
                          <div className="sticky top-1 w-full min-w-0">
                            <div className="truncate text-[11px] leading-tight font-medium">
                              {ev.title}
                            </div>
                            {heightPx >= 36 && (
                              <div className="truncate text-[10px] leading-tight text-slate-400 tabular-nums">
                                {timeLabel}
                              </div>
                            )}
                          </div>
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
