import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Link2,
  Pencil,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { hasActiveCalendarFilter } from '../CalendarFilterEditor';
import { PollGroupPollsDrawer } from './PollGroupPollsDrawer';

interface Props {
  group: PollGroupDto;
  groupPolls: SyncedPollDto[];
  assignablePolls: SyncedPollDto[];
  isPollsOpen: boolean;
  isDeleting: boolean;
  onTogglePolls: () => void;
  onPreviewInCalendar?: () => void;
  onEdit: () => void;
  onRequestDelete: () => void;
  onBanner: (message: string) => void;
}

export function PollGroupCard({
  group,
  groupPolls,
  assignablePolls,
  isPollsOpen,
  isDeleting,
  onTogglePolls,
  onPreviewInCalendar,
  onEdit,
  onRequestDelete,
  onBanner,
}: Props) {
  const customFilterCount = group.calendarRules.filter(
    (r) => !r.inheritGlobalFilter && hasActiveCalendarFilter(r),
  ).length;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 transition hover:border-slate-700">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-white">{group.name}</h3>
            <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30">
              {group.pollCount} active poll{group.pollCount === 1 ? '' : 's'}
            </span>
          </div>

          {group.description && <p className="text-sm text-slate-400">{group.description}</p>}

          <div className="flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
              <Clock className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              {group.useCustomWorkingHours ? 'Custom hours' : 'Global hours'}
              {!group.defaultRespectWorkingHours && ' (off)'}
            </span>

            {(group.bufferBeforeMinutes !== null || group.bufferAfterMinutes !== null) && (
              <span className="rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                Buffers {group.bufferBeforeMinutes ?? '–'}m / {group.bufferAfterMinutes ?? '–'}m
              </span>
            )}

            {group.participantNameOverride && (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                <UserCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                {group.participantNameOverride}
              </span>
            )}

            <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
              <Calendar className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              {group.useCustomCalendarSelection
                ? `${group.calendarRules.filter((r) => r.isIncluded).length} calendars`
                : 'Global calendars'}
              {customFilterCount > 0 ? ` · ${customFilterCount} filter${customFilterCount === 1 ? '' : 's'}` : ''}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onPreviewInCalendar && (
            <button
              type="button"
              onClick={onPreviewInCalendar}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20"
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              Calendar
            </button>
          )}
          <button
            type="button"
            aria-expanded={isPollsOpen}
            onClick={onTogglePolls}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Link2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Polls
            {isPollsOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>

          <button
            type="button"
            disabled={isDeleting}
            aria-label={`Delete poll group ${group.name}`}
            onClick={onRequestDelete}
            className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
            title="Delete poll group"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {isPollsOpen && (
        <PollGroupPollsDrawer
          group={group}
          groupPolls={groupPolls}
          assignablePolls={assignablePolls}
          onBanner={onBanner}
        />
      )}
    </div>
  );
}
