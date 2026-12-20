import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { getGroupDotColor } from '../schedule/scheduleUtils';
import { StatusChip } from '../ui/StatusChip';
import { toContainerDndId, toGroupDndId, toPollDndId } from './pollTreeUtils';
import { SortablePollTreeItem } from './SortablePollTreeItem';

interface Props {
  group: PollGroupDto;
  polls: SyncedPollDto[];
  timeZone: string;
  isCollapsed: boolean;
  isDeleting: boolean;
  isPollDropTarget: boolean;
  isDraggingAnyPoll: boolean;
  selectedPollId: string | null;
  retryingIds: Set<string>;
  recentlySyncedPollIds: Set<string>;
  onToggleCollapse: () => void;
  onEditGroup: () => void;
  onNewPollInGroup: () => void;
  onDeleteGroup: () => void;
  onSelectPoll: (poll: SyncedPollDto) => void;
}

export function PollGroupTreeNode({
  group,
  polls,
  timeZone,
  isCollapsed,
  isDeleting,
  isPollDropTarget,
  isDraggingAnyPoll,
  selectedPollId,
  retryingIds,
  recentlySyncedPollIds,
  onToggleCollapse,
  onEditGroup,
  onNewPollInGroup,
  onDeleteGroup,
  onSelectPoll,
}: Props) {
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

  const alertCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const pollDndIds = polls.map((p) => toPollDndId(p.id));
  const groupColor = getGroupDotColor(group.id);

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
      className={`border-b border-hairline bg-canvas transition ${
        isDraggingGroup ? 'opacity-40' : ''
      } ${isPollDropTarget ? 'outline-1 -outline-offset-1 outline-accent' : ''}`}
    >
      {/* 38px Group Header with 3px group-color left bar */}
      <div
        ref={setGroupDragActivatorRef}
        {...groupDragAttrs}
        {...headerDragListeners}
        aria-label={`Drag group ${group.name}`}
        title="Drag to reorder group"
        style={{ borderLeftColor: groupColor }}
        className="flex min-h-[38px] cursor-grab touch-none flex-wrap items-center justify-between gap-2 border-b border-hairline border-l-[3px] bg-surface px-3 py-1.5 select-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} group ${group.name}`}
            onClick={onToggleCollapse}
            className="inline-flex cursor-pointer items-center gap-1.5 text-left text-[12px] font-bold text-ink-primary hover:text-accent-text"
          >
            <span
              aria-hidden="true"
              className="w-3 text-center text-[12px] leading-none text-ink-muted"
            >
              {isCollapsed ? '▸' : '▾'}
            </span>
            <span className="truncate">{group.name}</span>
          </button>

          <span className="font-mono text-[11px] font-medium text-ink-muted num">
            {polls.length}
          </span>

          {isCollapsed && alertCount > 0 && (
            <StatusChip tone="conflict">
              {alertCount} alert{alertCount === 1 ? '' : 's'}
            </StatusChip>
          )}

          {isPollDropTarget && isCollapsed && (
            <StatusChip tone="syncing">Drop to assign</StatusChip>
          )}
        </div>

        <div
          data-group-header-actions
          className="flex shrink-0 cursor-default items-center gap-1"
        >
          <button
            type="button"
            aria-label={`Add poll to ${group.name}`}
            onClick={onNewPollInGroup}
            className="btn btn-ghost btn-sm"
          >
            New poll
          </button>
          <button
            type="button"
            aria-label={`Edit poll group ${group.name}`}
            onClick={onEditGroup}
            className="btn btn-ghost btn-sm"
          >
            Edit
          </button>
          <button
            type="button"
            disabled={isDeleting}
            aria-label={`Delete poll group ${group.name}`}
            onClick={onDeleteGroup}
            className="btn btn-ghost btn-sm text-ink-muted hover:text-conflict-ink"
          >
            Delete
          </button>
        </div>
      </div>

      {/* Indented 16px Tree Children */}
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
                ? `Drop poll here to assign to "${group.name}"`
                : `No polls in "${group.name}" yet — drag a poll here or click New poll.`}
            </div>
          ) : (
            <div className="ml-4 pl-4">
              {polls.map((poll, index) => (
                <SortablePollTreeItem
                  key={poll.id}
                  poll={poll}
                  containerKey={group.id}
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
