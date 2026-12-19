import { AlertTriangle, Calendar, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import type { SyncedPollDto } from '../types';
import { isSafeHttpUrl } from '../utils/pollUrl';

interface Props {
  polls: SyncedPollDto[];
  retryingIds: Set<string>;
  onRetry: (pollId: string) => void;
  onOpenSources?: () => void;
}

export function FailureAlertsBanner({ polls, retryingIds, onRetry, onOpenSources }: Props) {
  const failingPolls = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  );

  if (failingPolls.length === 0) {
    return null;
  }

  return (
    <section
      role="alert"
      aria-live="polite"
      aria-label="Sync Failure Alerts"
      className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 shadow-lg shadow-rose-950/20"
    >
      <div className="mb-2.5 flex items-center gap-2 text-rose-300">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <h2 className="text-xs font-semibold tracking-wide uppercase">
          {failingPolls.length} Sync {failingPolls.length === 1 ? 'Issue' : 'Issues'}
        </h2>
      </div>

      <div className="space-y-3">
        {failingPolls.map((poll) => {
          const isActionRequired = poll.syncStatus === 'ActionRequired';
          const isCalendarIssue =
            poll.lastErrorCode === 'CalendarAuthFailed' ||
            poll.lastErrorCode === 'CalendarNotConnected';
          const isRetrying = retryingIds.has(poll.id);
          const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;

          return (
            <div
              key={poll.id}
              className="flex flex-col gap-3 rounded-lg border border-rose-500/25 bg-slate-900/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                      isActionRequired
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                        : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                    }`}
                  >
                    {isActionRequired ? (
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {poll.syncStatus}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
                    {poll.provider}
                  </span>
                  {poll.lastErrorCode !== 'None' && (
                    <span className="font-mono text-xs text-rose-300/90">{poll.lastErrorCode}</span>
                  )}
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 truncate text-sm font-medium text-slate-100 hover:text-indigo-300"
                    >
                      {poll.title ?? poll.externalPollId}
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="truncate text-sm font-medium text-slate-100">
                      {poll.title ?? poll.externalPollId}
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-300">
                  {poll.lastErrorMessage ?? 'Sync failed unexpectedly.'}
                </p>
                <p className="text-xs text-slate-500">
                  Failed attempts: {poll.consecutiveFailures} · Updated{' '}
                  {new Date(poll.updatedAt).toLocaleString()}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {isCalendarIssue && onOpenSources && (
                  <button
                    type="button"
                    onClick={onOpenSources}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-indigo-500"
                  >
                    <Calendar className="h-4 w-4" aria-hidden="true" />
                    {poll.lastErrorCode === 'CalendarAuthFailed'
                      ? 'Reconnect Calendar'
                      : 'Manage Calendars'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isRetrying}
                  onClick={() => onRetry(poll.id)}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {isRetrying ? 'Retrying…' : 'Retry Sync'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
