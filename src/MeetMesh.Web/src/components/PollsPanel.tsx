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
import {
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  GripVertical,
  Layers,
} from 'lucide-react';
import { invalidatePollsAndGroups, invalidateWorkspaceQueries } from '../api/queryClient';
import {
  getGetPollGroupsQueryKey,
  useDeletePollGroup,
  useReorderPollGroups,
} from '../generated/endpoints/poll-groups/poll-groups';
import {
  getGetPollsQueryKey,
  useDeletePoll,
  useReorderPolls,
  useUpdatePoll,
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
import { getGroupDotColor } from './schedule/scheduleUtils';

interface Props {
  polls: SyncedPollDto[];
  pollGroups: PollGroupDto[];
  calendars: CalendarConnectionSummary | null;
  settings: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  retryingIds: Set<string>;
  onRetry: (pollId: string) => void;
  onViewInCalendar?: (poll: SyncedPollDto) => void;
  initialEditingPollId?: string | null;
}

type FilterTab = 'active' | 'errors' | 'archived';

type ActiveDrag =
  | { type: 'group'; groupId: string }
  | { type: 'poll'; pollId: string }
  | null;

interface PendingOverrideMove {
  poll: SyncedPollDto;
  targetGroup: PollGroupDto;
  orderedPollIds: string[];
}

type PendingDelete =
  | { kind: 'poll'; poll: SyncedPollDto }
  | { kind: 'group'; group: PollGroupDto }
  | null;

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
  onRetry,
  onViewInCalendar,
  initialEditingPollId = null,
}: Props) {
  const queryClient = useQueryClient();
  const updatePollMutation = useUpdatePoll();
  const deletePollMutation = useDeletePoll();
  const deletePollGroupMutation = useDeletePollGroup();
  const reorderPollsMutation = useReorderPolls();
  const reorderPollGroupsMutation = useReorderPollGroups();

  const calendarItems = useMemo(() => buildCalendarItems(calendars), [calendars]);
  const calendarsLoaded = calendars !== null;

  const [filter, setFilter] = useState<FilterTab>('active');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    const initial = loadCollapsedGroups();
    if (initialEditingPollId) {
      const target = polls.find((p) => p.id === initialEditingPollId);
      if (target) {
        initial.delete(containerKeyForGroupId(target.pollGroupId));
      }
    }
    return initial;
  });

  const [expandedPollId, setExpandedPollId] = useState<string | null>(null);
  const [editingPollId, setEditingPollId] = useState<string | null>(initialEditingPollId);
  const [busyPollIds, setBusyPollIds] = useState<Set<string>>(new Set());

  const [editingGroupId, setEditingGroupId] = useState<string | 'new' | null>(null);
  const [initialGroupForm, setInitialGroupForm] = useState<GroupFormState | null>(null);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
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

  const allCollapsibleKeys = useMemo(
    () => [...pollGroups.map((g) => g.id), UNGROUPED_KEY],
    [pollGroups],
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

  const activeCount = polls.filter((p) => p.syncStatus !== 'Archived').length;
  const errorCount = polls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const archivedCount = polls.filter((p) => p.syncStatus === 'Archived').length;

  const visiblePolls = useMemo(
    () =>
      polls.filter((p) => {
        if (filter === 'archived') return p.syncStatus === 'Archived';
        if (filter === 'errors') {
          return p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired';
        }
        return p.syncStatus !== 'Archived';
      }),
    [polls, filter],
  );

  const pollsById = useMemo(() => new Map(polls.map((p) => [p.id, p])), [polls]);
  const groupsById = useMemo(() => new Map(pollGroups.map((g) => [g.id, g])), [pollGroups]);

  const baseContainers = useMemo(
    () => buildContainersMap(pollGroups, visiblePolls),
    [pollGroups, visiblePolls],
  );
  const activeContainers = dragContainers ?? baseContainers;

  const handleSelectFilter = (nextFilter: FilterTab) => {
    setFilter(nextFilter);
    if (nextFilter === 'errors') {
      // Auto-expand any branches that contain alert polls so alerts aren't hidden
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

  const markBusy = (pollId: string, busy: boolean) => {
    setBusyPollIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(pollId);
      else next.delete(pollId);
      return next;
    });
  };

  const handleToggleEnabled = async (poll: SyncedPollDto) => {
    setBannerError(null);
    markBusy(poll.id, true);
    try {
      await updatePollMutation.mutateAsync({
        id: poll.id,
        data: { isEnabled: !poll.isEnabled },
      });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to update poll status.');
    } finally {
      markBusy(poll.id, false);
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

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;

    if (pendingDelete.kind === 'poll') {
      const pollId = pendingDelete.poll.id;
      setBannerError(null);
      markBusy(pollId, true);
      try {
        await deletePollMutation.mutateAsync({ id: pollId });
        if (editingPollId === pollId) setEditingPollId(null);
        if (expandedPollId === pollId) setExpandedPollId(null);
        setPendingDelete(null);
        await invalidatePollsAndGroups(queryClient);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Failed to delete poll.');
      } finally {
        markBusy(pollId, false);
      }
      return;
    }

    const group = pendingDelete.group;
    setDeletingGroupId(group.id);
    setBannerMessage(null);
    setBannerError(null);
    try {
      await deletePollGroupMutation.mutateAsync({ id: group.id });
      if (editingGroupId === group.id) closeGroupForm();
      setPendingDelete(null);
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

    if (movedAcrossGroups && editingPollId === movedPoll.id) {
      setEditingPollId(null);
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

    // Auto-expand collapsed target branch after brief hover so user can position inside it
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

    // Move poll across containers live for smooth sortable preview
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

      // Prompt only when dragging a poll with custom per-poll overrides into another group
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
    if (filter === 'active') return pollGroups;
    // In Alerts or Archived views, show groups that have matching polls (or are currently hovered while dragging)
    return pollGroups.filter(
      (g) => (activeContainers[g.id]?.length ?? 0) > 0 || overContainerKey === g.id,
    );
  }, [filter, pollGroups, activeContainers, overContainerKey]);

  const showUngroupedBranch =
    filter === 'active' ||
    ungroupedPolls.length > 0 ||
    isDraggingAnyPoll ||
    pollGroups.length === 0;

  return (
    <div className="space-y-5">
      <AddPollForm
        pollGroups={pollGroups}
        settings={settings}
        defaultName={defaultName}
        defaultEmail={defaultEmail}
      />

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

      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter polls by status"
            className="flex flex-wrap items-center gap-2"
          >
            {(
              [
                ['active', `Active (${activeCount})`],
                ['errors', `Alerts (${errorCount})`],
                ['archived', `Archived (${archivedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={filter === key}
                type="button"
                onClick={() => handleSelectFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  filter === key
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pollGroups.length > 0 && (
              <button
                type="button"
                onClick={handleToggleCollapseAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    Expand all
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
                    Collapse all
                  </>
                )}
              </button>
            )}

            {!editingGroupId && (
              <button
                type="button"
                onClick={openCreateGroupForm}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                New Group
              </button>
            )}
          </div>
        </div>

        {bannerMessage && (
          <div
            role="status"
            className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300"
          >
            {bannerMessage}
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
          >
            {bannerError}
          </div>
        )}

        {filter !== 'active' && visiblePolls.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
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
            <div className="space-y-3">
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
                      allGroups={pollGroups}
                      settings={settings}
                      isCollapsed={collapsedGroups.has(group.id)}
                      isDeleting={deletingGroupId === group.id}
                      isPollDropTarget={isDraggingAnyPoll && overContainerKey === group.id}
                      isDraggingAnyPoll={isDraggingAnyPoll}
                      defaultName={defaultName}
                      defaultEmail={defaultEmail}
                      expandedPollId={expandedPollId}
                      editingPollId={editingPollId}
                      retryingIds={retryingIds}
                      busyPollIds={busyPollIds}
                      onToggleCollapse={() => toggleGroupCollapsed(group.id)}
                      onEditGroup={() => openEditGroupForm(group)}
                      onDeleteGroup={() => setPendingDelete({ kind: 'group', group })}
                      onRetryPoll={onRetry}
                      onToggleEditPoll={(id) =>
                        setEditingPollId((prev) => (prev === id ? null : id))
                      }
                      onToggleExpandPoll={(id) =>
                        setExpandedPollId((prev) => (prev === id ? null : id))
                      }
                      onToggleEnabledPoll={handleToggleEnabled}
                      onRequestDeletePoll={(poll) => setPendingDelete({ kind: 'poll', poll })}
                      onViewPollInCalendar={onViewInCalendar}
                      onPollEditSaved={async () => {
                        setEditingPollId(null);
                        await invalidatePollsAndGroups(queryClient);
                      }}
                      onBanner={setBannerMessage}
                    />
                  );
                })}
              </SortableContext>

              {showUngroupedBranch && (
                <UngroupedTreeNode
                  polls={ungroupedPolls}
                  allGroups={pollGroups}
                  settings={settings}
                  isCollapsed={collapsedGroups.has(UNGROUPED_KEY)}
                  isPollDropTarget={isDraggingAnyPoll && overContainerKey === UNGROUPED_KEY}
                  isDraggingAnyPoll={isDraggingAnyPoll}
                  defaultName={defaultName}
                  defaultEmail={defaultEmail}
                  expandedPollId={expandedPollId}
                  editingPollId={editingPollId}
                  retryingIds={retryingIds}
                  busyPollIds={busyPollIds}
                  onToggleCollapse={() => toggleGroupCollapsed(UNGROUPED_KEY)}
                  onRetryPoll={onRetry}
                  onToggleEditPoll={(id) =>
                    setEditingPollId((prev) => (prev === id ? null : id))
                  }
                  onToggleExpandPoll={(id) =>
                    setExpandedPollId((prev) => (prev === id ? null : id))
                  }
                  onToggleEnabledPoll={handleToggleEnabled}
                  onRequestDeletePoll={(poll) => setPendingDelete({ kind: 'poll', poll })}
                  onViewPollInCalendar={onViewInCalendar}
                  onPollEditSaved={async () => {
                    setEditingPollId(null);
                    await invalidatePollsAndGroups(queryClient);
                  }}
                />
              )}

              {pollGroups.length === 0 && filter === 'active' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-3 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-2">
                    <Layers className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                    Create a poll group to share custom working hours, calendars, or event filters — then drag polls right into it.
                  </span>
                </div>
              )}
            </div>

            <DragOverlay dropAnimation={null}>
              {activeDraggedPoll && (
                <div className="flex items-center gap-2.5 rounded-lg border border-indigo-500/80 bg-slate-900/95 px-3.5 py-2.5 text-sm shadow-2xl ring-2 ring-indigo-500/30">
                  <GripVertical className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                  <span className="font-medium text-white">
                    {activeDraggedPoll.title ?? activeDraggedPoll.externalPollId}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                    {activeDraggedPoll.provider}
                  </span>
                </div>
              )}

              {activeDraggedGroup && (
                <div className="flex items-center gap-2.5 rounded-xl border border-indigo-500/80 bg-slate-900/95 px-4 py-3 text-sm shadow-2xl ring-2 ring-indigo-500/30">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${getGroupDotColor(activeDraggedGroup.id)}`}
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-white">{activeDraggedGroup.name}</span>
                  <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                    {activeDraggedGroup.pollCount} poll
                    {activeDraggedGroup.pollCount === 1 ? '' : 's'}
                  </span>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        )}
      </section>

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
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === 'group' ? 'Delete poll group?' : 'Delete tracked poll?'
        }
        description={
          pendingDelete?.kind === 'poll'
            ? `Stop tracking "${pendingDelete.poll.title ?? pendingDelete.poll.externalPollId}" (${pendingDelete.poll.provider})? Existing votes already submitted on ${pendingDelete.poll.provider} will not be removed.`
            : pendingDelete?.kind === 'group'
              ? pendingDelete.group.pollCount > 0
                ? `Delete poll group "${pendingDelete.group.name}"? Its ${pendingDelete.group.pollCount} assigned poll(s) will NOT be deleted — they will revert to global rules and re-sync.`
                : `Delete poll group "${pendingDelete.group.name}"?`
              : ''
        }
        confirmLabel={pendingDelete?.kind === 'group' ? 'Delete Group' : 'Delete Poll'}
        busy={
          pendingDelete?.kind === 'poll'
            ? busyPollIds.has(pendingDelete.poll.id)
            : pendingDelete?.kind === 'group'
              ? deletingGroupId === pendingDelete.group.id
              : false
        }
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
