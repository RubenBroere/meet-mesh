import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import type { PollGroupDto, SyncedPollDto, UserSettingsDto } from '../../types';
import { PollCard } from './PollCard';
import { toPollDndId } from './pollTreeUtils';

interface Props {
  poll: SyncedPollDto;
  containerKey: string;
  isFirst: boolean;
  isLast: boolean;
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
}

export function SortablePollTreeItem({
  poll,
  containerKey,
  isFirst,
  isLast,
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
}: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
    items,
    newIndex,
  } = useSortable({
    id: toPollDndId(poll.id),
    data: {
      type: 'poll',
      pollId: poll.id,
      containerKey,
    },
  });

  const visualIsFirst = items.length > 0 && newIndex >= 0 ? newIndex === 0 : isFirst;
  const visualIsLast =
    items.length > 0 && newIndex >= 0 ? newIndex === items.length - 1 : isLast;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const pollLabel = poll.title ?? poll.externalPollId;

  const dragHandle = (
    <button
      type="button"
      {...attributes}
      {...listeners}
      aria-label={`Drag poll ${pollLabel}`}
      title="Drag to reorder or move to another group"
      className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200 active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  const treeConnector = visualIsLast ? (
    <span
      aria-hidden="true"
      data-testid={`tree-branch-connector-${poll.id}`}
      className={`pointer-events-none absolute bottom-1/2 -left-[calc(1rem+1px)] w-4 border-b border-l border-slate-700/80 ${
        visualIsFirst ? '-top-[calc(0.75rem+1px)]' : '-top-[calc(0.5rem+1px)]'
      }`}
    />
  ) : (
    <span
      aria-hidden="true"
      data-testid={`tree-branch-connector-${poll.id}`}
      className="pointer-events-none absolute bottom-1/2 -left-4 h-px w-[calc(1rem-1px)] bg-slate-700/80"
    />
  );

  return (
    <div ref={setNodeRef} style={style} className="relative">
      {!visualIsLast && (
        <span
          aria-hidden="true"
          data-testid={`tree-trunk-${poll.id}`}
          className={`pointer-events-none absolute bottom-0 -left-4 w-px bg-slate-700/80 ${
            visualIsFirst ? '-top-3' : '-top-2'
          }`}
        />
      )}
      <PollCard
        poll={poll}
        pollGroups={pollGroups}
        settings={settings}
        defaultName={defaultName}
        defaultEmail={defaultEmail}
        isExpanded={isExpanded}
        isEditing={isEditing}
        isRetrying={isRetrying}
        isBusy={isBusy}
        onRetry={onRetry}
        onToggleEdit={onToggleEdit}
        onToggleExpand={onToggleExpand}
        onToggleEnabled={onToggleEnabled}
        onRequestDelete={onRequestDelete}
        onViewInCalendar={onViewInCalendar}
        onEditSaved={onEditSaved}
        dragHandle={dragHandle}
        treeConnector={treeConnector}
        hideGroupBadge
        isDragging={isDragging}
      />
    </div>
  );
}
