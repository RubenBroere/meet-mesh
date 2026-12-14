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

function isOvernight(startTime: string, endTime: string): boolean {
  if (!startTime || !endTime) return false;
  if (endTime === '24:00') return true;
  return endTime < startTime;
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
    const defaultStart = last?.endTime && last.endTime < '21:00' ? last.endTime : '18:00';
    const defaultEnd = defaultStart === '18:00' ? '22:00' : '23:00';
    const nextEntry: DailyWorkingWindow = {
      dayOfWeek: day,
      enabled: true,
      startTime: defaultStart === defaultEnd ? '18:00' : defaultStart,
      endTime: defaultStart === defaultEnd ? '22:00' : defaultEnd,
    };

    // Ensure day is enabled when adding a range
    const updated = windows.map((w) => (w.dayOfWeek === day ? { ...w, enabled: true } : w));
    onChange([...updated, nextEntry]);
  };

  const removeRange = (index: number, day: DayOfWeekName) => {
    const existing = getDayEntries(day);
    if (existing.length <= 1) {
      // Keep one disabled row so the day remains representable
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
                  dayEntries.map(({ entry, index }) => {
                    const overnight = entry.enabled && isOvernight(entry.startTime, entry.endTime);
                    const sameTime = entry.enabled && entry.startTime === entry.endTime;

                    return (
                      <div key={`${day}-${index}`} className="flex flex-wrap items-center gap-2">
                        <input
                          type="time"
                          value={entry.startTime}
                          disabled={!isDayEnabled}
                          onChange={(e) => updateRange(index, { startTime: e.target.value })}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white disabled:opacity-40"
                        />
                        <span className="text-xs text-slate-500">to</span>
                        <input
                          type="time"
                          value={entry.endTime === '24:00' ? '00:00' : entry.endTime}
                          disabled={!isDayEnabled}
                          onChange={(e) => updateRange(index, { endTime: e.target.value })}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white disabled:opacity-40"
                        />

                        {overnight && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30"
                            title="Window crosses midnight into the next day"
                          >
                            <Moon className="h-3 w-3" />
                            +1 day
                          </span>
                        )}

                        {sameTime && (
                          <span className="text-xs text-rose-400">Start &amp; end cannot match</span>
                        )}

                        {dayEntries.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeRange(index, day)}
                            className="rounded-lg p-1 text-slate-500 hover:bg-rose-950/40 hover:text-rose-300"
                            title="Remove time range"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
                    <Plus className="h-3.5 w-3.5" />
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
