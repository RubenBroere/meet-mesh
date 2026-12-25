import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setUnauthorizedHandler } from './api/mutator';
import { invalidatePollsAndGroups, invalidateWorkspaceQueries } from './api/queryClient';
import { AccountMenu } from './components/AccountMenu';
import { AdminUsersPanel } from './components/AdminUsersPanel';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DetailsInspector, type InspectedItem } from './components/DetailsInspector';
import { FailureAlertsBanner } from './components/FailureAlertsBanner';
import { LoginView } from './components/LoginView';
import { AddPollForm } from './components/polls/AddPollForm';
import { PollEditDrawer } from './components/polls/PollEditDrawer';
import { PollsPanel, type PollsFilterTab } from './components/PollsPanel';
import {
  type CalendarViewMode,
  CalendarWorkspace,
  type GroupLens,
} from './components/schedule/CalendarWorkspace';
import {
  calendarVisibilityKey,
  formatClockWithShortTz,
  getCalendarAccent,
  getDateKeyForInstant,
  getGroupDotColor,
  getTodayDateKey,
  loadHiddenCalendarKeys,
  resolveSafeTimeZone,
  saveHiddenCalendarKeys,
  type SelectedScheduleItem,
} from './components/schedule/scheduleUtils';
import { SettingsPanel, type SettingsSection } from './components/SettingsPanel';
import {
  parseHashToken,
  TokenActionView,
  type ParsedHashToken,
} from './components/TokenActionView';
import { AlertNotice } from './components/ui/AlertNotice';
import { BrandMark } from './components/ui/BrandMark';
import { SectionCard } from './components/ui/SectionCard';
import { SlideOverSheet } from './components/ui/SlideOverSheet';
import { getGetMeQueryKey, useGetMe, useLogout } from './generated/endpoints/auth/auth';
import {
  getGetCalendarScheduleQueryKey,
  useGetCalendars,
} from './generated/endpoints/calendars/calendars';
import { useGetPollGroups } from './generated/endpoints/poll-groups/poll-groups';
import {
  useDeletePoll,
  useGetPolls,
  useRetrySyncPoll,
  useUpdatePoll,
} from './generated/endpoints/polls/polls';
import { useGetSettings } from './generated/endpoints/settings/settings';
import type { AuthStateDto, SyncedPollDto } from './types';
import {
  applyAccentTheme,
  clearCachedAccentTheme,
  DEFAULT_ACCENT_THEME,
  resolveAccentTheme,
  saveCachedAccentTheme,
} from './utils/accentTheme';
import { getAppVersionDisplay } from './utils/appVersion';

type Tab = 'calendar' | 'polls' | 'settings' | 'users';

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  not_configured: 'Google OAuth credentials are not configured on the server.',
  missing_code: 'Google did not return an authorization code. Please try connecting again.',
  invalid_state: 'OAuth state verification failed. Please try connecting again.',
  expired_state: 'The Google sign-in session expired. Please try connecting again.',
  access_denied: 'Google Calendar access was cancelled.',
  oauth_failed: 'Could not complete Google Calendar authorization. Please try again.',
};

function mapOAuthErrorCode(rawCode: string): string {
  return OAUTH_ERROR_MESSAGES[rawCode] ?? 'Google Calendar connection failed. Please try again.';
}

function normalizePathname(rawPath: string): string {
  const trimmed = rawPath.replace(/\/+$/, '');
  return trimmed ? trimmed.toLowerCase() : '/';
}

function isWorkspacePath(path: string): boolean {
  return path === '/app' || path.startsWith('/app/');
}

function hasOAuthRedirectParams(): boolean {
  const params = new URLSearchParams(window.location.search);
  return Boolean(params.get('calendarError') || params.get('calendar') === 'connected');
}

export function App() {
  const appVersion = getAppVersionDisplay();
  const queryClient = useQueryClient();
  const [pathname, setPathname] = useState<string>(() => {
    if (hasOAuthRedirectParams()) {
      return '/app';
    }
    return normalizePathname(window.location.pathname);
  });
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [passwordResetSuccessNotice, setPasswordResetSuccessNotice] = useState(false);
  const [accountDeletedNotice, setAccountDeletedNotice] = useState(false);
  const [hashToken, setHashToken] = useState<ParsedHashToken | null>(() =>
    parseHashToken(window.location.hash),
  );

  const [activeTab, setActiveTab] = useState<Tab>(() =>
    hasOAuthRedirectParams() ? 'settings' : 'calendar',
  );
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() =>
    hasOAuthRedirectParams() ? 'calendars' : 'availability',
  );
  const [calendarView, setCalendarView] = useState<CalendarViewMode>('week');
  const [pollsFilter, setPollsFilter] = useState<PollsFilterTab>('active');
  const [calendarLens, setCalendarLens] = useState<GroupLens>('all');
  const [calendarAnchorDate, setCalendarAnchorDate] = useState<string>(() =>
    getTodayDateKey(resolveSafeTimeZone(null)),
  );
  const [highlightedPollId, setHighlightedPollId] = useState<string | null>(null);
  const [hiddenCalendarKeys, setHiddenCalendarKeys] = useState<Set<string>>(() =>
    loadHiddenCalendarKeys(),
  );

  // Tier-1 Details Inspector state (open by default >= 1200px, auto-hidden on Settings/Users)
  const [inspectorPreference, setInspectorPreference] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1200 : true,
  );
  const [inspectedItem, setInspectedItem] = useState<InspectedItem | null>(null);

  // Responsive <1024px slide-over sheets
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  // Tier-2 workspace-level form sheets
  const [addPollSheet, setAddPollSheet] = useState<{ open: boolean; initialGroupId: string }>({
    open: false,
    initialGroupId: '',
  });
  const [editingPollId, setEditingPollId] = useState<string | null>(null);

  // Tier-3 poll deletion dialog
  const [pendingDeletePoll, setPendingDeletePoll] = useState<SyncedPollDto | null>(null);

  const [retryingIds, setRetryingIds] = useState<Set<string>>(new Set());
  const [busyPollIds, setBusyPollIds] = useState<Set<string>>(new Set());
  const [recentlySyncedPollIds, setRecentlySyncedPollIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [dismissedQueryError, setDismissedQueryError] = useState<string | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(() => {
    const calErr = new URLSearchParams(window.location.search).get('calendarError');
    return calErr ? mapOAuthErrorCode(calErr) : null;
  });
  const [signingOut, setSigningOut] = useState(false);
  const [clockNow, setClockNow] = useState<Date>(() => new Date());

  const navigateTo = (targetPath: string, replace = false) => {
    const normalized = normalizePathname(targetPath);
    if (normalizePathname(window.location.pathname) !== normalized || window.location.search) {
      if (replace) {
        window.history.replaceState(null, '', normalized);
      } else {
        window.history.pushState(null, '', normalized);
      }
    }
    setPathname(normalized);
  };

  useEffect(() => {
    const onPopState = () => {
      setPathname(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep live 24h topbar clock accurate
  useEffect(() => {
    const id = window.setInterval(() => setClockNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const meQuery = useGetMe();
  const auth = meQuery.data ?? null;
  const isAuthenticated = Boolean(auth?.authenticated && auth.user);

  const effectivePathname = isAuthenticated
    ? isWorkspacePath(pathname)
      ? pathname
      : '/app'
    : auth !== null
      ? '/login'
      : pathname;

  const workspaceQueriesEnabled = isAuthenticated && !hashToken;

  // Apply the signed-in account's accent theme in /app; keep /login & token views on Soft Clay
  useEffect(() => {
    if (hashToken) {
      applyAccentTheme(DEFAULT_ACCENT_THEME);
      return;
    }
    if (auth === null) {
      return;
    }
    if (auth.authenticated && auth.user) {
      const nextTheme = resolveAccentTheme(auth.user.accentTheme);
      applyAccentTheme(nextTheme);
      saveCachedAccentTheme(nextTheme);
    } else {
      applyAccentTheme(DEFAULT_ACCENT_THEME);
    }
  }, [auth, hashToken]);

  useEffect(() => {
    if (hashToken) return;
    if (normalizePathname(window.location.pathname) !== effectivePathname) {
      window.history.replaceState(null, '', effectivePathname);
    }
  }, [effectivePathname, hashToken]);

  const pollsQuery = useGetPolls(
    { includeArchived: true },
    {
      query: {
        enabled: workspaceQueriesEnabled,
        refetchInterval: (query) => {
          const data = query.state.data;
          const hasInFlight =
            data?.some((p) => p.syncStatus === 'Pending' || p.syncStatus === 'Syncing') ?? false;
          return hasInFlight ? 2500 : false;
        },
        refetchIntervalInBackground: false,
      },
    },
  );

  const pollGroupsQuery = useGetPollGroups({
    query: { enabled: workspaceQueriesEnabled },
  });

  const calendarsQuery = useGetCalendars({
    query: { enabled: workspaceQueriesEnabled },
  });

  const settingsQuery = useGetSettings({
    query: { enabled: workspaceQueriesEnabled },
  });

  const retrySyncMutation = useRetrySyncPoll();
  const updatePollMutation = useUpdatePoll();
  const deletePollMutation = useDeletePoll();
  const logoutMutation = useLogout();
  const prevPollStatesRef = useRef<Map<
    string,
    { status: string; lastSyncedAt: string | null }
  > | null>(null);

  // Invalidate cached calendar schedules and trigger detent-tick when a background poll finishes syncing
  useEffect(() => {
    const currentPolls = pollsQuery.data;
    if (!currentPolls) return;

    const nextMap = new Map<string, { status: string; lastSyncedAt: string | null }>();
    const completedIds: string[] = [];
    const prevMap = prevPollStatesRef.current;

    for (const poll of currentPolls) {
      const nextState = { status: poll.syncStatus, lastSyncedAt: poll.lastSyncedAt ?? null };
      nextMap.set(poll.id, nextState);
      if (prevMap) {
        const prev = prevMap.get(poll.id);
        const wasInFlight = prev?.status === 'Pending' || prev?.status === 'Syncing';
        const isDone = poll.syncStatus !== 'Pending' && poll.syncStatus !== 'Syncing';
        if ((wasInFlight && isDone) || (prev && prev.lastSyncedAt !== nextState.lastSyncedAt)) {
          completedIds.push(poll.id);
        }
      }
    }

    prevPollStatesRef.current = nextMap;
    if (completedIds.length > 0) {
      void queryClient.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() });
      const startTimer = window.setTimeout(() => {
        setRecentlySyncedPollIds(new Set(completedIds));
      }, 0);
      const clearTimer = window.setTimeout(() => setRecentlySyncedPollIds(new Set()), 650);
      return () => {
        window.clearTimeout(startTimer);
        window.clearTimeout(clearTimer);
      };
    }
  }, [pollsQuery.data, queryClient]);

  useEffect(() => {
    if (hasOAuthRedirectParams()) {
      window.history.replaceState({}, '', '/app');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearCachedAccentTheme();
      applyAccentTheme(DEFAULT_ACCENT_THEME);
      queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
      setSessionExpiredNotice(true);
      setAccountDeletedNotice(false);
      window.history.replaceState(null, '', '/login');
      setPathname('/login');
    });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  const workspaceQueryError =
    pollsQuery.error ?? pollGroupsQuery.error ?? calendarsQuery.error ?? settingsQuery.error;
  const workspaceErrorMessage =
    workspaceQueryError instanceof Error
      ? workspaceQueryError.message
      : workspaceQueryError
        ? 'Failed to load workspace data.'
        : null;
  const visibleError =
    actionError ??
    (workspaceErrorMessage && workspaceErrorMessage !== dismissedQueryError
      ? workspaceErrorMessage
      : null);

  const polls = useMemo(() => pollsQuery.data ?? [], [pollsQuery.data]);
  const pollGroups = useMemo(() => pollGroupsQuery.data ?? [], [pollGroupsQuery.data]);
  const calendars = calendarsQuery.data ?? null;
  const settings = settingsQuery.data ?? null;

  const pollsById = useMemo(() => new Map(polls.map((p) => [p.id, p])), [polls]);
  const resolvedTimeZone = resolveSafeTimeZone(settings?.timeZoneId);

  const markPollBusy = (pollId: string, busy: boolean) => {
    setBusyPollIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(pollId);
      else next.delete(pollId);
      return next;
    });
  };

  const handleRetrySync = async (pollId: string) => {
    setRetryingIds((prev) => new Set(prev).add(pollId));
    setActionError(null);
    try {
      await retrySyncMutation.mutateAsync({ id: pollId });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to queue poll retry.');
    } finally {
      setRetryingIds((prev) => {
        const next = new Set(prev);
        next.delete(pollId);
        return next;
      });
    }
  };

  const handleToggleEnabledPoll = async (poll: SyncedPollDto) => {
    setActionError(null);
    markPollBusy(poll.id, true);
    try {
      await updatePollMutation.mutateAsync({
        id: poll.id,
        data: { isEnabled: !poll.isEnabled },
      });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update poll status.');
    } finally {
      markPollBusy(poll.id, false);
    }
  };

  const handleConfirmDeletePoll = async () => {
    if (!pendingDeletePoll) return;
    const pollId = pendingDeletePoll.id;
    setActionError(null);
    markPollBusy(pollId, true);
    try {
      await deletePollMutation.mutateAsync({ id: pollId });
      if (editingPollId === pollId) setEditingPollId(null);
      if (
        (inspectedItem?.kind === 'poll' && inspectedItem.poll.id === pollId) ||
        (inspectedItem?.kind === 'pollSlot' && inspectedItem.poll.pollId === pollId)
      ) {
        setInspectedItem(null);
      }
      setPendingDeletePoll(null);
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete poll.');
    } finally {
      markPollBusy(pollId, false);
    }
  };

  const clearHashFragment = () => {
    setHashToken(null);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  useEffect(() => {
    const onHashChange = () => {
      setHashToken(parseHashToken(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleAuthenticated = (authState: AuthStateDto) => {
    setSessionExpiredNotice(false);
    setPasswordResetSuccessNotice(false);
    setAccountDeletedNotice(false);
    queryClient.setQueryData(getGetMeQueryKey(), authState);
    void invalidateWorkspaceQueries(queryClient);
    navigateTo('/app', true);
  };

  const handleAccountDeleted = () => {
    clearCachedAccentTheme();
    applyAccentTheme(DEFAULT_ACCENT_THEME);
    setSessionExpiredNotice(false);
    setPasswordResetSuccessNotice(false);
    setAccountDeletedNotice(true);
    setActiveTab('calendar');
    queryClient.clear();
    queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
    navigateTo('/login', true);
  };

  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutMutation.mutateAsync();
    } catch {
      // Ignore network errors during logout and clear local session state
    } finally {
      setSigningOut(false);
      clearCachedAccentTheme();
      applyAccentTheme(DEFAULT_ACCENT_THEME);
      setSessionExpiredNotice(false);
      setAccountDeletedNotice(false);
      setActiveTab('calendar');
      setInspectedItem(null);
      queryClient.clear();
      queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
      navigateTo('/login', true);
    }
  };

  const openCalendarsSettings = () => {
    setSettingsSection('calendars');
    setActiveTab('settings');
    setMobileNavOpen(false);
  };

  const openAccountSettings = () => {
    setSettingsSection('account');
    setActiveTab('settings');
    setMobileNavOpen(false);
  };

  const handleSelectGroupLens = (nextLens: GroupLens) => {
    setHighlightedPollId(null);
    setCalendarLens(nextLens);
    if (activeTab === 'settings' || activeTab === 'users') {
      setActiveTab('calendar');
    }
    setMobileNavOpen(false);
  };

  const handleToggleCalendarDisplay = (visKey: string) => {
    setHiddenCalendarKeys((prev) => {
      const next = new Set(prev);
      if (next.has(visKey)) next.delete(visKey);
      else next.add(visKey);
      saveHiddenCalendarKeys(next);
      return next;
    });
  };

  const handleClearHiddenCalendars = () => {
    const empty = new Set<string>();
    setHiddenCalendarKeys(empty);
    saveHiddenCalendarKeys(empty);
  };

  const handleInspectScheduleItem = (
    item: SelectedScheduleItem,
    activeGroupName: string | null,
  ) => {
    if (item.kind === 'event') {
      setInspectedItem({ kind: 'event', event: item.event, activeGroupName });
    } else {
      setInspectedItem({ kind: 'pollSlot', poll: item.poll, slot: item.slot });
    }
    setInspectorPreference(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileInspectorOpen(true);
    }
  };

  const handleInspectPoll = (poll: SyncedPollDto) => {
    setInspectedItem({ kind: 'poll', poll });
    setInspectorPreference(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileInspectorOpen(true);
    }
  };

  const handleViewPollInCalendar = (poll: SyncedPollDto) => {
    const targetDateKey = getDateKeyForInstant(poll.earliestCandidateStartAt, resolvedTimeZone);
    if (targetDateKey) {
      setCalendarAnchorDate(targetDateKey);
    }
    setCalendarLens(poll.pollGroupId ?? 'all');
    setHighlightedPollId(poll.id);
    setActiveTab('calendar');
  };

  const handleOpenAddPoll = (groupId?: string) => {
    const fallbackGroup =
      groupId !== undefined
        ? groupId
        : calendarLens !== 'all' && calendarLens !== 'global'
          ? calendarLens
          : '';
    setAddPollSheet({ open: true, initialGroupId: fallbackGroup });
    setMobileNavOpen(false);
  };

  const handleOpenEditPoll = (pollId: string) => {
    setEditingPollId(pollId);
    setMobileInspectorOpen(false);
  };

  if (hashToken) {
    return (
      <TokenActionView
        key={`${hashToken.kind}:${hashToken.token}`}
        hashToken={hashToken}
        onInviteAccepted={(authState) => {
          clearHashFragment();
          handleAuthenticated(authState);
        }}
        onPasswordResetCompleted={() => {
          clearHashFragment();
          setPasswordResetSuccessNotice(true);
          setAccountDeletedNotice(false);
          queryClient.clear();
          queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
          navigateTo('/login', true);
        }}
        onCancel={() => {
          clearHashFragment();
          navigateTo('/login', true);
        }}
      />
    );
  }

  if (!isAuthenticated) {
    if (meQuery.isError && !auth) {
      const errMsg =
        meQuery.error instanceof Error ? meQuery.error.message : 'Could not reach MeetMesh API.';
      return (
        <div role="alert" className="flex min-h-screen items-center justify-center bg-canvas p-6">
          <SectionCard
            topAccent="danger"
            className="w-full max-w-[400px]"
            bodyClassName="space-y-3 p-6 text-center"
          >
            <h1 className="text-[15px] leading-[22px] font-bold text-ink-primary">
              MeetMesh unavailable
            </h1>
            <p className="text-[13px] text-conflict-ink">{errMsg}</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => void meQuery.refetch()}
                className="btn btn-primary"
              >
                Retry
              </button>
            </div>
          </SectionCard>
        </div>
      );
    }

    if (!auth) {
      return (
        <div
          role="status"
          className="flex min-h-screen items-center justify-center bg-canvas p-6 text-[13px] text-ink-secondary"
        >
          Loading MeetMesh…
        </div>
      );
    }

    return (
      <LoginView
        sessionExpiredNotice={sessionExpiredNotice}
        passwordResetSuccessNotice={passwordResetSuccessNotice}
        accountDeletedNotice={accountDeletedNotice}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!auth?.user) {
    return null;
  }

  const hasAnyCalendarSource =
    calendars !== null &&
    (calendars.isConnected || calendars.subscriptions.some((s) => s.isEnabled));

  const failingPollsCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;

  const activePolls = polls.filter((p) => p.syncStatus !== 'Archived');
  const ungroupedActiveCount = activePolls.filter((p) => !p.pollGroupId).length;
  const activeCountByGroup = new Map<string, number>();
  for (const p of activePolls) {
    if (p.pollGroupId) {
      activeCountByGroup.set(p.pollGroupId, (activeCountByGroup.get(p.pollGroupId) ?? 0) + 1);
    }
  }

  const enabledSidebarCalendars: Array<{
    visKey: string;
    label: string;
    accentBar: string;
    isIcs: boolean;
  }> = [];
  if (calendars?.isConnected) {
    for (const cal of calendars.calendars) {
      if (!cal.isEnabled) continue;
      enabledSidebarCalendars.push({
        visKey: calendarVisibilityKey('Google', cal.googleCalendarId),
        label: cal.summary,
        accentBar: getCalendarAccent(cal.googleCalendarId).bar,
        isIcs: false,
      });
    }
  }
  if (calendars) {
    for (const sub of calendars.subscriptions) {
      if (!sub.isEnabled) continue;
      enabledSidebarCalendars.push({
        visKey: calendarVisibilityKey('Subscribed', sub.id),
        label: sub.name,
        accentBar: getCalendarAccent(sub.id).bar,
        isIcs: true,
      });
    }
  }

  const supportsInspector = activeTab === 'calendar' || activeTab === 'polls';
  const showDesktopInspector = supportsInspector && inspectorPreference;

  const selectedScheduleItem: SelectedScheduleItem | null =
    inspectedItem?.kind === 'event'
      ? { kind: 'event', event: inspectedItem.event }
      : inspectedItem?.kind === 'pollSlot'
        ? { kind: 'pollSlot', poll: inspectedItem.poll, slot: inspectedItem.slot }
        : null;

  const selectedPollId = inspectedItem?.kind === 'poll' ? inspectedItem.poll.id : null;
  const editingPoll = editingPollId ? (pollsById.get(editingPollId) ?? null) : null;

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'calendar', label: 'Calendar' },
    { key: 'polls', label: 'Polls' },
    { key: 'settings', label: 'Settings' },
    ...(auth.user.isAdmin ? [{ key: 'users' as const, label: 'Users' }] : []),
  ];

  const renderSidebarContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col bg-surface">
      {/* WORKSPACE */}
      <div className="border-b border-hairline py-2.5">
        <div className="micro-heading px-3 pb-1.5">Workspace</div>
        <nav aria-label={isMobile ? 'Workspace sections mobile' : 'Workspace sections'}>
          <div role={isMobile ? undefined : 'tablist'}>
            {tabs.map(({ key, label }) => {
              const selected = activeTab === key;
              return (
                <button
                  key={key}
                  id={isMobile ? undefined : `tab-${key}`}
                  role={isMobile ? undefined : 'tab'}
                  type="button"
                  aria-label={label}
                  aria-selected={isMobile ? undefined : selected}
                  aria-current={isMobile && selected ? 'page' : undefined}
                  aria-controls={isMobile ? undefined : `tabpanel-${key}`}
                  onClick={() => {
                    setActiveTab(key);
                    setMobileNavOpen(false);
                  }}
                  className={`rail-item ${selected ? 'rail-item-active' : ''}`}
                >
                  <span>{label}</span>
                  {key === 'calendar' && (
                    <span
                      aria-hidden="true"
                      className="font-mono text-[10px] font-medium text-ink-muted"
                    >
                      {calendarView === 'week' ? 'Week' : 'Month'}
                    </span>
                  )}
                  {key === 'polls' && failingPollsCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="chip chip-conflict !h-[17px] !px-1.5 text-[10px]"
                    >
                      {failingPollsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* POLL GROUPS */}
      <div className="border-b border-hairline py-2.5">
        <div className="micro-heading px-3 pb-1.5">Poll groups</div>
        <div>
          <button
            type="button"
            aria-pressed={calendarLens === 'all'}
            onClick={() => handleSelectGroupLens('all')}
            className={`rail-item ${calendarLens === 'all' ? 'rail-item-active' : ''}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)] bg-ink-secondary"
                aria-hidden="true"
              />
              <span className="truncate">All groups</span>
            </span>
            <span className="num font-mono text-[11px] text-ink-muted">{activePolls.length}</span>
          </button>

          {pollGroups.map((group) => {
            const active = calendarLens === group.id;
            const count = activeCountByGroup.get(group.id) ?? 0;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectGroupLens(group.id)}
                className={`rail-item ${active ? 'rail-item-active' : ''}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
                    style={{ backgroundColor: getGroupDotColor(group.id) }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{group.name}</span>
                </span>
                <span className="num font-mono text-[11px] text-ink-muted">{count}</span>
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={calendarLens === 'global'}
            onClick={() => handleSelectGroupLens('global')}
            className={`rail-item ${calendarLens === 'global' ? 'rail-item-active' : ''}`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)] bg-ink-muted"
                aria-hidden="true"
              />
              <span className="truncate">Ungrouped</span>
            </span>
            <span className="num font-mono text-[11px] text-ink-muted">{ungroupedActiveCount}</span>
          </button>
        </div>
      </div>

      {/* CALENDARS (Client-side view-only display filters) */}
      <div className="flex-1 overflow-y-auto py-2.5">
        <div className="flex items-center justify-between px-3 pb-1.5">
          <span className="micro-heading">Calendars</span>
          <button
            type="button"
            onClick={openCalendarsSettings}
            className="text-[11px] font-medium text-accent-text hover:underline"
          >
            Manage
          </button>
        </div>

        {enabledSidebarCalendars.length === 0 ? (
          <p className="px-3 py-1 text-[12px] text-ink-muted">No calendars enabled.</p>
        ) : (
          <div>
            {enabledSidebarCalendars.map((cal) => {
              const visible = !hiddenCalendarKeys.has(cal.visKey);
              return (
                <label
                  key={cal.visKey}
                  className="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-[12px] text-ink-primary hover:bg-elevated"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
                      style={{ backgroundColor: cal.accentBar }}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {cal.label}
                      {cal.isIcs && (
                        <span className="ml-1 font-mono text-[10px] text-ink-muted">.ics</span>
                      )}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={visible}
                    aria-label={`Show ${cal.label} on calendar`}
                    onChange={() => handleToggleCalendarDisplay(cal.visKey)}
                    className="h-3.5 w-3.5 shrink-0"
                  />
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Pinned Footer CTA */}
      <div className="border-t border-hairline p-3">
        <button
          type="button"
          onClick={() => handleOpenAddPoll()}
          className="btn btn-primary w-full"
        >
          + Add poll
        </button>
      </div>
    </div>
  );

  const renderInspector = (onHide?: () => void) => (
    <DetailsInspector
      item={inspectedItem}
      pollsById={pollsById}
      timeZone={resolvedTimeZone}
      retryingIds={retryingIds}
      busyPollIds={busyPollIds}
      onHide={onHide}
      onClearSelection={() => setInspectedItem(null)}
      onRetryPoll={handleRetrySync}
      onEditPoll={handleOpenEditPoll}
      onViewPollInCalendar={handleViewPollInCalendar}
      onToggleEnabledPoll={(poll) => void handleToggleEnabledPoll(poll)}
      onRequestDeletePoll={(poll) => setPendingDeletePoll(poll)}
    />
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink-primary lg:h-screen lg:overflow-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[var(--radius-control)] focus:bg-accent focus:px-3 focus:py-2 focus:text-[12px] focus:font-bold focus:text-ink-on-accent"
      >
        Skip to main content
      </a>

      {/* Top Header (40px) */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="btn btn-sm lg:hidden"
          >
            Menu
          </button>
          <BrandMark />
        </div>

        <div className="flex items-center gap-2">
          {failingPollsCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setPollsFilter('errors');
                setActiveTab('polls');
              }}
              className="chip chip-conflict cursor-pointer hover:border-conflict-bar"
            >
              {failingPollsCount} sync {failingPollsCount === 1 ? 'issue' : 'issues'}
            </button>
          )}

          <span
            data-testid="live-clock"
            className="num hidden h-[26px] items-center rounded-[var(--radius-chip)] border border-hairline bg-well px-2 font-mono text-[11px] font-medium text-ink-secondary sm:inline-flex"
            title={resolvedTimeZone}
          >
            {formatClockWithShortTz(clockNow, resolvedTimeZone)}
          </span>

          {auth.user.isAdmin && (
            <a
              href="/hangfire"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm hidden no-underline sm:inline-flex"
            >
              Sync Queue
              <span aria-hidden="true" className="text-[12px] text-ink-muted">
                ↗
              </span>
            </a>
          )}

          {supportsInspector && (
            <button
              type="button"
              onClick={() => setMobileInspectorOpen(true)}
              className="btn btn-sm lg:hidden"
            >
              Details
            </button>
          )}

          <AccountMenu
            user={auth.user}
            signingOut={signingOut}
            accountActive={activeTab === 'settings' && settingsSection === 'account'}
            onOpenAccount={openAccountSettings}
            onLogout={() => void handleLogout()}
          />
        </div>
      </header>

      {/* 3-Column Workspace Shell */}
      <div
        className={`grid min-h-0 flex-1 grid-cols-1 ${
          showDesktopInspector
            ? 'lg:grid-cols-[220px_minmax(0,1fr)_300px]'
            : 'lg:grid-cols-[220px_minmax(0,1fr)]'
        }`}
      >
        {/* Left Rail (Desktop) */}
        <aside className="hidden min-h-0 overflow-hidden border-r border-hairline bg-surface lg:block">
          {renderSidebarContent(false)}
        </aside>

        {/* Center Corridor */}
        <main id="main-content" className="flex min-h-0 min-w-0 flex-col overflow-y-auto bg-canvas">
          {visibleError && (
            <div className="border-b border-hairline px-3 py-2">
              <AlertNotice
                tone="error"
                dismissLabel="Dismiss error"
                onDismiss={() => {
                  setActionError(null);
                  if (workspaceErrorMessage) setDismissedQueryError(workspaceErrorMessage);
                }}
                actions={
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setDismissedQueryError(null);
                      void invalidateWorkspaceQueries(queryClient);
                    }}
                    className="btn btn-sm"
                  >
                    Retry
                  </button>
                }
              >
                {visibleError}
              </AlertNotice>
            </div>
          )}

          <FailureAlertsBanner
            polls={polls}
            retryingIds={retryingIds}
            onRetry={handleRetrySync}
            onOpenSources={openCalendarsSettings}
            onInspectPoll={handleInspectPoll}
          />

          {calendars && !hasAnyCalendarSource && (
            <div className="border-b border-hairline px-3 py-2">
              <AlertNotice
                tone="info"
                actions={
                  <button
                    type="button"
                    onClick={openCalendarsSettings}
                    className="btn btn-primary btn-sm"
                  >
                    Connect calendar
                  </button>
                }
              >
                No calendars connected yet. Add Google Calendar or an{' '}
                <code className="font-mono text-accent-text">.ics</code> feed to sync availability.
              </AlertNotice>
            </div>
          )}

          <div
            id={`tabpanel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            className="min-h-0 flex-1"
          >
            {activeTab === 'calendar' && (
              <CalendarWorkspace
                pollGroups={pollGroups}
                calendars={calendars}
                settings={settings}
                lens={calendarLens}
                anchorDateKey={calendarAnchorDate}
                highlightedPollId={highlightedPollId}
                view={calendarView}
                onChangeView={setCalendarView}
                hiddenCalendarKeys={hiddenCalendarKeys}
                onClearHiddenCalendars={handleClearHiddenCalendars}
                selectedItem={selectedScheduleItem}
                onSelectItem={handleInspectScheduleItem}
                inspectorOpen={inspectorPreference}
                onToggleInspector={() => setInspectorPreference((v) => !v)}
                onChangeLens={setCalendarLens}
                onChangeAnchorDateKey={setCalendarAnchorDate}
                onHighlightPoll={setHighlightedPollId}
                onRetryPoll={handleRetrySync}
              />
            )}

            {activeTab === 'polls' && (
              <PollsPanel
                polls={polls}
                pollGroups={pollGroups}
                calendars={calendars}
                settings={settings}
                defaultName={auth.user.displayName}
                defaultEmail={auth.user.email}
                retryingIds={retryingIds}
                lens={calendarLens}
                filter={pollsFilter}
                onChangeFilter={setPollsFilter}
                selectedPollId={selectedPollId}
                onSelectPoll={handleInspectPoll}
                onOpenAddPoll={handleOpenAddPoll}
                recentlySyncedPollIds={recentlySyncedPollIds}
                inspectorOpen={inspectorPreference}
                onToggleInspector={() => setInspectorPreference((v) => !v)}
              />
            )}

            {activeTab === 'settings' &&
              (settings ? (
                <SettingsPanel
                  user={auth.user}
                  settings={settings}
                  calendars={calendars}
                  oauthError={oauthError}
                  onDismissOAuthError={() => setOauthError(null)}
                  onAccountDeleted={handleAccountDeleted}
                  section={settingsSection}
                  onChangeSection={setSettingsSection}
                />
              ) : (
                <div
                  role="status"
                  className="flex items-center justify-center py-16 text-[13px] text-ink-muted"
                >
                  Loading settings…
                </div>
              ))}

            {activeTab === 'users' && auth.user.isAdmin && (
              <AdminUsersPanel currentUserId={auth.user.id} />
            )}
          </div>
        </main>

        {/* Tier-1 Right Details Inspector (Desktop) */}
        {showDesktopInspector && (
          <aside
            aria-label="Details inspector"
            className="hidden min-h-0 overflow-hidden border-l border-hairline bg-surface lg:block"
          >
            {renderInspector(() => setInspectorPreference(false))}
          </aside>
        )}
      </div>

      {/* Slim Workspace Footer */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-hairline bg-surface px-3 py-1.5 text-[11px] text-ink-muted">
        <div className="flex items-center gap-3">
          <a href="/privacy" className="text-ink-secondary hover:text-accent-text hover:underline">
            Privacy Policy
          </a>
          <span aria-hidden="true">·</span>
          <a href="/terms" className="text-ink-secondary hover:text-accent-text hover:underline">
            Terms of Service
          </a>
        </div>
        <span
          className="num font-mono text-[11px] text-ink-muted"
          title={appVersion.title}
          data-testid="app-version"
        >
          MeetMesh {appVersion.label}
          {appVersion.commit ? ` · ${appVersion.commit}` : ''}
        </span>
      </footer>

      {/* Mobile (<1024px) Left Navigation Sheet */}
      <SlideOverSheet
        open={mobileNavOpen}
        title="Workspace"
        side="left"
        widthClassName="w-[260px] max-w-full"
        closeLabel="Close navigation menu"
        onClose={() => setMobileNavOpen(false)}
      >
        <div className="-m-4 h-[calc(100%+2rem)]">{renderSidebarContent(true)}</div>
      </SlideOverSheet>

      {/* Mobile (<1024px) Right Details Inspector Sheet */}
      <SlideOverSheet
        open={mobileInspectorOpen && supportsInspector}
        title="Details"
        side="right"
        widthClassName="w-[340px] max-w-full"
        closeLabel="Close details"
        onClose={() => setMobileInspectorOpen(false)}
      >
        <div className="-m-4 h-[calc(100%+2rem)]">{renderInspector()}</div>
      </SlideOverSheet>

      {/* Tier-2 Slide-Over Sheet: + Add Poll */}
      <SlideOverSheet
        open={addPollSheet.open}
        title="Add poll"
        subtitle="Connect a LettuceMeet, Datumprikker, or Timeful scheduling poll."
        closeLabel="Close add poll form"
        onClose={() => setAddPollSheet((prev) => ({ ...prev, open: false }))}
      >
        {addPollSheet.open && (
          <AddPollForm
            key={addPollSheet.initialGroupId}
            pollGroups={pollGroups}
            settings={settings}
            defaultName={auth.user.displayName}
            defaultEmail={auth.user.email}
            initialGroupId={addPollSheet.initialGroupId}
            onAdded={() => setAddPollSheet((prev) => ({ ...prev, open: false }))}
            onCancel={() => setAddPollSheet((prev) => ({ ...prev, open: false }))}
          />
        )}
      </SlideOverSheet>

      {/* Tier-2 Slide-Over Sheet: Edit Poll */}
      <SlideOverSheet
        open={editingPoll !== null}
        title={
          editingPoll
            ? `Edit poll — ${editingPoll.title ?? editingPoll.externalPollId}`
            : 'Edit poll'
        }
        subtitle={editingPoll ? `${editingPoll.provider} · Assign group & overrides` : undefined}
        closeLabel="Close edit poll form"
        onClose={() => setEditingPollId(null)}
      >
        {editingPoll && (
          <PollEditDrawer
            key={editingPoll.id}
            poll={editingPoll}
            pollGroups={pollGroups}
            settings={settings}
            defaultName={auth.user.displayName}
            defaultEmail={auth.user.email}
            onCancel={() => setEditingPollId(null)}
            onSaved={async () => {
              setEditingPollId(null);
              await invalidatePollsAndGroups(queryClient);
            }}
          />
        )}
      </SlideOverSheet>

      {/* Tier-3 Confirmation Dialog: Delete Poll */}
      <ConfirmDialog
        open={pendingDeletePoll !== null}
        title="Delete tracked poll?"
        description={
          pendingDeletePoll
            ? `Stop tracking "${pendingDeletePoll.title ?? pendingDeletePoll.externalPollId}" (${pendingDeletePoll.provider})? Existing votes already submitted on ${pendingDeletePoll.provider} will not be removed.`
            : ''
        }
        confirmLabel="Delete poll"
        busy={pendingDeletePoll !== null && busyPollIds.has(pendingDeletePoll.id)}
        onConfirm={() => void handleConfirmDeletePoll()}
        onCancel={() => setPendingDeletePoll(null)}
      />
    </div>
  );
}
