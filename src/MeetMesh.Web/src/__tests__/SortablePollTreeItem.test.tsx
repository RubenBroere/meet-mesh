import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SortablePollTreeItem } from '../components/polls/SortablePollTreeItem';
import type { SyncedPollDto } from '../types';

const mockUseSortable = vi.fn();

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: (args: unknown) => mockUseSortable(args),
}));

const samplePoll: SyncedPollDto = {
  id: 'poll-1',
  pollGroupId: 'group-1',
  pollGroupName: 'Work',
  provider: 'LettuceMeet',
  pollUrl: 'https://lettucemeet.com/l/poll1',
  externalPollId: 'poll1',
  title: 'Weekly Sync',
  participantName: 'Ruben',
  participantEmail: 'ruben@example.com',
  hasParticipantNameOverride: false,
  hasParticipantEmailOverride: false,
  hasProviderToken: false,
  respectWorkingHours: true,
  hasRespectWorkingHoursOverride: false,
  markBufferOverlapAsMaybe: false,
  hasMarkBufferOverlapAsMaybeOverride: false,
  bufferBeforeMinutes: 15,
  hasBufferBeforeOverride: false,
  bufferAfterMinutes: 15,
  hasBufferAfterOverride: false,
  isEnabled: true,
  sortOrder: 0,
  syncStatus: 'Synced',
  lastErrorCode: 'None',
  lastErrorMessage: null,
  consecutiveFailures: 0,
  earliestCandidateStartAt: null,
  latestCandidateEndAt: null,
  lastSyncedAt: '2026-12-14T08:00:00Z',
  createdAt: '2026-12-14T07:00:00Z',
  updatedAt: '2026-12-14T08:00:00Z',
  latestAttempt: null,
};

function renderItem(isFirst: boolean, isLast: boolean) {
  return render(
    <SortablePollTreeItem
      poll={samplePoll}
      containerKey="group-1"
      isFirst={isFirst}
      isLast={isLast}
      pollGroups={[]}
      defaultName="Ruben"
      defaultEmail="ruben@example.com"
      isExpanded={false}
      isEditing={false}
      isRetrying={false}
      isBusy={false}
      onRetry={vi.fn()}
      onToggleEdit={vi.fn()}
      onToggleExpand={vi.fn()}
      onToggleEnabled={vi.fn()}
      onRequestDelete={vi.fn()}
      onEditSaved={vi.fn().mockResolvedValue(undefined)}
    />,
  );
}

describe('SortablePollTreeItem live hover tree connectors', () => {
  beforeEach(() => {
    mockUseSortable.mockReset();
  });

  it('updates a dragged last item into a top trunk + horizontal branch when hovered over slot 0', () => {
    mockUseSortable.mockReturnValue({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: { x: 0, y: -160, scaleX: 1, scaleY: 1 },
      transition: undefined,
      isDragging: true,
      items: ['poll:poll-a', 'poll:poll-b', 'poll:poll-1'],
      newIndex: 0,
    });

    renderItem(false, true);

    const trunk = screen.getByTestId('tree-trunk-poll-1');
    expect(trunk).toHaveClass('-top-3', 'bottom-0', 'w-px', 'bg-slate-700/80');

    const branch = screen.getByTestId('tree-branch-connector-poll-1');
    expect(branch).toHaveClass('bottom-1/2', 'h-px', 'bg-slate-700/80');
    expect(branch).not.toHaveClass('border-l');
    // Connector stays undimmed while the dragged placeholder card fades its content
    expect(branch.closest('.opacity-40')).toBeNull();
  });

  it('terminates a shifted non-last item with an L-elbow when hovered into the last slot', () => {
    mockUseSortable.mockReturnValue({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: { x: 0, y: 80, scaleX: 1, scaleY: 1 },
      transition: undefined,
      isDragging: false,
      items: ['poll:poll-a', 'poll:poll-1', 'poll:poll-c'],
      newIndex: 2,
    });

    renderItem(false, false);

    expect(screen.queryByTestId('tree-trunk-poll-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-branch-connector-poll-1')).toHaveClass(
      'bottom-1/2',
      '-top-[calc(0.5rem+1px)]',
      'border-b',
      'border-l',
      'border-slate-700/80',
    );
  });

  it('connects a shifted non-first item flush to the top divider when hovered into slot 0', () => {
    mockUseSortable.mockReturnValue({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: { x: 0, y: -80, scaleX: 1, scaleY: 1 },
      transition: undefined,
      isDragging: false,
      items: ['poll:poll-a', 'poll:poll-1', 'poll:poll-c'],
      newIndex: 0,
    });

    renderItem(false, false);

    expect(screen.getByTestId('tree-trunk-poll-1')).toHaveClass('-top-3', 'bottom-0');
    expect(screen.getByTestId('tree-branch-connector-poll-1')).toHaveClass(
      'bottom-1/2',
      'h-px',
      'bg-slate-700/80',
    );
  });
});
