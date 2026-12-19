import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { AlertTriangle, ChevronDown, ChevronRight, Globe } from 'lucide-react';
import type { PollGroupDto, SyncedPollDto, UserSettingsDto } from '../../types';
import { toContainerDndId, toPollDndId, UNGROUPED_KEY } from './pollTreeUtils';
import { SortablePollTreeItem } from './SortablePollTreeItem';

interface Props {
  polls: SyncedPollDto[];
  allGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  isCollapsed: boolean;
  isPollDropTarget: boolean;
  isDraggingAnyPoll: boolean;
  defaultName: string;
  defaultEmail: string;
  expandedPollId: string | null;
  editingPollId: string | null;
  retryingIds: Set<string>;
  busyPollIds: Set<string>;
  onToggleCollapse: () => void;
  onRetryPoll: (pollId: string) => void;
  onToggleEditPoll: (pollId: string) => void;
  onToggleExpandPoll: (pollId: string) => void;
  onToggleEnabledPoll: (poll: SyncedPollDto) => void;
  onRequestDeletePoll: (poll: SyncedPollDto) => void;
  onViewPollInCalendar?: (poll: SyncedPollDto) => void;
  onPollEditSaved: () => Promise<void>;
}

export function UngroupedTreeNode({
  polls,
  allGroups,
  settings = null,
  isCollapsed,
  isPollDropTarget,
  isDraggingAnyPoll,
  defaultName,
  defaultEmail,
  expandedPollId,
  editingPollId,
  retryingIds,
  busyPollIds,
  onToggleCollapse,
  onRetryPoll,
  onToggleEditPoll,
  onToggleExpandPoll,
  onToggleEnabledPoll,
  onRequestDeletePoll,
  onViewPollInCalendar,
  onPollEditSaved,
}: Props) {
  const { setNodeRef } = useDroppable({
    id: toContainerDndId(UNGROUPED_KEY),
    data: {
      type: 'container',
      containerKey: UNGROUPED_KEY,
    },
  });

  const alertCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const pollDndIds = polls.map((p) => toPollDndId(p.id));

  return (
    <div
      ref={setNodeRef}
      data-testid="ungrouped-node"
      className={`rounded-xl border transition ${
        isPollDropTarget
          ? 'border-indigo-400/80 bg-indigo-950/25 ring-1 ring-indigo-500/40'
          : 'border-slate-800 bg-slate-900/50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} Ungrouped polls`}
            onClick={onToggleCollapse}
            className="inline-flex items-center gap-2 rounded-md py-0.5 pr-1.5 text-left transition hover:text-indigo-300"
          >
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            )}
            <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="text-sm font-semibold text-slate-200">Ungrouped</span>
          </button>

          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {polls.length} poll{polls.length === 1 ? '' : 's'}
          </span>

          <span className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-400">
            Global defaults
          </span>

          {isCollapsed && alertCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/30">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {alertCount} alert{alertCount === 1 ? '' : 's'}
            </span>
          )}

          {isPollDropTarget && isCollapsed && (
            <span className="rounded-full bg-indigo-600/30 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
              Drop to ungroup
            </span>
          )}
        </div>
      </div>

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
                  ? 'Drop poll here to revert it to global defaults'
                  : allGroups.length > 0
                    ? 'No ungrouped polls — drag a poll here to remove it from its group.'
                    : 'No polls here yet. Paste a poll link above to start syncing.'}
              </div>
            ) : (
              <div className="ml-4 flex flex-col gap-2 pl-4">
                {polls.map((poll, index) => (
                  <SortablePollTreeItem
                    key={poll.id}
                    poll={poll}
                    containerKey={UNGROUPED_KEY}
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
