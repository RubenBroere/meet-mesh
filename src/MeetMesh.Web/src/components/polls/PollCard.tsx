import type { ReactNode } from 'react';
import {
  Archive,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  KeyRound,
  Layers,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { PollGroupDto, PollSyncStatus, SyncedPollDto, UserSettingsDto } from '../../types';
import { isSafeHttpUrl } from '../../utils/pollUrl';
import { PollEditDrawer } from './PollEditDrawer';
import { PollHistoryDrawer } from './PollHistoryDrawer';

interface Props {
  poll: SyncedPollDto;
  pollGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  isExpanded: boolean;
  isEditing: boolean;
  isRetrying: boolean;
  isBusy: boolean;
  onRetry: (pollId: string) => void;
  onToggleEdit: (pollId: string) => void;
  onToggleExpand: (pollId: string) => void;
  onToggleEnabled: (poll: SyncedPollDto) => void;
  onRequestDelete: (poll: SyncedPollDto) => void;
  onViewInCalendar?: (poll: SyncedPollDto) => void;
  onEditSaved: () => Promise<void>;
  dragHandle?: ReactNode;
  treeConnector?: ReactNode;
  hideGroupBadge?: boolean;
  isDragging?: boolean;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function StatusBadge({ status }: { status: PollSyncStatus }) {
  const styles: Record<PollSyncStatus, string> = {
    Synced: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
    Pending: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
    Syncing: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30',
    Failed: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
    ActionRequired: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
    Archived: 'bg-slate-700/40 text-slate-400 ring-slate-600/40',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${styles[status]}`}
    >
      {status === 'Synced' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
      {(status === 'Pending' || status === 'Syncing') && (
        <Clock className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
      )}
      {status === 'Failed' && <XCircle className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'ActionRequired' && <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'Archived' && <Archive className="h-3.5 w-3.5" aria-hidden="true" />}
      {status}
    </span>
  );
}

export function PollCard({
  poll,
  pollGroups,
  settings = null,
  defaultName,
  defaultEmail,
  isExpanded,
  isEditing,
  isRetrying,
  isBusy,
  onRetry,
  onToggleEdit,
  onToggleExpand,
  onToggleEnabled,
  onRequestDelete,
  onViewInCalendar,
  onEditSaved,
  dragHandle,
  treeConnector,
  hideGroupBadge = false,
  isDragging = false,
}: Props) {
  const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
  const pollLabel = poll.title ?? poll.externalPollId;
  const hasBufferOverride = poll.hasBufferBeforeOverride || poll.hasBufferAfterOverride;
  const hasAnyOverride =
    (Boolean(poll.pollGroupId) &&
      (poll.hasParticipantNameOverride ||
        poll.hasParticipantEmailOverride ||
        poll.hasRespectWorkingHoursOverride ||
        poll.hasMarkBufferOverlapAsMaybeOverride)) ||
    hasBufferOverride;

  return (
    <div
      className={`rounded-lg border transition ${
        isDragging
          ? 'border-indigo-500/30 bg-slate-950/25 ring-1 ring-indigo-500/15'
          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
      }`}
    >
      <div className="relative p-3.5">
        {treeConnector}
        <div
          className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
            isDragging ? 'opacity-40' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {dragHandle && <div className="shrink-0">{dragHandle}</div>}
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={poll.syncStatus} />
                {!poll.isEnabled && poll.syncStatus !== 'Archived' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/50 px-2 py-0.5 text-xs font-medium text-slate-300 ring-1 ring-slate-600/50">
                    <Pause className="h-3 w-3" aria-hidden="true" />
                    Paused
                  </span>
                )}
                {safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-white hover:text-indigo-300"
                  >
                    {pollLabel}
                    <ExternalLink className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="font-medium text-white">{pollLabel}</span>
                )}
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                  {poll.provider}
                </span>
                {!hideGroupBadge && poll.pollGroupName && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30">
                    <Layers className="h-3 w-3" aria-hidden="true" />
                    {poll.pollGroupName}
                  </span>
                )}
                {poll.hasProviderToken && (
                  <span
                    className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                    title="Session token saved"
                  >
                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                {poll.latestAttempt && poll.latestAttempt.slotsEvaluated > 0 && (
                  <span className="text-emerald-300/90">
                    {poll.latestAttempt.slotsMarkedAvailable}/{poll.latestAttempt.slotsEvaluated}{' '}
                    available
                    {poll.latestAttempt.slotsMarkedMaybe > 0
                      ? ` · ${poll.latestAttempt.slotsMarkedMaybe} maybe`
                      : ''}
                  </span>
                )}
                {poll.lastSyncedAt && (
                  <span title={new Date(poll.lastSyncedAt).toLocaleString()}>
                    Synced {formatRelativeTime(poll.lastSyncedAt)}
                  </span>
                )}
                {!poll.respectWorkingHours && <span>Calendar only</span>}
                {hasBufferOverride && (
                  <span>
                    Buffers {poll.bufferBeforeMinutes}m / {poll.bufferAfterMinutes}m
                  </span>
                )}
                {hasAnyOverride && <span className="text-amber-300/90">Custom overrides</span>}
              </div>

              {poll.lastErrorMessage && (
                <p className="text-xs text-rose-300">{poll.lastErrorMessage}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {onViewInCalendar && poll.syncStatus !== 'Archived' && (
              <button
                type="button"
                onClick={() => onViewInCalendar(poll)}
                aria-label={`View ${pollLabel} on calendar`}
                title={
                  poll.earliestCandidateStartAt
                    ? 'Jump to poll on calendar'
                    : 'View on calendar'
                }
                className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:border-indigo-500/40 hover:bg-indigo-500/15 hover:text-indigo-300"
              >
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              disabled={isRetrying || isBusy}
              onClick={() => onRetry(poll.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              {poll.syncStatus === 'Failed' || poll.syncStatus === 'ActionRequired'
                ? 'Retry'
                : 'Sync'}
            </button>

            <button
              type="button"
              aria-expanded={isEditing}
              aria-label={`Edit settings for ${pollLabel}`}
              onClick={() => onToggleEdit(poll.id)}
              className={`rounded-lg border p-1.5 transition ${
                isEditing
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="Assign group & poll settings"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {poll.syncStatus !== 'Archived' && (
              <button
                type="button"
                disabled={isBusy}
                aria-label={poll.isEnabled ? `Pause auto-sync for ${pollLabel}` : `Resume auto-sync for ${pollLabel}`}
                onClick={() => onToggleEnabled(poll)}
                className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                title={poll.isEnabled ? 'Pause auto-sync' : 'Resume auto-sync'}
              >
                {poll.isEnabled ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            )}

            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={`Toggle sync history for ${pollLabel}`}
              onClick={() => onToggleExpand(poll.id)}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
              title="Sync history"
            >
              {isExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              disabled={isBusy}
              aria-label={`Delete poll ${pollLabel}`}
              onClick={() => onRequestDelete(poll)}
              className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
              title="Delete poll"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {isEditing && (
        <div className={`px-3.5 pb-3.5 ${isDragging ? 'opacity-40' : ''}`}>
          <PollEditDrawer
            poll={poll}
            pollGroups={pollGroups}
            settings={settings}
            defaultName={defaultName}
            defaultEmail={defaultEmail}
            onCancel={() => onToggleEdit(poll.id)}
            onSaved={onEditSaved}
          />
        </div>
      )}

      {isExpanded && (
        <div className={`px-3.5 pb-3.5 ${isDragging ? 'opacity-40' : ''}`}>
          <PollHistoryDrawer pollId={poll.id} pollUpdatedAt={poll.updatedAt} />
        </div>
      )}
    </div>
  );
}
