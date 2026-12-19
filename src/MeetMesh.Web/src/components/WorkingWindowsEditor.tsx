import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eraser,
  Info,
  List,
  Moon,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  DailyWorkingWindow,
  DayOfWeekName,
  WorkingWindowAvailability,
} from '../types';
import { getEarliestWorkingHour } from './schedule/scheduleUtils';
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
 * Allows an empty list (all days/hours set to Unavailable / No).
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
  const hourHeightPx = stepMinutes === 30 ? 52 : 64;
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
    // Clicking an already-matching cell toggles it to Unavailable (Timeful / LettuceMeet UX)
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
              className="inline-flex rounded-lg border border-slate-700 bg-slate-950/80 p-0.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={brush === 'Available'}
                onClick={() => setBrush('Available')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                  brush === 'Available'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/50'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                Yes
              </button>
              <button
                type="button"
                aria-pressed={brush === 'Maybe'}
                onClick={() => setBrush('Maybe')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                  brush === 'Maybe'
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full border border-amber-400 bg-amber-400/40"
                  aria-hidden="true"
                />
                Maybe
              </button>
              <button
                type="button"
                aria-pressed={brush === 'Unavailable'}
                onClick={() => setBrush('Unavailable')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                  brush === 'Unavailable'
                    ? 'bg-slate-700 text-white ring-1 ring-slate-500'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Eraser className="h-3 w-3" aria-hidden="true" />
                No
              </button>
            </div>

            {/* Precision Toggle */}
            <div
              role="group"
              aria-label="Grid slot granularity"
              className="inline-flex rounded-lg border border-slate-700 bg-slate-950/80 p-0.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={stepMinutes === 30}
                onClick={() => handleChangeStep(30)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  stepMinutes === 30
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                30m
              </button>
              <button
                type="button"
                aria-pressed={stepMinutes === 15}
                onClick={() => handleChangeStep(15)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  stepMinutes === 15
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                15m
              </button>
            </div>
          </div>

          {/* Live Selection Readout / Weekly Hours Summary */}
          <div className="flex items-center gap-2 text-xs">
            {activeDrag ? (
              <span
                role="status"
                className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-medium text-indigo-200 tabular-nums"
              >
                {formatDragSelectionReadout(activeDrag, stepMinutes, activeDrag.paintValue)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 text-slate-400 tabular-nums">
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  {formatHoursCompact(summary.availableHours)} Yes
                </span>
                <span className="text-slate-600">·</span>
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                  {formatHoursCompact(summary.maybeHours)} Maybe
                </span>
              </span>
            )}
          </div>
        </div>

        {showPresets && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-400">Presets:</span>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('workdays'))}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              Workdays
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('afternoons'))}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              Afternoons
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('evenings'))}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              Evenings
            </button>
            <button
              type="button"
              onClick={() => onChange(createPresetWindows('late-night'))}
              className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              Fri–Sun Late
            </button>
            {copyFromWindows && copyFromWindows.length > 0 && (
              <button
                type="button"
                onClick={() => onChange(copyFromWindows.map((w) => ({ ...w })))}
                className="rounded-md border border-indigo-500/30 bg-indigo-950/40 px-2.5 py-1 text-indigo-300 hover:bg-indigo-900/50"
              >
                Copy global
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange([])}
              className="ml-auto rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-slate-400 hover:border-rose-500/30 hover:bg-rose-950/30 hover:text-rose-300"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {unalignedTimes && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-1.5 text-[11px] text-amber-200">
          <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>
            Some saved ranges aren&rsquo;t aligned to {stepMinutes}-minute slots. Switch to 15m
            or use <strong>Exact time ranges</strong> below for exact minute edits.
          </span>
        </div>
      )}

      {/* Weekly Calendar Grid (matches WeekTimeGrid visual style) */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="overflow-x-auto">
          <div className="min-w-[600px]">
            {/* Sticky Day Headers */}
            <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-slate-800 bg-slate-900/95">
              <div className="border-r border-slate-800/80 px-2 py-2 text-[10px] font-medium text-slate-500">
                Week
              </div>
              {SHORT_DAY_LABELS.map((shortLabel, dayIdx) => {
                const col = displayGrid[dayIdx] ?? [];
                const hasYes = col.some((c) => c === 'Available');
                const hasMaybe = col.some((c) => c === 'Maybe');
                return (
                  <div
                    key={shortLabel}
                    className="flex items-center justify-center gap-1.5 border-r border-slate-800/70 px-2 py-2 text-xs font-medium text-slate-200 last:border-r-0"
                  >
                    <span>{shortLabel}</span>
                    {hasYes && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                        title="Has Yes hours"
                        aria-hidden="true"
                      />
                    )}
                    {!hasYes && hasMaybe && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-amber-400"
                        title="Has Maybe hours only"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Scrollable 24-Hour Paintable Grid */}
            <div
              ref={scrollRef}
              onPointerMove={handleGridPointerMove}
              className={`${compactHeight ? 'max-h-[44vh]' : 'max-h-[54vh]'} overflow-y-auto select-none`}
            >
              <div
                role="grid"
                aria-label="Weekly working hours grid"
                data-testid="working-hours-grid"
                className="relative grid grid-cols-[56px_repeat(7,minmax(0,1fr))]"
                style={{ height: `${dayHeightPx}px` }}
              >
                {/* Time Axis */}
                <div className="relative border-r border-slate-800/80 bg-slate-950/50">
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      className="absolute right-2 -translate-y-1/2 text-[10px] font-medium text-slate-500 tabular-nums"
                      style={{ top: `${hour * hourHeightPx}px` }}
                    >
                      {hour > 0 ? `${String(hour).padStart(2, '0')}:00` : ''}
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
                      className="relative border-r border-slate-800/70 bg-slate-950/75 last:border-r-0"
                      style={{ height: `${dayHeightPx}px` }}
                    >
                      {/* Interactive time slots */}
                      {col.map((cellState, slotIdx) => {
                        const startMin = slotIdx * stepMinutes;
                        const endMin = startMin + stepMinutes;
                        const isHourStart = startMin % 60 === 0;
                        const prevState = slotIdx > 0 ? col[slotIdx - 1] : 'Unavailable';
                        const nextState =
                          slotIdx < col.length - 1 ? col[slotIdx + 1] : 'Unavailable';

                        const inDragRect =
                          dragRectBounds !== null &&
                          dayIdx >= dragRectBounds.minDay &&
                          dayIdx <= dragRectBounds.maxDay &&
                          slotIdx >= dragRectBounds.minSlot &&
                          slotIdx <= dragRectBounds.maxSlot;

                        const sameAsPrev = cellState !== 'Unavailable' && prevState === cellState;
                        const sameAsNext = cellState !== 'Unavailable' && nextState === cellState;

                        let cellClasses =
                          'bg-transparent hover:bg-slate-800/45';
                        let borderClasses = isHourStart
                          ? 'border-t border-slate-800/60'
                          : 'border-t border-slate-800/25 border-dashed';

                        if (cellState === 'Available') {
                          cellClasses = 'bg-emerald-500/20 hover:bg-emerald-500/28 border-l-[3px] border-l-emerald-400';
                          borderClasses = [
                            !sameAsPrev
                              ? 'border-t border-t-emerald-400/60'
                              : isHourStart
                                ? 'border-t border-t-emerald-400/15'
                                : 'border-t border-t-transparent',
                            !sameAsNext ? 'border-b border-b-emerald-400/50' : '',
                          ].join(' ');
                        } else if (cellState === 'Maybe') {
                          cellClasses = 'bg-hatch-maybe hover:brightness-110 border-l-[3px] border-l-amber-400';
                          borderClasses = [
                            !sameAsPrev
                              ? 'border-t border-dashed border-t-amber-400/65'
                              : isHourStart
                                ? 'border-t border-t-amber-400/15'
                                : 'border-t border-t-transparent',
                            !sameAsNext ? 'border-b border-dashed border-b-amber-400/55' : '',
                          ].join(' ');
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
                                ? 'Yes'
                                : cellState === 'Maybe'
                                  ? 'Maybe'
                                  : 'No'
                            }`}
                            onPointerDown={(e) => handleCellPointerDown(dayIdx, slotIdx, e)}
                            onPointerEnter={() => handleCellPointerEnter(dayIdx, slotIdx)}
                            onKeyDown={(e) => handleCellKeyDown(dayIdx, slotIdx, e)}
                            onFocus={() => setFocusedCell({ dayIdx, slotIdx })}
                            style={{
                              top: `${slotIdx * slotHeightPx}px`,
                              height: `${slotHeightPx}px`,
                            }}
                            className={`absolute right-0 left-0 block w-full cursor-crosshair focus:z-20 focus:ring-1 focus:ring-indigo-400 focus:outline-none ${cellClasses} ${borderClasses} ${
                              inDragRect ? 'ring-1 ring-white/45 ring-inset' : ''
                            }`}
                          />
                        );
                      })}

                      {/* Contiguous Block Range Labels */}
                      {blocks.map((block) => {
                        const blockHeightPx = (block.endSlot - block.startSlot) * slotHeightPx;
                        if (blockHeightPx < 22) return null;
                        return (
                          <div
                            key={`${block.startSlot}-${block.state}`}
                            aria-hidden="true"
                            style={{
                              top: `${block.startSlot * slotHeightPx + 2}px`,
                              height: `${blockHeightPx - 4}px`,
                            }}
                            className="pointer-events-none absolute right-1 left-1.5 z-10 overflow-hidden"
                          >
                            <div
                              className={`truncate text-[10px] leading-tight font-semibold tabular-nums ${
                                block.state === 'Available'
                                  ? 'text-emerald-200'
                                  : 'text-amber-200'
                              }`}
                            >
                              {block.label}
                            </div>
                            {blockHeightPx >= 36 && (
                              <div
                                className={`truncate text-[9px] leading-tight opacity-80 ${
                                  block.state === 'Available'
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                                }`}
                              >
                                {block.state === 'Available' ? 'Available' : 'If needed'}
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
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>
          Click and drag across days &amp; hours to paint.{' '}
          <span className="text-amber-300/90">Maybe</span> submits as &ldquo;If needed&rdquo; on
          Timeful &amp; Datumprikker, and as Unavailable on LettuceMeet.
        </span>

        <button
          type="button"
          aria-expanded={showExactList}
          onClick={() => setShowExactList((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <List className="h-3 w-3" aria-hidden="true" />
          Exact time ranges ({enabledRangeCount})
          {showExactList ? (
            <ChevronUp className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Collapsible Exact-Time List Fallback */}
      {showExactList && (
        <div
          data-testid="exact-time-ranges-list"
          className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50"
        >
          {DAYS_OF_WEEK.map((day) => {
            const dayEntries = getDayEntries(day);
            const isDayEnabled = dayEntries.some((d) => d.entry.enabled);

            return (
              <div
                key={day}
                className="flex flex-col gap-2.5 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <label className="mt-1 flex w-32 shrink-0 cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-200">
                  <input
                    type="checkbox"
                    checked={isDayEnabled}
                    onChange={(e) => toggleDay(day, e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  {day}
                </label>

                <div className="flex flex-1 flex-col gap-2 sm:items-end">
                  {dayEntries.length === 0 ? (
                    <span className="mt-1 text-xs text-slate-500">Unavailable</span>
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
                            className={`rounded-lg border px-2 py-1.5 text-xs font-medium disabled:opacity-40 ${
                              availability === 'Maybe'
                                ? 'border-amber-500/40 bg-amber-950/40 text-amber-200'
                                : 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                            }`}
                          >
                            <option value="Available">Yes</option>
                            <option value="Maybe">Maybe</option>
                          </select>

                          <input
                            type="time"
                            aria-label={`${day} range ${slotIdx + 1} start time`}
                            value={entry.startTime}
                            disabled={!isDayEnabled}
                            onChange={(e) => updateRange(index, { startTime: e.target.value })}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white disabled:opacity-40"
                          />
                          <span className="text-xs text-slate-500" aria-hidden="true">
                            to
                          </span>
                          <input
                            type="time"
                            aria-label={`${day} range ${slotIdx + 1} end time`}
                            value={displayEnd}
                            disabled={!isDayEnabled}
                            onChange={(e) => updateRange(index, { endTime: e.target.value })}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white disabled:opacity-40"
                          />

                          {overnight && !invalidRow && (
                            <span
                              className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30"
                              title="Window crosses midnight into the next day"
                            >
                              <Moon className="h-3 w-3" aria-hidden="true" />
                              +1 day
                            </span>
                          )}

                          {invalidRow && (
                            <span role="alert" className="text-xs text-rose-400">
                              {!entry.startTime || !entry.endTime
                                ? 'Time required'
                                : 'Start & end cannot match'}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => removeRange(index)}
                            className="rounded-lg p-1 text-slate-500 hover:bg-rose-950/40 hover:text-rose-300"
                            aria-label={`Remove time range ${slotIdx + 1} for ${day}`}
                            title="Remove time range"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })
                  )}

                  {isDayEnabled && (
                    <button
                      type="button"
                      onClick={() => addRange(day)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add time range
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
