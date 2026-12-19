import { describe, expect, it } from 'vitest';
import {
  applyOptimisticGroupReorder,
  applyOptimisticPollReorder,
  buildContainersMap,
  describePollOverrides,
  movePollInContainers,
  pollHasCustomOverrides,
  UNGROUPED_KEY,
} from '../components/polls/pollTreeUtils';
import type { PollGroupDto, SyncedPollDto } from '../types';

function makeGroup(id: string, name: string, sortOrder = 0): PollGroupDto {
  return {
    id,
    name,
    description: null,
    useCustomWorkingHours: false,
    weeklyWindows: null,
    bufferBeforeMinutes: null,
    bufferAfterMinutes: null,
    defaultRespectWorkingHours: true,
    defaultMarkBufferOverlapAsMaybe: false,
    participantNameOverride: null,
    participantEmailOverride: null,
    useCustomCalendarSelection: false,
    calendarRules: [],
    sortOrder,
    pollCount: 0,
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
  };
}

function makePoll(
  id: string,
  pollGroupId: string | null,
  overrides: Partial<SyncedPollDto> = {},
): SyncedPollDto {
  return {
    id,
    pollGroupId,
    pollGroupName: pollGroupId ? `Group ${pollGroupId}` : null,
    provider: 'LettuceMeet',
    pollUrl: `https://lettucemeet.com/l/${id}`,
    externalPollId: id,
    title: `Poll ${id}`,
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
    lastSyncedAt: '2026-12-10T08:00:00Z',
    createdAt: '2026-12-10T07:00:00Z',
    updatedAt: '2026-12-10T08:00:00Z',
    latestAttempt: null,
    ...overrides,
  };
}

describe('pollTreeUtils', () => {
  it('builds containers map grouping polls by groupId and falling back to Ungrouped', () => {
    const groups = [makeGroup('g1', 'Work'), makeGroup('g2', 'Social')];
    const polls = [
      makePoll('p1', 'g1'),
      makePoll('p2', null),
      makePoll('p3', 'g1'),
      makePoll('p4', 'missing-group'),
    ];

    expect(buildContainersMap(groups, polls)).toEqual({
      g1: ['p1', 'p3'],
      g2: [],
      [UNGROUPED_KEY]: ['p2', 'p4'],
    });
  });

  it('reorders polls within the same container and moves polls across containers cleanly', () => {
    const initial = {
      g1: ['p1', 'p2', 'p3'],
      g2: ['p4'],
      [UNGROUPED_KEY]: [],
    };

    const intra = movePollInContainers(initial, 'p3', 'g1', 0);
    expect(intra.g1).toEqual(['p3', 'p1', 'p2']);

    const cross = movePollInContainers(intra, 'p1', 'g2', 0);
    expect(cross.g1).toEqual(['p3', 'p2']);
    expect(cross.g2).toEqual(['p1', 'p4']);

    const toUngrouped = movePollInContainers(cross, 'p4', UNGROUPED_KEY);
    expect(toUngrouped.g2).toEqual(['p1']);
    expect(toUngrouped[UNGROUPED_KEY]).toEqual(['p4']);
  });

  it('detects and describes custom per-poll overrides', () => {
    const plain = makePoll('p1', 'g1');
    expect(pollHasCustomOverrides(plain)).toBe(false);
    expect(describePollOverrides(plain)).toEqual([]);

    const customized = makePoll('p2', 'g1', {
      participantName: 'Nick',
      hasParticipantNameOverride: true,
      respectWorkingHours: false,
      hasRespectWorkingHoursOverride: true,
      bufferBeforeMinutes: 30,
      hasBufferBeforeOverride: true,
      bufferAfterMinutes: 10,
      hasBufferAfterOverride: true,
    });
    expect(pollHasCustomOverrides(customized)).toBe(true);
    expect(describePollOverrides(customized)).toEqual([
      'Participant name (Nick)',
      'Working hours (calendar only)',
      'Event buffers (30m before / 10m after)',
    ]);
  });

  it('optimistically updates group order and poll moves with override handling', () => {
    const g1 = makeGroup('g1', 'Alpha', 0);
    const g2 = makeGroup('g2', 'Beta', 1);

    const reorderedGroups = applyOptimisticGroupReorder([g1, g2], ['g2', 'g1']);
    expect(reorderedGroups.map((g) => `${g.id}:${g.sortOrder}`)).toEqual(['g2:0', 'g1:1']);

    const p1 = makePoll('p1', 'g1', {
      sortOrder: 0,
      hasParticipantNameOverride: true,
      syncStatus: 'Synced',
    });
    const p2 = makePoll('p2', 'g2', { sortOrder: 0, syncStatus: 'Synced' });
    const pArchived = makePoll('p3', 'g2', { sortOrder: 1, syncStatus: 'Archived' });

    const movedClear = applyOptimisticPollReorder([p1, p2, pArchived], g2, ['p1', 'p2'], false);
    const nextP1 = movedClear.find((p) => p.id === 'p1')!;
    const nextP2 = movedClear.find((p) => p.id === 'p2')!;
    const nextArchived = movedClear.find((p) => p.id === 'p3')!;

    expect(nextP1.pollGroupId).toBe('g2');
    expect(nextP1.sortOrder).toBe(0);
    expect(nextP1.hasParticipantNameOverride).toBe(false);
    expect(nextP1.syncStatus).toBe('Pending');
    expect(nextP2.sortOrder).toBe(1);
    expect(nextP2.syncStatus).toBe('Synced');
    expect(nextArchived.sortOrder).toBe(2);

    const movedKeep = applyOptimisticPollReorder([p1, p2], g2, ['p1', 'p2'], true);
    expect(movedKeep.find((p) => p.id === 'p1')?.hasParticipantNameOverride).toBe(true);
  });
});
