import { describe, expect, it } from 'vitest';
import {
  applyRectPaint,
  computeWeeklyHoursSummary,
  detectRecommendedStep,
  formatDragSelectionReadout,
  gridToWindows,
  hasUnalignedWindowTimes,
  windowsToGrid,
} from '../components/working-hours/workingHoursGridUtils';
import type { DailyWorkingWindow } from '../types';

describe('workingHoursGridUtils', () => {
  it('round-trips Available and Maybe windows cleanly including 24:00 end times', () => {
    const windows: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '08:00',
        endTime: '09:00',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '17:00',
        availability: 'Available',
      },
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '17:00',
        endTime: '18:30',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Friday',
        enabled: true,
        startTime: '20:00',
        endTime: '24:00',
        availability: 'Available',
      },
    ];

    const grid = windowsToGrid(windows, 30);
    expect(gridToWindows(grid, 30)).toEqual(windows);

    const summary = computeWeeklyHoursSummary(grid, 30);
    expect(summary).toEqual({ availableHours: 12, maybeHours: 2.5 });
  });

  it('wraps overnight windows across Sunday into Monday and prioritizes Available over Maybe', () => {
    const windows: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Sunday',
        enabled: true,
        startTime: '22:00',
        endTime: '02:00',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '01:00',
        endTime: '03:00',
        availability: 'Available',
      },
    ];

    const grid = windowsToGrid(windows, 30);
    const roundTripped = gridToWindows(grid, 30);

    expect(roundTripped).toEqual([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '00:00',
        endTime: '01:00',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '01:00',
        endTime: '03:00',
        availability: 'Available',
      },
      {
        dayOfWeek: 'Sunday',
        enabled: true,
        startTime: '22:00',
        endTime: '24:00',
        availability: 'Maybe',
      },
    ]);
  });

  it('detects 15-minute granularity and unaligned custom times', () => {
    const quarterHour: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Tuesday',
        enabled: true,
        startTime: '08:45',
        endTime: '12:15',
        availability: 'Available',
      },
    ];

    expect(detectRecommendedStep(quarterHour)).toBe(15);
    expect(hasUnalignedWindowTimes(quarterHour, 30)).toBe(true);
    expect(hasUnalignedWindowTimes(quarterHour, 15)).toBe(false);

    const exactMinutes: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Tuesday',
        enabled: true,
        startTime: '08:40',
        endTime: '12:00',
        availability: 'Available',
      },
    ];
    expect(hasUnalignedWindowTimes(exactMinutes, 15)).toBe(true);
  });

  it('paints a 2D rectangle regardless of drag direction', () => {
    const empty = windowsToGrid([], 30);
    // Drag bottom-right to top-left: Wednesday 10:30 -> Monday 09:00
    const painted = applyRectPaint(
      empty,
      { anchorDay: 2, anchorSlot: 20, currentDay: 0, currentSlot: 18 },
      'Maybe',
    );
    const windows = gridToWindows(painted, 30);
    expect(windows).toEqual([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:30',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Tuesday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:30',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Wednesday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:30',
        availability: 'Maybe',
      },
    ]);
  });

  it('formats drag selection readout with unified Available / If needed / Off labels', () => {
    const rect = { anchorDay: 0, anchorSlot: 18, currentDay: 2, currentSlot: 20 };
    expect(formatDragSelectionReadout(rect, 30, 'Available')).toBe(
      'Mon–Wed · 09:00–10:30 (Available)',
    );
    expect(formatDragSelectionReadout(rect, 30, 'Maybe')).toBe('Mon–Wed · 09:00–10:30 (If needed)');
    expect(
      formatDragSelectionReadout(
        { anchorDay: 4, anchorSlot: 20, currentDay: 4, currentSlot: 20 },
        30,
        'Unavailable',
      ),
    ).toBe('Fri · 10:00–10:30 (Off)');
  });
});
