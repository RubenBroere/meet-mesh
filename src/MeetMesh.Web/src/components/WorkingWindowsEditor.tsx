import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DailyWorkingWindow,
  DayOfWeekName,
  WorkingWindowAvailability,
} from '../types';
import { getEarliestWorkingHour } from './schedule/scheduleUtils';
import { AlertNotice } from './ui/AlertNotice';
import { SegmentedControl } from './ui/SegmentedControl';
import { StatusChip } from './ui/StatusChip';
import {
  applyRectPaint,
  computeWeeklyHoursSummary,
  DAYS_OF_WEEK,
  detectRecommendedStep,
  formatDragSelectionReadout,
  formatHoursCompact,
  formatMinutesToHhMm,
  getContiguousBlocksForDay,
  type GridCellState,
  type GridDragRect,
  type GridStepMinutes,
  gridToWindows,
  hasUnalignedWindowTimes,
  normalizeRect,
  SHORT_DAY_LABELS,
  windowsToGrid,
} from './working-hours/workingHoursGridUtils';

export { DAYS_OF_WEEK };

const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOURS = Array.from({ length: 24 }, (_, i) => i);

const SHORT_DAY_LABEL: Record<DayOfWeekName, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
  Sunday: 'Sun',
};

const STEP_OPTIONS = [
  { value: '30' as const, label: '30m' },
  { value: '15' as const, label: '15m' },
];

interface Props {
  windows: DailyWorkingWindow[];
  onChange: (next: DailyWorkingWindow[]) => void;
  showPresets?: boolean;
  copyFromWindows?: DailyWorkingWindow[];
  compactHeight?: boolean;
}

interface ActiveDrag extends GridDragRect {
  paintValue: GridCellState;
}

export function createPresetWindows(
  preset: 'workdays' | 'afternoons' | 'evenings' | 'late-night',
): DailyWorkingWindow[] {
  return DAYS_OF_WEEK.map((day) => {
    const isWeekday = day !== 'Saturday' && day !== 'Sunday';
    const isWeekend = !isWeekday;
    switch (preset) {
      case 'workdays':
        return {
          dayOfWeek: day,
          enabled: isWeekday,
          startTime: '09:00',
          endTime: '17:00',
          availability: 'Available',
        };
      case 'afternoons':
        return {
          dayOfWeek: day,
          enabled: true,
          startTime: '13:00',
          endTime: '17:00',
          availability: 'Available',
        };
      case 'evenings':
        return {
          dayOfWeek: day,
          enabled: true,
          startTime: '18:00',
          endTime: '00:00',
          availability: 'Available',
        };
      case 'late-night':
        return {
          dayOfWeek: day,
          enabled: day === 'Friday' || isWeekend,
          startTime: '19:00',
          endTime: '02:00',
          availability: 'Available',
        };
    }
  });
}

export function isOvernightWindow(startTime: string, endTime: string): boolean {
  if (!startTime || !endTime) return false;
  if (endTime === '24:00') return true;
  return endTime < startTime;
}

export function isValidWindowRow(win: DailyWorkingWindow): boolean {
  const start = win.startTime.trim();
  const end = win.endTime.trim();
  if (!HH_MM_PATTERN.test(start)) return false;
  if (end === '24:00') return true;
  if (!HH_MM_PATTERN.test(end)) return false;
  return start !== end;
}

/**
 * Normalizes disabled rows with empty/equal times to safe defaults so the backend's
 * full-list validation succeeds, while validating every enabled row strictly.
 * Allows an empty list (all days/hours set to Off).
 */
export function normalizeAndValidateWindows(
  windows: DailyWorkingWindow[],
): { valid: boolean; error: string | null; normalized: DailyWorkingWindow[] } {
  const normalized: DailyWorkingWindow[] = [];
  for (const w of windows) {
    const availability: WorkingWindowAvailability =
      w.availability === 'Maybe' ? 'Maybe' : 'Available';

    if (!w.enabled && !isValidWindowRow(w)) {
      normalized.push({ ...w, startTime: '09:00', endTime: '17:00', availability });
      continue;
    }

    if (!isValidWindowRow(w)) {
      return {
        valid: false,
        error: `Invalid working-hours range for ${w.dayOfWeek} (${w.startTime || 'empty'} – ${w.endTime || 'empty'}). Start and end times are required and cannot match.`,
        normalized: windows,
      };
    }

    normalized.push({ ...w, availability });
  }

  return { valid: true, error: null, normalized };
}

export function computeNextRange(last: DailyWorkingWindow | undefined): {
  startTime: string;
  endTime: string;
} {
  if (!last || !last.endTime || isOvernightWindow(last.startTime, last.endTime)) {
    return { startTime: '09:00', endTime: '12:00' };
  }

  if (last.endTime < '21:00') {
    const startTime = last.endTime;
    const endTime = startTime === '18:00' ? '22:00' : '23:00';
    return startTime === endTime
      ? { startTime: '18:00', endTime: '22:00' }
      : { startTime, endTime };
  }

  return { startTime: '18:00', endTime: '22:00' };
}

export function WorkingWindowsEditor({
  windows,
  onChange,
  showPresets = true,
  copyFromWindows,
  compactHeight = false,
}: Props) {
  const [brush, setBrush] = useState<GridCellState>('Available');
  const [stepMinutes, setStepMinutes] = useState<GridStepMinutes>(() =>
    detectRecommendedStep(windows),
  );
  const [showExactList, setShowExactList] = useState(false);
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null);
  const [focusedCell, setFocusedCell] = useState<{ dayIdx: number; slotIdx: number }>({
    dayIdx: 0,
    slotIdx: 18, // 09:00 in 30m mode
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const hasScrolledRef = useRef(false);
  const dragRef = useRef<ActiveDrag | null>(null);

  const slotsPerDay = 1440 / stepMinutes;
  const hourHeightPx = stepMinutes === 30 ? 48 : 64;
  const slotHeightPx = hourHeightPx / (60 / stepMinutes);
  const dayHeightPx = hourHeightPx * 24;

  const baseGrid = useMemo(
    () => windowsToGrid(windows, stepMinutes),
    [windows, stepMinutes],
  );

  const displayGrid = useMemo(
    () => (activeDrag ? applyRectPaint(baseGrid, activeDrag, activeDrag.paintValue) : baseGrid),
    [baseGrid, activeDrag],
  );

  const summary = useMemo(
    () => computeWeeklyHoursSummary(displayGrid, stepMinutes),
    [displayGrid, stepMinutes],
  );

  const unalignedTimes = useMemo(
    () => hasUnalignedWindowTimes(windows, stepMinutes),
    [windows, stepMinutes],
  );

  const dayBlocks = useMemo(
    () => displayGrid.map((col) => getContiguousBlocksForDay(col, stepMinutes)),
    [displayGrid, stepMinutes],
  );

  const earliestWorkingHour = useMemo(() => getEarliestWorkingHour(windows), [windows]);

  useEffect(() => {
    if (!scrollRef.current || hasScrolledRef.current) return;
    scrollRef.current.scrollTop = earliestWorkingHour * hourHeightPx;
    hasScrolledRef.current = true;
  }, [earliestWorkingHour, hourHeightPx]);

  const commitDrag = useCallback(() => {
    const current = dragRef.current;
    if (!current) return;
    dragRef.current = null;
    setActiveDrag(null);
    const nextGrid = applyRectPaint(baseGrid, current, current.paintValue);
    onChange(gridToWindows(nextGrid, stepMinutes));
  }, [baseGrid, onChange, stepMinutes]);

  useEffect(() => {
    if (!activeDrag) return;
    const handlePointerUp = () => commitDrag();
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [activeDrag, commitDrag]);

  const handleCellPointerDown = (
    dayIdx: number,
    slotIdx: number,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const currentCell = baseGrid[dayIdx]?.[slotIdx] ?? 'Unavailable';
    // Clicking an already-matching cell toggles it to Off
    const paintValue: GridCellState =
      brush === 'Unavailable'
        ? 'Unavailable'
        : currentCell === brush
          ? 'Unavailable'
          : brush;

    const nextDrag: ActiveDrag = {
      anchorDay: dayIdx,
      anchorSlot: slotIdx,
      currentDay: dayIdx,
      currentSlot: slotIdx,
      paintValue,
    };
    dragRef.current = nextDrag;
    setActiveDrag(nextDrag);
    setFocusedCell({ dayIdx, slotIdx });
  };

  const handleCellPointerEnter = (dayIdx: number, slotIdx: number) => {
    const current = dragRef.current;
    if (!current) return;
    if (current.currentDay === dayIdx && current.currentSlot === slotIdx) return;
    const updated: ActiveDrag = { ...current, currentDay: dayIdx, currentSlot: slotIdx };
    dragRef.current = updated;
    setActiveDrag(updated);
  };

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || e.pointerType === 'mouse') return;
    if (typeof document.elementFromPoint !== 'function') return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!(target instanceof HTMLElement)) return;
    const cellEl = target.closest<HTMLElement>('[data-day-idx][data-slot-idx]');
    if (!cellEl) return;
    const d = Number(cellEl.dataset.dayIdx);
    const s = Number(cellEl.dataset.slotIdx);
    if (!Number.isNaN(d) && !Number.isNaN(s)) {
      handleCellPointerEnter(d, s);
    }
  };

  const handleCellKeyDown = (
    dayIdx: number,
    slotIdx: number,
    e: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    let nextDay = dayIdx;
    let nextSlot = slotIdx;

    switch (e.key) {
      case 'ArrowLeft':
        nextDay = Math.max(0, dayIdx - 1);
        break;
      case 'ArrowRight':
        nextDay = Math.min(6, dayIdx + 1);
        break;
      case 'ArrowUp':
        nextSlot = Math.max(0, slotIdx - 1);
        break;
      case 'ArrowDown':
        nextSlot = Math.min(slotsPerDay - 1, slotIdx + 1);
        break;
      case ' ':
      case 'Enter': {
        e.preventDefault();
        const currentCell = baseGrid[dayIdx]?.[slotIdx] ?? 'Unavailable';
        const nextVal: GridCellState =
          brush === 'Unavailable'
            ? 'Unavailable'
            : currentCell === brush
              ? 'Unavailable'
              : brush;
        const nextGrid = applyRectPaint(
          baseGrid,
          { anchorDay: dayIdx, anchorSlot: slotIdx, currentDay: dayIdx, currentSlot: slotIdx },
          nextVal,
        );
        onChange(gridToWindows(nextGrid, stepMinutes));
        return;
      }
      default:
        return;
    }

    e.preventDefault();
    setFocusedCell({ dayIdx: nextDay, slotIdx: nextSlot });
    const nextEl = scrollRef.current?.querySelector<HTMLButtonElement>(
      `[data-day-idx="${nextDay}"][data-slot-idx="${nextSlot}"]`,
    );
    nextEl?.focus();
  };

  const handleChangeStep = (nextStep: GridStepMinutes) => {
    if (nextStep === stepMinutes) return;
    const clampedSlot = Math.min(
      1440 / nextStep - 1,
      Math.floor((focusedCell.slotIdx * stepMinutes) / nextStep),
    );
    setFocusedCell((prev) => ({ ...prev, slotIdx: clampedSlot }));
    setStepMinutes(nextStep);
  };

  // --- Exact-time list fallback helpers ---
  const getDayEntries = (day: DayOfWeekName): { entry: DailyWorkingWindow; index: number }[] => {
    const entries: { entry: DailyWorkingWindow; index: number }[] = [];
    windows.forEach((w, idx) => {
      if (w.dayOfWeek === day) {
        entries.push({ entry: w, index: idx });
      }
    });
    return entries;
  };

  const toggleDay = (day: DayOfWeekName, enabled: boolean) => {
    const existing = getDayEntries(day);
    if (existing.length === 0) {
      onChange([
        ...windows,
        {
          dayOfWeek: day,
          enabled,
          startTime: '09:00',
          endTime: '17:00',
          availability: 'Available',
        },
      ]);
      return;
    }

    onChange(windows.map((w) => (w.dayOfWeek === day ? { ...w, enabled } : w)));
  };

  const updateRange = (index: number, patch: Partial<DailyWorkingWindow>) => {
    onChange(windows.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  };

  const addRange = (day: DayOfWeekName) => {
    const existing = getDayEntries(day);
    const last = existing[existing.length - 1]?.entry;
    const { startTime, endTime } = computeNextRange(last);
    const nextEntry: DailyWorkingWindow = {
      dayOfWeek: day,
      enabled: true,
      startTime,
      endTime,
      availability: brush === 'Maybe' ? 'Maybe' : 'Available',
    };

    const updated = windows.map((w) => (w.dayOfWeek === day ? { ...w, enabled: true } : w));
    onChange([...updated, nextEntry]);
  };

  const removeRange = (index: number) => {
    onChange(windows.filter((_, i) => i !== index));
  };

  const dragRectBounds = activeDrag ? normalizeRect(activeDrag) : null;
  const enabledRangeCount = windows.filter((w) => w.enabled).length;

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Brush, Precision, Summary & Presets */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Paint Brush Segmented Control */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Availability paint brush"
              className="segmented"
            >
              <button
                type="button"
                aria-pressed={brush === 'Available'}
                onClick={() => setBrush('Available')}
                className={`segmented-btn ${
                  brush === 'Available'
                    ? '!bg-available-slot-bg !font-bold !text-available-ink shadow-[inset_3px_0_0_0_var(--color-available-bar)]'
                    : ''
                }`}
              >
                Available
              </button>
              <button
                type="button"
                aria-pressed={brush === 'Maybe'}
                onClick={() => setBrush('Maybe')}
                className={`segmented-btn ${
                  brush === 'Maybe'
                    ? '!bg-maybe-slot-bg !font-bold !text-maybe-ink shadow-[inset_3px_0_0_0_var(--color-maybe-bar)]'
                    : ''
                }`}
              >
                If needed
              </button>
              <button
                type="button"
                aria-pressed={brush === 'Unavailable'}
                onClick={() => setBrush('Unavailable')}
                className={`segmented-btn ${
                  brush === 'Unavailable'
                    ? '!bg-elevated !font-bold !text-ink-primary shadow-[inset_3px_0_0_0_var(--color-ink-muted)]'
                    : ''
                }`}
              >
                Off
              </button>
            </div>

            {/* Precision Toggle */}
            <SegmentedControl
              options={STEP_OPTIONS}
              value={String(stepMinutes) as '30' | '15'}
              onChange={(val) => handleChangeStep(Number(val) as GridStepMinutes)}
              ariaLabel="Grid slot granularity"
              mode="toggle"
              className="font-mono num"
            />
          </div>

          {/* Live Selection Readout / Weekly Hours Summary */}
          <div className="flex items-center gap-1.5">
            {activeDrag ? (
              <span role="status">
                <StatusChip tone="syncing" className="font-mono">
                  {formatDragSelectionReadout(activeDrag, stepMinutes, activeDrag.paintValue)}
                </StatusChip>
              </span>
            ) : (
              <>
                <StatusChip tone="available" className="font-mono">
                  {formatHoursCompact(summary.availableHours)} Available
                </StatusChip>
                <StatusChip tone="maybe" className="font-mono">
                  {formatHoursCompact(summary.maybeHours)} If needed
                </StatusChip>
              </>
            )}
          </div>
        </div>

        {showPresets && (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="mr-0.5 text-ink-muted">Presets:</span>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('workdays'))}
              className="btn btn-sm"
            >
              Workdays
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('afternoons'))}
              className="btn btn-sm"
            >
              Afternoons
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('evenings'))}
              className="btn btn-sm"
            >
              Evenings
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('late-night'))}
              className="btn btn-sm"
            >
              Fri–Sun late
            </button>
            {copyFromWindows && copyFromWindows.length > 0 && (
              <button
                type="button"
                onClick={() => onChange(copyFromWindows.map((w) => ({ ...w })))}
                className="btn btn-sm border-accent text-accent-text"
              >
                Copy global
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange([])}
              className="btn btn-danger btn-sm ml-auto"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {unalignedTimes && (
        <AlertNotice tone="warning">
          Some saved ranges aren&rsquo;t aligned to {stepMinutes}-minute slots. Switch to{' '}
          <span className="font-mono num">15m</span> or use <strong>Exact time ranges</strong> below
          for exact minute edits.
        </AlertNotice>
      )}

      {/* Weekly 24-Hour Paintable Grid (matches WeekTimeGrid architectural style) */}
      <div className="overflow-hidden rounded-[var(--radius-control)] border border-border-strong bg-canvas">
        <div className="overflow-x-auto">
          <div className="min-w-[560px]">
            {/* Sticky Day Headers */}
            <div className="grid grid-cols-[50px_repeat(7,minmax(0,1fr))] border-b border-border-strong bg-surface">
              <div className="flex items-center justify-center border-r border-hairline px-1 py-2 micro-heading">
                Week
              </div>
              {SHORT_DAY_LABELS.map((shortLabel, dayIdx) => {
                const col = displayGrid[dayIdx] ?? [];
                const hasAvailable = col.some((c) => c === 'Available');
                const hasMaybe = col.some((c) => c === 'Maybe');
                const headerAccent = hasAvailable
                  ? 'border-t-2 border-t-available-bar pt-1.5'
                  : hasMaybe
                    ? 'border-t-2 border-t-maybe-bar pt-1.5'
                    : 'pt-2';
                return (
                  <div
                    key={shortLabel}
                    title={
                      hasAvailable
                        ? `${DAYS_OF_WEEK[dayIdx]}: has Available hours`
                        : hasMaybe
                          ? `${DAYS_OF_WEEK[dayIdx]}: If needed hours only`
                          : `${DAYS_OF_WEEK[dayIdx]}: Off`
                    }
                    className={`flex items-center justify-center border-r border-hairline px-2 pb-2 text-[11px] font-bold last:border-r-0 ${headerAccent} ${
                      hasAvailable || hasMaybe ? 'text-ink-primary' : 'text-ink-muted'
                    }`}
                  >
                    {shortLabel}
                  </div>
                );
              })}
            </div>

            {/* Scrollable 24-Hour Paintable Grid */}
            <div
              ref={scrollRef}
              onPointerMove={handleGridPointerMove}
              className={`${compactHeight ? 'max-h-[42vh]' : 'max-h-[52vh]'} overflow-y-auto select-none`}
            >
              <div
                role="grid"
                aria-label="Weekly working hours grid"
                data-testid="working-hours-grid"
                className="relative grid grid-cols-[50px_repeat(7,minmax(0,1fr))]"
                style={{ height: `${dayHeightPx}px` }}
              >
                {/* Left 50px Time Gutter */}
                <div className="relative border-r border-hairline bg-surface">
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      className="box-border border-t border-hairline pr-1.5 pt-0.5 text-right font-mono text-[10px] leading-[14px] font-medium text-ink-muted num first:border-t-0"
                      style={{ height: `${hourHeightPx}px` }}
                    >
                      {`${String(hour).padStart(2, '0')}:00`}
                    </div>
                  ))}
                </div>

                {/* 7 Day Columns */}
                {DAYS_OF_WEEK.map((dayName, dayIdx) => {
                  const col = displayGrid[dayIdx] ?? [];
                  const blocks = dayBlocks[dayIdx] ?? [];

                  return (
                    <div
                      key={dayName}
                      className="off-hours-hatch relative border-r border-hairline bg-canvas last:border-r-0"
                      style={{ height: `${dayHeightPx}px` }}
                    >
                      {/* Layer 1: Contiguous Painted Block Fills, Phase-Locked Hatch & Top/Bottom Borders */}
                      {blocks.map((block) => {
                        const blockTopPx = block.startSlot * slotHeightPx;
                        const blockHeightPx = (block.endSlot - block.startSlot) * slotHeightPx;
                        return (
                          <div
                            key={`fill-${block.startSlot}-${block.state}`}
                            aria-hidden="true"
                            data-testid="working-hours-block"
                            data-block-state={block.state}
                            style={{
                              top: `${blockTopPx}px`,
                              height: `${blockHeightPx}px`,
                            }}
                            className="pointer-events-none absolute right-0 left-0 z-[1] overflow-hidden"
                          >
                            {block.state === 'Available' ? (
                              <div className="absolute inset-0 bg-available-slot-bg" />
                            ) : (
                              <div
                                className="maybe-hours-hatch absolute right-0 left-0"
                                style={{
                                  top: `${-blockTopPx}px`,
                                  height: `${dayHeightPx}px`,
                                }}
                              />
                            )}
                            <div
                              className={`absolute inset-0 border-y ${
                                block.state === 'Available'
                                  ? 'border-available-slot-border'
                                  : 'border-dashed border-maybe-slot-border'
                              }`}
                            />
                          </div>
                        );
                      })}

                      {/* Layer 2: Interactive Time Slots (Gridlines, Hover & Pointer/Keyboard Targets) */}
                      {col.map((cellState, slotIdx) => {
                        const startMin = slotIdx * stepMinutes;
                        const endMin = startMin + stepMinutes;
                        const isHourStart = startMin % 60 === 0;
                        const prevState = slotIdx > 0 ? col[slotIdx - 1] : 'Unavailable';

                        const inDragRect =
                          dragRectBounds !== null &&
                          dayIdx >= dragRectBounds.minDay &&
                          dayIdx <= dragRectBounds.maxDay &&
                          slotIdx >= dragRectBounds.minSlot &&
                          slotIdx <= dragRectBounds.maxSlot;

                        const sameAsPrev = cellState !== 'Unavailable' && prevState === cellState;

                        let cellClasses = 'bg-transparent hover:bg-elevated';
                        let borderClasses =
                          slotIdx === 0
                            ? ''
                            : isHourStart
                              ? 'border-t border-hairline'
                              : 'border-t border-dashed border-hairline/60';

                        if (cellState === 'Available') {
                          cellClasses = 'bg-transparent hover:bg-available-slot-border/35';
                          borderClasses =
                            sameAsPrev && isHourStart
                              ? 'border-t border-t-available-slot-border/45'
                              : '';
                        } else if (cellState === 'Maybe') {
                          cellClasses = 'bg-transparent hover:bg-maybe-slot-border/35';
                          borderClasses =
                            sameAsPrev && isHourStart
                              ? 'border-t border-t-maybe-slot-border/45'
                              : '';
                        }

                        const isFocused =
                          focusedCell.dayIdx === dayIdx && focusedCell.slotIdx === slotIdx;

                        return (
                          <button
                            key={slotIdx}
                            type="button"
                            tabIndex={isFocused ? 0 : -1}
                            data-day-idx={dayIdx}
                            data-slot-idx={slotIdx}
                            data-cell-state={cellState}
                            aria-label={`${dayName} ${formatMinutesToHhMm(startMin)}–${formatMinutesToHhMm(endMin)}, ${
                              cellState === 'Available'
                                ? 'Available'
                                : cellState === 'Maybe'
                                  ? 'If needed'
                                  : 'Off'
                            }`}
                            onPointerDown={(e) => handleCellPointerDown(dayIdx, slotIdx, e)}
                            onPointerEnter={() => handleCellPointerEnter(dayIdx, slotIdx)}
                            onKeyDown={(e) => handleCellKeyDown(dayIdx, slotIdx, e)}
                            onFocus={() => setFocusedCell({ dayIdx, slotIdx })}
                            style={{
                              top: `${slotIdx * slotHeightPx}px`,
                              height: `${slotHeightPx}px`,
                            }}
                            className={`absolute right-0 left-0 z-[2] block w-full cursor-crosshair focus-visible:z-30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${cellClasses} ${borderClasses} ${
                              inDragRect ? 'z-20 outline-1 -outline-offset-1 outline-accent' : ''
                            }`}
                          />
                        );
                      })}

                      {/* Layer 3: Contiguous 3px Left Accent Bars & Range Labels */}
                      {blocks.map((block) => {
                        const blockTopPx = block.startSlot * slotHeightPx;
                        const blockHeightPx = (block.endSlot - block.startSlot) * slotHeightPx;
                        return (
                          <div
                            key={`overlay-${block.startSlot}-${block.state}`}
                            aria-hidden="true"
                            style={{
                              top: `${blockTopPx}px`,
                              height: `${blockHeightPx}px`,
                            }}
                            className="pointer-events-none absolute right-0 left-0 z-[5] overflow-hidden"
                          >
                            <div
                              data-testid="working-hours-block-bar"
                              className={`absolute top-0 bottom-0 left-0 w-[3px] ${
                                block.state === 'Available' ? 'bg-available-bar' : 'maybe-left-bar'
                              }`}
                            />
                            {blockHeightPx >= 22 && (
                              <div className="py-0.5 pr-1 pl-1.5">
                                <div
                                  className={`truncate font-mono text-[10px] leading-tight font-bold num ${
                                    block.state === 'Available'
                                      ? 'text-available-ink'
                                      : 'text-maybe-ink'
                                  }`}
                                >
                                  {block.label}
                                </div>
                                {blockHeightPx >= 36 && (
                                  <div className="truncate text-[10px] leading-tight text-ink-secondary">
                                    {block.state === 'Available' ? 'Available' : 'If needed'}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer Hint + Collapsible Exact Time Ranges Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-[16px] text-ink-muted">
        <span>
          Click and drag across days &amp; hours to paint.{' '}
          <span className="font-medium text-maybe-ink">If needed</span> submits as &ldquo;If
          needed&rdquo; on Timeful &amp; Datumprikker, and as Unavailable on LettuceMeet.
        </span>

        <button
          type="button"
          aria-expanded={showExactList}
          onClick={() => setShowExactList((v) => !v)}
          className="btn btn-sm shrink-0"
        >
          <span aria-hidden="true" className="text-[12px] leading-none text-ink-muted">
            {showExactList ? '▾' : '▸'}
          </span>
          Exact time ranges (<span className="font-mono num">{enabledRangeCount}</span>)
        </button>
      </div>

      {/* Collapsible Exact-Time List Fallback */}
      {showExactList && (
        <div
          data-testid="exact-time-ranges-list"
          className="divide-y divide-hairline overflow-hidden rounded-[var(--radius-control)] border border-hairline bg-canvas"
        >
          {DAYS_OF_WEEK.map((day) => {
            const dayEntries = getDayEntries(day);
            const isDayEnabled = dayEntries.some((d) => d.entry.enabled);

            return (
              <div
                key={day}
                className="flex min-h-[40px] flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start sm:justify-between"
              >
                <label
                  className="mt-1 flex w-20 shrink-0 cursor-pointer items-center gap-2 text-[13px] font-medium text-ink-primary"
                  title={day}
                >
                  <input
                    type="checkbox"
                    checked={isDayEnabled}
                    onChange={(e) => toggleDay(day, e.target.checked)}
                    className="h-3.5 w-3.5"
                  />
                  <span>{SHORT_DAY_LABEL[day]}</span>
                </label>

                <div className="flex flex-1 flex-col gap-1.5 sm:items-end">
                  {dayEntries.length === 0 ? (
                    <span className="mt-1 font-mono text-[11px] text-ink-muted">Off</span>
                  ) : (
                    dayEntries.map(({ entry, index }, slotIdx) => {
                      const displayEnd = entry.endTime === '24:00' ? '00:00' : entry.endTime;
                      const overnight =
                        entry.enabled && isOvernightWindow(entry.startTime, entry.endTime);
                      const invalidRow = entry.enabled && !isValidWindowRow(entry);
                      const availability: WorkingWindowAvailability =
                        entry.availability === 'Maybe' ? 'Maybe' : 'Available';

                      return (
                        <div
                          key={`${day}-${slotIdx}-${index}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <select
                            aria-label={`${day} range ${slotIdx + 1} availability`}
                            value={availability}
                            disabled={!isDayEnabled}
                            onChange={(e) =>
                              updateRange(index, {
                                availability: e.target.value as WorkingWindowAvailability,
                              })
                            }
                            className={`input-well !w-auto border-l-[3px] text-[12px] font-medium ${
                              availability === 'Maybe'
                                ? 'border-l-maybe-bar text-maybe-ink'
                                : 'border-l-available-bar text-available-ink'
                            }`}
                          >
                            <option value="Available">Available</option>
                            <option value="Maybe">If needed</option>
                          </select>

                          <input
                            type="time"
                            aria-label={`${day} range ${slotIdx + 1} start time`}
                            value={entry.startTime}
                            disabled={!isDayEnabled}
                            onChange={(e) => updateRange(index, { startTime: e.target.value })}
                            className="input-well !w-auto font-mono text-[12px] num"
                          />
                          <span className="text-[11px] text-ink-muted" aria-hidden="true">
                            –
                          </span>
                          <input
                            type="time"
                            aria-label={`${day} range ${slotIdx + 1} end time`}
                            value={displayEnd}
                            disabled={!isDayEnabled}
                            onChange={(e) => updateRange(index, { endTime: e.target.value })}
                            className="input-well !w-auto font-mono text-[12px] num"
                          />

                          {overnight && !invalidRow && (
                            <StatusChip
                              tone="syncing"
                              title="Window crosses midnight into the next day"
                            >
                              +1d
                            </StatusChip>
                          )}

                          {invalidRow && (
                            <span role="alert" className="text-[11px] text-conflict-ink">
                              {!entry.startTime || !entry.endTime
                                ? 'Time required'
                                : 'Start & end cannot match'}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => removeRange(index)}
                            className="glyph-btn"
                            aria-label={`Remove time range ${slotIdx + 1} for ${day}`}
                            title="Remove time range"
                          >
                            ×
                          </button>
                        </div>
                      );
                    })
                  )}

                  {isDayEnabled && (
                    <button
                      type="button"
                      onClick={() => addRange(day)}
                      className="text-[11px] font-medium text-accent-text hover:underline"
                    >
                      + Add time range
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
