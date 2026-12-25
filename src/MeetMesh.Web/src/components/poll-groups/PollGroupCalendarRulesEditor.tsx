import type { PollGroupCalendarRule } from '../../types';
import { CalendarFilterEditor, summarizeCalendarFilter } from '../CalendarFilterEditor';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusChip } from '../ui/StatusChip';
import { type GroupFormState, ruleMapKey, type UnifiedCalendarItem } from './types';

interface Props {
  form: GroupFormState;
  calendarItems: UnifiedCalendarItem[];
  calendarsLoaded: boolean;
  onChangeMode: (useCustomSelection: boolean) => void;
  onUpdateRule: (item: UnifiedCalendarItem, patch: Partial<PollGroupCalendarRule>) => void;
}

const MODE_OPTIONS = [
  { value: 'global' as const, label: 'Global calendars' },
  { value: 'custom' as const, label: 'Custom selection' },
];

export function PollGroupCalendarRulesEditor({
  form,
  calendarItems,
  calendarsLoaded,
  onChangeMode,
  onUpdateRule,
}: Props) {
  const knownKeys = new Set(calendarItems.map((i) => ruleMapKey(i.sourceKind, i.calendarKey)));
  const unmatchedCount = Object.keys(form.rulesByKey).filter((k) => !knownKeys.has(k)).length;

  return (
    <div className="space-y-3 border-t border-hairline pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-bold text-ink-primary">Calendars &amp; filters</h3>

        <SegmentedControl
          options={MODE_OPTIONS}
          value={form.useCustomCalendarSelection ? 'custom' : 'global'}
          onChange={(mode) => onChangeMode(mode === 'custom')}
          ariaLabel="Calendar selection mode"
          mode="toggle"
        />
      </div>

      {!calendarsLoaded ? (
        <p role="status" className="text-[12px] text-maybe-ink">
          Loading connected calendars…
        </p>
      ) : calendarItems.length === 0 ? (
        <p className="text-[12px] text-ink-muted">
          No calendars connected yet. Configure Google Calendar or .ics feeds under Settings →
          Calendars.
        </p>
      ) : (
        <div className="divide-y divide-hairline overflow-hidden rounded-[var(--radius-control)] border border-hairline bg-canvas">
          {calendarItems.map((item) => {
            const key = ruleMapKey(item.sourceKind, item.calendarKey);
            const rule = form.rulesByKey[key] ?? {
              sourceKind: item.sourceKind,
              calendarKey: item.calendarKey,
              isIncluded: form.useCustomCalendarSelection ? false : item.globallyEnabled,
              inheritGlobalFilter: true,
              includeEventRegex: null,
              excludeEventRegex: null,
              eventFilterFields: 'SummaryOnly',
              ignoreAllDayEvents: false,
            };

            const activeInGroup = form.useCustomCalendarSelection
              ? rule.isIncluded
              : item.globallyEnabled;
            const globalBadges = summarizeCalendarFilter(item.globalFilter);

            return (
              <div key={key} className="space-y-2.5 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {form.useCustomCalendarSelection ? (
                      <input
                        type="checkbox"
                        aria-label={`Include calendar ${item.label}`}
                        checked={rule.isIncluded}
                        onChange={(e) => onUpdateRule(item, { isIncluded: e.target.checked })}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      />
                    ) : (
                      <span
                        className={`mt-1.5 h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)] ${
                          item.globallyEnabled ? 'bg-available-bar' : 'bg-ink-muted'
                        }`}
                        title={item.globallyEnabled ? 'Enabled globally' : 'Disabled globally'}
                        aria-hidden="true"
                      />
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-ink-primary">
                        <span className="truncate">{item.label}</span>
                        <span className="text-[11px] font-normal text-ink-muted">
                          {item.sublabel}
                        </span>
                        {!item.globallyEnabled && (
                          <StatusChip tone="maybe">Globally off</StatusChip>
                        )}
                      </div>

                      {activeInGroup && rule.inheritGlobalFilter && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                          <span>Filter:</span>
                          {globalBadges.length === 0 ? (
                            <span>All busy events (global)</span>
                          ) : (
                            globalBadges.map((b) => (
                              <span
                                key={b}
                                className="rounded-[var(--radius-chip)] border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-accent-text"
                              >
                                {b}
                              </span>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {activeInGroup && (
                    <button
                      type="button"
                      aria-expanded={!rule.inheritGlobalFilter}
                      onClick={() =>
                        onUpdateRule(item, {
                          inheritGlobalFilter: !rule.inheritGlobalFilter,
                          ...(rule.inheritGlobalFilter
                            ? {
                                includeEventRegex: item.globalFilter.includeEventRegex,
                                excludeEventRegex: item.globalFilter.excludeEventRegex,
                                eventFilterFields: item.globalFilter.eventFilterFields,
                                ignoreAllDayEvents: item.globalFilter.ignoreAllDayEvents,
                              }
                            : {}),
                        })
                      }
                      className={`btn btn-sm ${
                        !rule.inheritGlobalFilter ? 'border-accent text-accent-text' : ''
                      }`}
                    >
                      {rule.inheritGlobalFilter ? 'Override filter' : 'Custom filter'}
                    </button>
                  )}
                </div>

                {activeInGroup && !rule.inheritGlobalFilter && (
                  <div className="rounded-[var(--radius-control)] border border-hairline bg-surface p-3">
                    <CalendarFilterEditor
                      compact
                      value={{
                        includeEventRegex: rule.includeEventRegex,
                        excludeEventRegex: rule.excludeEventRegex,
                        eventFilterFields: rule.eventFilterFields,
                        ignoreAllDayEvents: rule.ignoreAllDayEvents,
                      }}
                      onChange={(next) => onUpdateRule(item, next)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {calendarsLoaded && unmatchedCount > 0 && (
        <p className="text-[12px] text-ink-muted">
          Note: {unmatchedCount} saved rule(s) belong to currently disconnected calendar(s) and will
          be preserved automatically.
        </p>
      )}
    </div>
  );
}
