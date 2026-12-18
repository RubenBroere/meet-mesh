import { describe, expect, it } from 'vitest';
import {
  buildMonthDays,
  buildWeekDays,
  formatCompactDateRange,
  formatDateTimeRange,
  getDateKeyForInstant,
  getEventDateSpan,
  getTimedEventDaySlice,
  getWorkingRangesForDay,
  isBannerSpan,
  layoutSpanningBars,
  packOverlappingBlocks,
  sliceIntervalToDayMinutes,
} from '../components/schedule/scheduleUtils';
import type { DailyWorkingWindow } from '../types';

describe('scheduleUtils', () => {
  it('builds a Monday-to-Sunday week around any anchor date', () => {
    // 2026-12-16 is a Wednesday
    const week = buildWeekDays('2026-12-16', '2026-12-14');
    expect(week).toHaveLength(7);
    expect(week[0]?.dateKey).toBe('2026-12-14');
    expect(week[0]?.dayOfWeekName).toBe('Monday');
    expect(week[0]?.isToday).toBe(true);
    expect(week[6]?.dateKey).toBe('2026-12-20');
    expect(week[6]?.dayOfWeekName).toBe('Sunday');
  });

  it('builds a full Monday-aligned month grid', () => {
    const days = buildMonthDays('2026-12-14', '2026-12-14');
    expect(days.length % 7).toBe(0);
    expect(days[0]?.isoDayOfWeek).toBe(1);
    expect(days[days.length - 1]?.isoDayOfWeek).toBe(7);
    expect(days.some((d) => d.dateKey === '2026-12-01' && d.inCurrentMonth)).toBe(true);
    expect(days.some((d) => d.dateKey === '2026-12-31' && d.inCurrentMonth)).toBe(true);
  });

  it('projects overnight working windows across midnight onto the following day', () => {
    const windows: DailyWorkingWindow[] = [
      { dayOfWeek: 'Friday', enabled: true, startTime: '19:00', endTime: '02:00' },
      { dayOfWeek: 'Saturday', enabled: true, startTime: '13:00', endTime: '17:00' },
    ];

    const friday = getWorkingRangesForDay('Friday', 'Thursday', windows);
    expect(friday).toEqual([{ startMin: 19 * 60, endMin: 24 * 60 }]);

    const saturday = getWorkingRangesForDay('Saturday', 'Friday', windows);
    expect(saturday).toEqual([
      { startMin: 0, endMin: 2 * 60 },
      { startMin: 13 * 60, endMin: 17 * 60 },
    ]);
  });

  it('slices UTC intervals accurately into day minutes in UTC', () => {
    const slice = sliceIntervalToDayMinutes(
      '2026-12-14T09:30:00Z',
      '2026-12-14T11:00:00Z',
      '2026-12-14',
      'UTC',
    );
    expect(slice).toEqual({ startMin: 570, endMin: 660 });

    const otherDay = sliceIntervalToDayMinutes(
      '2026-12-14T09:30:00Z',
      '2026-12-14T11:00:00Z',
      '2026-12-15',
      'UTC',
    );
    expect(otherDay).toBeNull();
  });

  it('packs overlapping intervals into side-by-side columns per cluster', () => {
    const packed = packOverlappingBlocks([
      { item: 'A', startMin: 540, endMin: 660 },
      { item: 'B', startMin: 600, endMin: 720 },
      { item: 'C', startMin: 800, endMin: 860 },
    ]);

    const a = packed.find((p) => p.item === 'A')!;
    const b = packed.find((p) => p.item === 'B')!;
    const c = packed.find((p) => p.item === 'C')!;

    expect(a.totalColumns).toBe(2);
    expect(b.totalColumns).toBe(2);
    expect(a.column).not.toBe(b.column);
    expect(c.totalColumns).toBe(1);
    expect(c.column).toBe(0);
  });

  it('resolves date keys for instants in target timezones', () => {
    expect(getDateKeyForInstant('2026-12-21T23:30:00Z', 'UTC')).toBe('2026-12-21');
    // 23:30 UTC is 00:30 the next day in Europe/Amsterdam (UTC+1 in December)
    expect(getDateKeyForInstant('2026-12-21T23:30:00Z', 'Europe/Amsterdam')).toBe('2026-12-22');
    expect(getDateKeyForInstant(null, 'UTC')).toBeNull();
    expect(getDateKeyForInstant('not-a-date', 'UTC')).toBeNull();
  });

  it('formats compact poll date ranges across single-day, same-month, cross-month, and all-day boundaries', () => {
    expect(
      formatCompactDateRange('2026-12-14T18:00:00Z', '2026-12-14T21:00:00Z', 'UTC'),
    ).toBe('Dec 14');
    // Exclusive midnight end belongs to the previous day
    expect(
      formatCompactDateRange('2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z', 'UTC'),
    ).toBe('Dec 14');
    expect(
      formatCompactDateRange('2026-12-14T09:00:00Z', '2026-12-18T17:00:00Z', 'UTC'),
    ).toBe('Dec 14 – 18');
    expect(
      formatCompactDateRange('2026-12-29T09:00:00Z', '2027-01-02T17:00:00Z', 'UTC'),
    ).toBe('Dec 29 – Jan 2');
    expect(formatCompactDateRange(null, null, 'UTC')).toBeNull();
  });

  it('computes inclusive date spans across all-day, multi-day timed, and timezone boundaries', () => {
    const singleAllDay = getEventDateSpan('2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z', 'UTC');
    expect(singleAllDay).toMatchObject({
      startDateKey: '2026-12-14',
      endDateKey: '2026-12-14',
      startMinutes: 0,
      endMinutes: 1440,
      spansMultipleDays: false,
    });

    const multiAllDay = getEventDateSpan('2026-12-28T00:00:00Z', '2027-01-04T00:00:00Z', 'UTC');
    expect(multiAllDay).toMatchObject({
      startDateKey: '2026-12-28',
      endDateKey: '2027-01-03',
      startMinutes: 0,
      endMinutes: 1440,
      spansMultipleDays: true,
    });

    const zonedMultiTimed = getEventDateSpan(
      '2026-12-14T23:30:00Z',
      '2026-12-16T08:00:00Z',
      'Europe/Amsterdam',
    );
    expect(zonedMultiTimed).toMatchObject({
      startDateKey: '2026-12-15',
      endDateKey: '2026-12-16',
      startMinutes: 30,
      endMinutes: 540,
      spansMultipleDays: true,
    });
  });

  it('classifies >=24h timed events as banners with partial start/end timed slices while hiding middle full days', () => {
    const start = '2026-12-14T15:00:00Z';
    const end = '2026-12-17T09:00:00Z';
    const span = getEventDateSpan(start, end, 'UTC')!;
    expect(isBannerSpan(false, span)).toBe(true);

    // Start day: 15:00 - 24:00
    expect(getTimedEventDaySlice(start, end, false, '2026-12-14', 'UTC')).toEqual({
      startMin: 900,
      endMin: 1440,
      kind: 'multiDayStart',
    });
    // Middle full days omitted from the 24h grid
    expect(getTimedEventDaySlice(start, end, false, '2026-12-15', 'UTC')).toBeNull();
    expect(getTimedEventDaySlice(start, end, false, '2026-12-16', 'UTC')).toBeNull();
    // End day: 00:00 - 09:00
    expect(getTimedEventDaySlice(start, end, false, '2026-12-17', 'UTC')).toEqual({
      startMin: 0,
      endMin: 540,
      kind: 'multiDayEnd',
    });

    // All-day events never emit timed slices
    expect(
      getTimedEventDaySlice('2026-12-14T00:00:00Z', '2026-12-17T00:00:00Z', true, '2026-12-14', 'UTC'),
    ).toBeNull();

    // Midnight-aligned start day omits full start day but keeps partial end day
    expect(
      getTimedEventDaySlice('2026-12-14T00:00:00Z', '2026-12-16T09:00:00Z', false, '2026-12-14', 'UTC'),
    ).toBeNull();
    expect(
      getTimedEventDaySlice('2026-12-14T00:00:00Z', '2026-12-16T09:00:00Z', false, '2026-12-16', 'UTC'),
    ).toEqual({
      startMin: 0,
      endMin: 540,
      kind: 'multiDayEnd',
    });
  });

  it('keeps short overnight (<24h) timed events out of the banner and slices them as overnight continuations', () => {
    const start = '2026-12-14T22:00:00Z';
    const end = '2026-12-15T02:00:00Z';
    const span = getEventDateSpan(start, end, 'UTC')!;
    expect(isBannerSpan(false, span)).toBe(false);

    expect(getTimedEventDaySlice(start, end, false, '2026-12-14', 'UTC')).toEqual({
      startMin: 1320,
      endMin: 1440,
      kind: 'overnightStart',
    });
    expect(getTimedEventDaySlice(start, end, false, '2026-12-15', 'UTC')).toEqual({
      startMin: 0,
      endMin: 120,
      kind: 'overnightEnd',
    });
  });

  it('lays out spanning bars across a week with boundary clamping and compact bitmask lane packing', () => {
    const week = buildWeekDays('2026-12-16', '2026-12-16'); // Mon Dec 14 .. Sun Dec 20
    const layout = layoutSpanningBars(week, [
      { item: 'mon-single', startDateKey: '2026-12-14', endDateKey: '2026-12-14', sortPriority: 1 },
      { item: 'mid-week', startDateKey: '2026-12-15', endDateKey: '2026-12-18', sortPriority: 0 },
      { item: 'cross-both', startDateKey: '2026-12-10', endDateKey: '2026-12-25', sortPriority: 0 },
      { item: 'weekend', startDateKey: '2026-12-19', endDateKey: '2026-12-20', sortPriority: 0 },
    ]);

    const crossBoth = layout.bars.find((b) => b.item === 'cross-both')!;
    const midWeek = layout.bars.find((b) => b.item === 'mid-week')!;
    const weekend = layout.bars.find((b) => b.item === 'weekend')!;
    const monSingle = layout.bars.find((b) => b.item === 'mon-single')!;

    expect(crossBoth).toMatchObject({
      startCol: 0,
      spanCols: 7,
      lane: 0,
      continuesFromPrev: true,
      continuesToNext: true,
    });
    expect(midWeek).toMatchObject({
      startCol: 1,
      spanCols: 4,
      lane: 1,
      continuesFromPrev: false,
      continuesToNext: false,
    });
    // Weekend (cols 5..6) and Mon single (col 0) both fit on lane 1 alongside mid-week (cols 1..4)!
    expect(weekend).toMatchObject({ startCol: 5, spanCols: 2, lane: 1 });
    expect(monSingle).toMatchObject({ startCol: 0, spanCols: 1, lane: 1 });
    expect(layout.laneCount).toBe(2);
  });

  it('formats multi-day event date/time ranges with both start and end dates', () => {
    const allDayMulti = formatDateTimeRange(
      '2026-12-28T00:00:00Z',
      '2027-01-04T00:00:00Z',
      true,
      'UTC',
    );
    expect(allDayMulti).toContain('–');
    expect(allDayMulti).toContain('All day');
    expect(allDayMulti).toContain('28');
    expect(allDayMulti).toContain('3');

    const timedMulti = formatDateTimeRange(
      '2026-12-10T15:00:00Z',
      '2026-12-17T09:00:00Z',
      false,
      'UTC',
    );
    expect(timedMulti).toContain('15:00');
    expect(timedMulti).toContain('09:00');
    expect(timedMulti).toContain('10');
    expect(timedMulti).toContain('17');
  });
});
