import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DailyWorkingWindow,
  PollSlotVote,
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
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
  getOffHoursRangesForDay,
  getShortTimeZoneLabel,
  getTimedEventDaySlice,
  getWorkingRangesForDay,
  getZonedParts,
  isBannerSpan,
  layoutSpanningBars,
  packOverlappingBlocks,
  type SelectedScheduleItem,
  sliceIntervalToDayMinutes,
  type SpanningBarInput,
  type TimedEventSegmentKind,
} from './scheduleUtils';

const HOUR_HEIGHT_PX = 46;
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
  | {
      kind: 'pollSlot';
      poll: SchedulePollOverlayDto;
      slot: SchedulePollSlotDto;
      keySuffix: string;
    };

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
  selectedItem?: SelectedScheduleItem | null;
  onSelectItem: (item: SelectedScheduleItem) => void;
}

function getPollSlotClasses(vote: PollSlotVote): string {
  switch (vote) {
    case 'Available':
      return 'border-available-slot-border border-l-available-bar bg-available-slot-bg text-available-ink hover:border-available-bar';
    case 'Maybe':
      return 'border-maybe-slot-border border-l-transparent bg-maybe-slot-bg text-maybe-ink maybe-left-accent hover:border-maybe-bar hover:border-l-transparent';
    case 'Unavailable':
      return 'border-conflict-slot-border border-l-conflict-bar bg-conflict-slot-bg text-conflict-ink hover:border-conflict-bar';
  }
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
  selectedItem = null,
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
      const offHoursRanges = getOffHoursRangesForDay(workingRanges);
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
        offHoursRanges,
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
  const hasTodayInWeek = days.some((d) => d.isToday);
  const nowDate = new Date();
  const nowParts = getZonedParts(nowDate, timeZone);
  const nowMinutes = nowParts.hour * 60 + nowParts.minute;
  const nowLabel = `${String(nowParts.hour).padStart(2, '0')}:${String(nowParts.minute).padStart(2, '0')}`;
  const shortTz = getShortTimeZoneLabel(timeZone, nowDate);

  const isSelectedEvent = (id: string) =>
    selectedItem?.kind === 'event' && selectedItem.event.id === id;
  const isSelectedSlot = (pollId: string, start: string) =>
    selectedItem?.kind === 'pollSlot' &&
    selectedItem.poll.pollId === pollId &&
    selectedItem.slot.start === start;

  return (
    <div className="border-b border-hairline bg-canvas">
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          {/* Sticky Day Headers */}
          <div className="sticky top-0 z-10 grid grid-cols-[50px_repeat(7,minmax(0,1fr))] border-b border-border-strong bg-surface">
            <div className="flex items-center justify-center border-r border-hairline px-1 py-2 font-mono text-[10px] font-medium text-ink-muted">
              {shortTz}
            </div>
            {days.map((day) => (
              <div
                key={day.dateKey}
                className={`flex items-baseline justify-between border-r border-hairline px-2 py-2 last:border-r-0 ${
                  day.isToday ? 'border-t-2 border-t-accent bg-today pt-1.5' : ''
                }`}
              >
                <span className="text-[11px] font-medium text-ink-secondary">{day.shortLabel}</span>
                <span
                  className={`num font-mono text-[13px] font-bold ${
                    day.isToday ? 'text-accent-text' : 'text-ink-primary'
                  }`}
                >
                  {day.day}
                </span>
              </div>
            ))}
          </div>

          {/* All-day, Multi-day & Whole-day Poll Strip */}
          {hasAnyAllDay && (
            <div className="grid grid-cols-[50px_repeat(7,minmax(0,1fr))] border-b border-border-strong bg-surface">
              <div className="flex items-start justify-end border-r border-hairline px-1.5 py-1.5 font-mono text-[10px] text-ink-muted">
                All
              </div>
              <div className="relative col-span-7 max-h-36 overflow-y-auto bg-canvas">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 grid grid-cols-7"
                >
                  {days.map((day) => (
                    <div
                      key={day.dateKey}
                      className={`border-r border-hairline last:border-r-0 ${
                        day.isToday ? 'bg-today/40' : ''
                      }`}
                    />
                  ))}
                </div>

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
                      : 'ml-1 rounded-l-[var(--radius-control)]';
                    const rightEdgeClasses = bar.continuesToNext
                      ? 'mr-0 rounded-r-none'
                      : 'mr-1 rounded-r-[var(--radius-control)]';

                    if (bar.item.kind === 'event') {
                      const { event: ev, span } = bar.item;
                      const accent = getCalendarAccent(ev.calendarKey);
                      const ignored = !ev.countsAsBusy;
                      const isHovered = hoveredEventId === ev.id;
                      const isSelected = isSelectedEvent(ev.id);
                      const isTimedMultiDay = !ev.isAllDay;
                      const showStartTime =
                        isTimedMultiDay && !bar.continuesFromPrev && span.startMinutes > 0;
                      const showEndTime =
                        isTimedMultiDay && !bar.continuesToNext && span.endMinutes < 1440;

                      return (
                        <button
                          key={`banner-ev-${ev.id}`}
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
                          className={`flex min-w-0 items-center justify-between gap-1.5 border px-1.5 py-0.5 text-left text-[11px] font-medium transition ${leftEdgeClasses} ${rightEdgeClasses} ${
                            bar.continuesFromPrev ? 'border-l-0' : 'border-l-[3px]'
                          } ${bar.continuesToNext ? 'border-r-0' : ''} ${
                            ignored
                              ? 'border-dashed border-border-strong text-ink-muted line-through'
                              : isHovered
                                ? 'border-border-hover text-ink-primary'
                                : 'border-hairline text-ink-primary hover:border-border-hover'
                          } ${isSelected ? 'outline-2 -outline-offset-1 outline-accent' : ''}`}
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
                              <span className="num shrink-0 font-mono text-[10px] font-normal text-ink-secondary">
                                {formatTimeOnly(ev.start, timeZone)}
                              </span>
                            )}
                            <span className="truncate">{ev.title}</span>
                          </span>
                          {showEndTime && (bar.spanCols >= 2 || !showStartTime) && (
                            <span className="num shrink-0 font-mono text-[10px] font-normal text-ink-secondary">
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
                    }

                    const { poll, slot, keySuffix } = bar.item;
                    const isHighlighted =
                      highlightedPollId === poll.pollId || isSelectedSlot(poll.pollId, slot.start);

                    return (
                      <button
                        key={`banner-poll-${keySuffix}`}
                        type="button"
                        style={gridStyle}
                        data-span-cols={bar.spanCols}
                        onClick={() => onSelectItem({ kind: 'pollSlot', poll, slot })}
                        className={`flex min-w-0 items-center gap-1 border border-l-[3px] px-1.5 py-0.5 text-left text-[11px] font-medium transition ${leftEdgeClasses} ${rightEdgeClasses} ${getPollSlotClasses(slot.submittedVote)} ${
                          isHighlighted ? 'outline-2 -outline-offset-1 outline-accent' : ''
                        }`}
                        title={`${poll.title} · ${slot.submittedVote}`}
                      >
                        {bar.continuesFromPrev && (
                          <span
                            aria-hidden="true"
                            className="shrink-0 text-[12px] leading-none text-ink-muted"
                          >
                            ‹
                          </span>
                        )}
                        <span
                          className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
                          style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{poll.title}</span>
                        {bar.continuesToNext && (
                          <span
                            aria-hidden="true"
                            className="ml-auto shrink-0 text-[12px] leading-none text-ink-muted"
                          >
                            ›
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Scrollable 24-Hour Grid */}
          <div ref={scrollRef} className="max-h-[calc(100vh-220px)] min-h-[420px] overflow-y-auto">
            <div
              className="relative grid grid-cols-[50px_repeat(7,minmax(0,1fr))]"
              style={{ height: `${DAY_HEIGHT_PX}px` }}
            >
              {/* Left 50px Hour Gutter + Now Flag */}
              <div className="relative border-r border-hairline bg-surface">
                {HOURS.map((hour) => (
                  <div
                    key={hour}
                    className="num box-border border-b border-hairline pt-0.5 pr-1.5 text-right font-mono text-[10px] leading-[14px] font-medium text-ink-muted"
                    style={{ height: `${HOUR_HEIGHT_PX}px` }}
                  >
                    {`${String(hour).padStart(2, '0')}:00`}
                  </div>
                ))}

                {hasTodayInWeek && (
                  <div
                    data-testid="week-now-flag"
                    aria-hidden="true"
                    className="num pointer-events-none absolute right-1 z-30 -translate-y-1/2 rounded-[var(--radius-chip)] bg-accent px-1 py-0.5 font-mono text-[10px] leading-none font-bold text-ink-on-accent"
                    style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT_PX}px` }}
                  >
                    {nowLabel}
                  </div>
                )}
              </div>

              {/* 7 Day Columns */}
              {dayColumns.map((col) => {
                const hasPollsOnDay = col.timedPollSlots.length > 0;
                return (
                  <div
                    key={col.day.dateKey}
                    className="relative border-r border-hairline bg-canvas last:border-r-0"
                    style={{ height: `${DAY_HEIGHT_PX}px` }}
                  >
                    {/* OutsideWorkingHours diagonal hairline hatch */}
                    {col.offHoursRanges.map((range, idx) => (
                      <div
                        key={`off-${idx}`}
                        aria-hidden="true"
                        className="off-hours-hatch pointer-events-none absolute right-0 left-0"
                        style={{
                          top: `${(range.startMin / 60) * HOUR_HEIGHT_PX}px`,
                          height: `${((range.endMin - range.startMin) / 60) * HOUR_HEIGHT_PX}px`,
                        }}
                      />
                    ))}

                    {/* Working-hours bands (Available matte canvas vs. If needed hairline hatch) */}
                    {col.workingRanges.map((range, idx) => (
                      <div
                        key={`work-${idx}`}
                        aria-hidden="true"
                        data-testid="working-hours-band"
                        data-working-availability={range.availability}
                        className={`pointer-events-none absolute right-0 left-0 ${
                          range.availability === 'Maybe'
                            ? 'maybe-hours-hatch-subtle border-y border-dashed border-maybe-slot-border'
                            : ''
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
                        className="event-buffer-hatch pointer-events-none absolute right-0 left-0 z-[5] border-y border-dashed border-border-strong"
                        style={{
                          top: `${(range.startMin / 60) * HOUR_HEIGHT_PX}px`,
                          height: `${((range.endMin - range.startMin) / 60) * HOUR_HEIGHT_PX}px`,
                        }}
                      />
                    ))}

                    {/* Hourly 1px horizontal gridlines */}
                    {HOURS.map((hour) => (
                      <div
                        key={hour}
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 left-0 border-b border-hairline"
                        style={{
                          top: `${hour * HOUR_HEIGHT_PX}px`,
                          height: `${HOUR_HEIGHT_PX}px`,
                        }}
                      />
                    ))}

                    {/* Layer 1: Poll Availability Overlay Wells */}
                    {col.timedPollSlots.map((block, idx) => {
                      const { poll, slot } = block.item;
                      const topPx = (block.startMin / 60) * HOUR_HEIGHT_PX;
                      const heightPx = Math.max(
                        18,
                        ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT_PX,
                      );
                      const widthPct = 100 / block.totalColumns;
                      const leftPct = block.column * widthPct;
                      const isHighlighted =
                        highlightedPollId === poll.pollId ||
                        isSelectedSlot(poll.pollId, slot.start);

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
                          className={`absolute z-10 overflow-hidden rounded-[var(--radius-control)] border border-l-[3px] px-1.5 py-0.5 text-left transition ${getPollSlotClasses(slot.submittedVote)} ${
                            isHighlighted ? 'z-30 outline-2 -outline-offset-1 outline-accent' : ''
                          }`}
                        >
                          <div className="flex items-center gap-1 truncate text-[10px] leading-tight font-semibold">
                            <span
                              className="h-[6px] w-[6px] shrink-0 rounded-[var(--radius-chip)]"
                              style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{poll.title}</span>
                          </div>
                          {heightPx >= 32 && (
                            <div className="truncate text-[10px] leading-tight opacity-85">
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
                      const isSelected = isSelectedEvent(ev.id);
                      const isStartContinuation =
                        kind === 'multiDayStart' || kind === 'overnightStart';
                      const isEndContinuation = kind === 'multiDayEnd' || kind === 'overnightEnd';
                      const topPx = (block.startMin / 60) * HOUR_HEIGHT_PX;
                      const heightPx = Math.max(
                        18,
                        ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT_PX,
                      );
                      const adjustedTopPx = isEndContinuation ? topPx : topPx + 1;
                      const adjustedHeightPx =
                        isStartContinuation || isEndContinuation ? heightPx - 1 : heightPx - 2;
                      const rightReservePx = hasPollsOnDay ? 12 : 4;
                      const widthPct = 100 / block.totalColumns;
                      const leftPct = block.column * widthPct;

                      const edgeShapeClasses = isStartContinuation
                        ? 'rounded-t-[var(--radius-control)] rounded-b-none border-b-0'
                        : isEndContinuation
                          ? 'rounded-b-[var(--radius-control)] rounded-t-none border-t-0'
                          : 'rounded-[var(--radius-control)]';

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
                            backgroundColor: ignored ? '#17181B' : accent.surface,
                            borderLeftColor: ignored ? '#898782' : accent.bar,
                          }}
                          title={`${ev.title} · ${ev.calendarName} · ${formatDateTimeRange(ev.start, ev.end, ev.isAllDay, timeZone)}`}
                          className={`absolute z-20 flex flex-col justify-start overflow-clip border border-l-[3px] px-1.5 py-0.5 text-left transition ${edgeShapeClasses} ${
                            ignored
                              ? 'border-dashed border-border-strong text-ink-muted line-through'
                              : isHovered
                                ? 'border-border-hover text-ink-primary'
                                : 'border-hairline text-ink-primary hover:border-border-hover'
                          } ${isSelected ? 'z-30 outline-2 -outline-offset-1 outline-accent' : ''}`}
                        >
                          <div className="sticky top-1 w-full min-w-0">
                            <div className="truncate text-[11px] leading-tight font-medium">
                              {ev.title}
                            </div>
                            {heightPx >= 32 && (
                              <div className="num truncate font-mono text-[10px] leading-tight text-ink-secondary">
                                {timeLabel}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}

                    {/* Current-time 1px accent needle across Today */}
                    {col.day.isToday && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 left-0 z-30 h-px bg-accent"
                        style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT_PX}px` }}
                      />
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
