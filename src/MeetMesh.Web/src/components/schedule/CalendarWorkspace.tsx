import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Database,
  Filter,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  getCalendarSchedule,
  getGetCalendarScheduleQueryKey,
  getGetCalendarScheduleQueryOptions,
  useGetCalendarSchedule,
} from '../../generated/endpoints/calendars/calendars';
import type { GetCalendarScheduleParams } from '../../generated/models';
import type {
  CalendarConnectionSummary,
  PollGroupDto,
  SchedulePollOverlayDto,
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
  type CalendarDayInfo,
  computeQueryWindowIso,
  formatCompactDateRange,
  formatRangeHeading,
  getDateKeyForInstant,
  getGroupDotColor,
  getTodayDateKey,
  resolveSafeTimeZone,
} from './scheduleUtils';
import { WeekTimeGrid } from './WeekTimeGrid';

export type GroupLens = 'all' | 'global' | string; // 'all' | 'global' | pollGroupId

const SCHEDULE_STALE_TIME_MS = 120_000;
const SCHEDULE_GC_TIME_MS = 900_000;

function buildScheduleParams(
  days: CalendarDayInfo[],
  effectiveLens: GroupLens,
): GetCalendarScheduleParams {
  const queryWindow = computeQueryWindowIso(days);
  return {
    start: queryWindow.start,
    end: queryWindow.end,
    pollGroupId:
      effectiveLens !== 'all' && effectiveLens !== 'global' ? effectiveLens : undefined,
    ungroupedOnly: effectiveLens === 'global' ? true : undefined,
  };
}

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
  onHighlightPoll: (pollId: string | null) => void;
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
  onHighlightPoll,
  onRetryPoll,
  onEditPoll,
  onOpenSources,
}: Props) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'week' | 'month'>('week');
  const [showIgnoredEvents, setShowIgnoredEvents] = useState(false);
  const [showUnavailablePollSlots, setShowUnavailablePollSlots] = useState(false);
  const [showEventBuffers, setShowEventBuffers] = useState(true);
  const [hiddenPollIds, setHiddenPollIds] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addPollOpen, setAddPollOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<SelectedScheduleItem | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const manualRefreshAbortRef = useRef<AbortController | null>(null);
  const filtersContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      manualRefreshAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!filtersOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (filtersContainerRef.current && !filtersContainerRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFiltersOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [filtersOpen]);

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

  const scheduleParams = useMemo(
    () => buildScheduleParams(days, effectiveLens),
    [days, effectiveLens],
  );

  const scheduleQuery = useGetCalendarSchedule(scheduleParams, {
    query: {
      staleTime: SCHEDULE_STALE_TIME_MS,
      gcTime: SCHEDULE_GC_TIME_MS,
      placeholderData: keepPreviousData,
    },
  });

  // Proactively prefetch previous and next week/month once the active window loads
  useEffect(() => {
    if (!scheduleQuery.isSuccess || scheduleQuery.isPlaceholderData) return;

    const prevAnchor =
      view === 'week'
        ? addDaysToDateKey(anchorDateKey, -7)
        : addMonthsToDateKey(anchorDateKey, -1);
    const nextAnchor =
      view === 'week'
        ? addDaysToDateKey(anchorDateKey, 7)
        : addMonthsToDateKey(anchorDateKey, 1);

    const buildDays = (anchor: string) =>
      view === 'week' ? buildWeekDays(anchor, todayKey) : buildMonthDays(anchor, todayKey);

    for (const adjacentAnchor of [nextAnchor, prevAnchor]) {
      const adjacentParams = buildScheduleParams(buildDays(adjacentAnchor), effectiveLens);
      void queryClient.prefetchQuery(
        getGetCalendarScheduleQueryOptions(adjacentParams, {
          query: {
            staleTime: SCHEDULE_STALE_TIME_MS,
            gcTime: SCHEDULE_GC_TIME_MS,
          },
        }),
      );
    }
  }, [
    scheduleQuery.isSuccess,
    scheduleQuery.isPlaceholderData,
    view,
    anchorDateKey,
    todayKey,
    effectiveLens,
    queryClient,
  ]);

  const schedule = scheduleQuery.data ?? null;
  const effectiveTimeZone = resolveSafeTimeZone(schedule?.timeZoneId ?? settings?.timeZoneId);
  const effectiveWindows = useMemo(
    () => schedule?.effectiveWeeklyWindows ?? settings?.weeklyWindows ?? [],
    [schedule?.effectiveWeeklyWindows, settings?.weeklyWindows],
  );
  const effectiveBufferBefore =
    schedule?.bufferBeforeMinutes ?? settings?.bufferBeforeMinutes ?? 0;
  const effectiveBufferAfter =
    schedule?.bufferAfterMinutes ?? settings?.bufferAfterMinutes ?? 0;
  const hasMaybeWorkingHours = useMemo(
    () => effectiveWindows.some((w) => w.enabled && w.availability === 'Maybe'),
    [effectiveWindows],
  );
  const hasActiveBuffers = effectiveBufferBefore > 0 || effectiveBufferAfter > 0;
  const allPollsInLens = useMemo(() => schedule?.polls ?? [], [schedule?.polls]);
  const visiblePolls = useMemo(
    () => allPollsInLens.filter((p) => !hiddenPollIds.has(p.pollId)),
    [allPollsInLens, hiddenPollIds],
  );

  const pollsMissingSlots = useMemo(
    () =>
      allPollsInLens.filter(
        (p) =>
          !p.hasSlotData &&
          p.isEnabled &&
          p.syncStatus !== 'Pending' &&
          p.syncStatus !== 'Syncing',
      ),
    [allPollsInLens],
  );

  const ignoredEventsCount = useMemo(
    () => (schedule?.events ?? []).filter((e) => !e.countsAsBusy).length,
    [schedule?.events],
  );

  const activeGroup = useMemo(
    () =>
      effectiveLens !== 'all' && effectiveLens !== 'global'
        ? (pollGroups.find((g) => g.id === effectiveLens) ?? null)
        : null,
    [effectiveLens, pollGroups],
  );

  const hiddenInLensCount = useMemo(
    () => allPollsInLens.filter((p) => hiddenPollIds.has(p.pollId)).length,
    [allPollsInLens, hiddenPollIds],
  );

  const activeFilterCount =
    (effectiveLens !== 'all' ? 1 : 0) +
    (showIgnoredEvents ? 1 : 0) +
    (showUnavailablePollSlots ? 1 : 0) +
    (hiddenInLensCount > 0 ? 1 : 0);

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
    if (view === 'week') {
      onChangeAnchorDateKey(addDaysToDateKey(anchorDateKey, direction * 7));
    } else {
      onChangeAnchorDateKey(addMonthsToDateKey(anchorDateKey, direction));
    }
  };

  const handleToday = () => {
    onChangeAnchorDateKey(todayKey);
  };

  const handleManualRefresh = async () => {
    setDismissedWarnings(false);
    manualRefreshAbortRef.current?.abort();
    const controller = new AbortController();
    manualRefreshAbortRef.current = controller;
    const targetParams = scheduleParams;
    setIsManualRefreshing(true);
    try {
      const fresh = await getCalendarSchedule(
        { ...targetParams, refresh: true },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      await queryClient.invalidateQueries({
        queryKey: getGetCalendarScheduleQueryKey(),
        refetchType: 'none',
      });
      queryClient.setQueryData(getGetCalendarScheduleQueryKey(targetParams), fresh);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        void scheduleQuery.refetch();
      }
    } finally {
      if (manualRefreshAbortRef.current === controller) {
        manualRefreshAbortRef.current = null;
        setIsManualRefreshing(false);
      }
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

  const handleJumpToPoll = (poll: SchedulePollOverlayDto) => {
    const targetDateKey = getDateKeyForInstant(
      poll.earliestSlotStart,
      effectiveTimeZone,
    );
    if (targetDateKey) {
      onChangeAnchorDateKey(targetDateKey);
    }
    setHiddenPollIds((prev) => {
      if (!prev.has(poll.pollId)) return prev;
      const next = new Set(prev);
      next.delete(poll.pollId);
      return next;
    });
    onHighlightPoll(poll.pollId);
    setFiltersOpen(false);
  };

  const handleResetFilters = () => {
    onHighlightPoll(null);
    onChangeLens('all');
    setShowIgnoredEvents(false);
    setShowUnavailablePollSlots(false);
    setShowEventBuffers(true);
    setHiddenPollIds(new Set());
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

          <div ref={filtersContainerRef} className="relative">
            <button
              type="button"
              aria-expanded={filtersOpen}
              aria-haspopup="dialog"
              onClick={() => setFiltersOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                filtersOpen || activeFilterCount > 0
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                  : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              Filters
              {activeFilterCount > 0 && (
                <span className="rounded bg-indigo-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-100">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {filtersOpen && (
              <div
                role="dialog"
                aria-label="Calendar filters"
                className="absolute top-full right-0 z-40 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-700 bg-slate-900 p-3.5 shadow-2xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">Filters</span>
                  <div className="flex items-center gap-2">
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFiltersOpen(false)}
                      aria-label="Close filters"
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {pollGroups.length > 0 && (
                  <div className="mb-3 border-b border-slate-800 pb-3">
                    <div className="mb-2 text-[11px] font-medium tracking-wide text-slate-400 uppercase">
                      Group
                    </div>
                    <div
                      role="group"
                      aria-label="Group lens"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <button
                        type="button"
                        aria-pressed={effectiveLens === 'all'}
                        onClick={() => {
                          onHighlightPoll(null);
                          onChangeLens('all');
                        }}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          effectiveLens === 'all'
                            ? 'bg-indigo-600 text-white'
                            : 'border border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        aria-pressed={effectiveLens === 'global'}
                        onClick={() => {
                          onHighlightPoll(null);
                          onChangeLens('global');
                        }}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          effectiveLens === 'global'
                            ? 'bg-indigo-600 text-white'
                            : 'border border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
                        }`}
                      >
                        Ungrouped
                      </button>
                      {pollGroups.map((group) => {
                        const active = effectiveLens === group.id;
                        return (
                          <button
                            key={group.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              onHighlightPoll(null);
                              onChangeLens(group.id);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? 'bg-indigo-600 text-white'
                                : 'border border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:text-white'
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
                  </div>
                )}

                <div className="mb-3 space-y-2 border-b border-slate-800 pb-3">
                  <div className="text-[11px] font-medium tracking-wide text-slate-400 uppercase">
                    Display
                  </div>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-slate-200">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={showIgnoredEvents}
                        onChange={(e) => setShowIgnoredEvents(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                      Show ignored calendar events
                    </span>
                    {ignoredEventsCount > 0 && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                        {ignoredEventsCount}
                      </span>
                    )}
                  </label>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={showUnavailablePollSlots}
                      onChange={(e) => setShowUnavailablePollSlots(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    Show unavailable poll slots
                  </label>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={showEventBuffers}
                      onChange={(e) => setShowEventBuffers(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    Show event buffers
                  </label>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-medium tracking-wide text-slate-400 uppercase">
                      Polls ({visiblePolls.length}/{allPollsInLens.length})
                    </span>
                    {allPollsInLens.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (hiddenInLensCount > 0) {
                            setHiddenPollIds(new Set());
                          } else {
                            setHiddenPollIds(new Set(allPollsInLens.map((p) => p.pollId)));
                          }
                        }}
                        className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
                      >
                        {hiddenInLensCount > 0 ? 'Show all' : 'Hide all'}
                      </button>
                    )}
                  </div>

                  {allPollsInLens.length === 0 ? (
                    <p className="py-1 text-xs text-slate-500">No active polls in this view.</p>
                  ) : (
                    <div className="max-h-56 space-y-1 overflow-y-auto">
                      {allPollsInLens.map((poll) => {
                        const checked = !hiddenPollIds.has(poll.pollId);
                        const rangeLabel = formatCompactDateRange(
                          poll.earliestSlotStart,
                          poll.latestSlotEnd,
                          effectiveTimeZone,
                        );
                        const canJump = Boolean(poll.earliestSlotStart);
                        return (
                          <div
                            key={poll.pollId}
                            className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-slate-800/70"
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-slate-200">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePollVisibility(poll.pollId)}
                                className="h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-800 text-indigo-500"
                              />
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate">{poll.title}</span>
                              <span className="shrink-0 text-[10px] text-slate-500">
                                {rangeLabel ?? (poll.hasSlotData ? 'No dates' : 'Not synced')}
                              </span>
                            </label>
                            {canJump && (
                              <button
                                type="button"
                                onClick={() => handleJumpToPoll(poll)}
                                aria-label={`Jump to ${poll.title}`}
                                title="Jump to start of poll"
                                className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-indigo-300"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={scheduleQuery.isFetching || isManualRefreshing}
            aria-label="Refresh schedule"
            title="Refresh events"
            className="rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${scheduleQuery.isFetching || isManualRefreshing ? 'animate-spin' : ''}`}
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

      {/* Inline Active-Filter Chips (only when non-default filters are active) */}
      {activeFilterCount > 0 && (
        <div
          aria-label="Active filters"
          className="flex flex-wrap items-center gap-1.5 text-xs"
        >
          {effectiveLens !== 'all' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 py-0.5 pr-1.5 pl-2.5 font-medium text-indigo-200">
              {activeGroup && (
                <span
                  className={`h-2 w-2 rounded-full ${getGroupDotColor(activeGroup.id)}`}
                  aria-hidden="true"
                />
              )}
              {activeGroup ? activeGroup.name : 'Ungrouped'}
              <button
                type="button"
                onClick={() => {
                  onHighlightPoll(null);
                  onChangeLens('all');
                }}
                aria-label="Clear group filter"
                className="rounded-full p-0.5 text-indigo-300 hover:bg-indigo-500/30 hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}

          {showIgnoredEvents && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/90 py-0.5 pr-1.5 pl-2.5 font-medium text-slate-200">
              Ignored events
              <button
                type="button"
                onClick={() => setShowIgnoredEvents(false)}
                aria-label="Hide ignored events"
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}

          {showUnavailablePollSlots && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/90 py-0.5 pr-1.5 pl-2.5 font-medium text-slate-200">
              Unavailable poll slots
              <button
                type="button"
                onClick={() => setShowUnavailablePollSlots(false)}
                aria-label="Hide unavailable poll slots"
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}

          {hiddenInLensCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/90 py-0.5 pr-1.5 pl-2.5 font-medium text-slate-200">
              {hiddenInLensCount} poll{hiddenInLensCount === 1 ? '' : 's'} hidden
              <button
                type="button"
                onClick={() => setHiddenPollIds(new Set())}
                aria-label="Show all polls"
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}

          {activeFilterCount > 1 && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-1.5 py-0.5 text-xs font-medium text-slate-400 hover:text-indigo-300"
            >
              Clear all
            </button>
          )}
        </div>
      )}

      {/* Non-fatal Feed Warnings */}
      {!dismissedWarnings && !scheduleQuery.isPlaceholderData && schedule && schedule.warnings.length > 0 && (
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

      {/* Unsynced Polls Hint */}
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
      ) : (
        <div className="relative">
          {(scheduleQuery.isPlaceholderData || isManualRefreshing) && (
            <div
              role="progressbar"
              aria-label="Updating schedule"
              className="pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 overflow-hidden rounded-t-xl bg-indigo-500/20"
            >
              <div className="h-full w-1/3 animate-pulse bg-indigo-400" />
            </div>
          )}
          <div
            className={
              scheduleQuery.isPlaceholderData
                ? 'opacity-70 transition-opacity duration-150'
                : 'transition-opacity duration-150'
            }
          >
            {view === 'week' ? (
              <WeekTimeGrid
                days={days}
                timeZone={effectiveTimeZone}
                workingWindows={effectiveWindows}
                bufferBeforeMinutes={effectiveBufferBefore}
                bufferAfterMinutes={effectiveBufferAfter}
                showEventBuffers={showEventBuffers}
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
          </div>
        </div>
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
          Working hours (Yes)
        </span>
        {hasMaybeWorkingHours && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="bg-hatch-maybe-subtle h-2.5 w-2.5 rounded-xs border border-amber-400/40"
              aria-hidden="true"
            />
            Working hours (Maybe)
          </span>
        )}
        {view === 'week' && showEventBuffers && hasActiveBuffers && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="bg-hatch-buffer h-2.5 w-2.5 rounded-xs border border-dashed border-slate-500/60"
              aria-hidden="true"
            />
            Event buffer ({effectiveBufferBefore}m / {effectiveBufferAfter}m)
          </span>
        )}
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
              settings={settings}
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
