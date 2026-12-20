import type {
  DailyWorkingWindow,
  DayOfWeekName,
  WorkingWindowAvailability,
} from '../../types';

export const DAYS_OF_WEEK: DayOfWeekName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const SHORT_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export type GridCellState = 'Unavailable' | 'Available' | 'Maybe';
export type GridStepMinutes = 30 | 15;

export interface GridDragRect {
  anchorDay: number;
  anchorSlot: number;
  currentDay: number;
  currentSlot: number;
}

export interface ContiguousDayBlock {
  startSlot: number;
  endSlot: number; // exclusive
  state: WorkingWindowAvailability;
  label: string;
}

const HH_MM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseHhMmToMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '24:00') return 1440;
  const match = HH_MM_PATTERN.exec(trimmed);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatMinutesToHhMm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
  if (clamped === 1440) return '24:00';
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function createEmptyGrid(stepMinutes: GridStepMinutes): GridCellState[][] {
  const slotsPerDay = 1440 / stepMinutes;
  return Array.from({ length: 7 }, () =>
    Array.from<GridCellState>({ length: slotsPerDay }).fill('Unavailable'),
  );
}

/**
 * Projects a list of DailyWorkingWindows onto a 7-day x (1440 / stepMinutes) grid.
 * Overnight windows wrap cleanly into the next weekday (Sunday wraps to Monday).
 * Overlapping Available and Maybe windows resolve in favor of Available.
 */
export function windowsToGrid(
  windows: DailyWorkingWindow[],
  stepMinutes: GridStepMinutes,
): GridCellState[][] {
  const grid = createEmptyGrid(stepMinutes);
  const slotsPerDay = 1440 / stepMinutes;

  const paintSpan = (
    dayIdx: number,
    fromMin: number,
    toMin: number,
    availability: WorkingWindowAvailability,
  ) => {
    const col = grid[dayIdx];
    if (!col || toMin <= fromMin) return;

    const firstSlot = Math.max(0, Math.floor(fromMin / stepMinutes));
    const lastSlot = Math.min(slotsPerDay - 1, Math.ceil(toMin / stepMinutes) - 1);

    for (let s = firstSlot; s <= lastSlot; s++) {
      if (availability === 'Available' || col[s] === 'Unavailable') {
        col[s] = availability;
      }
    }
  };

  for (const w of windows) {
    if (!w.enabled) continue;
    const dayIdx = DAYS_OF_WEEK.indexOf(w.dayOfWeek);
    if (dayIdx === -1) continue;

    const startMin = parseHhMmToMinutes(w.startTime);
    const endMin = parseHhMmToMinutes(w.endTime);
    if (startMin === null || endMin === null || startMin === endMin) continue;

    const availability: WorkingWindowAvailability =
      w.availability === 'Maybe' ? 'Maybe' : 'Available';
    const crossesMidnight = endMin === 1440 || endMin < startMin;

    if (crossesMidnight) {
      paintSpan(dayIdx, startMin, 1440, availability);
      if (endMin < startMin && endMin > 0) {
        paintSpan((dayIdx + 1) % 7, 0, endMin, availability);
      }
    } else {
      paintSpan(dayIdx, startMin, endMin, availability);
    }
  }

  return grid;
}

/**
 * Compresses contiguous painted cells per day into minimal DailyWorkingWindow entries.
 */
export function gridToWindows(
  grid: GridCellState[][],
  stepMinutes: GridStepMinutes,
): DailyWorkingWindow[] {
  const windows: DailyWorkingWindow[] = [];

  for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
    const col = grid[dayIdx];
    if (!col) continue;

    let runStart = -1;
    let runState: WorkingWindowAvailability | null = null;

    const flush = (endSlot: number) => {
      if (runStart === -1 || runState === null) return;
      windows.push({
        dayOfWeek: DAYS_OF_WEEK[dayIdx]!,
        enabled: true,
        startTime: formatMinutesToHhMm(runStart * stepMinutes),
        endTime: formatMinutesToHhMm(endSlot * stepMinutes),
        availability: runState,
      });
      runStart = -1;
      runState = null;
    };

    for (let s = 0; s < col.length; s++) {
      const cell = col[s]!;
      if (cell === 'Unavailable') {
        flush(s);
      } else if (cell !== runState) {
        flush(s);
        runStart = s;
        runState = cell;
      }
    }
    flush(col.length);
  }

  return windows;
}

export function normalizeRect(rect: GridDragRect): {
  minDay: number;
  maxDay: number;
  minSlot: number;
  maxSlot: number;
} {
  return {
    minDay: Math.min(rect.anchorDay, rect.currentDay),
    maxDay: Math.max(rect.anchorDay, rect.currentDay),
    minSlot: Math.min(rect.anchorSlot, rect.currentSlot),
    maxSlot: Math.max(rect.anchorSlot, rect.currentSlot),
  };
}

export function applyRectPaint(
  grid: GridCellState[][],
  rect: GridDragRect,
  paintValue: GridCellState,
): GridCellState[][] {
  const { minDay, maxDay, minSlot, maxSlot } = normalizeRect(rect);
  return grid.map((col, dayIdx) => {
    if (dayIdx < minDay || dayIdx > maxDay) return col;
    const nextCol = [...col];
    for (let s = minSlot; s <= maxSlot; s++) {
      if (s >= 0 && s < nextCol.length) {
        nextCol[s] = paintValue;
      }
    }
    return nextCol;
  });
}

export function detectRecommendedStep(windows: DailyWorkingWindow[]): GridStepMinutes {
  for (const w of windows) {
    if (!w.enabled) continue;
    const startMin = parseHhMmToMinutes(w.startTime);
    const endMin = parseHhMmToMinutes(w.endTime);
    if (startMin !== null && startMin % 30 !== 0) return 15;
    if (endMin !== null && endMin % 30 !== 0) return 15;
  }
  return 30;
}

export function hasUnalignedWindowTimes(
  windows: DailyWorkingWindow[],
  stepMinutes: GridStepMinutes,
): boolean {
  for (const w of windows) {
    if (!w.enabled) continue;
    const startMin = parseHhMmToMinutes(w.startTime);
    const endMin = parseHhMmToMinutes(w.endTime);
    if (startMin === null || endMin === null) continue;
    if (startMin % stepMinutes !== 0 || endMin % stepMinutes !== 0) {
      return true;
    }
  }
  return false;
}

export function computeWeeklyHoursSummary(
  grid: GridCellState[][],
  stepMinutes: GridStepMinutes,
): { availableHours: number; maybeHours: number } {
  let availableSlots = 0;
  let maybeSlots = 0;

  for (const col of grid) {
    for (const cell of col) {
      if (cell === 'Available') availableSlots++;
      else if (cell === 'Maybe') maybeSlots++;
    }
  }

  return {
    availableHours: (availableSlots * stepMinutes) / 60,
    maybeHours: (maybeSlots * stepMinutes) / 60,
  };
}

export function getContiguousBlocksForDay(
  col: GridCellState[],
  stepMinutes: GridStepMinutes,
): ContiguousDayBlock[] {
  const blocks: ContiguousDayBlock[] = [];
  let runStart = -1;
  let runState: WorkingWindowAvailability | null = null;

  const flush = (endSlot: number) => {
    if (runStart === -1 || runState === null) return;
    blocks.push({
      startSlot: runStart,
      endSlot,
      state: runState,
      label: `${formatMinutesToHhMm(runStart * stepMinutes)}–${formatMinutesToHhMm(endSlot * stepMinutes)}`,
    });
    runStart = -1;
    runState = null;
  };

  for (let s = 0; s < col.length; s++) {
    const cell = col[s]!;
    if (cell === 'Unavailable') {
      flush(s);
    } else if (cell !== runState) {
      flush(s);
      runStart = s;
      runState = cell;
    }
  }
  flush(col.length);

  return blocks;
}

export function formatDragSelectionReadout(
  rect: GridDragRect,
  stepMinutes: GridStepMinutes,
  paintValue: GridCellState,
): string {
  const { minDay, maxDay, minSlot, maxSlot } = normalizeRect(rect);
  const dayLabel =
    minDay === maxDay
      ? SHORT_DAY_LABELS[minDay]!
      : `${SHORT_DAY_LABELS[minDay]}–${SHORT_DAY_LABELS[maxDay]}`;
  const startLabel = formatMinutesToHhMm(minSlot * stepMinutes);
  const endLabel = formatMinutesToHhMm((maxSlot + 1) * stepMinutes);
  const stateLabel =
    paintValue === 'Available' ? 'Available' : paintValue === 'Maybe' ? 'If needed' : 'Off';
  return `${dayLabel} · ${startLabel}–${endLabel} (${stateLabel})`;
}

export function formatHoursCompact(hours: number): string {
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${Number(hours.toFixed(2))}h`;
}
