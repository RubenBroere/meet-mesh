import type { SyncedPollDto } from '../types';
import { isSafeHttpUrl } from '../utils/pollUrl';
import { StatusChip } from './ui/StatusChip';

interface Props {
  polls: SyncedPollDto[];
  retryingIds: Set<string>;
  onRetry: (pollId: string) => void;
  onOpenSources?: () => void;
  onInspectPoll?: (poll: SyncedPollDto) => void;
}

export function FailureAlertsBanner({
  polls,
  retryingIds,
  onRetry,
  onOpenSources,
  onInspectPoll,
}: Props) {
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
      className="divide-y divide-hairline border-b border-border-strong border-l-[3px] border-l-conflict-bar bg-surface"
    >
      {failingPolls.map((poll) => {
        const isActionRequired = poll.syncStatus === 'ActionRequired';
        const isCalendarIssue =
          poll.lastErrorCode === 'CalendarAuthFailed' ||
          poll.lastErrorCode === 'CalendarNotConnected';
        const isRetrying = retryingIds.has(poll.id);
        const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
        const pollLabel = poll.title ?? poll.externalPollId;

        return (
          <div
            key={poll.id}
            className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone={isActionRequired ? 'maybe' : 'conflict'}>
                  {isActionRequired ? 'Action required' : 'Failed'}
                </StatusChip>
                {poll.lastErrorCode !== 'None' && (
                  <span className="font-mono text-[11px] text-conflict-ink">
                    {poll.lastErrorCode}
                  </span>
                )}
                {safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 truncate text-[13px] font-medium text-ink-primary hover:text-accent-text"
                  >
                    <span className="truncate">{pollLabel}</span>
                    <span aria-hidden="true" className="text-[12px] text-ink-muted">
                      ↗
                    </span>
                  </a>
                ) : (
                  <span className="truncate text-[13px] font-medium text-ink-primary">
                    {pollLabel}
                  </span>
                )}
                <span className="text-[11px] text-ink-muted">{poll.provider}</span>
              </div>
              <p className="text-[12px] text-ink-secondary">
                {poll.lastErrorMessage ?? 'Sync failed unexpectedly.'}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {isCalendarIssue && onOpenSources && (
                <button
                  type="button"
                  onClick={onOpenSources}
                  className="btn btn-primary btn-sm"
                >
                  {poll.lastErrorCode === 'CalendarAuthFailed'
                    ? 'Reconnect Calendar'
                    : 'Manage Calendars'}
                </button>
              )}
              {onInspectPoll && (
                <button
                  type="button"
                  onClick={() => onInspectPoll(poll)}
                  className="btn btn-sm"
                >
                  Inspect
                </button>
              )}
              <button
                type="button"
                disabled={isRetrying}
                onClick={() => onRetry(poll.id)}
                className="btn btn-danger btn-sm"
              >
                {isRetrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
