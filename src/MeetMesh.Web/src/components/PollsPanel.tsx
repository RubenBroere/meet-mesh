import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  closestCenter,
  closestCorners,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useQueryClient } from '@tanstack/react-query';
import { invalidatePollsAndGroups, invalidateWorkspaceQueries } from '../api/queryClient';
import {
  getGetPollGroupsQueryKey,
  useDeletePollGroup,
  useReorderPollGroups,
} from '../generated/endpoints/poll-groups/poll-groups';
import {
  getGetPollsQueryKey,
  useReorderPolls,
} from '../generated/endpoints/polls/polls';
import type {
  CalendarConnectionSummary,
  PollGroupDto,
  SyncedPollDto,
  UserSettingsDto,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { PollGroupForm } from './poll-groups/PollGroupForm';
import {
  buildCalendarItems,
  createEmptyForm,
  createFormFromGroup,
  type GroupFormState,
} from './poll-groups/types';
import { AddPollForm } from './polls/AddPollForm';
import { MovePollOverridesDialog } from './polls/MovePollOverridesDialog';
import { PollGroupTreeNode } from './polls/PollGroupTreeNode';
import {
  applyOptimisticGroupReorder,
  applyOptimisticPollReorder,
  buildContainersMap,
  containerKeyForGroupId,
  findPollContainerKey,
  groupIdForContainerKey,
  loadCollapsedGroups,
  movePollInContainers,
  pollHasCustomOverrides,
  saveCollapsedGroups,
  toGroupDndId,
  UNGROUPED_KEY,
} from './polls/pollTreeUtils';
import { UngroupedTreeNode } from './polls/UngroupedTreeNode';
import type { GroupLens } from './schedule/CalendarWorkspace';
import { getGroupDotColor, resolveSafeTimeZone } from './schedule/scheduleUtils';
import { AlertNotice } from './ui/AlertNotice';
import { SegmentedControl } from './ui/SegmentedControl';
import { SlideOverSheet } from './ui/SlideOverSheet';

export type PollsFilterTab = 'active' | 'errors' | 'archived';

interface Props {
  polls: SyncedPollDto[];
  pollGroups: PollGroupDto[];
  calendars: CalendarConnectionSummary | null;
  settings: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  retryingIds: Set<string>;
  lens?: GroupLens;
  filter?: PollsFilterTab;
  onChangeFilter?: (next: PollsFilterTab) => void;
  selectedPollId?: string | null;
  onSelectPoll?: (poll: SyncedPollDto) => void;
  onOpenAddPoll?: (groupId?: string) => void;
  recentlySyncedPollIds?: Set<string>;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
}

type ActiveDrag =
  | { type: 'group'; groupId: string }
  | { type: 'poll'; pollId: string }
  | null;

interface PendingOverrideMove {
  poll: SyncedPollDto;
  targetGroup: PollGroupDto;
  orderedPollIds: string[];
}

const POLLS_QUERY_KEY = getGetPollsQueryKey({ includeArchived: true });
const POLL_GROUPS_QUERY_KEY = getGetPollGroupsQueryKey();

const treeCollisionDetection: CollisionDetection = (args) => {
  const activeType = args.active.data.current?.type;

  if (activeType === 'group') {
    const groupDroppables = args.droppableContainers.filter(
      (c) => c.data.current?.type === 'group',
    );
    return closestCenter({ ...args, droppableContainers: groupDroppables });
  }

  if (activeType === 'poll') {
    const pollDroppables = args.droppableContainers.filter(
      (c) => c.data.current?.type === 'poll',
    );
    const containerDroppables = args.droppableContainers.filter(
      (c) => c.data.current?.type === 'container',
    );

    const pollPointerHits = pointerWithin({ ...args, droppableContainers: pollDroppables });
    if (pollPointerHits.length > 0) {
      return pollPointerHits;
    }

    const containerPointerHits = pointerWithin({
      ...args,
      droppableContainers: containerDroppables,
    });
    if (containerPointerHits.length > 0) {
      return containerPointerHits;
    }

    return closestCorners({
      ...args,
      droppableContainers: [...pollDroppables, ...containerDroppables],
    });
  }

  return closestCorners(args);
};

export function PollsPanel({
  polls,
  pollGroups,
  calendars,
  settings,
  defaultName,
  defaultEmail,
  retryingIds,
  lens = 'all',
  filter: controlledFilter,
  onChangeFilter,
  selectedPollId = null,
  onSelectPoll,
  onOpenAddPoll,
  recentlySyncedPollIds = new Set(),
  inspectorOpen,
  onToggleInspector,
}: Props) {
  const queryClient = useQueryClient();
  const deletePollGroupMutation = useDeletePollGroup();
  const reorderPollsMutation = useReorderPolls();
  const reorderPollGroupsMutation = useReorderPollGroups();

  const timeZone = resolveSafeTimeZone(settings?.timeZoneId);
  const calendarItems = useMemo(() => buildCalendarItems(calendars), [calendars]);
  const calendarsLoaded = calendars !== null;

  const [internalFilter, setInternalFilter] = useState<PollsFilterTab>('active');
  const filter = controlledFilter ?? internalFilter;
  const setFilter = (next: PollsFilterTab) => {
    setInternalFilter(next);
    onChangeFilter?.(next);
  };

  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => loadCollapsedGroups());
  const [editingGroupId, setEditingGroupId] = useState<string | 'new' | null>(null);
  const [initialGroupForm, setInitialGroupForm] = useState<GroupFormState | null>(null);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<PollGroupDto | null>(null);

  // Fallback Tier-2 sheet for standalone tests when onOpenAddPoll is not supplied by App
  const [localAddPollGroupId, setLocalAddPollGroupId] = useState<string | null>(null);

  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Drag-and-drop state
  const [activeDrag, setActiveDrag] = useState<ActiveDrag>(null);
  const [dragContainers, setDragContainers] = useState<Record<string, string[]> | null>(null);
  const [overContainerKey, setOverContainerKey] = useState<string | null>(null);
  const [pendingOverrideMove, setPendingOverrideMove] = useState<PendingOverrideMove | null>(null);
  const [committingMove, setCommittingMove] = useState(false);

  const dragContainersRef = useRef<Record<string, string[]> | null>(null);
  const initialDragSnapshotRef = useRef<Record<string, string[]> | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);
  const autoExpandTargetRef = useRef<string | null>(null);

  const clearAutoExpandTimer = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    autoExpandTargetRef.current = null;
  }, []);

  useEffect(() => () => clearAutoExpandTimer(), [clearAutoExpandTimer]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const updateCollapsedGroups = useCallback((updater: (prev: Set<string>) => Set<string>) => {
    setCollapsedGroups((prev) => {
      const next = updater(prev);
      saveCollapsedGroups(next);
      return next;
    });
  }, []);

  const toggleGroupCollapsed = useCallback(
    (key: string) => {
      updateCollapsedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [updateCollapsedGroups],
  );

  const expandBranch = useCallback(
    (key: string) => {
      updateCollapsedGroups((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    },
    [updateCollapsedGroups],
  );

  const effectiveLens: GroupLens =
    lens !== 'all' && lens !== 'global' && !pollGroups.some((g) => g.id === lens) ? 'all' : lens;

  const lensFilteredPolls = useMemo(() => {
    if (effectiveLens === 'all') return polls;
    if (effectiveLens === 'global') return polls.filter((p) => !p.pollGroupId);
    return polls.filter((p) => p.pollGroupId === effectiveLens);
  }, [polls, effectiveLens]);

  const activeCount = lensFilteredPolls.filter((p) => p.syncStatus !== 'Archived').length;
  const errorCount = lensFilteredPolls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const archivedCount = lensFilteredPolls.filter((p) => p.syncStatus === 'Archived').length;

  const visiblePolls = useMemo(
    () =>
      lensFilteredPolls.filter((p) => {
        if (filter === 'archived') return p.syncStatus === 'Archived';
        if (filter === 'errors') {
          return p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired';
        }
        return p.syncStatus !== 'Archived';
      }),
    [lensFilteredPolls, filter],
  );

  const pollsById = useMemo(() => new Map(polls.map((p) => [p.id, p])), [polls]);
  const groupsById = useMemo(() => new Map(pollGroups.map((g) => [g.id, g])), [pollGroups]);

  const baseContainers = useMemo(
    () => buildContainersMap(pollGroups, visiblePolls),
    [pollGroups, visiblePolls],
  );
  const activeContainers = dragContainers ?? baseContainers;

  const handleSelectFilter = (nextFilter: PollsFilterTab) => {
    setFilter(nextFilter);
    if (nextFilter === 'errors') {
      const alertBranchKeys = new Set(
        polls
          .filter((p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired')
          .map((p) => containerKeyForGroupId(p.pollGroupId)),
      );
      if (alertBranchKeys.size > 0) {
        updateCollapsedGroups((prev) => {
          const next = new Set(prev);
          for (const key of alertBranchKeys) {
            next.delete(key);
          }
          return next;
        });
      }
    }
  };

  const openCreateGroupForm = () => {
    setEditingGroupId('new');
    setInitialGroupForm(createEmptyForm(calendarItems, settings));
    setBannerMessage(null);
    setBannerError(null);
  };

  const openEditGroupForm = (group: PollGroupDto) => {
    setEditingGroupId(group.id);
    setInitialGroupForm(createFormFromGroup(group, calendarItems, settings));
    setBannerMessage(null);
    setBannerError(null);
  };

  const closeGroupForm = () => {
    setEditingGroupId(null);
    setInitialGroupForm(null);
  };

  const handleTriggerAddPoll = (groupId?: string) => {
    if (onOpenAddPoll) {
      onOpenAddPoll(groupId);
    } else {
      setLocalAddPollGroupId(groupId ?? '');
    }
  };

  const handleConfirmDeleteGroup = async () => {
    if (!pendingDeleteGroup) return;
    const group = pendingDeleteGroup;
    setDeletingGroupId(group.id);
    setBannerMessage(null);
    setBannerError(null);
    try {
      await deletePollGroupMutation.mutateAsync({ id: group.id });
      if (editingGroupId === group.id) closeGroupForm();
      setPendingDeleteGroup(null);
      await invalidateWorkspaceQueries(queryClient);
      setBannerMessage(`Deleted poll group "${group.name}".`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete poll group.');
    } finally {
      setDeletingGroupId(null);
    }
  };

  const commitPollReorder = async (
    movedPoll: SyncedPollDto,
    targetGroup: PollGroupDto | null,
    orderedPollIds: string[],
    keepPollOverrides: boolean,
    movedAcrossGroups: boolean,
  ) => {
    setCommittingMove(true);
    setBannerError(null);

    const prevPolls = queryClient.getQueryData<SyncedPollDto[]>(POLLS_QUERY_KEY);
    if (prevPolls) {
      queryClient.setQueryData<SyncedPollDto[]>(
        POLLS_QUERY_KEY,
        applyOptimisticPollReorder(prevPolls, targetGroup, orderedPollIds, keepPollOverrides),
      );
    }

    const targetKey = containerKeyForGroupId(targetGroup?.id ?? null);
    expandBranch(targetKey);

    try {
      const res = await reorderPollsMutation.mutateAsync({
        data: {
          targetPollGroupId: targetGroup?.id ?? null,
          orderedPollIds,
          keepPollOverrides,
        },
      });
      await invalidatePollsAndGroups(queryClient);

      if (movedAcrossGroups) {
        const pollLabel = movedPoll.title ?? movedPoll.externalPollId;
        const targetLabel = targetGroup ? `"${targetGroup.name}"` : 'Ungrouped';
        const resyncNote = res.resyncedPolls > 0 ? ' and queued re-sync' : '';
        setBannerMessage(`Moved "${pollLabel}" to ${targetLabel}${resyncNote}.`);
      }
    } catch (err) {
      if (prevPolls) {
        queryClient.setQueryData<SyncedPollDto[]>(POLLS_QUERY_KEY, prevPolls);
      }
      setBannerError(err instanceof Error ? err.message : 'Failed to save poll order.');
    } finally {
      setCommittingMove(false);
    }
  };

  const commitGroupReorder = async (orderedGroupIds: string[]) => {
    setBannerError(null);
    const prevGroups = queryClient.getQueryData<PollGroupDto[]>(POLL_GROUPS_QUERY_KEY);
    if (prevGroups) {
      queryClient.setQueryData<PollGroupDto[]>(
        POLL_GROUPS_QUERY_KEY,
        applyOptimisticGroupReorder(prevGroups, orderedGroupIds),
      );
    }

    try {
      await reorderPollGroupsMutation.mutateAsync({
        data: { groupIds: orderedGroupIds },
      });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      if (prevGroups) {
        queryClient.setQueryData<PollGroupDto[]>(POLL_GROUPS_QUERY_KEY, prevGroups);
      }
      setBannerError(err instanceof Error ? err.message : 'Failed to save group order.');
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current;
    clearAutoExpandTimer();
    setBannerError(null);

    if (data?.type === 'group' && typeof data.groupId === 'string') {
      setActiveDrag({ type: 'group', groupId: data.groupId });
      setDragContainers(null);
      dragContainersRef.current = null;
      initialDragSnapshotRef.current = null;
      return;
    }

    if (data?.type === 'poll' && typeof data.pollId === 'string') {
      const snapshot = buildContainersMap(pollGroups, visiblePolls);
      setActiveDrag({ type: 'poll', pollId: data.pollId });
      setDragContainers(snapshot);
      dragContainersRef.current = snapshot;
      initialDragSnapshotRef.current = snapshot;
      setOverContainerKey(findPollContainerKey(snapshot, data.pollId));
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (active.data.current?.type !== 'poll') return;

    const activePollId = active.data.current.pollId as string;
    const currentContainers = dragContainersRef.current;
    if (!currentContainers) return;

    if (!over) {
      setOverContainerKey(null);
      clearAutoExpandTimer();
      return;
    }

    const overData = over.data.current;
    let targetKey: string | null = null;
    let targetIndex: number | undefined;

    if (overData?.type === 'poll' && typeof overData.pollId === 'string') {
      const overPollId = overData.pollId;
      targetKey = findPollContainerKey(currentContainers, overPollId);
      if (targetKey) {
        const list = currentContainers[targetKey];
        if (list) {
          targetIndex = list.indexOf(overPollId);
        }
      }
    } else if (overData?.type === 'container' && typeof overData.containerKey === 'string') {
      targetKey = overData.containerKey;
      targetIndex = undefined;
    }

    setOverContainerKey(targetKey);

    if (targetKey && collapsedGroups.has(targetKey)) {
      if (autoExpandTargetRef.current !== targetKey) {
        clearAutoExpandTimer();
        autoExpandTargetRef.current = targetKey;
        const keyToExpand = targetKey;
        autoExpandTimerRef.current = window.setTimeout(() => {
          expandBranch(keyToExpand);
          autoExpandTimerRef.current = null;
          autoExpandTargetRef.current = null;
        }, 450);
      }
    } else {
      clearAutoExpandTimer();
    }

    if (!targetKey) return;

    const sourceKey = findPollContainerKey(currentContainers, activePollId);
    if (!sourceKey || sourceKey === targetKey) {
      return;
    }

    const nextContainers = movePollInContainers(
      currentContainers,
      activePollId,
      targetKey,
      targetIndex,
    );
    dragContainersRef.current = nextContainers;
    setDragContainers(nextContainers);
  };

  const resetDragState = () => {
    clearAutoExpandTimer();
    setActiveDrag(null);
    setDragContainers(null);
    setOverContainerKey(null);
    dragContainersRef.current = null;
    initialDragSnapshotRef.current = null;
  };

  const handleDragCancel = () => {
    resetDragState();
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const activeData = active.data.current;

    if (activeData?.type === 'group') {
      const activeGroupId = activeData.groupId as string;
      const overGroupId =
        over?.data.current?.type === 'group' ? (over.data.current.groupId as string) : null;
      resetDragState();

      if (!overGroupId || activeGroupId === overGroupId) return;

      const oldIndex = pollGroups.findIndex((g) => g.id === activeGroupId);
      const newIndex = pollGroups.findIndex((g) => g.id === overGroupId);
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

      const reorderedIds = arrayMove(
        pollGroups.map((g) => g.id),
        oldIndex,
        newIndex,
      );
      void commitGroupReorder(reorderedIds);
      return;
    }

    if (activeData?.type === 'poll') {
      const activePollId = activeData.pollId as string;
      const initialSnapshot = initialDragSnapshotRef.current;
      let finalContainers = dragContainersRef.current;
      clearAutoExpandTimer();

      if (!initialSnapshot || !finalContainers) {
        resetDragState();
        return;
      }

      if (over) {
        const overData = over.data.current;
        if (overData?.type === 'poll' && typeof overData.pollId === 'string') {
          const overPollId = overData.pollId;
          const targetKey = findPollContainerKey(finalContainers, overPollId);
          const list = targetKey ? finalContainers[targetKey] : undefined;
          if (targetKey && list) {
            const targetIdx = list.indexOf(overPollId);
            finalContainers = movePollInContainers(
              finalContainers,
              activePollId,
              targetKey,
              targetIdx,
            );
          }
        } else if (overData?.type === 'container' && typeof overData.containerKey === 'string') {
          const targetKey = overData.containerKey;
          const currentKey = findPollContainerKey(finalContainers, activePollId);
          if (currentKey && currentKey !== targetKey) {
            finalContainers = movePollInContainers(finalContainers, activePollId, targetKey);
          }
        }
      }

      const initialKey = findPollContainerKey(initialSnapshot, activePollId);
      const finalKey = findPollContainerKey(finalContainers, activePollId);

      if (!initialKey || !finalKey) {
        resetDragState();
        return;
      }

      const initialIds = initialSnapshot[initialKey] ?? [];
      const finalIds = finalContainers[finalKey] ?? [];
      const movedAcrossGroups = initialKey !== finalKey;
      const sameOrder =
        !movedAcrossGroups &&
        initialIds.length === finalIds.length &&
        initialIds.every((id, i) => id === finalIds[i]);

      if (sameOrder) {
        resetDragState();
        return;
      }

      const movedPoll = pollsById.get(activePollId);
      if (!movedPoll) {
        resetDragState();
        return;
      }

      const targetGroupId = groupIdForContainerKey(finalKey);
      const targetGroup = targetGroupId ? (groupsById.get(targetGroupId) ?? null) : null;

      if (movedAcrossGroups && targetGroup !== null && pollHasCustomOverrides(movedPoll)) {
        setActiveDrag(null);
        setOverContainerKey(null);
        dragContainersRef.current = finalContainers;
        setDragContainers(finalContainers);
        setPendingOverrideMove({
          poll: movedPoll,
          targetGroup,
          orderedPollIds: finalIds,
        });
        return;
      }

      resetDragState();
      void commitPollReorder(movedPoll, targetGroup, finalIds, false, movedAcrossGroups);
    }
  };

  const handleResolveOverrideMove = async (keepPollOverrides: boolean) => {
    if (!pendingOverrideMove) return;
    const { poll, targetGroup, orderedPollIds } = pendingOverrideMove;
    setPendingOverrideMove(null);
    resetDragState();
    await commitPollReorder(poll, targetGroup, orderedPollIds, keepPollOverrides, true);
  };

  const handleCancelOverrideMove = () => {
    setPendingOverrideMove(null);
    resetDragState();
  };

  const groupDndIds = useMemo(() => pollGroups.map((g) => toGroupDndId(g.id)), [pollGroups]);
  const isDraggingAnyPoll = activeDrag?.type === 'poll';
  const activeDraggedPoll =
    activeDrag?.type === 'poll' ? (pollsById.get(activeDrag.pollId) ?? null) : null;
  const activeDraggedGroup =
    activeDrag?.type === 'group' ? (groupsById.get(activeDrag.groupId) ?? null) : null;

  const ungroupedPollIds = activeContainers[UNGROUPED_KEY] ?? [];
  const ungroupedPolls = ungroupedPollIds
    .map((id) => pollsById.get(id))
    .filter((p): p is SyncedPollDto => p !== undefined);

  const visibleGroups = useMemo(() => {
    const base =
      effectiveLens === 'global'
        ? []
        : effectiveLens !== 'all'
          ? pollGroups.filter((g) => g.id === effectiveLens)
          : pollGroups;

    if (filter === 'active') return base;
    return base.filter(
      (g) => (activeContainers[g.id]?.length ?? 0) > 0 || overContainerKey === g.id,
    );
  }, [effectiveLens, filter, pollGroups, activeContainers, overContainerKey]);

  const showUngroupedBranch =
    effectiveLens === 'global' ||
    (effectiveLens === 'all' &&
      (filter === 'active' ||
        ungroupedPolls.length > 0 ||
        isDraggingAnyPoll ||
        pollGroups.length === 0));

  const allCollapsibleKeys = useMemo(
    () => [
      ...visibleGroups.map((g) => g.id),
      ...(showUngroupedBranch ? [UNGROUPED_KEY] : []),
    ],
    [visibleGroups, showUngroupedBranch],
  );
  const allCollapsed =
    allCollapsibleKeys.length > 0 && allCollapsibleKeys.every((k) => collapsedGroups.has(k));

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      updateCollapsedGroups(() => new Set());
    } else {
      updateCollapsedGroups(() => new Set(allCollapsibleKeys));
    }
  };

  const filterOptions = [
    { value: 'active' as const, label: `Active (${activeCount})` },
    { value: 'errors' as const, label: `Alerts (${errorCount})` },
    { value: 'archived' as const, label: `Archived (${archivedCount})` },
  ];

  return (
    <div className="flex flex-col">
      {/* Polls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-2">
        <SegmentedControl
          options={filterOptions}
          value={filter}
          onChange={handleSelectFilter}
          ariaLabel="Filter polls by status"
          mode="tabs"
        />

        <div className="flex flex-wrap items-center gap-2">
          {allCollapsibleKeys.length > 0 && (
            <button type="button" onClick={handleToggleCollapseAll} className="btn btn-sm">
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </button>
          )}

          <button type="button" onClick={openCreateGroupForm} className="btn btn-sm">
            New group
          </button>

          {onToggleInspector && (
            <button
              type="button"
              onClick={onToggleInspector}
              className="btn btn-sm hidden lg:inline-flex"
            >
              {inspectorOpen ? 'Hide details' : 'Show details'}
            </button>
          )}
        </div>
      </div>

      {/* Notices */}
      {(bannerMessage || bannerError) && (
        <div className="space-y-2 border-b border-hairline px-3 py-2">
          {bannerMessage && (
            <AlertNotice tone="success" onDismiss={() => setBannerMessage(null)}>
              {bannerMessage}
            </AlertNotice>
          )}
          {bannerError && (
            <AlertNotice tone="error" onDismiss={() => setBannerError(null)}>
              {bannerError}
            </AlertNotice>
          )}
        </div>
      )}

      {/* Column Micro-Header */}
      <div className="hidden grid-cols-[44px_112px_minmax(0,1fr)_92px_54px_46px] items-center gap-2.5 border-b border-border-strong bg-surface px-6 py-1.5 sm:grid">
        <span className="micro-heading" />
        <span className="micro-heading">Status</span>
        <span className="micro-heading">Poll</span>
        <span className="micro-heading">Provider</span>
        <span className="micro-heading text-right">Slots</span>
        <span className="micro-heading text-right">Sync</span>
      </div>

      {/* Tree Content */}
      {filter !== 'active' && visiblePolls.length === 0 ? (
        <div className="px-4 py-12 text-center text-[13px] text-ink-muted">
          {filter === 'errors'
            ? 'No polls with sync alerts right now.'
            : 'No archived polls yet.'}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={treeCollisionDetection}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div>
            <SortableContext items={groupDndIds} strategy={verticalListSortingStrategy}>
              {visibleGroups.map((group) => {
                const groupPollIds = activeContainers[group.id] ?? [];
                const groupPolls = groupPollIds
                  .map((id) => pollsById.get(id))
                  .filter((p): p is SyncedPollDto => p !== undefined);

                return (
                  <PollGroupTreeNode
                    key={group.id}
                    group={group}
                    polls={groupPolls}
                    timeZone={timeZone}
                    isCollapsed={collapsedGroups.has(group.id)}
                    isDeleting={deletingGroupId === group.id}
                    isPollDropTarget={isDraggingAnyPoll && overContainerKey === group.id}
                    isDraggingAnyPoll={isDraggingAnyPoll}
                    selectedPollId={selectedPollId}
                    retryingIds={retryingIds}
                    recentlySyncedPollIds={recentlySyncedPollIds}
                    onToggleCollapse={() => toggleGroupCollapsed(group.id)}
                    onEditGroup={() => openEditGroupForm(group)}
                    onNewPollInGroup={() => handleTriggerAddPoll(group.id)}
                    onDeleteGroup={() => setPendingDeleteGroup(group)}
                    onSelectPoll={(poll) => onSelectPoll?.(poll)}
                  />
                );
              })}
            </SortableContext>

            {showUngroupedBranch && (
              <UngroupedTreeNode
                polls={ungroupedPolls}
                allGroups={pollGroups}
                timeZone={timeZone}
                isCollapsed={collapsedGroups.has(UNGROUPED_KEY)}
                isPollDropTarget={isDraggingAnyPoll && overContainerKey === UNGROUPED_KEY}
                isDraggingAnyPoll={isDraggingAnyPoll}
                selectedPollId={selectedPollId}
                retryingIds={retryingIds}
                recentlySyncedPollIds={recentlySyncedPollIds}
                onToggleCollapse={() => toggleGroupCollapsed(UNGROUPED_KEY)}
                onSelectPoll={(poll) => onSelectPoll?.(poll)}
              />
            )}

            {pollGroups.length === 0 && filter === 'active' && (
              <div className="border-b border-hairline bg-surface px-4 py-3 text-[12px] text-ink-secondary">
                Create a poll group to share custom working hours, calendars, or event filters —
                then drag polls into it.
              </div>
            )}
          </div>

          <DragOverlay dropAnimation={null}>
            {activeDraggedPoll && (
              <div className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-accent bg-elevated px-3 py-2 text-[13px]">
                <span aria-hidden="true" className="font-mono text-[12px] text-ink-muted">
                  ⋮⋮
                </span>
                <span className="font-medium text-ink-primary">
                  {activeDraggedPoll.title ?? activeDraggedPoll.externalPollId}
                </span>
                <span className="text-[11px] text-ink-secondary">{activeDraggedPoll.provider}</span>
              </div>
            )}

            {activeDraggedGroup && (
              <div className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-accent bg-elevated px-3 py-2 text-[13px]">
                <span
                  className="h-[7px] w-[7px] rounded-[var(--radius-chip)]"
                  style={{ backgroundColor: getGroupDotColor(activeDraggedGroup.id) }}
                  aria-hidden="true"
                />
                <span className="font-bold text-ink-primary">{activeDraggedGroup.name}</span>
                <span className="font-mono text-[11px] text-ink-muted num">
                  {activeDraggedGroup.pollCount}
                </span>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      {/* Tier-2 Slide-Over Sheet: Create / Edit Poll Group (660px desktop for 7-day working hours grid) */}
      <SlideOverSheet
        open={Boolean(editingGroupId && initialGroupForm)}
        title={
          editingGroupId === 'new'
            ? 'Create poll group'
            : `Edit poll group — ${initialGroupForm?.name ?? ''}`
        }
        widthClassName="w-[660px] max-w-full"
        closeLabel="Close poll group form"
        onClose={closeGroupForm}
      >
        {editingGroupId && initialGroupForm && (
          <PollGroupForm
            key={editingGroupId}
            editingGroupId={editingGroupId}
            initialForm={initialGroupForm}
            calendarItems={calendarItems}
            calendarsLoaded={calendarsLoaded}
            settings={settings}
            onClose={closeGroupForm}
            onSaved={async (msg) => {
              await invalidateWorkspaceQueries(queryClient);
              closeGroupForm();
              setBannerMessage(msg);
            }}
          />
        )}
      </SlideOverSheet>

      {/* Fallback Tier-2 Add Poll Sheet when rendered standalone without App shell */}
      <SlideOverSheet
        open={localAddPollGroupId !== null}
        title="Add poll"
        closeLabel="Close add poll form"
        onClose={() => setLocalAddPollGroupId(null)}
      >
        {localAddPollGroupId !== null && (
          <AddPollForm
            key={localAddPollGroupId}
            pollGroups={pollGroups}
            settings={settings}
            defaultName={defaultName}
            defaultEmail={defaultEmail}
            initialGroupId={localAddPollGroupId}
            onAdded={() => setLocalAddPollGroupId(null)}
            onCancel={() => setLocalAddPollGroupId(null)}
          />
        )}
      </SlideOverSheet>

      <MovePollOverridesDialog
        open={pendingOverrideMove !== null}
        poll={pendingOverrideMove?.poll ?? null}
        targetGroup={pendingOverrideMove?.targetGroup ?? null}
        busy={committingMove}
        onUseGroupDefaults={() => void handleResolveOverrideMove(false)}
        onKeepOverrides={() => void handleResolveOverrideMove(true)}
        onCancel={handleCancelOverrideMove}
      />

      <ConfirmDialog
        open={pendingDeleteGroup !== null}
        title="Delete poll group?"
        description={
          pendingDeleteGroup
            ? pendingDeleteGroup.pollCount > 0
              ? `Delete poll group "${pendingDeleteGroup.name}"? Its ${pendingDeleteGroup.pollCount} assigned poll(s) will NOT be deleted — they will revert to global rules and re-sync.`
              : `Delete poll group "${pendingDeleteGroup.name}"?`
            : ''
        }
        confirmLabel="Delete group"
        busy={pendingDeleteGroup !== null && deletingGroupId === pendingDeleteGroup.id}
        onConfirm={() => void handleConfirmDeleteGroup()}
        onCancel={() => setPendingDeleteGroup(null)}
      />
    </div>
  );
}
