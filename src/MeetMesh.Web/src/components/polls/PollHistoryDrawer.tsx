import { useEffect } from 'react';
import { useGetPollAttempts } from '../../generated/endpoints/polls/polls';
import { formatHourMinute } from '../schedule/scheduleUtils';
import { AlertNotice } from '../ui/AlertNotice';

interface Props {
  pollId: string;
  pollUpdatedAt: string;
  timeZone?: string;
}

export function PollHistoryDrawer({ pollId, pollUpdatedAt, timeZone = 'UTC' }: Props) {
  const attemptsQuery = useGetPollAttempts(pollId);

  useEffect(() => {
    void attemptsQuery.refetch();
    // Refetch sync history whenever the parent poll updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollUpdatedAt]);

  const attempts = attemptsQuery.data ?? null;
  const rawError: unknown = attemptsQuery.error;
  const error =
    rawError instanceof Error
      ? rawError.message
      : rawError
        ? 'Failed to load sync history.'
        : null;

  return (
    <div className="space-y-2 border-t border-hairline pt-3">
      <h4 className="micro-heading">Sync history</h4>

      {attemptsQuery.isPending && attempts === null ? (
        <p role="status" className="text-[12px] text-ink-muted">
          Loading sync history…
        </p>
      ) : error ? (
        <AlertNotice
          tone="error"
          actions={
            <button
              type="button"
              onClick={() => void attemptsQuery.refetch()}
              className="btn btn-sm"
            >
              Retry
            </button>
          }
        >
          {error}
        </AlertNotice>
      ) : !attempts || attempts.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No recorded sync attempts yet.</p>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-control)] border border-hairline bg-canvas">
          {attempts.map((a) => {
            const isFailure = a.status === 'Failed' || a.status === 'ActionRequired';
            return (
              <div
                key={a.id}
                className="border-b border-hairline px-2.5 py-1.5 font-mono text-[11px] leading-[15px] last:border-b-0 num"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-ink-muted"
                    title={new Date(a.startedAt).toLocaleString()}
                  >
                    {formatHourMinute(a.startedAt, timeZone)}
                  </span>
                  <span
                    className={
                      isFailure
                        ? 'text-conflict-ink'
                        : a.status === 'Synced'
                          ? 'text-available-ink'
                          : 'text-ink-secondary'
                    }
                  >
                    {a.status === 'ActionRequired' ? 'Action req.' : a.status}
                  </span>
                  <span className="text-ink-primary">
                    {a.slotsMarkedAvailable}/{a.slotsEvaluated}
                    {a.slotsMarkedMaybe > 0 ? `+${a.slotsMarkedMaybe}` : ''}
                  </span>
                </div>
                {a.errorMessage && (
                  <p className="mt-0.5 truncate font-sans text-[11px] text-conflict-ink" title={a.errorMessage}>
                    {a.errorMessage}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
