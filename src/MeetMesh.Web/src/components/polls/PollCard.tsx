import type { ReactNode } from 'react';
import type { SyncedPollDto } from '../../types';
import { formatHourMinute } from '../schedule/scheduleUtils';
import { getPollStatusChip, StatusChip } from '../ui/StatusChip';

interface Props {
  poll: SyncedPollDto;
  timeZone: string;
  isSelected: boolean;
  isRetrying: boolean;
  isJustSynced?: boolean;
  onSelect: (poll: SyncedPollDto) => void;
  dragHandle?: ReactNode;
  treeConnector?: ReactNode;
  isDragging?: boolean;
  isDropOver?: boolean;
}

export function PollCard({
  poll,
  timeZone,
  isSelected,
  isRetrying,
  isJustSynced = false,
  onSelect,
  dragHandle,
  treeConnector,
  isDragging = false,
  isDropOver = false,
}: Props) {
  const pollLabel = poll.title ?? poll.externalPollId;
  const chip = getPollStatusChip(poll.syncStatus, poll.isEnabled);
  const isSyncing = isRetrying || poll.syncStatus === 'Syncing' || poll.syncStatus === 'Pending';

  const slotRatio =
    poll.latestAttempt && poll.latestAttempt.slotsEvaluated > 0
      ? `${poll.latestAttempt.slotsMarkedAvailable}/${poll.latestAttempt.slotsEvaluated}`
      : '—';

  const lastSyncedLabel = formatHourMinute(poll.lastSyncedAt, timeZone);

  return (
    <div
      className={`poll-tree-row relative border-b border-hairline transition ${
        isDropOver ? 'border-t-2 border-t-accent' : ''
      } ${
        isSelected
          ? 'border-l-2 border-l-accent bg-elevated'
          : 'border-l-2 border-l-transparent bg-canvas hover:bg-elevated'
      } ${isSyncing ? 'sync-sweep' : ''} ${isJustSynced ? 'detent-tick' : ''}`}
    >
      {treeConnector}
      <div
        className={`flex min-h-[44px] items-center gap-2.5 px-3 py-1.5 ${
          isDragging ? 'opacity-30' : ''
        }`}
      >
        {dragHandle && <div className="shrink-0">{dragHandle}</div>}

        <button
          type="button"
          onClick={() => onSelect(poll)}
          aria-pressed={isSelected}
          className="grid min-w-0 flex-1 cursor-pointer grid-cols-[106px_minmax(0,1fr)_auto] items-center gap-2.5 text-left sm:grid-cols-[112px_minmax(0,1fr)_92px_54px_46px]"
        >
          <span className="shrink-0">
            <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
          </span>

          <span className="min-w-0">
            <span className="block truncate text-[13px] leading-[18px] font-medium text-ink-primary">
              {pollLabel}
            </span>
            {poll.lastErrorMessage && (
              <span className="block truncate text-[11px] leading-[15px] text-conflict-ink">
                {poll.lastErrorMessage}
              </span>
            )}
          </span>

          <span className="hidden truncate text-[12px] text-ink-secondary sm:block">
            {poll.provider}
          </span>

          <span
            className="num hidden text-right font-mono text-[11px] font-medium text-ink-secondary sm:block"
            title={
              poll.latestAttempt && poll.latestAttempt.slotsEvaluated > 0
                ? `${poll.latestAttempt.slotsMarkedAvailable} available of ${poll.latestAttempt.slotsEvaluated} slots`
                : 'No evaluated slots yet'
            }
          >
            {slotRatio}
          </span>

          <span
            className="num text-right font-mono text-[11px] font-medium text-ink-muted"
            title={
              poll.lastSyncedAt ? new Date(poll.lastSyncedAt).toLocaleString() : 'Never synced'
            }
          >
            {lastSyncedLabel}
          </span>
        </button>
      </div>
    </div>
  );
}
