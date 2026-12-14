import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Layers } from 'lucide-react';
import { invalidateWorkspaceQueries } from '../api/queryClient';
import { useDeletePollGroup } from '../generated/endpoints/poll-groups/poll-groups';
import type {
  CalendarConnectionSummary,
  PollGroupDto,
  SyncedPollDto,
  UserSettingsDto,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { PollGroupCard } from './poll-groups/PollGroupCard';
import { PollGroupForm } from './poll-groups/PollGroupForm';
import {
  buildCalendarItems,
  createEmptyForm,
  createFormFromGroup,
  type GroupFormState,
} from './poll-groups/types';

interface Props {
  groups: PollGroupDto[];
  polls: SyncedPollDto[];
  calendars: CalendarConnectionSummary | null;
  settings: UserSettingsDto | null;
}

export function PollGroupsPanel({ groups, polls, calendars, settings }: Props) {
  const queryClient = useQueryClient();
  const deletePollGroupMutation = useDeletePollGroup();
  const calendarItems = useMemo(() => buildCalendarItems(calendars), [calendars]);
  const calendarsLoaded = calendars !== null;

  const [editingGroupId, setEditingGroupId] = useState<string | 'new' | null>(null);
  const [initialForm, setInitialForm] = useState<GroupFormState | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [expandedPollsGroupId, setExpandedPollsGroupId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PollGroupDto | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openCreateForm = () => {
    setEditingGroupId('new');
    setInitialForm(createEmptyForm(calendarItems, settings));
    setBannerMessage(null);
    setBannerError(null);
  };

  const openEditForm = (group: PollGroupDto) => {
    setEditingGroupId(group.id);
    setInitialForm(createFormFromGroup(group, calendarItems, settings));
    setBannerMessage(null);
    setBannerError(null);
  };

  const closeForm = () => {
    setEditingGroupId(null);
    setInitialForm(null);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const group = pendingDelete;
    setDeletingId(group.id);
    setBannerMessage(null);
    setBannerError(null);
    try {
      await deletePollGroupMutation.mutateAsync({ id: group.id });
      if (editingGroupId === group.id) closeForm();
      if (expandedPollsGroupId === group.id) setExpandedPollsGroupId(null);
      setPendingDelete(null);
      await invalidateWorkspaceQueries(queryClient);
      setBannerMessage(`Deleted poll group "${group.name}".`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete poll group.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Layers className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              Poll Groups
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Create reusable rulesets for different types of polls — such as <span className="text-slate-200">Evening Parties</span> or{' '}
              <span className="text-slate-200">Afternoons Only</span> — with custom working hours, buffers, participant identity, calendar selection, and event regex filters.
            </p>
          </div>

          {!editingGroupId && (
            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              New Poll Group
            </button>
          )}
        </div>

        {bannerMessage && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300"
          >
            {bannerMessage}
          </div>
        )}
        {bannerError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
          >
            {bannerError}
          </div>
        )}
      </section>

      {editingGroupId && initialForm && (
        <PollGroupForm
          key={editingGroupId}
          editingGroupId={editingGroupId}
          initialForm={initialForm}
          calendarItems={calendarItems}
          calendarsLoaded={calendarsLoaded}
          settings={settings}
          onClose={closeForm}
          onSaved={async (msg) => {
            await invalidateWorkspaceQueries(queryClient);
            closeForm();
            setBannerMessage(msg);
          }}
        />
      )}

      {groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-14 text-center">
          <Layers className="mx-auto h-8 w-8 text-slate-600" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-slate-300">No poll groups configured yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Polls without a group continue using your global working hours and enabled calendars.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => {
            const groupPolls = polls.filter(
              (p) => p.pollGroupId === group.id && p.syncStatus !== 'Archived',
            );
            const assignablePolls = polls.filter(
              (p) => p.pollGroupId !== group.id && p.syncStatus !== 'Archived',
            );
            return (
              <PollGroupCard
                key={group.id}
                group={group}
                groupPolls={groupPolls}
                assignablePolls={assignablePolls}
                isPollsOpen={expandedPollsGroupId === group.id}
                isDeleting={deletingId === group.id}
                onTogglePolls={() =>
                  setExpandedPollsGroupId((prev) => (prev === group.id ? null : group.id))
                }
                onEdit={() => openEditForm(group)}
                onRequestDelete={() => setPendingDelete(group)}
                onBanner={setBannerMessage}
              />
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete poll group?"
        description={
          pendingDelete
            ? pendingDelete.pollCount > 0
              ? `Delete poll group "${pendingDelete.name}"? Its ${pendingDelete.pollCount} assigned poll(s) will NOT be deleted — they will revert to global rules and re-sync.`
              : `Delete poll group "${pendingDelete.name}"?`
            : ''
        }
        confirmLabel="Delete Group"
        busy={pendingDelete !== null && deletingId === pendingDelete.id}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
