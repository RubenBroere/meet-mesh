import { useId } from 'react';
import type { CalendarFilterConfig } from '../types';

const MAX_REGEX_LENGTH = 500;

interface Props {
  value: CalendarFilterConfig;
  onChange: (next: CalendarFilterConfig) => void;
  compact?: boolean;
}

export function hasActiveCalendarFilter(config: CalendarFilterConfig): boolean {
  return (
    Boolean(config.includeEventRegex?.trim()) ||
    Boolean(config.excludeEventRegex?.trim()) ||
    config.ignoreAllDayEvents
  );
}

export function summarizeCalendarFilter(config: CalendarFilterConfig): string[] {
  const badges: string[] = [];
  if (config.includeEventRegex?.trim()) {
    badges.push(`Include: /${config.includeEventRegex.trim()}/`);
  }
  if (config.excludeEventRegex?.trim()) {
    badges.push(`Exclude: /${config.excludeEventRegex.trim()}/`);
  }
  if (config.ignoreAllDayEvents) {
    badges.push('Ignore all-day');
  }
  if (badges.length > 0 && config.eventFilterFields === 'SummaryDescriptionLocation') {
    badges.push('Title + desc + loc');
  }
  return badges;
}

export function CalendarFilterEditor({ value, onChange, compact = false }: Props) {
  const includeId = useId();
  const excludeId = useId();

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={includeId} className="mb-1 block text-xs font-medium text-slate-300">
            Include regex <span className="font-normal text-slate-500">(optional — only matching events block time)</span>
          </label>
          <input
            id={includeId}
            type="text"
            maxLength={MAX_REGEX_LENGTH}
            value={value.includeEventRegex ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                includeEventRegex: e.target.value,
              })
            }
            placeholder="e.g. Ruben|On-call|Dinner"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor={excludeId} className="mb-1 block text-xs font-medium text-slate-300">
            Exclude regex <span className="font-normal text-slate-500">(optional — matching events are ignored)</span>
          </label>
          <input
            id={excludeId}
            type="text"
            maxLength={MAX_REGEX_LENGTH}
            value={value.excludeEventRegex ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                excludeEventRegex: e.target.value,
              })
            }
            placeholder="e.g. ^(Tentative|Optional|WFH|Lunch)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={value.eventFilterFields === 'SummaryDescriptionLocation'}
            onChange={(e) =>
              onChange({
                ...value,
                eventFilterFields: e.target.checked ? 'SummaryDescriptionLocation' : 'SummaryOnly',
              })
            }
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
          />
          Also match description &amp; location <span className="text-slate-500">(default: title only)</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={value.ignoreAllDayEvents}
            onChange={(e) =>
              onChange({
                ...value,
                ignoreAllDayEvents: e.target.checked,
              })
            }
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
          />
          Ignore all-day events
        </label>
      </div>
    </div>
  );
}
