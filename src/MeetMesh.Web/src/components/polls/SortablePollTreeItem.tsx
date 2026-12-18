import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { PollCard } from './PollCard';
import { toPollDndId } from './pollTreeUtils';

interface Props {
  poll: SyncedPollDto;
  containerKey: string;
  pollGroups: PollGroupDto[];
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
  pollGroups,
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
  } = useSortable({
    id: toPollDndId(poll.id),
    data: {
      type: 'poll',
      pollId: poll.id,
      containerKey,
    },
  });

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
      className="cursor-grab touch-none rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200 active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  return (
    <div ref={setNodeRef} style={style} className="relative">
      {/* Horizontal tree connector tick joining parent's vertical trunk */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-5 -left-4 h-px w-4 bg-slate-700/80"
      />
      <PollCard
        poll={poll}
        pollGroups={pollGroups}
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
        hideGroupBadge
        isDragging={isDragging}
      />
    </div>
  );
}
