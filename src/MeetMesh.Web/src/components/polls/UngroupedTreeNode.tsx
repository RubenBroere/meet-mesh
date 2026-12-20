import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { StatusChip } from '../ui/StatusChip';
import { toContainerDndId, toPollDndId, UNGROUPED_KEY } from './pollTreeUtils';
import { SortablePollTreeItem } from './SortablePollTreeItem';

interface Props {
  polls: SyncedPollDto[];
  allGroups: PollGroupDto[];
  timeZone: string;
  isCollapsed: boolean;
  isPollDropTarget: boolean;
  isDraggingAnyPoll: boolean;
  selectedPollId: string | null;
  retryingIds: Set<string>;
  recentlySyncedPollIds: Set<string>;
  onToggleCollapse: () => void;
  onSelectPoll: (poll: SyncedPollDto) => void;
}

export function UngroupedTreeNode({
  polls,
  allGroups,
  timeZone,
  isCollapsed,
  isPollDropTarget,
  isDraggingAnyPoll,
  selectedPollId,
  retryingIds,
  recentlySyncedPollIds,
  onToggleCollapse,
  onSelectPoll,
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
      className={`border-b border-hairline bg-canvas transition ${
        isPollDropTarget ? 'outline-1 -outline-offset-1 outline-accent' : ''
      }`}
    >
      <div className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 border-b border-hairline border-l-[3px] border-l-ink-muted bg-surface px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} Ungrouped polls`}
            onClick={onToggleCollapse}
            className="inline-flex cursor-pointer items-center gap-1.5 text-left text-[12px] font-bold text-ink-primary hover:text-accent-text"
          >
            <span
              aria-hidden="true"
              className="w-3 text-center text-[12px] leading-none text-ink-muted"
            >
              {isCollapsed ? '▸' : '▾'}
            </span>
            <span>Ungrouped</span>
          </button>

          <span className="font-mono text-[11px] font-medium text-ink-muted num">
            {polls.length}
          </span>

          <span className="text-[11px] text-ink-muted">Global defaults</span>

          {isCollapsed && alertCount > 0 && (
            <StatusChip tone="conflict">
              {alertCount} alert{alertCount === 1 ? '' : 's'}
            </StatusChip>
          )}

          {isPollDropTarget && isCollapsed && (
            <StatusChip tone="syncing">Drop to ungroup</StatusChip>
          )}
        </div>
      </div>

      {!isCollapsed && (
        <SortableContext items={pollDndIds} strategy={verticalListSortingStrategy}>
          {polls.length === 0 ? (
            <div
              className={`px-4 py-3 text-[12px] ${
                isPollDropTarget
                  ? 'bg-elevated text-accent-text'
                  : isDraggingAnyPoll
                    ? 'text-ink-secondary'
                    : 'text-ink-muted'
              }`}
            >
              {isPollDropTarget
                ? 'Drop poll here to revert it to global defaults'
                : allGroups.length > 0
                  ? 'No ungrouped polls — drag a poll here to remove it from its group.'
                  : 'No polls here yet. Use + Add poll to start syncing.'}
            </div>
          ) : (
            <div className="ml-4 pl-4">
              {polls.map((poll, index) => (
                <SortablePollTreeItem
                  key={poll.id}
                  poll={poll}
                  containerKey={UNGROUPED_KEY}
                  timeZone={timeZone}
                  isFirst={index === 0}
                  isLast={index === polls.length - 1}
                  isSelected={selectedPollId === poll.id}
                  isRetrying={retryingIds.has(poll.id)}
                  isJustSynced={recentlySyncedPollIds.has(poll.id)}
                  onSelect={onSelectPoll}
                />
              ))}
            </div>
          )}
        </SortableContext>
      )}
    </div>
  );
}
