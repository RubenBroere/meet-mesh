import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeAndValidateWindows,
  WorkingWindowsEditor,
} from '../components/WorkingWindowsEditor';
import type { DailyWorkingWindow } from '../types';

describe('WorkingWindowsEditor', () => {
  it('paints a 2D rectangle across days and hours with Available and If needed brushes and toggles matching cells off', () => {
    const onChange = vi.fn();
    render(<WorkingWindowsEditor windows={[]} onChange={onChange} />);

    // Default brush is Available in 30m mode: drag Monday 09:00 (slot 18) to Tuesday 10:00 (slot 19)
    const mon0900 = screen.getByRole('button', { name: /Monday 09:00–09:30, Off/i });
    const tue0930 = screen.getByRole('button', { name: /Tuesday 09:30–10:00, Off/i });

    fireEvent.pointerDown(mon0900, { button: 0, pointerType: 'mouse' });
    fireEvent.pointerEnter(tue0930);
    fireEvent.pointerUp(window);

    expect(onChange).toHaveBeenCalledTimes(1);
    const paintedAvailable = onChange.mock.calls[0]![0] as DailyWorkingWindow[];
    expect(paintedAvailable).toEqual([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:00',
        availability: 'Available',
      },
      {
        dayOfWeek: 'Tuesday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:00',
        availability: 'Available',
      },
    ]);

    // Switch to If needed brush and paint Wednesday 10:00-10:30
    const onMaybeChange = vi.fn();
    render(<WorkingWindowsEditor windows={paintedAvailable} onChange={onMaybeChange} />);

    fireEvent.click(screen.getAllByRole('button', { name: /^If needed$/i })[1]!);
    const wed1000 = screen.getAllByRole('button', { name: /Wednesday 10:00–10:30, Off/i })[1]!;
    fireEvent.pointerDown(wed1000, { button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(window);

    expect(onMaybeChange).toHaveBeenCalledTimes(1);
    const withMaybe = onMaybeChange.mock.calls[0]![0] as DailyWorkingWindow[];
    expect(withMaybe).toContainEqual({
      dayOfWeek: 'Wednesday',
      enabled: true,
      startTime: '10:00',
      endTime: '10:30',
      availability: 'Maybe',
    });
  });

  it('toggles an already-Available cell to Off when clicked with the Available brush and supports 15m granularity', () => {
    const onChange = vi.fn();
    const initial: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '10:00',
        availability: 'Available',
      },
    ];

    render(<WorkingWindowsEditor windows={initial} onChange={onChange} />);

    // Click Monday 09:00-09:30 (already Available) -> toggles to Off, leaving 09:30-10:00
    const mon0900 = screen.getByRole('button', { name: /Monday 09:00–09:30, Available/i });
    fireEvent.pointerDown(mon0900, { button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(window);

    expect(onChange).toHaveBeenLastCalledWith([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:30',
        endTime: '10:00',
        availability: 'Available',
      },
    ]);

    // Switch to 15m precision and verify 15-minute slot button exists
    fireEvent.click(screen.getByRole('button', { name: '15m' }));
    expect(
      screen.getByRole('button', { name: /Monday 09:15–09:30, Available/i }),
    ).toBeInTheDocument();
  });

  it('expands exact time ranges list fallback and adds a valid next range without overflowing past 24:00', () => {
    const onChange = vi.fn();
    const initial: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Friday',
        enabled: true,
        startTime: '19:00',
        endTime: '23:00',
        availability: 'Available',
      },
    ];

    render(<WorkingWindowsEditor windows={initial} onChange={onChange} />);

    // Open collapsible exact-time list
    fireEvent.click(screen.getByRole('button', { name: /exact time ranges/i }));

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
    expect(added.availability).toBe('Available');
  });

  it('clears all windows when Clear all is clicked', () => {
    const onChange = vi.fn();
    render(
      <WorkingWindowsEditor
        windows={[
          {
            dayOfWeek: 'Monday',
            enabled: true,
            startTime: '09:00',
            endTime: '17:00',
            availability: 'Available',
          },
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('normalizes disabled days, allows empty schedules, and rejects equal start/end times on enabled ranges', () => {
    expect(normalizeAndValidateWindows([])).toEqual({
      valid: true,
      error: null,
      normalized: [],
    });

    const valid = normalizeAndValidateWindows([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '17:00',
        availability: 'Available',
      },
      {
        dayOfWeek: 'Friday',
        enabled: true,
        startTime: '19:00',
        endTime: '02:00',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Saturday',
        enabled: false,
        startTime: '',
        endTime: '',
        availability: 'Available',
      },
    ]);
    expect(valid.valid).toBe(true);
    expect(valid.error).toBeNull();
    expect(valid.normalized[2]).toEqual({
      dayOfWeek: 'Saturday',
      enabled: false,
      startTime: '09:00',
      endTime: '17:00',
      availability: 'Available',
    });

    const invalid = normalizeAndValidateWindows([
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '10:00',
        endTime: '10:00',
        availability: 'Available',
      },
    ]);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toMatch(/cannot match/i);
  });

  it('renders contiguous phase-locked hatch layers and dashed left bars instead of per-cell hatches or border-l-dashed', () => {
    const initial: DailyWorkingWindow[] = [
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '09:00',
        endTime: '11:00',
        availability: 'Maybe',
      },
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '11:00',
        endTime: '17:00',
        availability: 'Available',
      },
    ];

    render(<WorkingWindowsEditor windows={initial} onChange={vi.fn()} />);

    const grid = screen.getByTestId('working-hours-grid');
    expect(grid.innerHTML).not.toContain('border-l-dashed');

    const blocks = screen.getAllByTestId('working-hours-block');
    expect(blocks).toHaveLength(2);

    const maybeBlock = blocks.find((b) => b.getAttribute('data-block-state') === 'Maybe');
    expect(maybeBlock).toBeDefined();
    expect(maybeBlock).toHaveStyle({ top: '432px', height: '96px' });

    const maybeHatch = maybeBlock!.querySelector('.maybe-hours-hatch');
    expect(maybeHatch).not.toBeNull();
    expect(maybeHatch).toHaveStyle({ top: '-432px', height: '1152px' });

    const bars = screen.getAllByTestId('working-hours-block-bar');
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveClass('maybe-left-bar');
    expect(bars[1]).toHaveClass('bg-available-bar');

    // Individual slot buttons remain interactive without per-cell hatch backgrounds
    const mon0930 = screen.getByRole('button', { name: /Monday 09:30–10:00, If needed/i });
    const mon0830 = screen.getByRole('button', { name: /Monday 08:30–09:00, Off/i });
    expect(mon0930).not.toHaveClass('maybe-hours-hatch');
    expect(mon0830).not.toHaveClass('off-hours-hatch');
  });
});
