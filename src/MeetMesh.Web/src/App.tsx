import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CalendarClock,
  Link2,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { setUnauthorizedHandler } from './api/mutator';
import { invalidatePollsAndGroups, invalidateWorkspaceQueries } from './api/queryClient';
import { AdminUsersPanel } from './components/AdminUsersPanel';
import { FailureAlertsBanner } from './components/FailureAlertsBanner';
import { LandingPage } from './components/LandingPage';
import { LoginView } from './components/LoginView';
import { PollsPanel } from './components/PollsPanel';
import { CalendarSourcesDrawer } from './components/schedule/CalendarSourcesDrawer';
import { CalendarWorkspace, type GroupLens } from './components/schedule/CalendarWorkspace';
import {
  getDateKeyForInstant,
  getTodayDateKey,
  resolveSafeTimeZone,
} from './components/schedule/scheduleUtils';
import { SettingsPanel } from './components/SettingsPanel';
import {
  parseHashToken,
  TokenActionView,
  type ParsedHashToken,
} from './components/TokenActionView';
import { getGetMeQueryKey, useGetMe, useLogout } from './generated/endpoints/auth/auth';
import {
  getGetCalendarScheduleQueryKey,
  useGetCalendars,
} from './generated/endpoints/calendars/calendars';
import { useGetPollGroups } from './generated/endpoints/poll-groups/poll-groups';
import { useGetPolls, useRetrySyncPoll } from './generated/endpoints/polls/polls';
import { useGetSettings } from './generated/endpoints/settings/settings';
import type { AuthStateDto, SyncedPollDto } from './types';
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

export function App() {
  const appVersion = getAppVersionDisplay();
  const queryClient = useQueryClient();
  const [pathname, setPathname] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('calendarError') || params.get('calendar') === 'connected') {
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
  const [activeTab, setActiveTab] = useState<Tab>('calendar');
  const [sourcesDrawerOpen, setSourcesDrawerOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('calendarError') || params.get('calendar') === 'connected');
  });
  const [calendarLens, setCalendarLens] = useState<GroupLens>('all');
  const [calendarAnchorDate, setCalendarAnchorDate] = useState<string>(() =>
    getTodayDateKey(resolveSafeTimeZone(null)),
  );
  const [highlightedPollId, setHighlightedPollId] = useState<string | null>(null);
  const [editPollIdOnOpen, setEditPollIdOnOpen] = useState<string | null>(null);

  const [retryingIds, setRetryingIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [dismissedQueryError, setDismissedQueryError] = useState<string | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(() => {
    const calErr = new URLSearchParams(window.location.search).get('calendarError');
    return calErr ? mapOAuthErrorCode(calErr) : null;
  });
  const [signingOut, setSigningOut] = useState(false);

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

  const meQuery = useGetMe();
  const auth = meQuery.data ?? null;
  const isAuthenticated = Boolean(auth?.authenticated && auth.user);

  const effectivePathname =
    isAuthenticated && pathname === '/login'
      ? '/app'
      : auth !== null && !isAuthenticated && isWorkspacePath(pathname)
        ? '/login'
        : pathname;

  const isAppRoute = isWorkspacePath(effectivePathname);
  const isLoginRoute = effectivePathname === '/login';
  const workspaceQueriesEnabled = isAuthenticated && isAppRoute;

  useEffect(() => {
    if (normalizePathname(window.location.pathname) !== effectivePathname) {
      window.history.replaceState(null, '', effectivePathname);
    }
  }, [effectivePathname]);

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
  const logoutMutation = useLogout();
  const prevPollStatesRef = useRef<Map<string, { status: string; lastSyncedAt: string | null }> | null>(
    null,
  );

  // Invalidate cached calendar schedules when a background poll finishes syncing
  useEffect(() => {
    const currentPolls = pollsQuery.data;
    if (!currentPolls) return;

    const nextMap = new Map<string, { status: string; lastSyncedAt: string | null }>();
    let anyCompletedSync = false;
    const prevMap = prevPollStatesRef.current;

    for (const poll of currentPolls) {
      const nextState = { status: poll.syncStatus, lastSyncedAt: poll.lastSyncedAt ?? null };
      nextMap.set(poll.id, nextState);
      if (prevMap) {
        const prev = prevMap.get(poll.id);
        const wasInFlight = prev?.status === 'Pending' || prev?.status === 'Syncing';
        const isDone = poll.syncStatus !== 'Pending' && poll.syncStatus !== 'Syncing';
        if ((wasInFlight && isDone) || (prev && prev.lastSyncedAt !== nextState.lastSyncedAt)) {
          anyCompletedSync = true;
        }
      }
    }

    prevPollStatesRef.current = nextMap;
    if (anyCompletedSync) {
      void queryClient.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() });
    }
  }, [pollsQuery.data, queryClient]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('calendarError') || params.get('calendar') === 'connected') {
      window.history.replaceState({}, '', '/app');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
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
      setSessionExpiredNotice(false);
      setAccountDeletedNotice(false);
      setActiveTab('calendar');
      queryClient.clear();
      queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
      navigateTo('/login', true);
    }
  };

  const handleViewPollInCalendar = (poll: SyncedPollDto) => {
    const timeZone = resolveSafeTimeZone(settings?.timeZoneId);
    const targetDateKey = getDateKeyForInstant(
      poll.earliestCandidateStartAt,
      timeZone,
    );
    if (targetDateKey) {
      setCalendarAnchorDate(targetDateKey);
    }
    setCalendarLens(poll.pollGroupId ?? 'all');
    setHighlightedPollId(poll.id);
    setActiveTab('calendar');
  };

  const handleEditPollFromCalendar = (pollId: string) => {
    setEditPollIdOnOpen(pollId);
    setActiveTab('polls');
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

  if (!isAppRoute && !isLoginRoute) {
    return (
      <LandingPage
        isAuthenticated={isAuthenticated}
        onSignIn={() => navigateTo('/login')}
        onOpenWorkspace={() => navigateTo('/app')}
      />
    );
  }

  if (!isAuthenticated) {
    if (meQuery.isError && !auth) {
      const errMsg =
        meQuery.error instanceof Error ? meQuery.error.message : 'Could not reach MeetMesh API.';
      return (
        <div role="alert" className="flex min-h-screen items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-rose-500/30 bg-slate-900 p-6 text-center">
            <h1 className="text-lg font-semibold text-white">MeetMesh Unavailable</h1>
            <p className="mt-2 text-sm text-rose-300">{errMsg}</p>
            <button
              type="button"
              onClick={() => void meQuery.refetch()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </button>
          </div>
        </div>
      );
    }

    if (!auth) {
      return (
        <div
          role="status"
          className="flex min-h-screen items-center justify-center text-sm text-slate-400"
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
        onNavigateHome={() => navigateTo('/')}
      />
    );
  }

  if (!auth?.user) {
    return null;
  }

  const polls = pollsQuery.data ?? [];
  const pollGroups = pollGroupsQuery.data ?? [];
  const calendars = calendarsQuery.data ?? null;
  const settings = settingsQuery.data ?? null;

  const hasAnyCalendarSource =
    calendars !== null &&
    (calendars.isConnected || calendars.subscriptions.some((s) => s.isEnabled));

  const failingPollsCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;

  const tabs = [
    { key: 'calendar' as const, label: 'Calendar', Icon: Calendar, badge: null as number | null },
    {
      key: 'polls' as const,
      label: 'Polls',
      Icon: Link2,
      badge: failingPollsCount > 0 ? failingPollsCount : null,
    },
    { key: 'settings' as const, label: 'Settings', Icon: Settings, badge: null as number | null },
    ...(auth.user.isAdmin
      ? [{ key: 'users' as const, label: 'Users', Icon: Users, badge: null as number | null }]
      : []),
  ];

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
                <CalendarClock className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <span className="font-bold tracking-tight text-white">MeetMesh</span>
            </div>

            <nav aria-label="Workspace sections" className="hidden md:block">
              <div role="tablist" className="flex items-center gap-1">
                {tabs.map(({ key, label, Icon, badge }) => {
                  const selected = activeTab === key;
                  return (
                    <button
                      key={key}
                      id={`tab-${key}`}
                      role="tab"
                      type="button"
                      aria-selected={selected}
                      aria-controls={`tabpanel-${key}`}
                      onClick={() => {
                        setEditPollIdOnOpen(null);
                        setActiveTab(key);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                        selected
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {label}
                      {badge !== null && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            key === 'polls'
                              ? 'bg-rose-500/25 text-rose-200'
                              : selected
                                ? 'bg-indigo-500/50 text-white'
                                : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {auth.user.isAdmin && (
              <a
                href="/hangfire"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Activity className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Sync Queue
              </a>
            )}
            <span
              className="hidden items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 sm:inline-flex"
              title={auth.user.email}
            >
              <Shield className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              {auth.user.displayName}
            </span>
            <button
              type="button"
              disabled={signingOut}
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav
          aria-label="Workspace sections mobile"
          className="flex items-center gap-1 overflow-x-auto border-t border-slate-800/80 px-4 py-2 md:hidden"
        >
          {tabs.map(({ key, label, Icon, badge }) => {
            const selected = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={selected ? 'page' : undefined}
                onClick={() => {
                  setEditPollIdOnOpen(null);
                  setActiveTab(key);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  selected
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
                {badge !== null && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      key === 'polls'
                        ? 'bg-rose-500/25 text-rose-200'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 py-5 sm:px-6">
        {visibleError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{visibleError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setDismissedQueryError(null);
                  void invalidateWorkspaceQueries(queryClient);
                }}
                className="rounded-lg border border-rose-500/40 bg-rose-900/40 px-2.5 py-1 text-xs font-medium text-rose-100 hover:bg-rose-900/70"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  if (workspaceErrorMessage) setDismissedQueryError(workspaceErrorMessage);
                }}
                aria-label="Dismiss error"
                className="rounded-lg p-1 text-rose-300 hover:bg-rose-900/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <FailureAlertsBanner
          polls={polls}
          retryingIds={retryingIds}
          onRetry={handleRetrySync}
          onOpenSources={() => setSourcesDrawerOpen(true)}
        />

        {calendars && !hasAnyCalendarSource && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-950/25 px-4 py-3">
            <span className="text-sm text-indigo-200">
              No calendars connected yet. Add Google Calendar or an <code className="text-indigo-300">.ics</code> feed to sync availability.
            </span>
            <button
              type="button"
              onClick={() => setSourcesDrawerOpen(true)}
              className="shrink-0 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Connect Calendar
            </button>
          </div>
        )}

        <div id={`tabpanel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
          {activeTab === 'calendar' && (
            <CalendarWorkspace
              pollGroups={pollGroups}
              calendars={calendars}
              settings={settings}
              defaultName={auth.user.displayName}
              defaultEmail={auth.user.email}
              retryingIds={retryingIds}
              lens={calendarLens}
              anchorDateKey={calendarAnchorDate}
              highlightedPollId={highlightedPollId}
              onChangeLens={setCalendarLens}
              onChangeAnchorDateKey={setCalendarAnchorDate}
              onHighlightPoll={setHighlightedPollId}
              onRetryPoll={handleRetrySync}
              onEditPoll={handleEditPollFromCalendar}
              onOpenSources={() => setSourcesDrawerOpen(true)}
            />
          )}

          {activeTab === 'polls' && (
            <PollsPanel
              key={editPollIdOnOpen ?? 'polls'}
              polls={polls}
              pollGroups={pollGroups}
              calendars={calendars}
              settings={settings}
              defaultName={auth.user.displayName}
              defaultEmail={auth.user.email}
              retryingIds={retryingIds}
              onRetry={handleRetrySync}
              onViewInCalendar={handleViewPollInCalendar}
              initialEditingPollId={editPollIdOnOpen}
            />
          )}

          {activeTab === 'settings' && settings && (
            <SettingsPanel
              user={auth.user}
              settings={settings}
              calendars={calendars}
              oauthError={oauthError}
              onDismissOAuthError={() => setOauthError(null)}
              onAccountDeleted={handleAccountDeleted}
            />
          )}

          {activeTab === 'users' && auth.user.isAdmin && (
            <AdminUsersPanel currentUserId={auth.user.id} />
          )}
        </div>
      </main>

      <footer className="border-t border-slate-900/80 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-4">
            <a
              href="/privacy"
              className="text-xs text-slate-500 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="text-xs text-slate-500 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              Terms of Service
            </a>
          </div>
          <span
            className="text-xs text-slate-500"
            title={appVersion.title}
            data-testid="app-version"
          >
            MeetMesh {appVersion.label}
            {appVersion.commit ? ` · ${appVersion.commit}` : ''}
          </span>
        </div>
      </footer>

      <CalendarSourcesDrawer
        open={sourcesDrawerOpen}
        summary={calendars}
        oauthError={oauthError}
        onDismissOAuthError={() => setOauthError(null)}
        onClose={() => setSourcesDrawerOpen(false)}
      />
    </div>
  );
}
