import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeAndValidateWindows,
  WorkingWindowsEditor,
} from '../components/WorkingWindowsEditor';
import type { DailyWorkingWindow } from '../types';

describe('WorkingWindowsEditor', () => {
  it('adds a valid next range without overflowing past 24:00 when last range ends late', () => {
    const onChange = vi.fn();
    const initial: DailyWorkingWindow[] = [
      { dayOfWeek: 'Friday', enabled: true, startTime: '19:00', endTime: '23:00' },
    ];

    render(<WorkingWindowsEditor windows={initial} onChange={onChange} />);

    // Click the "Add time range" button for Friday (the only enabled day)
    const addButton = screen.getByRole('button', { name: /add time range/i });
    fireEvent.click(addButton);

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0]![0] as DailyWorkingWindow[];
    const fridayRanges = updated.filter((w) => w.dayOfWeek === 'Friday');
    expect(fridayRanges).toHaveLength(2);
    const added = fridayRanges[1]!;
    expect(added.startTime).toMatch(/^\d{2}:\d{2}$/);
    expect(added.endTime).toMatch(/^\d{2}:\d{2}$/);
    expect(added.startTime).not.toBe(added.endTime);
    const startHour = Number(added.startTime.split(':')[0]);
    const endHour = Number(added.endTime.split(':')[0]);
    expect(startHour).toBeLessThan(24);
    expect(endHour).toBeLessThanOrEqual(24);
  });

  it('normalizes disabled days with invalid times and rejects equal start/end times on enabled ranges', () => {
    const valid = normalizeAndValidateWindows([
      { dayOfWeek: 'Monday', enabled: true, startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: 'Friday', enabled: true, startTime: '19:00', endTime: '02:00' },
      { dayOfWeek: 'Saturday', enabled: false, startTime: '', endTime: '' },
    ]);
    expect(valid.valid).toBe(true);
    expect(valid.error).toBeNull();
    expect(valid.normalized[2]).toEqual({
      dayOfWeek: 'Saturday',
      enabled: false,
      startTime: '09:00',
      endTime: '17:00',
    });

    const invalid = normalizeAndValidateWindows([
      { dayOfWeek: 'Monday', enabled: true, startTime: '10:00', endTime: '10:00' },
    ]);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toMatch(/cannot match/i);
  });
});
