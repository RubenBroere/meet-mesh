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
          <label
            htmlFor={includeId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            Include pattern <span className="font-normal text-ink-muted">(only matches block)</span>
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
            placeholder="e.g. On-call|Dinner"
            className="input-well font-mono text-[12px]"
          />
        </div>

        <div>
          <label
            htmlFor={excludeId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            Exclude pattern <span className="font-normal text-ink-muted">(matches ignored)</span>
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
            placeholder="e.g. ^(Optional|WFH|Lunch)"
            className="input-well font-mono text-[12px]"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
          <input
            type="checkbox"
            checked={value.eventFilterFields === 'SummaryDescriptionLocation'}
            onChange={(e) =>
              onChange({
                ...value,
                eventFilterFields: e.target.checked ? 'SummaryDescriptionLocation' : 'SummaryOnly',
              })
            }
            className="h-3.5 w-3.5"
          />
          Match description &amp; location
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
          <input
            type="checkbox"
            checked={value.ignoreAllDayEvents}
            onChange={(e) =>
              onChange({
                ...value,
                ignoreAllDayEvents: e.target.checked,
              })
            }
            className="h-3.5 w-3.5"
          />
          Ignore all-day events
        </label>
      </div>
    </div>
  );
}

interface BoxProps {
  value: CalendarFilterConfig;
  saving: boolean;
  onChange: (next: CalendarFilterConfig) => void;
  onCancel: () => void;
  onSave: () => void;
}

/** Shared inline filter editor box with Reset / Cancel / Save controls. */
export function CalendarFilterEditorBox({ value, saving, onChange, onCancel, onSave }: BoxProps) {
  return (
    <div className="mt-3 space-y-3 rounded-[var(--radius-control)] border border-hairline bg-surface p-3">
      <CalendarFilterEditor compact value={value} onChange={onChange} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
        <button
          type="button"
          onClick={() =>
            onChange({
              includeEventRegex: null,
              excludeEventRegex: null,
              eventFilterFields: 'SummaryOnly',
              ignoreAllDayEvents: false,
            })
          }
          className="text-[12px] text-ink-muted hover:text-ink-primary"
        >
          Reset filter
        </button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className="btn btn-sm">
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="btn btn-primary btn-sm"
          >
            {saving ? 'Saving…' : 'Save filter'}
          </button>
        </div>
      </div>
    </div>
  );
}
