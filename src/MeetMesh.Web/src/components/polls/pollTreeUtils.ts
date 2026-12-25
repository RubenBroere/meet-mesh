import type { PollGroupDto, SyncedPollDto } from '../../types';

export const UNGROUPED_KEY = '__ungrouped__';
const COLLAPSED_STORAGE_KEY = 'meetmesh.pollsTree.collapsedGroups';

export function toGroupDndId(groupId: string): string {
  return `group:${groupId}`;
}

export function toContainerDndId(containerKey: string): string {
  return `container:${containerKey}`;
}

export function toPollDndId(pollId: string): string {
  return `poll:${pollId}`;
}

export function containerKeyForGroupId(pollGroupId: string | null | undefined): string {
  return pollGroupId ?? UNGROUPED_KEY;
}

export function groupIdForContainerKey(containerKey: string): string | null {
  return containerKey === UNGROUPED_KEY ? null : containerKey;
}

export function pollHasCustomOverrides(poll: SyncedPollDto): boolean {
  return (
    poll.hasParticipantNameOverride ||
    poll.hasParticipantEmailOverride ||
    poll.hasRespectWorkingHoursOverride ||
    poll.hasMarkBufferOverlapAsMaybeOverride ||
    poll.hasBufferBeforeOverride ||
    poll.hasBufferAfterOverride
  );
}

export function describePollOverrides(poll: SyncedPollDto): string[] {
  const labels: string[] = [];
  if (poll.hasParticipantNameOverride) {
    labels.push(`Participant name (${poll.participantName})`);
  }
  if (poll.hasParticipantEmailOverride) {
    labels.push(`Participant email (${poll.participantEmail ?? 'cleared'})`);
  }
  if (poll.hasRespectWorkingHoursOverride) {
    labels.push(`Working hours (${poll.respectWorkingHours ? 'enforced' : 'calendar only'})`);
  }
  if (poll.hasMarkBufferOverlapAsMaybeOverride) {
    labels.push(
      `Buffer overlap (${poll.markBufferOverlapAsMaybe ? 'mark as Maybe' : 'mark unavailable'})`,
    );
  }
  if (poll.hasBufferBeforeOverride || poll.hasBufferAfterOverride) {
    const beforeStr = poll.hasBufferBeforeOverride ? `${poll.bufferBeforeMinutes}m` : 'inherited';
    const afterStr = poll.hasBufferAfterOverride ? `${poll.bufferAfterMinutes}m` : 'inherited';
    labels.push(`Event buffers (${beforeStr} before / ${afterStr} after)`);
  }
  return labels;
}

export function buildContainersMap(
  groups: PollGroupDto[],
  visiblePolls: SyncedPollDto[],
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  const validGroupIds = new Set<string>();

  for (const g of groups) {
    map[g.id] = [];
    validGroupIds.add(g.id);
  }
  map[UNGROUPED_KEY] = [];

  for (const poll of visiblePolls) {
    const key =
      poll.pollGroupId && validGroupIds.has(poll.pollGroupId) ? poll.pollGroupId : UNGROUPED_KEY;
    const bucket = map[key];
    if (bucket) {
      bucket.push(poll.id);
    }
  }

  return map;
}

export function findPollContainerKey(
  containers: Record<string, string[]>,
  pollId: string,
): string | null {
  for (const [key, ids] of Object.entries(containers)) {
    if (ids.includes(pollId)) {
      return key;
    }
  }
  return null;
}

export function movePollInContainers(
  containers: Record<string, string[]>,
  pollId: string,
  targetContainerKey: string,
  targetIndex?: number,
): Record<string, string[]> {
  const sourceKey = findPollContainerKey(containers, pollId);
  if (!sourceKey) return containers;

  const sourceList = containers[sourceKey];
  const existingTargetList = containers[targetContainerKey];
  if (!sourceList || !existingTargetList) return containers;

  if (sourceKey === targetContainerKey) {
    const currentIndex = sourceList.indexOf(pollId);
    if (currentIndex === -1) return containers;

    const clampedIndex =
      targetIndex === undefined
        ? sourceList.length - 1
        : Math.max(0, Math.min(targetIndex, sourceList.length - 1));
    if (currentIndex === clampedIndex) return containers;

    const nextList = [...sourceList];
    nextList.splice(currentIndex, 1);
    nextList.splice(clampedIndex, 0, pollId);

    return {
      ...containers,
      [sourceKey]: nextList,
    };
  }

  const nextSource = sourceList.filter((id) => id !== pollId);
  const targetList = existingTargetList.filter((id) => id !== pollId);
  const insertAt =
    targetIndex === undefined
      ? targetList.length
      : Math.max(0, Math.min(targetIndex, targetList.length));

  const nextTarget = [...targetList];
  nextTarget.splice(insertAt, 0, pollId);

  return {
    ...containers,
    [sourceKey]: nextSource,
    [targetContainerKey]: nextTarget,
  };
}

export function applyOptimisticGroupReorder(
  groups: PollGroupDto[],
  orderedGroupIds: string[],
): PollGroupDto[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const result: PollGroupDto[] = [];
  const seen = new Set<string>();

  for (const id of orderedGroupIds) {
    const group = byId.get(id);
    if (group && !seen.has(id)) {
      seen.add(id);
      result.push({ ...group, sortOrder: result.length });
    }
  }

  for (const group of groups) {
    if (!seen.has(group.id)) {
      result.push({ ...group, sortOrder: result.length });
    }
  }

  return result;
}

export function applyOptimisticPollReorder(
  allPolls: SyncedPollDto[],
  targetGroup: PollGroupDto | null,
  orderedPollIds: string[],
  keepPollOverrides: boolean,
): SyncedPollDto[] {
  const targetGroupId = targetGroup?.id ?? null;
  const targetGroupName = targetGroup?.name ?? null;
  const orderIndex = new Map(orderedPollIds.map((id, idx) => [id, idx]));

  const updated = allPolls.map((poll) => {
    const idx = orderIndex.get(poll.id);
    if (idx === undefined) {
      return poll;
    }

    const groupChanged = (poll.pollGroupId ?? null) !== targetGroupId;
    if (!groupChanged) {
      return { ...poll, sortOrder: idx };
    }

    const clearOverrides = targetGroupId !== null && !keepPollOverrides;
    const willResync =
      poll.isEnabled && poll.syncStatus !== 'Archived' && poll.syncStatus !== 'ActionRequired';

    return {
      ...poll,
      pollGroupId: targetGroupId,
      pollGroupName: targetGroupName,
      sortOrder: idx,
      syncStatus: willResync ? ('Pending' as const) : poll.syncStatus,
      ...(clearOverrides
        ? {
            hasParticipantNameOverride: false,
            hasParticipantEmailOverride: false,
            hasRespectWorkingHoursOverride: false,
            hasMarkBufferOverlapAsMaybeOverride: false,
            hasBufferBeforeOverride: false,
            hasBufferAfterOverride: false,
          }
        : {}),
    };
  });

  // Preserve relative order of unlisted polls in the target bucket after orderedPollIds
  const unlistedInBucket = updated
    .filter((p) => (p.pollGroupId ?? null) === targetGroupId && !orderIndex.has(p.id))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const unlistedOrderMap = new Map(
    unlistedInBucket.map((p, idx) => [p.id, orderedPollIds.length + idx]),
  );

  return updated
    .map((p) => {
      const nextSort = unlistedOrderMap.get(p.id);
      return nextSort !== undefined ? { ...p, sortOrder: nextSort } : p;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function loadCollapsedGroups(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore storage read errors (e.g., private browsing or jsdom edge cases)
  }
  return new Set();
}

export function saveCollapsedGroups(collapsed: Set<string>): void {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(Array.from(collapsed)));
  } catch {
    // Ignore storage write errors
  }
}
