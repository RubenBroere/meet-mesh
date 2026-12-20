import type {
  CalendarEventExclusionReason,
  DailyWorkingWindow,
  DayOfWeekName,
  PollSlotVote,
  ScheduleCalendarEventDto,
  ScheduleEventSource,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
  SlotEvaluationStatus,
  WorkingWindowAvailability,
} from '../../types';

export type SelectedScheduleItem =
  | { kind: 'event'; event: ScheduleCalendarEventDto }
  | { kind: 'pollSlot'; poll: SchedulePollOverlayDto; slot: SchedulePollSlotDto };

export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  isoDayOfWeek: number; // 1=Mon..7=Sun
}

export interface CalendarDayInfo {
  dateKey: string; // YYYY-MM-DD
  year: number;
  month: number;
  day: number;
  isoDayOfWeek: number; // 1=Mon..7=Sun
  dayOfWeekName: DayOfWeekName;
  prevDayOfWeekName: DayOfWeekName;
  shortLabel: string; // e.g. "Mon"
  inCurrentMonth: boolean;
  isToday: boolean;
}

export interface MinuteRange {
  startMin: number; // 0..1440
  endMin: number; // 0..1440
}

export interface TypedWorkingRange extends MinuteRange {
  availability: WorkingWindowAvailability;
}

export interface PositionedBlock<T> {
  item: T;
  startMin: number;
  endMin: number;
  column: number;
  totalColumns: number;
}

export interface EventDateSpan {
  startDateKey: string;
  endDateKey: string;
  startMinutes: number; // 0..1439 on startDateKey
  endMinutes: number; // 1..1440 on endDateKey
  durationMs: number;
  spansMultipleDays: boolean;
}

export type TimedEventSegmentKind =
  | 'single'
  | 'overnightStart'
  | 'overnightEnd'
  | 'multiDayStart'
  | 'multiDayEnd';

export interface TimedEventDaySlice extends MinuteRange {
  kind: TimedEventSegmentKind;
}

export interface SpanningBarInput<T> {
  item: T;
  startDateKey: string;
  endDateKey: string;
  sortPriority?: number;
}

export interface PositionedSpanningBar<T> {
  item: T;
  startCol: number;
  spanCols: number;
  lane: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
}

export interface SpanningBarLayout<T> {
  bars: PositionedSpanningBar<T>[];
  laneCount: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const HIDDEN_CALENDARS_STORAGE_KEY = 'meetmesh.calendar.hiddenSources';

const ISO_DAY_NAMES: DayOfWeekName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const SHORT_DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTH_LONG_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Purple-free 8-color calendar & group palette (DESIGN.md §3.3). */
export const CALENDAR_PALETTE = [
  { name: 'Warm Copper', bar: '#D99045', surface: '#1E1914' },
  { name: 'Muted Cyan', bar: '#529FAE', surface: '#141E21' },
  { name: 'Seafoam Teal', bar: '#4E9E8E', surface: '#141F1D' },
  { name: 'Soft Ochre', bar: '#C7A049', surface: '#1F1C14' },
  { name: 'Slate Steel', bar: '#5E92C6', surface: '#141D26' },
  { name: 'Moss Olive', bar: '#7EA650', surface: '#192014' },
  { name: 'Clay Coral', bar: '#C97860', surface: '#221816' },
  { name: 'Neutral Silver', bar: '#96948F', surface: '#1D1E21' },
] as const;

export const GROUP_DOT_COLORS = [
  '#D99045',
  '#529FAE',
  '#4E9E8E',
  '#C7A049',
  '#5E92C6',
  '#7EA650',
  '#C97860',
  '#96948F',
] as const;

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function getCalendarAccent(calendarKey: string) {
  return CALENDAR_PALETTE[hashString(calendarKey) % CALENDAR_PALETTE.length]!;
}

export function getGroupDotColor(groupId: string | null | undefined): string {
  if (!groupId) return '#898782';
  return GROUP_DOT_COLORS[hashString(groupId) % GROUP_DOT_COLORS.length]!;
}

export function calendarVisibilityKey(source: ScheduleEventSource, calendarKey: string): string {
  return `${source}:${calendarKey.toLowerCase()}`;
}

export function loadHiddenCalendarKeys(): Set<string> {
  try {
    const raw = window.localStorage.getItem(HIDDEN_CALENDARS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore storage read errors
  }
  return new Set();
}

export function saveHiddenCalendarKeys(keys: Set<string>): void {
  try {
    window.localStorage.setItem(HIDDEN_CALENDARS_STORAGE_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // Ignore storage write errors
  }
}

const validTimeZoneCache = new Map<string, boolean>();
const zonedPartsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const timeRangeFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dayDateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const shortTzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZonedPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zonedPartsFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    zonedPartsFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getTimeRangeFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = timeRangeFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    timeRangeFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getDayDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dayDateFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    dayDateFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getShortTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = shortTzFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      timeZoneName: 'short',
    });
    shortTzFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

export function resolveSafeTimeZone(timeZoneId: string | null | undefined): string {
  const fallback = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  if (!timeZoneId) return fallback;
  const cached = validTimeZoneCache.get(timeZoneId);
  if (cached !== undefined) {
    return cached ? timeZoneId : fallback;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZoneId });
    validTimeZoneCache.set(timeZoneId, true);
    return timeZoneId;
  } catch {
    validTimeZoneCache.set(timeZoneId, false);
    return fallback;
  }
}

export function getShortTimeZoneLabel(timeZone: string, date: Date = new Date()): string {
  try {
    const parts = getShortTzFormatter(timeZone).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) return tzPart;
  } catch {
    // Fallback below
  }
  return timeZone.split('/').pop()?.replace(/_/g, ' ') ?? 'UTC';
}

export function formatClockWithShortTz(date: Date, timeZone: string): string {
  const hhmm = getTimeRangeFormatter(timeZone).format(date);
  const tz = getShortTimeZoneLabel(timeZone, date);
  return `${hhmm} ${tz}`;
}

export function formatHourMinute(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return getTimeRangeFormatter(timeZone).format(date);
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateKey.split('-').map(Number);
  return { year: y || 2026, month: m || 1, day: d || 1 };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const { year, month, day } = parseDateKey(dateKey);
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDateKey(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

export function addMonthsToDateKey(dateKey: string, deltaMonths: number): string {
  const { year, month } = parseDateKey(dateKey);
  const utc = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return formatDateKey(utc.getUTCFullYear(), utc.getUTCMonth() + 1, 1);
}

export function getIsoDayOfWeekForDateKey(dateKey: string): number {
  const { year, month, day } = parseDateKey(dateKey);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay;
}

export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const formatter = getZonedPartsFormatter(timeZone);
  const parts = formatter.formatToParts(date);
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');

  const year = getNum('year');
  const month = getNum('month');
  const day = getNum('day');
  const rawHour = getNum('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = getNum('minute');
  const isoDayOfWeek = getIsoDayOfWeekForDateKey(formatDateKey(year, month, day));

  return { year, month, day, hour, minute, isoDayOfWeek };
}

export function getTodayDateKey(timeZone: string, now: Date = new Date()): string {
  const parts = getZonedParts(now, timeZone);
  return formatDateKey(parts.year, parts.month, parts.day);
}

export function getDateKeyForInstant(
  iso: string | null | undefined,
  timeZone: string,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = getZonedParts(date, timeZone);
  return formatDateKey(parts.year, parts.month, parts.day);
}

export function formatCompactDateRange(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  timeZone: string,
): string | null {
  const startKey = getDateKeyForInstant(startIso, timeZone);
  if (!startKey) {
    return null;
  }

  const startParsed = parseDateKey(startKey);
  if (!endIso) {
    return `${MONTH_SHORT_NAMES[startParsed.month - 1]} ${startParsed.day}`;
  }

  const endDate = new Date(endIso);
  if (Number.isNaN(endDate.getTime())) {
    return `${MONTH_SHORT_NAMES[startParsed.month - 1]} ${startParsed.day}`;
  }

  const ep = getZonedParts(endDate, timeZone);
  const rawEndKey = formatDateKey(ep.year, ep.month, ep.day);
  const endAtMidnight = ep.hour === 0 && ep.minute === 0;
  const adjustedEndKey =
    endAtMidnight && rawEndKey > startKey ? addDaysToDateKey(rawEndKey, -1) : rawEndKey;

  if (adjustedEndKey <= startKey) {
    return `${MONTH_SHORT_NAMES[startParsed.month - 1]} ${startParsed.day}`;
  }

  const endParsed = parseDateKey(adjustedEndKey);
  if (startParsed.year === endParsed.year && startParsed.month === endParsed.month) {
    return `${MONTH_SHORT_NAMES[startParsed.month - 1]} ${startParsed.day} – ${endParsed.day}`;
  }

  return `${MONTH_SHORT_NAMES[startParsed.month - 1]} ${startParsed.day} – ${MONTH_SHORT_NAMES[endParsed.month - 1]} ${endParsed.day}`;
}

function makeDayInfo(
  dateKey: string,
  todayKey: string,
  inCurrentMonth: boolean,
): CalendarDayInfo {
  const { year, month, day } = parseDateKey(dateKey);
  const isoDayOfWeek = getIsoDayOfWeekForDateKey(dateKey);
  const dayOfWeekName = ISO_DAY_NAMES[isoDayOfWeek - 1]!;
  const prevDayOfWeekName = ISO_DAY_NAMES[(isoDayOfWeek + 5) % 7]!;
  return {
    dateKey,
    year,
    month,
    day,
    isoDayOfWeek,
    dayOfWeekName,
    prevDayOfWeekName,
    shortLabel: SHORT_DAY_NAMES[isoDayOfWeek - 1]!,
    inCurrentMonth,
    isToday: dateKey === todayKey,
  };
}

export function buildWeekDays(anchorDateKey: string, todayKey: string): CalendarDayInfo[] {
  const isoDow = getIsoDayOfWeekForDateKey(anchorDateKey);
  const mondayKey = addDaysToDateKey(anchorDateKey, -(isoDow - 1));
  const days: CalendarDayInfo[] = [];
  for (let i = 0; i < 7; i++) {
    days.push(makeDayInfo(addDaysToDateKey(mondayKey, i), todayKey, true));
  }
  return days;
}

export function buildMonthDays(anchorDateKey: string, todayKey: string): CalendarDayInfo[] {
  const { year, month } = parseDateKey(anchorDateKey);
  const firstOfMonth = formatDateKey(year, month, 1);
  const firstIsoDow = getIsoDayOfWeekForDateKey(firstOfMonth);
  const gridStart = addDaysToDateKey(firstOfMonth, -(firstIsoDow - 1));

  const lastOfMonthDate = new Date(Date.UTC(year, month, 0));
  const lastOfMonthKey = formatDateKey(year, month, lastOfMonthDate.getUTCDate());
  const lastIsoDow = getIsoDayOfWeekForDateKey(lastOfMonthKey);
  const gridEnd = addDaysToDateKey(lastOfMonthKey, 7 - lastIsoDow);

  const days: CalendarDayInfo[] = [];
  let cursor = gridStart;
  while (cursor <= gridEnd && days.length < 42) {
    const parsed = parseDateKey(cursor);
    days.push(makeDayInfo(cursor, todayKey, parsed.month === month && parsed.year === year));
    cursor = addDaysToDateKey(cursor, 1);
  }
  return days;
}

export function computeQueryWindowIso(days: CalendarDayInfo[]): { start: string; end: string } {
  const firstKey = days[0]?.dateKey ?? '2026-01-01';
  const lastKey = days[days.length - 1]?.dateKey ?? firstKey;
  const startKey = addDaysToDateKey(firstKey, -1);
  const endKey = addDaysToDateKey(lastKey, 2);
  return {
    start: `${startKey}T00:00:00Z`,
    end: `${endKey}T00:00:00Z`,
  };
}

export function formatRangeHeading(
  view: 'week' | 'month',
  days: CalendarDayInfo[],
  anchorDateKey: string,
): string {
  if (view === 'month') {
    const { year, month } = parseDateKey(anchorDateKey);
    return `${MONTH_LONG_NAMES[month - 1]} ${year}`;
  }
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return '';
  if (first.month === last.month && first.year === last.year) {
    return `${MONTH_SHORT_NAMES[first.month - 1]} ${first.day} – ${last.day}, ${first.year}`;
  }
  if (first.year === last.year) {
    return `${MONTH_SHORT_NAMES[first.month - 1]} ${first.day} – ${MONTH_SHORT_NAMES[last.month - 1]} ${last.day}, ${first.year}`;
  }
  return `${MONTH_SHORT_NAMES[first.month - 1]} ${first.day}, ${first.year} – ${MONTH_SHORT_NAMES[last.month - 1]} ${last.day}, ${last.year}`;
}

function parseHhMmToMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '24:00') return 1440;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function mergeMinuteRanges(ranges: MinuteRange[]): MinuteRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const merged: MinuteRange[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, cur.endMin);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function subtractMinuteRanges(base: MinuteRange[], subtract: MinuteRange[]): MinuteRange[] {
  if (base.length === 0 || subtract.length === 0) return base;
  const result: MinuteRange[] = [];

  for (const b of base) {
    let cursor = b.startMin;
    for (const s of subtract) {
      if (s.endMin <= cursor) continue;
      if (s.startMin >= b.endMin) break;
      if (s.startMin > cursor) {
        result.push({ startMin: cursor, endMin: s.startMin });
      }
      cursor = Math.max(cursor, s.endMin);
      if (cursor >= b.endMin) break;
    }
    if (cursor < b.endMin) {
      result.push({ startMin: cursor, endMin: b.endMin });
    }
  }

  return result;
}

export function getWorkingRangesForDay(
  dayOfWeek: DayOfWeekName,
  prevDayOfWeek: DayOfWeekName,
  windows: DailyWorkingWindow[],
): TypedWorkingRange[] {
  const rawAvailable: MinuteRange[] = [];
  const rawMaybe: MinuteRange[] = [];

  for (const w of windows) {
    if (!w.enabled) continue;
    const startMin = parseHhMmToMinutes(w.startTime);
    const endMin = parseHhMmToMinutes(w.endTime);
    if (startMin === null || endMin === null || startMin === endMin) continue;

    const target = w.availability === 'Maybe' ? rawMaybe : rawAvailable;
    const crossesMidnight = endMin === 1440 || endMin < startMin;
    if (w.dayOfWeek === dayOfWeek) {
      if (crossesMidnight) {
        target.push({ startMin, endMin: 1440 });
      } else {
        target.push({ startMin, endMin });
      }
    }

    if (w.dayOfWeek === prevDayOfWeek && crossesMidnight && endMin < startMin && endMin > 0) {
      target.push({ startMin: 0, endMin });
    }
  }

  const mergedAvailable = mergeMinuteRanges(rawAvailable);
  const mergedMaybe = subtractMinuteRanges(mergeMinuteRanges(rawMaybe), mergedAvailable);

  const combined: TypedWorkingRange[] = [
    ...mergedAvailable.map((r) => ({ ...r, availability: 'Available' as const })),
    ...mergedMaybe.map((r) => ({ ...r, availability: 'Maybe' as const })),
  ];
  combined.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  return combined;
}

export function getEventBufferRangesForDay(
  events: ScheduleCalendarEventDto[],
  dayDateKey: string,
  timeZone: string,
  bufferBeforeMinutes: number,
  bufferAfterMinutes: number,
): MinuteRange[] {
  const safeBefore = Math.max(0, Math.floor(bufferBeforeMinutes));
  const safeAfter = Math.max(0, Math.floor(bufferAfterMinutes));
  if (safeBefore === 0 && safeAfter === 0) return [];

  const beforeMs = safeBefore * 60_000;
  const afterMs = safeAfter * 60_000;
  const rawBuffers: MinuteRange[] = [];
  const rawBusySlices: MinuteRange[] = [];

  for (const ev of events) {
    if (!ev.countsAsBusy || ev.isAllDay) continue;
    const startMs = Date.parse(ev.start);
    const endMs = Date.parse(ev.end);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;

    // Exclude >=24h banner-only spans from buffer halos on the 24-hour timed grid
    const span = getEventDateSpan(ev.start, ev.end, timeZone);
    if (!span || isBannerSpan(false, span)) continue;

    const busySlice = sliceIntervalToDayMinutes(ev.start, ev.end, dayDateKey, timeZone);
    if (busySlice) {
      rawBusySlices.push(busySlice);
    }

    if (beforeMs > 0) {
      const preSlice = sliceIntervalToDayMinutes(
        new Date(startMs - beforeMs).toISOString(),
        ev.start,
        dayDateKey,
        timeZone,
      );
      if (preSlice) rawBuffers.push(preSlice);
    }

    if (afterMs > 0) {
      const postSlice = sliceIntervalToDayMinutes(
        ev.end,
        new Date(endMs + afterMs).toISOString(),
        dayDateKey,
        timeZone,
      );
      if (postSlice) rawBuffers.push(postSlice);
    }
  }

  if (rawBuffers.length === 0) return [];
  const mergedBuffers = mergeMinuteRanges(rawBuffers);
  const mergedBusy = mergeMinuteRanges(rawBusySlices);
  return subtractMinuteRanges(mergedBuffers, mergedBusy);
}

/** Complement of merged working ranges in [0, 1440] for diagonal off-hours hatching. */
export function getOffHoursRangesForDay(workingRanges: MinuteRange[]): MinuteRange[] {
  if (workingRanges.length === 0) {
    return [{ startMin: 0, endMin: 1440 }];
  }

  const off: MinuteRange[] = [];
  let cursor = 0;

  for (const range of workingRanges) {
    const start = Math.max(0, Math.min(1440, range.startMin));
    const end = Math.max(0, Math.min(1440, range.endMin));
    if (start > cursor) {
      off.push({ startMin: cursor, endMin: start });
    }
    cursor = Math.max(cursor, end);
  }

  if (cursor < 1440) {
    off.push({ startMin: cursor, endMin: 1440 });
  }

  return off;
}

export function getEarliestWorkingHour(windows: DailyWorkingWindow[]): number {
  let earliest = 8 * 60;
  let found = false;
  for (const w of windows) {
    if (!w.enabled) continue;
    const startMin = parseHhMmToMinutes(w.startTime);
    if (startMin !== null) {
      if (!found || startMin < earliest) {
        earliest = startMin;
        found = true;
      }
    }
  }
  const hour = Math.floor(earliest / 60);
  return Math.max(0, Math.min(18, hour - 1));
}

export function getEventDateSpan(
  startIso: string,
  endIso: string,
  timeZone: string,
): EventDateSpan | null {
  const startDate = new Date(startIso);
  const endDate = new Date(endIso);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return null;
  }

  const sp = getZonedParts(startDate, timeZone);
  const ep = getZonedParts(endDate, timeZone);
  const startDateKey = formatDateKey(sp.year, sp.month, sp.day);
  const rawEndDateKey = formatDateKey(ep.year, ep.month, ep.day);

  const startMinutes = sp.hour * 60 + sp.minute;
  const endAtMidnight = ep.hour === 0 && ep.minute === 0 && rawEndDateKey > startDateKey;
  const endDateKey = endAtMidnight ? addDaysToDateKey(rawEndDateKey, -1) : rawEndDateKey;
  const endMinutes = endAtMidnight ? 1440 : ep.hour * 60 + ep.minute;

  return {
    startDateKey,
    endDateKey,
    startMinutes,
    endMinutes,
    durationMs: endDate.getTime() - startDate.getTime(),
    spansMultipleDays: endDateKey > startDateKey,
  };
}

export function isBannerSpan(isAllDay: boolean, span: EventDateSpan): boolean {
  return (
    isAllDay ||
    span.durationMs >= MS_PER_DAY ||
    (span.startMinutes === 0 && span.endMinutes === 1440)
  );
}

export function getTimedEventDaySlice(
  startIso: string,
  endIso: string,
  isAllDay: boolean,
  dayDateKey: string,
  timeZone: string,
): TimedEventDaySlice | null {
  if (isAllDay) return null;
  const span = getEventDateSpan(startIso, endIso, timeZone);
  if (!span) return null;

  if (dayDateKey < span.startDateKey || dayDateKey > span.endDateKey) {
    return null;
  }

  if (isBannerSpan(false, span)) {
    if (dayDateKey === span.startDateKey && span.startMinutes > 0) {
      return { startMin: span.startMinutes, endMin: 1440, kind: 'multiDayStart' };
    }
    if (dayDateKey === span.endDateKey && span.endMinutes < 1440) {
      return { startMin: 0, endMin: span.endMinutes, kind: 'multiDayEnd' };
    }
    return null;
  }

  const startMin = dayDateKey === span.startDateKey ? span.startMinutes : 0;
  const endMin = dayDateKey === span.endDateKey ? span.endMinutes : 1440;
  if (endMin <= startMin) return null;

  if (!span.spansMultipleDays) {
    return { startMin, endMin, kind: 'single' };
  }

  return {
    startMin,
    endMin,
    kind: dayDateKey === span.startDateKey ? 'overnightStart' : 'overnightEnd',
  };
}

export function layoutSpanningBars<T>(
  weekDays: CalendarDayInfo[],
  items: SpanningBarInput<T>[],
): SpanningBarLayout<T> {
  if (weekDays.length === 0 || items.length === 0) {
    return { bars: [], laneCount: 0 };
  }

  const weekStartKey = weekDays[0]!.dateKey;
  const weekEndKey = weekDays[weekDays.length - 1]!.dateKey;
  const colIndexByDateKey = new Map<string, number>();
  weekDays.forEach((d, idx) => colIndexByDateKey.set(d.dateKey, idx));

  const candidates: Array<{
    item: T;
    startCol: number;
    spanCols: number;
    continuesFromPrev: boolean;
    continuesToNext: boolean;
    sortPriority: number;
    originalIndex: number;
  }> = [];

  items.forEach((entry, originalIndex) => {
    if (entry.endDateKey < weekStartKey || entry.startDateKey > weekEndKey) {
      return;
    }
    const continuesFromPrev = entry.startDateKey < weekStartKey;
    const continuesToNext = entry.endDateKey > weekEndKey;
    const clampedStartKey = continuesFromPrev ? weekStartKey : entry.startDateKey;
    const clampedEndKey = continuesToNext ? weekEndKey : entry.endDateKey;
    const startCol = colIndexByDateKey.get(clampedStartKey);
    const endCol = colIndexByDateKey.get(clampedEndKey);
    if (startCol === undefined || endCol === undefined || endCol < startCol) {
      return;
    }
    candidates.push({
      item: entry.item,
      startCol,
      spanCols: endCol - startCol + 1,
      continuesFromPrev,
      continuesToNext,
      sortPriority: entry.sortPriority ?? 0,
      originalIndex,
    });
  });

  if (candidates.length === 0) {
    return { bars: [], laneCount: 0 };
  }

  candidates.sort(
    (a, b) =>
      a.sortPriority - b.sortPriority ||
      a.startCol - b.startCol ||
      b.spanCols - a.spanCols ||
      a.originalIndex - b.originalIndex,
  );

  const laneMasks: number[] = [];
  const bars: PositionedSpanningBar<T>[] = [];

  for (const c of candidates) {
    const mask = ((1 << c.spanCols) - 1) << c.startCol;
    let lane = laneMasks.findIndex((occupied) => (occupied & mask) === 0);
    if (lane === -1) {
      lane = laneMasks.length;
      laneMasks.push(mask);
    } else {
      laneMasks[lane] = laneMasks[lane]! | mask;
    }

    bars.push({
      item: c.item,
      startCol: c.startCol,
      spanCols: c.spanCols,
      lane,
      continuesFromPrev: c.continuesFromPrev,
      continuesToNext: c.continuesToNext,
    });
  }

  return { bars, laneCount: laneMasks.length };
}

export function sliceIntervalToDayMinutes(
  startIso: string,
  endIso: string,
  dayDateKey: string,
  timeZone: string,
): MinuteRange | null {
  const startDate = new Date(startIso);
  const endDate = new Date(endIso);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    return null;
  }

  const sp = getZonedParts(startDate, timeZone);
  const ep = getZonedParts(endDate, timeZone);
  const startKey = formatDateKey(sp.year, sp.month, sp.day);
  const endKey = formatDateKey(ep.year, ep.month, ep.day);

  const endAtMidnight = ep.hour === 0 && ep.minute === 0;
  const effectiveLastKey = endAtMidnight ? addDaysToDateKey(endKey, -1) : endKey;

  if (dayDateKey < startKey || dayDateKey > effectiveLastKey) {
    return null;
  }

  const startMin = dayDateKey === startKey ? sp.hour * 60 + sp.minute : 0;
  const endMin =
    dayDateKey === endKey && !endAtMidnight ? ep.hour * 60 + ep.minute : 1440;

  if (endMin <= startMin) return null;
  return { startMin, endMin };
}

export function doesAllDayOverlapDate(
  startIso: string,
  endIso: string,
  dayDateKey: string,
  timeZone: string,
): boolean {
  return sliceIntervalToDayMinutes(startIso, endIso, dayDateKey, timeZone) !== null;
}

export function packOverlappingBlocks<T>(
  items: Array<{ item: T; startMin: number; endMin: number }>,
): PositionedBlock<T>[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.endMin - a.endMin,
  );

  const clusters: Array<Array<{ item: T; startMin: number; endMin: number }>> = [];
  let currentCluster: Array<{ item: T; startMin: number; endMin: number }> = [];
  let clusterMaxEnd = -1;

  for (const entry of sorted) {
    if (currentCluster.length === 0 || entry.startMin < clusterMaxEnd) {
      currentCluster.push(entry);
      clusterMaxEnd = Math.max(clusterMaxEnd, entry.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [entry];
      clusterMaxEnd = entry.endMin;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const result: PositionedBlock<T>[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const placed: Array<{ entry: (typeof cluster)[number]; col: number }> = [];

    for (const entry of cluster) {
      let col = colEnds.findIndex((end) => end <= entry.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(entry.endMin);
      } else {
        colEnds[col] = entry.endMin;
      }
      placed.push({ entry, col });
    }

    const totalColumns = colEnds.length;
    for (const { entry, col } of placed) {
      result.push({
        item: entry.item,
        startMin: entry.startMin,
        endMin: entry.endMin,
        column: col,
        totalColumns,
      });
    }
  }

  return result;
}

export function formatTimeOnly(iso: string, timeZone: string): string {
  return getTimeRangeFormatter(timeZone).format(new Date(iso));
}

export function formatTimeRange(startIso: string, endIso: string, timeZone: string): string {
  const fmt = getTimeRangeFormatter(timeZone);
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`;
}

function formatDateKeyShort(dateKey: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  return getDayDateFormatter('UTC').format(new Date(Date.UTC(year, month - 1, day, 12, 0, 0)));
}

export function formatDateTimeRange(
  startIso: string,
  endIso: string,
  isAllDay: boolean,
  timeZone: string,
): string {
  const span = getEventDateSpan(startIso, endIso, timeZone);
  if (!span || !span.spansMultipleDays) {
    const startDate = new Date(startIso);
    const dayStr = getDayDateFormatter(timeZone).format(startDate);
    if (isAllDay) {
      return `${dayStr} · All day`;
    }
    return `${dayStr} · ${formatTimeRange(startIso, endIso, timeZone)}`;
  }

  const startDayStr = formatDateKeyShort(span.startDateKey);
  const endDayStr = formatDateKeyShort(span.endDateKey);
  if (isAllDay) {
    return `${startDayStr} – ${endDayStr} · All day`;
  }

  const startTimeStr = formatTimeOnly(startIso, timeZone);
  const endTimeStr = span.endMinutes === 1440 ? '24:00' : formatTimeOnly(endIso, timeZone);
  return `${startDayStr}, ${startTimeStr} – ${endDayStr}, ${endTimeStr}`;
}

export function formatExclusionReason(reason: CalendarEventExclusionReason): string {
  switch (reason) {
    case 'None':
      return 'Blocks availability';
    case 'CalendarDisabled':
      return 'Calendar disabled globally';
    case 'CalendarExcludedByGroup':
      return 'Calendar excluded by group';
    case 'FilteredOutByRule':
      return 'Excluded by event filter';
    case 'AllDayIgnored':
      return 'All-day events ignored';
  }
}

export function formatVoteLabel(vote: PollSlotVote): string {
  switch (vote) {
    case 'Available':
      return 'Available';
    case 'Maybe':
      return 'If needed';
    case 'Unavailable':
      return 'Unavailable';
  }
}

export function formatEvaluationStatus(status: SlotEvaluationStatus): string {
  switch (status) {
    case 'Available':
      return 'Open & within working hours';
    case 'WorkingHoursMaybe':
      return "Within 'If needed' working hours";
    case 'BufferConflict':
      return 'Overlaps meeting buffer';
    case 'BusyConflict':
      return 'Conflicts with calendar event';
    case 'OutsideWorkingHours':
      return 'Outside working hours';
  }
}
