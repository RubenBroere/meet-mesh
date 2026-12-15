import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Layers } from 'lucide-react';
import { invalidatePollsAndGroups } from '../api/queryClient';
import { useDeletePoll, useUpdatePoll } from '../generated/endpoints/polls/polls';
import type { PollGroupDto, SyncedPollDto } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { AddPollForm } from './polls/AddPollForm';
import { PollCard } from './polls/PollCard';

interface Props {
  polls: SyncedPollDto[];
  pollGroups: PollGroupDto[];
  defaultName: string;
  defaultEmail: string;
  retryingIds: Set<string>;
  onRetry: (pollId: string) => void;
  onViewInCalendar?: (poll: SyncedPollDto) => void;
  initialEditingPollId?: string | null;
}

type FilterTab = 'active' | 'errors' | 'archived';

export function PollsPanel({
  polls,
  pollGroups,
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
  const [filter, setFilter] = useState<FilterTab>('active');
  const [groupFilter, setGroupFilter] = useState<string>('all'); // 'all' | 'ungrouped' | groupId
  const [expandedPollId, setExpandedPollId] = useState<string | null>(null);
  const [editingPollId, setEditingPollId] = useState<string | null>(initialEditingPollId);
  const [busyPollIds, setBusyPollIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SyncedPollDto | null>(null);

  const groupFilterId = useId();

  const effectiveGroupFilter =
    groupFilter !== 'all' &&
    groupFilter !== 'ungrouped' &&
    !pollGroups.some((g) => g.id === groupFilter)
      ? 'all'
      : groupFilter;

  const markBusy = (pollId: string, busy: boolean) => {
    setBusyPollIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(pollId);
      else next.delete(pollId);
      return next;
    });
  };

  const handleToggleEnabled = async (poll: SyncedPollDto) => {
    setActionError(null);
    markBusy(poll.id, true);
    try {
      await updatePollMutation.mutateAsync({
        id: poll.id,
        data: { isEnabled: !poll.isEnabled },
      });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update poll status.');
    } finally {
      markBusy(poll.id, false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const pollId = pendingDelete.id;
    setActionError(null);
    markBusy(pollId, true);
    try {
      await deletePollMutation.mutateAsync({ id: pollId });
      if (editingPollId === pollId) setEditingPollId(null);
      if (expandedPollId === pollId) setExpandedPollId(null);
      setPendingDelete(null);
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete poll.');
    } finally {
      markBusy(pollId, false);
    }
  };

  const groupFilteredPolls = polls.filter((p) => {
    if (effectiveGroupFilter === 'all') return true;
    if (effectiveGroupFilter === 'ungrouped') return !p.pollGroupId;
    return p.pollGroupId === effectiveGroupFilter;
  });

  const activeCount = groupFilteredPolls.filter((p) => p.syncStatus !== 'Archived').length;
  const errorCount = groupFilteredPolls.filter(
    (p) => p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired',
  ).length;
  const archivedCount = groupFilteredPolls.filter((p) => p.syncStatus === 'Archived').length;

  const visiblePolls = groupFilteredPolls.filter((p) => {
    if (filter === 'archived') return p.syncStatus === 'Archived';
    if (filter === 'errors') return p.syncStatus === 'Failed' || p.syncStatus === 'ActionRequired';
    return p.syncStatus !== 'Archived';
  });

  return (
    <div className="space-y-6">
      <AddPollForm
        pollGroups={pollGroups}
        defaultName={defaultName}
        defaultEmail={defaultEmail}
      />

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Filter polls by status" className="flex items-center gap-2">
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
                onClick={() => setFilter(key)}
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

          {pollGroups.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor={groupFilterId} className="sr-only">
                Filter by poll group
              </label>
              <Layers className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <select
                id={groupFilterId}
                value={effectiveGroupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="all">All groups</option>
                <option value="ungrouped">Ungrouped</option>
                {pollGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {actionError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-sm text-rose-300"
          >
            {actionError}
          </div>
        )}

        {visiblePolls.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
            No polls here yet. Paste a poll link above to start syncing.
          </div>
        ) : (
          <div className="space-y-2.5">
            {visiblePolls.map((poll) => (
              <PollCard
                key={poll.id}
                poll={poll}
                pollGroups={pollGroups}
                defaultName={defaultName}
                defaultEmail={defaultEmail}
                isExpanded={expandedPollId === poll.id}
                isEditing={editingPollId === poll.id}
                isRetrying={retryingIds.has(poll.id)}
                isBusy={busyPollIds.has(poll.id)}
                onRetry={onRetry}
                onToggleEdit={(id) => setEditingPollId((prev) => (prev === id ? null : id))}
                onToggleExpand={(id) => setExpandedPollId((prev) => (prev === id ? null : id))}
                onToggleEnabled={handleToggleEnabled}
                onRequestDelete={setPendingDelete}
                onViewInCalendar={onViewInCalendar}
                onEditSaved={async () => {
                  setEditingPollId(null);
                  await invalidatePollsAndGroups(queryClient);
                }}
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete tracked poll?"
        description={
          pendingDelete
            ? `Stop tracking "${pendingDelete.title ?? pendingDelete.externalPollId}" (${pendingDelete.provider})? Existing votes already submitted on ${pendingDelete.provider} will not be removed.`
            : ''
        }
        confirmLabel="Delete Poll"
        busy={pendingDelete !== null && busyPollIds.has(pendingDelete.id)}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
