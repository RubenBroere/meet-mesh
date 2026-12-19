import { useId, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { invalidatePollsAndGroups } from '../../api/queryClient';
import { useCreatePoll } from '../../generated/endpoints/polls/polls';
import type { PollGroupDto, SyncedPollDto, UserSettingsDto } from '../../types';
import { detectProvider } from '../../utils/pollUrl';
import { hasActiveCalendarFilter } from '../CalendarFilterEditor';
import { getGroupDotColor } from '../schedule/scheduleUtils';
import { toContainerDndId, toGroupDndId, toPollDndId } from './pollTreeUtils';
import { SortablePollTreeItem } from './SortablePollTreeItem';

interface Props {
  group: PollGroupDto;
  polls: SyncedPollDto[];
  allGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  isCollapsed: boolean;
  isDeleting: boolean;
  isPollDropTarget: boolean;
  isDraggingAnyPoll: boolean;
  defaultName: string;
  defaultEmail: string;
  expandedPollId: string | null;
  editingPollId: string | null;
  retryingIds: Set<string>;
  busyPollIds: Set<string>;
  onToggleCollapse: () => void;
  onEditGroup: () => void;
  onDeleteGroup: () => void;
  onRetryPoll: (pollId: string) => void;
  onToggleEditPoll: (pollId: string) => void;
  onToggleExpandPoll: (pollId: string) => void;
  onToggleEnabledPoll: (poll: SyncedPollDto) => void;
  onRequestDeletePoll: (poll: SyncedPollDto) => void;
  onViewPollInCalendar?: (poll: SyncedPollDto) => void;
  onPollEditSaved: () => Promise<void>;
  onBanner: (message: string) => void;
}

export function PollGroupTreeNode({
  group,
  polls,
  allGroups,
  settings = null,
  isCollapsed,
  isDeleting,
  isPollDropTarget,
  isDraggingAnyPoll,
  defaultName,
  defaultEmail,
  expandedPollId,
  editingPollId,
  retryingIds,
  busyPollIds,
  onToggleCollapse,
  onEditGroup,
  onDeleteGroup,
  onRetryPoll,
  onToggleEditPoll,
  onToggleExpandPoll,
  onToggleEnabledPoll,
  onRequestDeletePoll,
  onViewPollInCalendar,
  onPollEditSaved,
  onBanner,
}: Props) {
  const queryClient = useQueryClient();
  const createPollMutation = useCreatePoll();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickPollUrl, setQuickPollUrl] = useState('');
  const [quickProviderToken, setQuickProviderToken] = useState('');
  const [quickAddBusy, setQuickAddBusy] = useState(false);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);

  const quickUrlId = useId();
  const quickTokenId = useId();
  const quickDetected = detectProvider(quickPollUrl);

  const {
    attributes: groupDragAttrs,
    listeners: groupDragListeners,
    setNodeRef: setSortableRef,
    setActivatorNodeRef: setGroupDragActivatorRef,
    transform,
    transition,
    isDragging: isDraggingGroup,
  } = useSortable({
    id: toGroupDndId(group.id),
    data: {
      type: 'group',
      groupId: group.id,
    },
  });

  const { setNodeRef: setDroppableRef } = useDroppable({
    id: toContainerDndId(group.id),
    data: {
      type: 'container',
      containerKey: group.id,
    },
  });

  const setCombinedRef = (node: HTMLDivElement | null) => {
    setSortableRef(node);
    setDroppableRef(node);
  };

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const customFilterCount = group.calendarRules.filter(
    (r) => !r.inheritGlobalFilter && hasActiveCalendarFilter(r),
  ).length;
  const alertCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const pollDndIds = polls.map((p) => toPollDndId(p.id));
  const dotColor = getGroupDotColor(group.id);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickAddBusy(true);
    setQuickAddError(null);
    try {
      await createPollMutation.mutateAsync({
        data: {
          pollUrl: quickPollUrl.trim(),
          providerToken: quickProviderToken.trim() || undefined,
          pollGroupId: group.id,
        },
      });
      setQuickPollUrl('');
      setQuickProviderToken('');
      setQuickAddOpen(false);
      if (isCollapsed) {
        onToggleCollapse();
      }
      await invalidatePollsAndGroups(queryClient);
      onBanner(`Added poll to "${group.name}".`);
    } catch (err) {
      setQuickAddError(err instanceof Error ? err.message : 'Could not add poll to group.');
    } finally {
      setQuickAddBusy(false);
    }
  };

  const headerDragListeners = groupDragListeners
    ? {
        ...groupDragListeners,
        onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
          if (
            e.target instanceof HTMLElement &&
            e.target.closest('[data-group-header-actions]') !== null
          ) {
            return;
          }
          groupDragListeners.onPointerDown?.(e);
        },
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (
            e.target instanceof HTMLElement &&
            e.target.closest('button, a, input, select, textarea') !== null
          ) {
            return;
          }
          groupDragListeners.onKeyDown?.(e);
        },
      }
    : undefined;

  return (
    <div
      ref={setCombinedRef}
      style={style}
      data-testid={`group-node-${group.id}`}
      className={`rounded-xl border transition ${
        isDraggingGroup
          ? 'border-indigo-500/60 bg-slate-900/60 opacity-40 ring-1 ring-indigo-500/30'
          : isPollDropTarget
            ? 'border-indigo-400/80 bg-indigo-950/25 ring-1 ring-indigo-500/40'
            : 'border-slate-800 bg-slate-900/70'
      }`}
    >
      {/* Branch Header (grab anywhere except action buttons to reorder group) */}
      <div
        ref={setGroupDragActivatorRef}
        {...groupDragAttrs}
        {...headerDragListeners}
        aria-label={`Drag group ${group.name}`}
        title="Drag to reorder group"
        className="flex cursor-grab touch-none flex-col gap-2.5 p-3.5 select-none active:cursor-grabbing sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} group ${group.name}`}
              onClick={onToggleCollapse}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md py-0.5 pr-1.5 text-left transition hover:text-indigo-300"
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              )}
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
              <span className="text-sm font-semibold text-white">{group.name}</span>
            </button>

            <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30">
              {polls.length} poll{polls.length === 1 ? '' : 's'}
            </span>

            {isCollapsed && alertCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/30">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {alertCount} alert{alertCount === 1 ? '' : 's'}
              </span>
            )}

            {isPollDropTarget && isCollapsed && (
              <span className="rounded-full bg-indigo-600/30 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
                Drop to assign here
              </span>
            )}
          </div>

          {group.description && (
            <p className="pl-6 text-xs text-slate-400">{group.description}</p>
          )}

          <div className="flex flex-wrap gap-1.5 pl-6 text-[11px]">
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-0.5 text-slate-300">
              <Clock className="h-3 w-3 text-indigo-400" aria-hidden="true" />
              {group.useCustomWorkingHours ? 'Custom hours' : 'Global hours'}
              {!group.defaultRespectWorkingHours && ' (off)'}
            </span>

            {(group.bufferBeforeMinutes !== null || group.bufferAfterMinutes !== null) && (
              <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-slate-300">
                Buffers {group.bufferBeforeMinutes ?? '–'}m / {group.bufferAfterMinutes ?? '–'}m
              </span>
            )}

            {group.participantNameOverride && (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-0.5 text-slate-300">
                <UserCheck className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                {group.participantNameOverride}
              </span>
            )}

            <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-0.5 text-slate-300">
              <Calendar className="h-3 w-3 text-sky-400" aria-hidden="true" />
              {group.useCustomCalendarSelection
                ? `${group.calendarRules.filter((r) => r.isIncluded).length} calendars`
                : 'Global calendars'}
              {customFilterCount > 0
                ? ` · ${customFilterCount} filter${customFilterCount === 1 ? '' : 's'}`
                : ''}
            </span>
          </div>
        </div>

        <div
          data-group-header-actions
          className="flex shrink-0 cursor-default flex-wrap items-center gap-1.5 pl-6 sm:pl-0"
        >
          <button
            type="button"
            aria-expanded={quickAddOpen}
            aria-label={`Add poll to ${group.name}`}
            onClick={() => {
              setQuickAddOpen((v) => !v);
              setQuickAddError(null);
            }}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              quickAddOpen
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Poll
          </button>

          <button
            type="button"
            aria-label={`Edit poll group ${group.name}`}
            onClick={onEditGroup}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>

          <button
            type="button"
            disabled={isDeleting}
            aria-label={`Delete poll group ${group.name}`}
            onClick={onDeleteGroup}
            className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
            title="Delete poll group"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline quick-add poll form scoped to this group */}
      {quickAddOpen && (
        <form
          onSubmit={handleQuickAdd}
          className="mx-3.5 mb-3 space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">
              Add poll directly to <strong className="text-white">{group.name}</strong>
            </span>
            <button
              type="button"
              onClick={() => setQuickAddOpen(false)}
              aria-label={`Close quick add for ${group.name}`}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <label htmlFor={quickUrlId} className="sr-only">
                New poll URL for {group.name}
              </label>
              <input
                id={quickUrlId}
                type="url"
                required
                maxLength={2048}
                value={quickPollUrl}
                onChange={(e) => setQuickPollUrl(e.target.value)}
                placeholder="Paste a LettuceMeet, Datumprikker, or Timeful link…"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 pr-24 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              {quickDetected && (
                <span className="absolute top-1/2 right-2 -translate-y-1/2 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] text-indigo-300">
                  {quickDetected}
                </span>
              )}
            </div>
            {(quickDetected === 'LettuceMeet' || quickDetected === 'Timeful') && (
              <div>
                <label htmlFor={quickTokenId} className="sr-only">
                  Optional provider token
                </label>
                <input
                  id={quickTokenId}
                  type="password"
                  maxLength={4096}
                  value={quickProviderToken}
                  onChange={(e) => setQuickProviderToken(e.target.value)}
                  placeholder={
                    quickDetected === 'LettuceMeet'
                      ? 'Optional session token'
                      : 'Optional session cookie'
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 sm:w-48"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={quickAddBusy}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {quickAddBusy ? 'Adding…' : 'Add & Sync'}
            </button>
          </div>
          {quickAddError && (
            <p role="alert" className="text-xs text-rose-300">
              {quickAddError}
            </p>
          )}
        </form>
      )}

      {/* Indented Tree Children */}
      {!isCollapsed && (
        <div className="border-t border-slate-800/70 px-3.5 pt-3 pb-3.5">
          <SortableContext items={pollDndIds} strategy={verticalListSortingStrategy}>
            {polls.length === 0 ? (
              <div
                className={`ml-4 rounded-lg border border-dashed py-5 text-center text-xs transition ${
                  isPollDropTarget
                    ? 'border-indigo-400 bg-indigo-500/15 text-indigo-200'
                    : isDraggingAnyPoll
                      ? 'border-slate-700 bg-slate-950/40 text-slate-300'
                      : 'border-slate-800 text-slate-500'
                }`}
              >
                {isPollDropTarget
                  ? `Drop poll here to assign to "${group.name}"`
                  : `No polls in "${group.name}" yet — drag a poll here or click Add Poll.`}
              </div>
            ) : (
              <div className="ml-4 flex flex-col gap-2 pl-4">
                {polls.map((poll, index) => (
                  <SortablePollTreeItem
                    key={poll.id}
                    poll={poll}
                    containerKey={group.id}
                    isFirst={index === 0}
                    isLast={index === polls.length - 1}
                    pollGroups={allGroups}
                    settings={settings}
                    defaultName={defaultName}
                    defaultEmail={defaultEmail}
                    isExpanded={expandedPollId === poll.id}
                    isEditing={editingPollId === poll.id}
                    isRetrying={retryingIds.has(poll.id)}
                    isBusy={busyPollIds.has(poll.id)}
                    onRetry={onRetryPoll}
                    onToggleEdit={onToggleEditPoll}
                    onToggleExpand={onToggleExpandPoll}
                    onToggleEnabled={onToggleEnabledPoll}
                    onRequestDelete={onRequestDeletePoll}
                    onViewInCalendar={onViewPollInCalendar}
                    onEditSaved={onPollEditSaved}
                  />
                ))}
              </div>
            )}
          </SortableContext>
        </div>
      )}
    </div>
  );
}
