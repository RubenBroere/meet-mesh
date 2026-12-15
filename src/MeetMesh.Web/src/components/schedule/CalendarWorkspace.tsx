import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  EyeOff,
  Filter,
  Layers,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { useGetCalendarSchedule } from '../../generated/endpoints/calendars/calendars';
import type {
  CalendarConnectionSummary,
  PollGroupDto,
  UserSettingsDto,
} from '../../types';
import { AddPollForm } from '../polls/AddPollForm';
import { MonthCalendarGrid } from './MonthCalendarGrid';
import { ScheduleItemModal, type SelectedScheduleItem } from './ScheduleItemModal';
import {
  addDaysToDateKey,
  addMonthsToDateKey,
  buildMonthDays,
  buildWeekDays,
  computeQueryWindowIso,
  formatRangeHeading,
  getGroupDotColor,
  getTodayDateKey,
  resolveSafeTimeZone,
} from './scheduleUtils';
import { WeekTimeGrid } from './WeekTimeGrid';

export type GroupLens = 'all' | 'global' | string; // 'all' | 'global' | pollGroupId

interface Props {
  pollGroups: PollGroupDto[];
  calendars: CalendarConnectionSummary | null;
  settings: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  retryingIds: Set<string>;
  lens: GroupLens;
  anchorDateKey: string;
  highlightedPollId: string | null;
  onChangeLens: (next: GroupLens) => void;
  onChangeAnchorDateKey: (next: string) => void;
  onClearHighlightedPoll: () => void;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
  onOpenSources: () => void;
}

export function CalendarWorkspace({
  pollGroups,
  calendars,
  settings,
  defaultName,
  defaultEmail,
  retryingIds,
  lens,
  anchorDateKey,
  highlightedPollId,
  onChangeLens,
  onChangeAnchorDateKey,
  onClearHighlightedPoll,
  onRetryPoll,
  onEditPoll,
  onOpenSources,
}: Props) {
  const [view, setView] = useState<'week' | 'month'>('week');
  const [showIgnoredEvents, setShowIgnoredEvents] = useState(false);
  const [showUnavailablePollSlots, setShowUnavailablePollSlots] = useState(false);
  const [hiddenPollIds, setHiddenPollIds] = useState<Set<string>>(new Set());
  const [pollsMenuOpen, setPollsMenuOpen] = useState(false);
  const [addPollOpen, setAddPollOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<SelectedScheduleItem | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [forceRefresh, setForceRefresh] = useState(false);

  const timeZone = resolveSafeTimeZone(settings?.timeZoneId);
  const todayKey = useMemo(() => getTodayDateKey(timeZone), [timeZone]);

  const effectiveLens: GroupLens =
    lens !== 'all' && lens !== 'global' && !pollGroups.some((g) => g.id === lens) ? 'all' : lens;

  const days = useMemo(
    () =>
      view === 'week'
        ? buildWeekDays(anchorDateKey, todayKey)
        : buildMonthDays(anchorDateKey, todayKey),
    [view, anchorDateKey, todayKey],
  );

  const queryWindow = useMemo(() => computeQueryWindowIso(days), [days]);

  const scheduleParams = useMemo(
    () => ({
      start: queryWindow.start,
      end: queryWindow.end,
      pollGroupId:
        effectiveLens !== 'all' && effectiveLens !== 'global' ? effectiveLens : undefined,
      ungroupedOnly: effectiveLens === 'global' ? true : undefined,
      refresh: forceRefresh ? true : undefined,
    }),
    [queryWindow.start, queryWindow.end, effectiveLens, forceRefresh],
  );

  const scheduleQuery = useGetCalendarSchedule(scheduleParams, {
    query: {
      staleTime: 15_000,
    },
  });

  const schedule = scheduleQuery.data ?? null;
  const effectiveTimeZone = resolveSafeTimeZone(schedule?.timeZoneId ?? settings?.timeZoneId);
  const effectiveWindows = schedule?.effectiveWeeklyWindows ?? settings?.weeklyWindows ?? [];
  const allPollsInLens = useMemo(() => schedule?.polls ?? [], [schedule?.polls]);
  const visiblePolls = useMemo(
    () => allPollsInLens.filter((p) => !hiddenPollIds.has(p.pollId)),
    [allPollsInLens, hiddenPollIds],
  );

  const pollsMissingSlots = useMemo(
    () => allPollsInLens.filter((p) => !p.hasSlotData && p.isEnabled),
    [allPollsInLens],
  );

  const ignoredEventsCount = useMemo(
    () => (schedule?.events ?? []).filter((e) => !e.countsAsBusy).length,
    [schedule?.events],
  );

  const connectedSourceCount = useMemo(() => {
    if (!calendars) return 0;
    const googleCount = calendars.isConnected
      ? calendars.calendars.filter((c) => c.isEnabled).length
      : 0;
    const subCount = calendars.subscriptions.filter((s) => s.isEnabled).length;
    return googleCount + subCount;
  }, [calendars]);

  const rangeHeading = formatRangeHeading(view, days, anchorDateKey);

  const handleStep = (direction: -1 | 1) => {
    setForceRefresh(false);
    if (view === 'week') {
      onChangeAnchorDateKey(addDaysToDateKey(anchorDateKey, direction * 7));
    } else {
      onChangeAnchorDateKey(addMonthsToDateKey(anchorDateKey, direction));
    }
  };

  const handleToday = () => {
    setForceRefresh(false);
    onChangeAnchorDateKey(todayKey);
  };

  const handleManualRefresh = () => {
    setDismissedWarnings(false);
    if (forceRefresh) {
      void scheduleQuery.refetch();
    } else {
      setForceRefresh(true);
    }
  };

  const togglePollVisibility = (pollId: string) => {
    setHiddenPollIds((prev) => {
      const next = new Set(prev);
      if (next.has(pollId)) next.delete(pollId);
      else next.add(pollId);
      return next;
    });
  };

  const handleSyncMissingPolls = () => {
    for (const poll of pollsMissingSlots) {
      onRetryPoll(poll.pollId);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950/70 p-0.5">
            <button
              type="button"
              onClick={() => handleStep(-1)}
              aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
              className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleToday}
              className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleStep(1)}
              aria-label={view === 'week' ? 'Next week' : 'Next month'}
              className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <h2 className="ml-1 text-sm font-semibold text-white sm:text-base">{rangeHeading}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Calendar view"
            className="inline-flex rounded-lg border border-slate-700 bg-slate-950/70 p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={view === 'week'}
              onClick={() => setView('week')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                view === 'week'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Week
            </button>
            <button
              type="button"
              aria-pressed={view === 'month'}
              onClick={() => setView('month')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                view === 'month'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Month
            </button>
          </div>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={scheduleQuery.isFetching}
            aria-label="Refresh schedule"
            title="Refresh events"
            className="rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${scheduleQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onOpenSources}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Database className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Sources
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
              {connectedSourceCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setAddPollOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Poll
          </button>
        </div>
      </div>

      {/* Group Lens & Overlay Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label="Group lens"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="mr-0.5 inline-flex items-center gap-1 text-xs font-medium text-slate-500">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            View:
          </span>

          <button
            type="button"
            aria-pressed={effectiveLens === 'all'}
            onClick={() => {
              onClearHighlightedPoll();
              onChangeLens('all');
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              effectiveLens === 'all'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
            }`}
          >
            All
          </button>

          {pollGroups.length > 0 && (
            <button
              type="button"
              aria-pressed={effectiveLens === 'global'}
              onClick={() => {
                onClearHighlightedPoll();
                onChangeLens('global');
              }}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                effectiveLens === 'global'
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              Ungrouped
            </button>
          )}

          {pollGroups.map((group) => {
            const active = effectiveLens === group.id;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onClearHighlightedPoll();
                  onChangeLens(group.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${active ? 'bg-white' : getGroupDotColor(group.id)}`}
                  aria-hidden="true"
                />
                {group.name}
              </button>
            );
          })}
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={showIgnoredEvents}
            onClick={() => setShowIgnoredEvents((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              showIgnoredEvents
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            {showIgnoredEvents ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Show ignored
            {ignoredEventsCount > 0 && (
              <span className="rounded bg-slate-800 px-1 text-[10px] text-slate-300">
                {ignoredEventsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-expanded={pollsMenuOpen}
            onClick={() => setPollsMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              pollsMenuOpen || hiddenPollIds.size > 0 || showUnavailablePollSlots
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            Polls ({visiblePolls.length}/{allPollsInLens.length})
          </button>

          {pollsMenuOpen && (
            <div className="absolute top-full right-0 z-40 mt-1.5 w-72 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-2xl">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Poll overlays</span>
                <button
                  type="button"
                  onClick={() => setPollsMenuOpen(false)}
                  aria-label="Close poll filter"
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <label className="mb-2.5 flex cursor-pointer items-center gap-2 border-b border-slate-800 pb-2.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={showUnavailablePollSlots}
                  onChange={(e) => setShowUnavailablePollSlots(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                />
                Show unavailable poll slots
              </label>

              {allPollsInLens.length === 0 ? (
                <p className="py-2 text-xs text-slate-500">No active polls in this view.</p>
              ) : (
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {allPollsInLens.map((poll) => {
                    const checked = !hiddenPollIds.has(poll.pollId);
                    return (
                      <label
                        key={poll.pollId}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-slate-800/70"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-slate-200">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePollVisibility(poll.pollId)}
                            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                          />
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{poll.title}</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-500">
                          {poll.slots.length}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Non-fatal Feed Warnings */}
      {!dismissedWarnings && schedule && schedule.warnings.length > 0 && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-950/25 px-3.5 py-2 text-xs text-amber-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{schedule.warnings.join(' · ')}</span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedWarnings(true)}
            aria-label="Dismiss warning"
            className="rounded p-0.5 text-amber-300 hover:bg-amber-900/40"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Legacy Polls Missing Cached Slots Hint */}
      {pollsMissingSlots.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3.5 py-2 text-xs text-slate-300">
          <span>
            {pollsMissingSlots.length} poll{pollsMissingSlots.length === 1 ? '' : 's'} not synced to the calendar yet.
          </span>
          <button
            type="button"
            onClick={handleSyncMissingPolls}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 font-medium text-indigo-300 hover:bg-indigo-500/25"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Sync now
          </button>
        </div>
      )}

      {/* Schedule Grid */}
      {scheduleQuery.isError && !schedule ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 py-14 text-center"
        >
          <p className="text-sm text-rose-200">
            {scheduleQuery.error instanceof Error
              ? scheduleQuery.error.message
              : 'Could not load calendar schedule.'}
          </p>
          <button
            type="button"
            onClick={() => void scheduleQuery.refetch()}
            className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            Retry
          </button>
        </div>
      ) : scheduleQuery.isPending && !schedule ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/40 py-20 text-sm text-slate-400"
        >
          <CalendarIcon className="h-4 w-4 animate-pulse text-indigo-400" aria-hidden="true" />
          Loading schedule…
        </div>
      ) : view === 'week' ? (
        <WeekTimeGrid
          days={days}
          timeZone={effectiveTimeZone}
          workingWindows={effectiveWindows}
          events={schedule?.events ?? []}
          polls={visiblePolls}
          showIgnoredEvents={showIgnoredEvents}
          showUnavailablePollSlots={showUnavailablePollSlots}
          highlightedPollId={highlightedPollId}
          onSelectItem={setSelectedItem}
        />
      ) : (
        <MonthCalendarGrid
          days={days}
          timeZone={effectiveTimeZone}
          workingWindows={effectiveWindows}
          events={schedule?.events ?? []}
          polls={visiblePolls}
          showIgnoredEvents={showIgnoredEvents}
          showUnavailablePollSlots={showUnavailablePollSlots}
          highlightedPollId={highlightedPollId}
          onSelectItem={setSelectedItem}
          onFocusDayWeek={(dateKey) => {
            onChangeAnchorDateKey(dateKey);
            setView('week');
          }}
        />
      )}

      {/* Minimal Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs border-l-2 border-l-sky-400 bg-slate-800" aria-hidden="true" />
          Calendar event
        </span>
        {showIgnoredEvents && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-dashed border-slate-600 bg-slate-900" aria-hidden="true" />
            Ignored
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs border border-emerald-400/60 bg-emerald-500/20" aria-hidden="true" />
          Poll available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs border border-dashed border-amber-400/60 bg-amber-500/20" aria-hidden="true" />
          Poll if needed
        </span>
        {showUnavailablePollSlots && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs border border-dotted border-rose-400/50 bg-rose-950/40" aria-hidden="true" />
            Poll unavailable
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-slate-800/60 ring-1 ring-slate-700" aria-hidden="true" />
          Working hours
        </span>
      </div>

      {/* Item Detail Modal */}
      <ScheduleItemModal
        item={selectedItem}
        timeZone={effectiveTimeZone}
        activeGroupName={schedule?.activePollGroupName ?? null}
        retryingIds={retryingIds}
        onClose={() => setSelectedItem(null)}
        onRetryPoll={onRetryPoll}
        onEditPoll={onEditPoll}
      />

      {/* Quick Add Poll Modal */}
      {addPollOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddPollOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add Poll"
            className="w-full max-w-xl rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Add Poll</h3>
              <button
                type="button"
                onClick={() => setAddPollOpen(false)}
                aria-label="Close add poll dialog"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <AddPollForm
              compact
              pollGroups={pollGroups}
              defaultName={defaultName}
              defaultEmail={defaultEmail}
              initialGroupId={
                effectiveLens !== 'all' && effectiveLens !== 'global' ? effectiveLens : ''
              }
              onAdded={() => setAddPollOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
