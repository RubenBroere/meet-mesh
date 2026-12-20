import type {
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
  SyncedPollDto,
} from '../types';
import { isSafeHttpUrl } from '../utils/pollUrl';
import { PollHistoryDrawer } from './polls/PollHistoryDrawer';
import {
  formatDateTimeRange,
  formatEvaluationStatus,
  formatExclusionReason,
  formatHourMinute,
  formatVoteLabel,
  getCalendarAccent,
  getGroupDotColor,
} from './schedule/scheduleUtils';
import { KeyValueList, type KeyValueItem } from './ui/KeyValueList';
import { getPollStatusChip, getVoteChip, StatusChip } from './ui/StatusChip';

export type InspectedItem =
  | { kind: 'event'; event: ScheduleCalendarEventDto; activeGroupName: string | null }
  | { kind: 'pollSlot'; poll: SchedulePollOverlayDto; slot: SchedulePollSlotDto }
  | { kind: 'poll'; poll: SyncedPollDto };

interface Props {
  item: InspectedItem | null;
  pollsById: Map<string, SyncedPollDto>;
  timeZone: string;
  retryingIds: Set<string>;
  busyPollIds: Set<string>;
  onHide?: () => void;
  onClearSelection?: () => void;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
  onViewPollInCalendar: (poll: SyncedPollDto) => void;
  onToggleEnabledPoll: (poll: SyncedPollDto) => void;
  onRequestDeletePoll: (poll: SyncedPollDto) => void;
}

export function DetailsInspector({
  item,
  pollsById,
  timeZone,
  retryingIds,
  busyPollIds,
  onHide,
  onClearSelection,
  onRetryPoll,
  onEditPoll,
  onViewPollInCalendar,
  onToggleEnabledPoll,
  onRequestDeletePoll,
}: Props) {
  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-3.5 py-2.5">
        <span className="text-[12px] font-bold text-ink-secondary">Details</span>
        <div className="flex items-center gap-1">
          {item && onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Clear selection"
              className="btn btn-ghost btn-sm"
            >
              Clear
            </button>
          )}
          {onHide && (
            <button
              type="button"
              onClick={onHide}
              aria-label="Hide details"
              className="btn btn-ghost btn-sm"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5">
        {!item ? (
          <div className="py-8 text-center text-[12px] leading-[18px] text-ink-muted">
            Select a calendar event, poll slot, or poll row to inspect metadata, actions, and sync
            history.
          </div>
        ) : item.kind === 'event' ? (
          <EventInspectorBody
            event={item.event}
            activeGroupName={item.activeGroupName}
            timeZone={timeZone}
          />
        ) : item.kind === 'pollSlot' ? (
          <PollSlotInspectorBody
            poll={item.poll}
            slot={item.slot}
            fullPoll={pollsById.get(item.poll.pollId) ?? null}
            timeZone={timeZone}
            isRetrying={retryingIds.has(item.poll.pollId)}
            onRetryPoll={onRetryPoll}
            onEditPoll={onEditPoll}
          />
        ) : (
          <PollRowInspectorBody
            poll={pollsById.get(item.poll.id) ?? item.poll}
            timeZone={timeZone}
            isRetrying={retryingIds.has(item.poll.id)}
            isBusy={busyPollIds.has(item.poll.id)}
            onRetryPoll={onRetryPoll}
            onEditPoll={onEditPoll}
            onViewPollInCalendar={onViewPollInCalendar}
            onToggleEnabledPoll={onToggleEnabledPoll}
            onRequestDeletePoll={onRequestDeletePoll}
          />
        )}
      </div>
    </div>
  );
}

function EventInspectorBody({
  event,
  activeGroupName,
  timeZone,
}: {
  event: ScheduleCalendarEventDto;
  activeGroupName: string | null;
  timeZone: string;
}) {
  const accent = getCalendarAccent(event.calendarKey);
  const sourceLabel = event.source === 'Google' ? 'Google Calendar' : '.ics feed';

  const items: KeyValueItem[] = [
    {
      label: 'Time',
      value: formatDateTimeRange(event.start, event.end, event.isAllDay, timeZone),
      mono: true,
    },
    {
      label: 'Calendar',
      value: (
        <span className="inline-flex items-center justify-end gap-1.5">
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
            style={{ backgroundColor: accent.bar }}
            aria-hidden="true"
          />
          <span>{event.calendarName}</span>
          <span className="text-[11px] text-ink-muted">({sourceLabel})</span>
        </span>
      ),
    },
    {
      label: activeGroupName ? `Status (${activeGroupName})` : 'Availability impact',
      value: event.countsAsBusy ? (
        <StatusChip tone="conflict">Blocks time</StatusChip>
      ) : (
        <span className="text-ink-secondary">{formatExclusionReason(event.exclusionReason)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-3.5" data-testid="details-inspector-event">
      <div className="space-y-1.5">
        <StatusChip tone={event.countsAsBusy ? 'muted' : 'muted'}>
          {event.countsAsBusy ? 'Event' : 'Ignored'}
        </StatusChip>
        <h3 className="text-[15px] leading-[22px] font-bold text-ink-primary">{event.title}</h3>
      </div>

      <KeyValueList items={items} />
    </div>
  );
}

function PollSlotInspectorBody({
  poll,
  slot,
  fullPoll,
  timeZone,
  isRetrying,
  onRetryPoll,
  onEditPoll,
}: {
  poll: SchedulePollOverlayDto;
  slot: SchedulePollSlotDto;
  fullPoll: SyncedPollDto | null;
  timeZone: string;
  isRetrying: boolean;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
}) {
  const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
  const voteChip = getVoteChip(slot.submittedVote);

  const items: KeyValueItem[] = [
    {
      label: 'Time',
      value: formatDateTimeRange(slot.start, slot.end, slot.isAllDay, timeZone),
      mono: true,
    },
    {
      label: 'Poll group',
      value: poll.pollGroupName ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
            style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
            aria-hidden="true"
          />
          {poll.pollGroupName}
        </span>
      ) : (
        <span className="text-ink-muted">Ungrouped</span>
      ),
    },
    {
      label: 'Evaluation',
      value: formatEvaluationStatus(slot.evaluationStatus),
    },
    {
      label: 'Submitted vote',
      value: formatVoteLabel(slot.submittedVote),
    },
    {
      label: 'Last synced',
      value: poll.lastSyncedAt ? formatHourMinute(poll.lastSyncedAt, timeZone) : 'Never',
      mono: true,
    },
  ];

  return (
    <div className="space-y-3.5" data-testid="details-inspector-slot">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={voteChip.tone}>{voteChip.label}</StatusChip>
          <span className="font-mono text-[11px] text-ink-muted">{poll.provider}</span>
        </div>
        <h3 className="text-[15px] leading-[22px] font-bold text-ink-primary">{poll.title}</h3>
      </div>

      <KeyValueList items={items} />

      <div className="flex flex-wrap items-center gap-1.5">
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm"
          >
            Open poll
            <span aria-hidden="true" className="text-[12px] text-ink-muted">
              ↗
            </span>
          </a>
        )}
        <button
          type="button"
          disabled={isRetrying}
          onClick={() => onRetryPoll(poll.pollId)}
          className="btn btn-primary btn-sm"
        >
          {isRetrying ? 'Syncing…' : 'Sync now'}
        </button>
        <button type="button" onClick={() => onEditPoll(poll.pollId)} className="btn btn-sm">
          Edit
        </button>
      </div>

      <PollHistoryDrawer
        pollId={poll.pollId}
        pollUpdatedAt={fullPoll?.updatedAt ?? poll.lastSyncedAt ?? ''}
        timeZone={timeZone}
      />
    </div>
  );
}

function PollRowInspectorBody({
  poll,
  timeZone,
  isRetrying,
  isBusy,
  onRetryPoll,
  onEditPoll,
  onViewPollInCalendar,
  onToggleEnabledPoll,
  onRequestDeletePoll,
}: {
  poll: SyncedPollDto;
  timeZone: string;
  isRetrying: boolean;
  isBusy: boolean;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
  onViewPollInCalendar: (poll: SyncedPollDto) => void;
  onToggleEnabledPoll: (poll: SyncedPollDto) => void;
  onRequestDeletePoll: (poll: SyncedPollDto) => void;
}) {
  const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
  const pollLabel = poll.title ?? poll.externalPollId;
  const chip = getPollStatusChip(poll.syncStatus, poll.isEnabled);

  const slotSummary =
    poll.latestAttempt && poll.latestAttempt.slotsEvaluated > 0
      ? `${poll.latestAttempt.slotsMarkedAvailable}/${poll.latestAttempt.slotsEvaluated} available${
          poll.latestAttempt.slotsMarkedMaybe > 0
            ? ` · ${poll.latestAttempt.slotsMarkedMaybe} if needed`
            : ''
        }`
      : 'Not evaluated yet';

  const items: KeyValueItem[] = [
    {
      label: 'Poll group',
      value: poll.pollGroupName ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-[var(--radius-chip)]"
            style={{ backgroundColor: getGroupDotColor(poll.pollGroupId) }}
            aria-hidden="true"
          />
          {poll.pollGroupName}
        </span>
      ) : (
        <span className="text-ink-muted">Ungrouped</span>
      ),
    },
    {
      label: 'Participant',
      value: poll.participantName,
    },
    {
      label: 'Working hours',
      value: poll.respectWorkingHours ? 'Enforced' : 'Calendar only',
    },
    {
      label: 'Event buffers',
      value: (
        <span className="inline-flex items-center justify-end gap-1.5">
          <span className="font-mono num">
            {poll.bufferBeforeMinutes}m / {poll.bufferAfterMinutes}m
          </span>
          {(poll.hasBufferBeforeOverride || poll.hasBufferAfterOverride) && (
            <span className="text-[10px] font-medium text-accent-text">Override</span>
          )}
        </span>
      ),
    },
    {
      label: 'Slots',
      value: slotSummary,
      mono: true,
    },
    {
      label: 'Last synced',
      value: poll.lastSyncedAt ? formatHourMinute(poll.lastSyncedAt, timeZone) : 'Never',
      mono: true,
    },
  ];

  return (
    <div className="space-y-3.5" data-testid="details-inspector-poll">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
          <span className="font-mono text-[11px] text-ink-muted">{poll.provider}</span>
          {poll.hasProviderToken && <StatusChip tone="available">Token saved</StatusChip>}
        </div>
        <h3 className="text-[15px] leading-[22px] font-bold text-ink-primary">{pollLabel}</h3>
        {poll.lastErrorMessage && (
          <p className="rounded-[var(--radius-control)] border border-conflict-slot-border border-l-[3px] border-l-conflict-bar bg-conflict-slot-bg px-2.5 py-1.5 text-[12px] text-conflict-ink">
            {poll.lastErrorCode !== 'None' && (
              <span className="mr-1.5 font-mono text-[11px]">{poll.lastErrorCode}</span>
            )}
            {poll.lastErrorMessage}
          </p>
        )}
      </div>

      <KeyValueList items={items} />

      <div className="flex flex-wrap items-center gap-1.5">
        {safeUrl && (
          <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
            Open poll
            <span aria-hidden="true" className="text-[12px] text-ink-muted">
              ↗
            </span>
          </a>
        )}
        <button
          type="button"
          disabled={isRetrying || isBusy}
          onClick={() => onRetryPoll(poll.id)}
          className="btn btn-primary btn-sm"
        >
          {isRetrying
            ? 'Syncing…'
            : poll.syncStatus === 'Failed' || poll.syncStatus === 'ActionRequired'
              ? 'Retry sync'
              : 'Sync now'}
        </button>
        <button type="button" onClick={() => onEditPoll(poll.id)} className="btn btn-sm">
          Edit
        </button>
        {poll.syncStatus !== 'Archived' && (
          <button
            type="button"
            aria-label={`View ${pollLabel} on calendar`}
            onClick={() => onViewPollInCalendar(poll)}
            className="btn btn-sm"
          >
            View in calendar
          </button>
        )}
        {poll.syncStatus !== 'Archived' && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onToggleEnabledPoll(poll)}
            className="btn btn-sm"
          >
            {poll.isEnabled ? 'Pause' : 'Resume'}
          </button>
        )}
        <button
          type="button"
          disabled={isBusy}
          aria-label={`Delete poll ${pollLabel}`}
          onClick={() => onRequestDeletePoll(poll)}
          className="btn btn-danger btn-sm"
        >
          Delete
        </button>
      </div>

      <PollHistoryDrawer pollId={poll.id} pollUpdatedAt={poll.updatedAt} timeZone={timeZone} />
    </div>
  );
}
