import { describe, expect, it } from 'vitest';
import {
  buildMonthDays,
  buildWeekDays,
  formatCompactDateRange,
  getDateKeyForInstant,
  getWorkingRangesForDay,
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
});
