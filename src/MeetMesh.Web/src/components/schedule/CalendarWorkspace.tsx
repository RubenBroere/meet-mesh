import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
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
import { AlertNotice } from '../ui/AlertNotice';
import { SegmentedControl } from '../ui/SegmentedControl';
import { MonthCalendarGrid } from './MonthCalendarGrid';
import {
  addDaysToDateKey,
  addMonthsToDateKey,
  buildMonthDays,
  buildWeekDays,
  type CalendarDayInfo,
  calendarVisibilityKey,
  computeQueryWindowIso,
  formatCompactDateRange,
  formatRangeHeading,
  getDateKeyForInstant,
  getGroupDotColor,
  getTodayDateKey,
  resolveSafeTimeZone,
  type SelectedScheduleItem,
} from './scheduleUtils';
import { WeekTimeGrid } from './WeekTimeGrid';

export type GroupLens = 'all' | 'global' | string; // 'all' | 'global' | pollGroupId
export type CalendarViewMode = 'week' | 'month';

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
  lens: GroupLens;
  anchorDateKey: string;
  highlightedPollId: string | null;
  view?: CalendarViewMode;
  onChangeView?: (next: CalendarViewMode) => void;
  hiddenCalendarKeys?: Set<string>;
  onClearHiddenCalendars?: () => void;
  selectedItem?: SelectedScheduleItem | null;
  onSelectItem?: (item: SelectedScheduleItem, activeGroupName: string | null) => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  onChangeLens: (next: GroupLens) => void;
  onChangeAnchorDateKey: (next: string) => void;
  onHighlightPoll: (pollId: string | null) => void;
  onRetryPoll: (pollId: string) => void;
}

const VIEW_OPTIONS = [
  { value: 'week' as const, label: 'Week' },
  { value: 'month' as const, label: 'Month' },
];

export function CalendarWorkspace({
  pollGroups,
  calendars,
  settings,
  lens,
  anchorDateKey,
  highlightedPollId,
  view: controlledView,
  onChangeView,
  hiddenCalendarKeys,
  onClearHiddenCalendars,
  selectedItem = null,
  onSelectItem,
  inspectorOpen,
  onToggleInspector,
  onChangeLens,
  onChangeAnchorDateKey,
  onHighlightPoll,
  onRetryPoll,
}: Props) {
  const queryClient = useQueryClient();
  const [internalView, setInternalView] = useState<CalendarViewMode>('week');
  const view = controlledView ?? internalView;
  const setView = (next: CalendarViewMode) => {
    setInternalView(next);
    onChangeView?.(next);
  };

  const [showIgnoredEvents, setShowIgnoredEvents] = useState(false);
  const [showUnavailablePollSlots, setShowUnavailablePollSlots] = useState(false);
  const [showEventBuffers, setShowEventBuffers] = useState(true);
  const [hiddenPollIds, setHiddenPollIds] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [stepTick, setStepTick] = useState(0);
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

  const enabledCalendarKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!calendars) return keys;
    if (calendars.isConnected) {
      for (const cal of calendars.calendars) {
        if (cal.isEnabled) {
          keys.add(calendarVisibilityKey('Google', cal.googleCalendarId));
        }
      }
    }
    for (const sub of calendars.subscriptions) {
      if (sub.isEnabled) {
        keys.add(calendarVisibilityKey('Subscribed', sub.id));
      }
    }
    return keys;
  }, [calendars]);

  const activeHiddenCalendarCount = useMemo(() => {
    if (!hiddenCalendarKeys || hiddenCalendarKeys.size === 0) return 0;
    if (enabledCalendarKeys.size === 0) return hiddenCalendarKeys.size;
    let count = 0;
    for (const key of hiddenCalendarKeys) {
      if (enabledCalendarKeys.has(key)) count++;
    }
    return count;
  }, [hiddenCalendarKeys, enabledCalendarKeys]);

  const filteredEvents = useMemo(() => {
    const raw = schedule?.events ?? [];
    if (!hiddenCalendarKeys || hiddenCalendarKeys.size === 0) return raw;
    return raw.filter((ev) => !hiddenCalendarKeys.has(calendarVisibilityKey(ev.source, ev.calendarKey)));
  }, [schedule?.events, hiddenCalendarKeys]);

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
    () => filteredEvents.filter((e) => !e.countsAsBusy).length,
    [filteredEvents],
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
    (!showEventBuffers ? 1 : 0) +
    (hiddenInLensCount > 0 ? 1 : 0) +
    (activeHiddenCalendarCount > 0 ? 1 : 0);

  const rangeHeading = formatRangeHeading(view, days, anchorDateKey);

  const handleStep = (direction: -1 | 1) => {
    setStepTick((t) => t + 1);
    if (view === 'week') {
      onChangeAnchorDateKey(addDaysToDateKey(anchorDateKey, direction * 7));
    } else {
      onChangeAnchorDateKey(addMonthsToDateKey(anchorDateKey, direction));
    }
  };

  const handleToday = () => {
    setStepTick((t) => t + 1);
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
    const targetDateKey = getDateKeyForInstant(poll.earliestSlotStart, effectiveTimeZone);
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
    onClearHiddenCalendars?.();
  };

  const handleSyncMissingPolls = () => {
    for (const poll of pollsMissingSlots) {
      onRetryPoll(poll.pollId);
    }
  };

  const handleSelectScheduleItem = (item: SelectedScheduleItem) => {
    onSelectItem?.(item, schedule?.activePollGroupName ?? null);
  };

  const isUpdating = scheduleQuery.isPlaceholderData || isManualRefreshing;

  return (
    <div className="flex flex-col">
      {/* Calendar Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-2 ${
          isUpdating ? 'sync-sweep' : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="segmented">
            <button
              type="button"
              onClick={() => handleStep(-1)}
              aria-label={view === 'week' ? 'Previous week' : 'Previous month'}
              className="segmented-btn"
            >
              ‹
            </button>
            <button type="button" onClick={handleToday} className="segmented-btn">
              Today
            </button>
            <button
              type="button"
              onClick={() => handleStep(1)}
              aria-label={view === 'week' ? 'Next week' : 'Next month'}
              className="segmented-btn"
            >
              ›
            </button>
          </div>

          <h2
            key={stepTick}
            className={`text-[15px] leading-[22px] font-bold text-ink-primary num ${
              stepTick > 0 ? 'detent-tick' : ''
            }`}
          >
            {rangeHeading}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            options={VIEW_OPTIONS}
            value={view}
            onChange={setView}
            ariaLabel="Calendar view"
            mode="toggle"
          />

          <div ref={filtersContainerRef} className="relative">
            <button
              type="button"
              aria-expanded={filtersOpen}
              aria-haspopup="dialog"
              onClick={() => setFiltersOpen((v) => !v)}
              className={`btn btn-sm ${
                filtersOpen || activeFilterCount > 0
                  ? 'border-accent text-accent-text'
                  : ''
              }`}
            >
              Filters
              {activeFilterCount > 0 && (
                <span className="font-mono text-[10px] font-bold num">({activeFilterCount})</span>
              )}
            </button>

            {filtersOpen && (
              <div
                role="dialog"
                aria-label="Calendar filters"
                className="absolute top-full right-0 z-40 mt-1.5 w-80 max-w-[calc(100vw-24px)] rounded-[var(--radius-panel)] border border-border-strong bg-surface p-3.5"
              >
                <div className="mb-3 flex items-center justify-between border-b border-hairline pb-2">
                  <span className="text-[12px] font-bold text-ink-primary">Filters</span>
                  <div className="flex items-center gap-2">
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="text-[11px] font-medium text-accent-text hover:underline"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFiltersOpen(false)}
                      aria-label="Close filters"
                      className="glyph-btn"
                    >
                      ×
                    </button>
                  </div>
                </div>

                {pollGroups.length > 0 && (
                  <div className="mb-3 border-b border-hairline pb-3">
                    <div className="micro-heading mb-2">Group</div>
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
                        className={`btn btn-sm ${
                          effectiveLens === 'all' ? 'btn-primary' : ''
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
                        className={`btn btn-sm ${
                          effectiveLens === 'global' ? 'btn-primary' : ''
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
                            className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                          >
                            <span
                              className="h-[7px] w-[7px] rounded-[var(--radius-chip)]"
                              style={{
                                backgroundColor: active
                                  ? '#111214'
                                  : getGroupDotColor(group.id),
                              }}
                              aria-hidden="true"
                            />
                            {group.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="mb-3 space-y-2 border-b border-hairline pb-3">
                  <div className="micro-heading">Display</div>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-[12px] text-ink-primary">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={showIgnoredEvents}
                        onChange={(e) => setShowIgnoredEvents(e.target.checked)}
                        className="h-3.5 w-3.5"
                      />
                      Show ignored calendar events
                    </span>
                    {ignoredEventsCount > 0 && (
                      <span className="font-mono text-[10px] text-ink-muted num">
                        {ignoredEventsCount}
                      </span>
                    )}
                  </label>

                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
                    <input
                      type="checkbox"
                      checked={showUnavailablePollSlots}
                      onChange={(e) => setShowUnavailablePollSlots(e.target.checked)}
                      className="h-3.5 w-3.5"
                    />
                    Show unavailable poll slots
                  </label>

                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
                    <input
                      type="checkbox"
                      checked={showEventBuffers}
                      onChange={(e) => setShowEventBuffers(e.target.checked)}
                      className="h-3.5 w-3.5"
                    />
                    Show event buffers
                  </label>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="micro-heading">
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
                        className="text-[11px] font-medium text-accent-text hover:underline"
                      >
                        {hiddenInLensCount > 0 ? 'Show all' : 'Hide all'}
                      </button>
                    )}
                  </div>

                  {allPollsInLens.length === 0 ? (
                    <p className="py-1 text-[12px] text-ink-muted">No active polls in this view.</p>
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
                            className="flex items-center justify-between gap-2 rounded-[var(--radius-chip)] px-1.5 py-1 text-[12px] hover:bg-elevated"
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-ink-primary">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePollVisibility(poll.pollId)}
                                className="h-3.5 w-3.5 shrink-0"
                              />
                              <span
                                className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
                                style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate">{poll.title}</span>
                              <span className="shrink-0 font-mono text-[10px] text-ink-muted num">
                                {rangeLabel ?? (poll.hasSlotData ? 'No dates' : 'Not synced')}
                              </span>
                            </label>
                            {canJump && (
                              <button
                                type="button"
                                onClick={() => handleJumpToPoll(poll)}
                                aria-label={`Jump to ${poll.title}`}
                                title="Jump to start of poll"
                                className="glyph-btn shrink-0"
                              >
                                ↗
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
            className="btn btn-sm"
          >
            {isManualRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>

          {onToggleInspector && (
            <button
              type="button"
              onClick={onToggleInspector}
              className="btn btn-sm hidden lg:inline-flex"
            >
              {inspectorOpen ? 'Hide details' : 'Show details'}
            </button>
          )}
        </div>
      </div>

      {/* Inline Active-Filter Chips */}
      {activeFilterCount > 0 && (
        <div
          aria-label="Active filters"
          className="flex flex-wrap items-center gap-1.5 border-b border-hairline bg-canvas px-3 py-1.5 text-[11px]"
        >
          {effectiveLens !== 'all' && (
            <span className="chip chip-syncing gap-1.5 pr-1">
              {activeGroup && (
                <span
                  className="h-[6px] w-[6px] rounded-[var(--radius-chip)]"
                  style={{ backgroundColor: getGroupDotColor(activeGroup.id) }}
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
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {showIgnoredEvents && (
            <span className="chip chip-muted gap-1.5 pr-1">
              Ignored events
              <button
                type="button"
                onClick={() => setShowIgnoredEvents(false)}
                aria-label="Hide ignored events"
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {showUnavailablePollSlots && (
            <span className="chip chip-muted gap-1.5 pr-1">
              Unavailable poll slots
              <button
                type="button"
                onClick={() => setShowUnavailablePollSlots(false)}
                aria-label="Hide unavailable poll slots"
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {!showEventBuffers && (
            <span className="chip chip-muted gap-1.5 pr-1">
              Event buffers hidden
              <button
                type="button"
                onClick={() => setShowEventBuffers(true)}
                aria-label="Show event buffers"
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {hiddenInLensCount > 0 && (
            <span className="chip chip-muted gap-1.5 pr-1">
              {hiddenInLensCount} poll{hiddenInLensCount === 1 ? '' : 's'} hidden
              <button
                type="button"
                onClick={() => setHiddenPollIds(new Set())}
                aria-label="Show all polls"
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {activeHiddenCalendarCount > 0 && onClearHiddenCalendars && (
            <span className="chip chip-muted gap-1.5 pr-1">
              {activeHiddenCalendarCount} calendar{activeHiddenCalendarCount === 1 ? '' : 's'} hidden
              <button
                type="button"
                onClick={onClearHiddenCalendars}
                aria-label="Show all calendars"
                className="px-0.5 text-[12px] leading-none text-ink-muted hover:text-ink-primary"
              >
                ×
              </button>
            </span>
          )}

          {activeFilterCount > 1 && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-1.5 py-0.5 text-[11px] font-medium text-accent-text hover:underline"
            >
              Clear all
            </button>
          )}
        </div>
      )}

      {/* Non-fatal Feed Warnings */}
      {!dismissedWarnings &&
        !scheduleQuery.isPlaceholderData &&
        schedule &&
        schedule.warnings.length > 0 && (
          <div className="border-b border-hairline px-3 py-2">
            <AlertNotice
              tone="warning"
              onDismiss={() => setDismissedWarnings(true)}
              dismissLabel="Dismiss warning"
            >
              {schedule.warnings.join(' · ')}
            </AlertNotice>
          </div>
        )}

      {/* Unsynced Polls Hint */}
      {pollsMissingSlots.length > 0 && (
        <div className="border-b border-hairline px-3 py-2">
          <AlertNotice
            tone="info"
            actions={
              <button type="button" onClick={handleSyncMissingPolls} className="btn btn-sm">
                Sync now
              </button>
            }
          >
            {pollsMissingSlots.length} poll{pollsMissingSlots.length === 1 ? '' : 's'} not synced to
            the calendar yet.
          </AlertNotice>
        </div>
      )}

      {/* Schedule Grid */}
      {scheduleQuery.isError && !schedule ? (
        <div className="p-6">
          <AlertNotice
            tone="error"
            actions={
              <button
                type="button"
                onClick={() => void scheduleQuery.refetch()}
                className="btn btn-primary btn-sm"
              >
                Retry
              </button>
            }
          >
            {scheduleQuery.error instanceof Error
              ? scheduleQuery.error.message
              : 'Could not load calendar schedule.'}
          </AlertNotice>
        </div>
      ) : scheduleQuery.isPending && !schedule ? (
        <div
          role="status"
          className="flex items-center justify-center py-20 text-[13px] text-ink-secondary"
        >
          Loading schedule…
        </div>
      ) : (
        <div className="relative">
          {isUpdating && (
            <div
              role="progressbar"
              aria-label="Updating schedule"
              className="sync-sweep pointer-events-none absolute inset-x-0 top-0 z-30 h-px"
            />
          )}
          <div className={scheduleQuery.isPlaceholderData ? 'opacity-70' : ''}>
            {view === 'week' ? (
              <WeekTimeGrid
                days={days}
                timeZone={effectiveTimeZone}
                workingWindows={effectiveWindows}
                bufferBeforeMinutes={effectiveBufferBefore}
                bufferAfterMinutes={effectiveBufferAfter}
                showEventBuffers={showEventBuffers}
                events={filteredEvents}
                polls={visiblePolls}
                showIgnoredEvents={showIgnoredEvents}
                showUnavailablePollSlots={showUnavailablePollSlots}
                highlightedPollId={highlightedPollId}
                selectedItem={selectedItem}
                onSelectItem={handleSelectScheduleItem}
              />
            ) : (
              <MonthCalendarGrid
                days={days}
                timeZone={effectiveTimeZone}
                workingWindows={effectiveWindows}
                events={filteredEvents}
                polls={visiblePolls}
                showIgnoredEvents={showIgnoredEvents}
                showUnavailablePollSlots={showUnavailablePollSlots}
                highlightedPollId={highlightedPollId}
                selectedItem={selectedItem}
                onSelectItem={handleSelectScheduleItem}
                onFocusDayWeek={(dateKey) => {
                  onChangeAnchorDateKey(dateKey);
                  setView('week');
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Compact Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 bg-surface px-3 py-2 text-[11px] text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-hairline border-l-[3px]"
            style={{ backgroundColor: '#141E21', borderLeftColor: '#529FAE' }}
            aria-hidden="true"
          />
          Calendar event
        </span>
        {showIgnoredEvents && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-dashed border-border-strong bg-surface"
              aria-hidden="true"
            />
            Ignored
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-available-slot-border border-l-[3px] border-l-available-bar bg-available-slot-bg"
            aria-hidden="true"
          />
          Available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-maybe-slot-border border-l-[3px] border-l-transparent bg-maybe-slot-bg maybe-left-accent"
            aria-hidden="true"
          />
          If needed
        </span>
        {showUnavailablePollSlots && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-conflict-slot-border border-l-[3px] border-l-conflict-bar bg-conflict-slot-bg"
              aria-hidden="true"
            />
            Unavailable
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span
            className="off-hours-hatch h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-hairline"
            aria-hidden="true"
          />
          Outside working hours
        </span>
        {hasMaybeWorkingHours && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="maybe-hours-hatch-subtle h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-dashed border-maybe-slot-border"
              aria-hidden="true"
            />
            Working hours (If needed)
          </span>
        )}
        {view === 'week' && showEventBuffers && hasActiveBuffers && (
          <span className="inline-flex items-center gap-1.5 num">
            <span
              className="event-buffer-hatch h-2.5 w-2.5 rounded-[var(--radius-chip)] border border-dashed border-border-strong"
              aria-hidden="true"
            />
            Event buffer ({effectiveBufferBefore}m / {effectiveBufferAfter}m)
          </span>
        )}
      </div>
    </div>
  );
}
