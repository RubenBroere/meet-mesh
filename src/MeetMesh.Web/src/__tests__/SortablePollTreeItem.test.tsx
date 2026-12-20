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
      timeZone="UTC"
      isFirst={isFirst}
      isLast={isLast}
      isSelected={false}
      isRetrying={false}
      onSelect={vi.fn()}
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
      isOver: false,
      items: ['poll:poll-a', 'poll:poll-b', 'poll:poll-1'],
      newIndex: 0,
    });

    renderItem(false, true);

    const trunk = screen.getByTestId('tree-trunk-poll-1');
    expect(trunk).toHaveClass('top-0', 'bottom-0', 'w-px', 'bg-hairline');

    const branch = screen.getByTestId('tree-branch-connector-poll-1');
    expect(branch).toHaveClass('bottom-1/2', 'h-px', 'bg-hairline');
    expect(branch).not.toHaveClass('border-l');
    expect(branch.closest('.opacity-30')).toBeNull();
  });

  it('terminates a shifted non-last item with an L-elbow when hovered into the last slot', () => {
    mockUseSortable.mockReturnValue({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: { x: 0, y: 80, scaleX: 1, scaleY: 1 },
      transition: undefined,
      isDragging: false,
      isOver: false,
      items: ['poll:poll-a', 'poll:poll-1', 'poll:poll-c'],
      newIndex: 2,
    });

    renderItem(false, false);

    expect(screen.queryByTestId('tree-trunk-poll-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-branch-connector-poll-1')).toHaveClass(
      'bottom-1/2',
      '-top-px',
      'border-b',
      'border-l',
      'border-hairline',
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
      isOver: false,
      items: ['poll:poll-a', 'poll:poll-1', 'poll:poll-c'],
      newIndex: 0,
    });

    renderItem(false, false);

    expect(screen.getByTestId('tree-trunk-poll-1')).toHaveClass('top-0', 'bottom-0');
    expect(screen.getByTestId('tree-branch-connector-poll-1')).toHaveClass(
      'bottom-1/2',
      'h-px',
      'bg-hairline',
    );
  });
});
