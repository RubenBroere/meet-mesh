import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CalendarClock,
  Layers,
  Link2,
  LogIn,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import { setUnauthorizedHandler } from './api/mutator';
import { invalidatePollsAndGroups, invalidateWorkspaceQueries } from './api/queryClient';
import { CalendarPanel } from './components/CalendarPanel';
import { FailureAlertsBanner } from './components/FailureAlertsBanner';
import { PollGroupsPanel } from './components/PollGroupsPanel';
import { PollsPanel } from './components/PollsPanel';
import { SettingsPanel } from './components/SettingsPanel';
import {
  getAntiforgeryToken,
  getGetMeQueryKey,
  useGetMe,
  useLogout,
} from './generated/endpoints/auth/auth';
import { useGetCalendars } from './generated/endpoints/calendars/calendars';
import { useGetPollGroups } from './generated/endpoints/poll-groups/poll-groups';
import { useGetPolls, useRetrySyncPoll } from './generated/endpoints/polls/polls';
import { useGetSettings } from './generated/endpoints/settings/settings';

type Tab = 'polls' | 'groups' | 'calendars' | 'settings';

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

export function App() {
  const queryClient = useQueryClient();
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('calendarError') || params.get('calendar') === 'connected' ? 'calendars' : 'polls';
  });
  const [retryingIds, setRetryingIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [dismissedQueryError, setDismissedQueryError] = useState<string | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(() => {
    const calErr = new URLSearchParams(window.location.search).get('calendarError');
    return calErr ? mapOAuthErrorCode(calErr) : null;
  });
  const [signingOut, setSigningOut] = useState(false);

  const meQuery = useGetMe();
  const auth = meQuery.data ?? null;
  const isAuthenticated = Boolean(auth?.authenticated && auth.user);

  const pollsQuery = useGetPolls(
    { includeArchived: true },
    {
      query: {
        enabled: isAuthenticated,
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
    query: { enabled: isAuthenticated },
  });

  const calendarsQuery = useGetCalendars({
    query: { enabled: isAuthenticated },
  });

  const settingsQuery = useGetSettings({
    query: { enabled: isAuthenticated },
  });

  const retrySyncMutation = useRetrySyncPoll();
  const logoutMutation = useLogout();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('calendarError') || params.get('calendar') === 'connected') {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.setQueryData(getGetMeQueryKey(), { authenticated: false });
      setSessionExpiredNotice(true);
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

  // Top-level POST form submission with antiforgery token so OIDC RP-initiated logout redirects cleanly to Keycloak
  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const { token, formFieldName } = await getAntiforgeryToken();
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/api/auth/logout';
      form.style.display = 'none';

      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = formFieldName;
      input.value = token;
      form.appendChild(input);

      document.body.appendChild(form);
      form.submit();
    } catch {
      try {
        await logoutMutation.mutateAsync();
      } catch {
        // Ignore network errors during fallback logout
      }
      window.location.href = '/';
    }
  };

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
      <div role="status" className="flex min-h-screen items-center justify-center text-sm text-slate-400">
        Loading MeetMesh…
      </div>
    );
  }

  if (!auth.authenticated || !auth.user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <CalendarClock className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">MeetMesh</h1>
              <p className="text-xs text-slate-400">Calendar &amp; Poll Auto-Sync</p>
            </div>
          </div>

          {sessionExpiredNotice && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200"
            >
              Your session has expired. Please sign in again to continue.
            </div>
          )}

          <p className="text-sm leading-relaxed text-slate-300">
            Keep your <span className="font-medium text-white">LettuceMeet</span>,{' '}
            <span className="font-medium text-white">Datumprikker</span>, and{' '}
            <span className="font-medium text-white">Timeful</span> availability mirrored with your Google Calendar and subscribed iCalendar (<code className="text-indigo-300">.ics</code>) feeds automatically.
          </p>

          <a
            href="/api/auth/login"
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Sign in with Keycloak
          </a>
        </div>
      </div>
    );
  }

  const polls = pollsQuery.data ?? [];
  const pollGroups = pollGroupsQuery.data ?? [];
  const calendars = calendarsQuery.data ?? null;
  const settings = settingsQuery.data ?? null;

  const hasAnyCalendarSource =
    calendars !== null &&
    (calendars.isConnected || calendars.subscriptions.some((s) => s.isEnabled));

  const tabs = [
    { key: 'polls' as const, label: 'Synced Polls', Icon: Link2 },
    {
      key: 'groups' as const,
      label: `Poll Groups${pollGroups.length > 0 ? ` (${pollGroups.length})` : ''}`,
      Icon: Layers,
    },
    { key: 'calendars' as const, label: 'Calendars', Icon: Calendar },
    { key: 'settings' as const, label: 'Working Hours & Alerts', Icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <CalendarClock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-white">MeetMesh</span>
              </div>
              <p className="text-xs text-slate-400">{auth.user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {auth.user.isAdmin && (
              <a
                href="/hangfire"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Activity className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Hangfire Queue
              </a>
            )}
            <span className="hidden items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 sm:inline-flex">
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
      </header>

      <main id="main-content" className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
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
        />

        {calendars && !hasAnyCalendarSource && (
          <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-950/25 p-4 sm:flex-row sm:items-center">
            <div className="text-sm text-indigo-200">
              <strong className="text-white">Connect a calendar</strong> (Google Calendar OAuth or a subscribed{' '}
              <code className="text-indigo-300">.ics</code> URL) to enable automatic free/busy syncing for your polls.
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('calendars')}
              className="shrink-0 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Go to Calendars
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <nav
          aria-label="Workspace sections"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3"
        >
          <div role="tablist" className="flex flex-wrap gap-2">
            {tabs.map(({ key, label, Icon }) => {
              const selected = activeTab === key;
              return (
                <button
                  key={key}
                  id={`tab-${key}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`tabpanel-${key}`}
                  onClick={() => setActiveTab(key)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                    selected
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/70 px-3 py-1 text-xs text-slate-400">
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Booking Links — Phase 3
          </span>
        </nav>

        <div id={`tabpanel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
          {activeTab === 'polls' && (
            <PollsPanel
              polls={polls}
              pollGroups={pollGroups}
              defaultName={auth.user.displayName}
              defaultEmail={auth.user.email}
              retryingIds={retryingIds}
              onRetry={handleRetrySync}
            />
          )}

          {activeTab === 'groups' && (
            <PollGroupsPanel
              groups={pollGroups}
              polls={polls}
              calendars={calendars}
              settings={settings}
            />
          )}

          {activeTab === 'calendars' && (
            <CalendarPanel
              summary={calendars}
              oauthError={oauthError}
              onDismissOAuthError={() => setOauthError(null)}
            />
          )}

          {activeTab === 'settings' && settings && <SettingsPanel settings={settings} />}
        </div>
      </main>
    </div>
  );
}
