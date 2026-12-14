import { Calendar, Filter } from 'lucide-react';
import type { PollGroupCalendarRule } from '../../types';
import { CalendarFilterEditor, summarizeCalendarFilter } from '../CalendarFilterEditor';
import { type GroupFormState, ruleMapKey, type UnifiedCalendarItem } from './types';

interface Props {
  form: GroupFormState;
  calendarItems: UnifiedCalendarItem[];
  calendarsLoaded: boolean;
  onChangeMode: (useCustomSelection: boolean) => void;
  onUpdateRule: (item: UnifiedCalendarItem, patch: Partial<PollGroupCalendarRule>) => void;
}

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
    <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Calendar className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          Calendar Selection &amp; Event Filters
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            aria-pressed={!form.useCustomCalendarSelection}
            onClick={() => onChangeMode(false)}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              !form.useCustomCalendarSelection
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Use globally enabled calendars
          </button>
          <button
            type="button"
            aria-pressed={form.useCustomCalendarSelection}
            onClick={() => onChangeMode(true)}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              form.useCustomCalendarSelection
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Select specific calendars
          </button>
        </div>
      </div>

      {!calendarsLoaded ? (
        <p role="status" className="text-xs text-amber-300">
          Loading connected calendars… Saving is disabled until calendar sources finish loading so stored rules are preserved.
        </p>
      ) : calendarItems.length === 0 ? (
        <p className="text-xs text-slate-500">
          No Google Calendars or subscribed .ics feeds connected yet. Connect a calendar in the Calendars tab to configure per-calendar selection or regex rules.
        </p>
      ) : (
        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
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
              <div key={key} className="space-y-3 p-3.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    {form.useCustomCalendarSelection ? (
                      <input
                        type="checkbox"
                        aria-label={`Include calendar ${item.label}`}
                        checked={rule.isIncluded}
                        onChange={(e) => onUpdateRule(item, { isIncluded: e.target.checked })}
                        className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                    ) : (
                      <span
                        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                          item.globallyEnabled ? 'bg-emerald-400' : 'bg-slate-600'
                        }`}
                        title={item.globallyEnabled ? 'Enabled globally' : 'Disabled globally'}
                        aria-hidden="true"
                      />
                    )}

                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-100">
                        {item.label}
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-normal text-slate-400">
                          {item.sublabel}
                        </span>
                        {!item.globallyEnabled && (
                          <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-normal text-amber-300">
                            globally off
                          </span>
                        )}
                      </div>

                      {activeInGroup && rule.inheritGlobalFilter && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                          <span>Filter:</span>
                          {globalBadges.length === 0 ? (
                            <span className="text-slate-500">All busy events (global)</span>
                          ) : (
                            globalBadges.map((b) => (
                              <span
                                key={b}
                                className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-indigo-300"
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
                    <div className="flex shrink-0 items-center gap-2 text-xs">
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
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                          !rule.inheritGlobalFilter
                            ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                        {rule.inheritGlobalFilter ? 'Override filter' : 'Using custom filter'}
                      </button>
                    </div>
                  )}
                </div>

                {activeInGroup && !rule.inheritGlobalFilter && (
                  <div className="rounded-lg border border-indigo-500/20 bg-slate-900/80 p-3">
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
        <p className="text-xs text-slate-400">
          Note: {unmatchedCount} saved rule(s) belong to currently disconnected calendar(s) and will be preserved automatically.
        </p>
      )}
    </div>
  );
}
