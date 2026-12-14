import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../api';
import type { PollAttemptSummaryDto } from '../../types';

interface Props {
  pollId: string;
  pollUpdatedAt: string;
}

export function PollHistoryDrawer({ pollId, pollUpdatedAt }: Props) {
  const [attempts, setAttempts] = useState<PollAttemptSummaryDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getPollAttempts(pollId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setAttempts(data);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to load sync history.');
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [pollId, pollUpdatedAt, reloadTick]);

  const handleRetry = () => {
    setLoading(true);
    setError(null);
    setReloadTick((t) => t + 1);
  };

  return (
    <div className="mt-3 border-t border-slate-800 pt-3">
      <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">
        Recent Sync Attempts
      </h4>

      {loading && attempts === null ? (
        <p role="status" className="text-xs text-slate-400">
          Loading sync history…
        </p>
      ) : error ? (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs text-rose-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-950/40 px-2 py-1 text-xs text-rose-200 hover:bg-rose-900/40"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : !attempts || attempts.length === 0 ? (
        <p className="text-xs text-slate-500">No recorded sync attempts yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 pr-3">Started</th>
                <th className="py-1 pr-3">Status</th>
                <th className="py-1 pr-3">Slots</th>
                <th className="py-1">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-300">
              {attempts.map((a) => (
                <tr key={a.id}>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    {new Date(a.startedAt).toLocaleString()}
                  </td>
                  <td className="py-1.5 pr-3">{a.status}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    {a.slotsMarkedAvailable}/{a.slotsEvaluated}
                    {a.slotsMarkedMaybe > 0 ? ` (+${a.slotsMarkedMaybe} maybe)` : ''}
                  </td>
                  <td className="py-1.5 text-slate-400">{a.errorMessage ?? 'OK'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
