import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { SyncedPollDto } from '../../types';
import { PollCard } from './PollCard';
import { toPollDndId } from './pollTreeUtils';

interface Props {
  poll: SyncedPollDto;
  containerKey: string;
  timeZone: string;
  isFirst: boolean;
  isLast: boolean;
  isSelected: boolean;
  isRetrying: boolean;
  isJustSynced?: boolean;
  onSelect: (poll: SyncedPollDto) => void;
}

export function SortablePollTreeItem({
  poll,
  containerKey,
  timeZone,
  isFirst,
  isLast,
  isSelected,
  isRetrying,
  isJustSynced = false,
  onSelect,
}: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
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
      className="glyph-btn cursor-grab touch-none font-mono text-[13px] tracking-[-0.18em] active:cursor-grabbing"
    >
      <span aria-hidden="true">⋮⋮</span>
    </button>
  );

  const treeConnector = visualIsLast ? (
    <span
      aria-hidden="true"
      data-testid={`tree-branch-connector-${poll.id}`}
      className={`pointer-events-none absolute bottom-1/2 -left-[calc(1rem+2px)] w-4 border-b border-l border-hairline ${
        visualIsFirst ? 'top-0' : '-top-px'
      }`}
    />
  ) : (
    <span
      aria-hidden="true"
      data-testid={`tree-branch-connector-${poll.id}`}
      className="pointer-events-none absolute bottom-1/2 -left-[calc(1rem+2px)] h-px w-4 bg-hairline"
    />
  );

  return (
    <div ref={setNodeRef} style={style} className="relative">
      {!visualIsLast && (
        <span
          aria-hidden="true"
          data-testid={`tree-trunk-${poll.id}`}
          className={`pointer-events-none absolute bottom-0 -left-4 w-px bg-hairline ${
            visualIsFirst ? 'top-0' : '-top-px'
          }`}
        />
      )}
      <PollCard
        poll={poll}
        timeZone={timeZone}
        isSelected={isSelected}
        isRetrying={isRetrying}
        isJustSynced={isJustSynced}
        onSelect={onSelect}
        dragHandle={dragHandle}
        treeConnector={treeConnector}
        isDragging={isDragging}
        isDropOver={isOver && !isDragging}
      />
    </div>
  );
}
