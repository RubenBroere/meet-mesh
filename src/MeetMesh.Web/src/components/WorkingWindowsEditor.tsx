import { Moon, Plus, Trash2 } from 'lucide-react';
import type { DailyWorkingWindow, DayOfWeekName } from '../types';

export const DAYS_OF_WEEK: DayOfWeekName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

interface Props {
  windows: DailyWorkingWindow[];
  onChange: (next: DailyWorkingWindow[]) => void;
  showPresets?: boolean;
  copyFromWindows?: DailyWorkingWindow[];
}

export function createPresetWindows(
  preset: 'workdays' | 'afternoons' | 'evenings' | 'late-night',
): DailyWorkingWindow[] {
  return DAYS_OF_WEEK.map((day) => {
    const isWeekday = day !== 'Saturday' && day !== 'Sunday';
    const isWeekend = !isWeekday;
    switch (preset) {
      case 'workdays':
        return { dayOfWeek: day, enabled: isWeekday, startTime: '09:00', endTime: '17:00' };
      case 'afternoons':
        return { dayOfWeek: day, enabled: true, startTime: '13:00', endTime: '17:00' };
      case 'evenings':
        return { dayOfWeek: day, enabled: true, startTime: '18:00', endTime: '00:00' };
      case 'late-night':
        return {
          dayOfWeek: day,
          enabled: day === 'Friday' || isWeekend,
          startTime: '19:00',
          endTime: '02:00',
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
 */
export function normalizeAndValidateWindows(
  windows: DailyWorkingWindow[],
): { valid: boolean; error: string | null; normalized: DailyWorkingWindow[] } {
  if (windows.length === 0) {
    return {
      valid: false,
      error: 'At least one weekly working-hours entry is required.',
      normalized: windows,
    };
  }

  const normalized: DailyWorkingWindow[] = [];
  for (const w of windows) {
    if (!w.enabled && !isValidWindowRow(w)) {
      normalized.push({ ...w, startTime: '09:00', endTime: '17:00' });
      continue;
    }

    if (!isValidWindowRow(w)) {
      return {
        valid: false,
        error: `Invalid working-hours range for ${w.dayOfWeek} (${w.startTime || 'empty'} – ${w.endTime || 'empty'}). Start and end times are required and cannot match.`,
        normalized: windows,
      };
    }

    normalized.push(w);
  }

  return { valid: true, error: null, normalized };
}

export function computeNextRange(last: DailyWorkingWindow | undefined): { startTime: string; endTime: string } {
  if (!last || !last.endTime || isOvernightWindow(last.startTime, last.endTime)) {
    return { startTime: '09:00', endTime: '12:00' };
  }

  if (last.endTime < '21:00') {
    const startTime = last.endTime;
    const endTime = startTime === '18:00' ? '22:00' : '23:00';
    return startTime === endTime ? { startTime: '18:00', endTime: '22:00' } : { startTime, endTime };
  }

  return { startTime: '18:00', endTime: '22:00' };
}

export function WorkingWindowsEditor({ windows, onChange, showPresets = true, copyFromWindows }: Props) {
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
      onChange([...windows, { dayOfWeek: day, enabled, startTime: '09:00', endTime: '17:00' }]);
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
    };

    const updated = windows.map((w) => (w.dayOfWeek === day ? { ...w, enabled: true } : w));
    onChange([...updated, nextEntry]);
  };

  const removeRange = (index: number, day: DayOfWeekName) => {
    const existing = getDayEntries(day);
    if (existing.length <= 1) {
      onChange(windows.map((w, i) => (i === index ? { ...w, enabled: false } : w)));
      return;
    }

    onChange(windows.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-3">
      {showPresets && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Presets:</span>
          <button
            type="button"
            onClick={() => onChange(createPresetWindows('workdays'))}
            className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            Workdays 09–17
          </button>
          <button
            type="button"
            onClick={() => onChange(createPresetWindows('afternoons'))}
            className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            Afternoons 13–17
          </button>
          <button
            type="button"
            onClick={() => onChange(createPresetWindows('evenings'))}
            className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            Evenings 18–00
          </button>
          <button
            type="button"
            onClick={() => onChange(createPresetWindows('late-night'))}
            className="rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            Fri–Sun Parties 19–02
          </button>
          {copyFromWindows && copyFromWindows.length > 0 && (
            <button
              type="button"
              onClick={() => onChange(copyFromWindows.map((w) => ({ ...w })))}
              className="rounded-md border border-indigo-500/30 bg-indigo-950/40 px-2.5 py-1 text-indigo-300 hover:bg-indigo-900/50"
            >
              Copy global hours
            </button>
          )}
        </div>
      )}

      <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50">
        {DAYS_OF_WEEK.map((day) => {
          const dayEntries = getDayEntries(day);
          const isDayEnabled = dayEntries.some((d) => d.entry.enabled);

          return (
            <div
              key={day}
              className="flex flex-col gap-2.5 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between"
            >
              <label className="mt-1 flex w-36 shrink-0 cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-200">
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
                  <span className="mt-1 text-xs text-slate-500">Disabled</span>
                ) : (
                  dayEntries.map(({ entry, index }, slotIdx) => {
                    const displayEnd = entry.endTime === '24:00' ? '00:00' : entry.endTime;
                    const overnight = entry.enabled && isOvernightWindow(entry.startTime, entry.endTime);
                    const invalidRow = entry.enabled && !isValidWindowRow(entry);

                    return (
                      <div key={`${day}-${slotIdx}-${index}`} className="flex flex-wrap items-center gap-2">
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
                          onChange={(e) => {
                            const nextEnd = e.target.value;
                            // Preserve 24:00 semantics if start is 00:00 and end is 00:00? No: backend treats 00:00==00:00 as invalid;
                            // keep raw value so validation warns explicitly.
                            updateRange(index, { endTime: nextEnd });
                          }}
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

                        {dayEntries.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeRange(index, day)}
                            className="rounded-lg p-1 text-slate-500 hover:bg-rose-950/40 hover:text-rose-300"
                            aria-label={`Remove time range ${slotIdx + 1} for ${day}`}
                            title="Remove time range"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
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

      <p className="text-xs text-slate-500">
        Tip: Set an end time earlier than start time (e.g. <code className="text-slate-400">18:00</code> to{' '}
        <code className="text-slate-400">00:00</code> or <code className="text-slate-400">02:00</code>) for evening / overnight windows crossing midnight.
      </p>
    </div>
  );
}
