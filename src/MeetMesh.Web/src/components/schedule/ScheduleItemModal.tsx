import { useEffect } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  ScheduleCalendarEventDto,
  SchedulePollOverlayDto,
  SchedulePollSlotDto,
} from '../../types';
import { isSafeHttpUrl } from '../../utils/pollUrl';
import {
  formatDateTimeRange,
  formatEvaluationStatus,
  formatExclusionReason,
  formatVoteLabel,
  getCalendarAccent,
  getGroupDotColor,
} from './scheduleUtils';

export type SelectedScheduleItem =
  | { kind: 'event'; event: ScheduleCalendarEventDto }
  | { kind: 'pollSlot'; poll: SchedulePollOverlayDto; slot: SchedulePollSlotDto };

interface Props {
  item: SelectedScheduleItem | null;
  timeZone: string;
  activeGroupName: string | null;
  retryingIds: Set<string>;
  onClose: () => void;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
}

export function ScheduleItemModal({
  item,
  timeZone,
  activeGroupName,
  retryingIds,
  onClose,
  onRetryPoll,
  onEditPoll,
}: Props) {
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={item.kind === 'event' ? item.event.title : item.poll.title}
        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
      >
        {item.kind === 'event' ? (
          <EventDetailBody
            event={item.event}
            timeZone={timeZone}
            activeGroupName={activeGroupName}
            onClose={onClose}
          />
        ) : (
          <PollSlotDetailBody
            poll={item.poll}
            slot={item.slot}
            timeZone={timeZone}
            isRetrying={retryingIds.has(item.poll.pollId)}
            onClose={onClose}
            onRetryPoll={onRetryPoll}
            onEditPoll={onEditPoll}
          />
        )}
      </div>
    </div>
  );
}

function EventDetailBody({
  event,
  timeZone,
  activeGroupName,
  onClose,
}: {
  event: ScheduleCalendarEventDto;
  timeZone: string;
  activeGroupName: string | null;
  onClose: () => void;
}) {
  const accent = getCalendarAccent(event.calendarKey);
  const sourceLabel =
    event.source === 'Google'
      ? 'Google Calendar'
      : event.source === 'Subscribed'
        ? 'ICS Feed'
        : 'Booking';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${accent.dot}`} aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-white">{event.title}</h3>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {formatDateTimeRange(event.start, event.end, event.isAllDay, timeZone)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Calendar</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
            <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            {event.calendarName}
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
              {sourceLabel}
            </span>
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">
            {activeGroupName ? `Status in ${activeGroupName}` : 'Availability impact'}
          </span>
          {event.countsAsBusy ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 font-medium text-rose-300 ring-1 ring-rose-500/30">
              Blocks time
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/50 px-2 py-0.5 font-medium text-slate-300 ring-1 ring-slate-600/50">
              Ignored · {formatExclusionReason(event.exclusionReason)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function PollSlotDetailBody({
  poll,
  slot,
  timeZone,
  isRetrying,
  onClose,
  onRetryPoll,
  onEditPoll,
}: {
  poll: SchedulePollOverlayDto;
  slot: SchedulePollSlotDto;
  timeZone: string;
  isRetrying: boolean;
  onClose: () => void;
  onRetryPoll: (pollId: string) => void;
  onEditPoll: (pollId: string) => void;
}) {
  const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
  const voteColor =
    slot.submittedVote === 'Available'
      ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
      : slot.submittedVote === 'Maybe'
        ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
        : 'bg-slate-700/50 text-slate-300 ring-slate-600/50';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-white">{poll.title}</h3>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-300">
              {poll.provider}
            </span>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-slate-400">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {formatDateTimeRange(slot.start, slot.end, slot.isAllDay, timeZone)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Submitted vote</span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ring-1 ${voteColor}`}
          >
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            {formatVoteLabel(slot.submittedVote)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">Evaluation</span>
          <span className="font-medium text-slate-200">
            {formatEvaluationStatus(slot.evaluationStatus)}
          </span>
        </div>

        {poll.pollGroupName && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Group</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-indigo-300">
              <span
                className={`h-2 w-2 rounded-full ${getGroupDotColor(poll.pollGroupId)}`}
                aria-hidden="true"
              />
              <Layers className="h-3 w-3" aria-hidden="true" />
              {poll.pollGroupName}
            </span>
          </div>
        )}

        {poll.lastSyncedAt && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Last synced</span>
            <span className="text-slate-300">{new Date(poll.lastSyncedAt).toLocaleString()}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Open Poll
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            onEditPoll(poll.pollId);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </button>
        <button
          type="button"
          disabled={isRetrying}
          onClick={() => onRetryPoll(poll.pollId)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isRetrying ? 'Syncing…' : 'Sync Now'}
        </button>
      </div>
    </div>
  );
}
