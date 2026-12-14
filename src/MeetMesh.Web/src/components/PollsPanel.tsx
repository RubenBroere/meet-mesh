import { useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Link2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type {
  PollAttemptSummaryDto,
  PollGroupDto,
  PollProvider,
  PollSyncStatus,
  SyncedPollDto,
} from '../types';

interface Props {
  polls: SyncedPollDto[];
  pollGroups: PollGroupDto[];
  defaultName: string;
  defaultEmail: string;
  retryingIds: Set<string>;
  onRetry: (pollId: string) => void;
  onChanged: () => Promise<void>;
}

type FilterTab = 'active' | 'errors' | 'archived';

interface PollEditDraft {
  pollGroupId: string; // '' = ungrouped
  keepPollOverrides: boolean;
  participantName: string;
  useCustomParticipantName: boolean;
  participantEmail: string;
  useCustomParticipantEmail: boolean;
  respectWorkingHours: boolean;
  useCustomRespectWorkingHours: boolean;
  markBufferOverlapAsMaybe: boolean;
  useCustomMarkBufferOverlapAsMaybe: boolean;
}

function detectProvider(url: string): PollProvider | null {
  const lower = url.toLowerCase();
  if (lower.includes('lettucemeet.com')) return 'LettuceMeet';
  if (lower.includes('datumprikker.nl') || lower.includes('datumprikker.com')) return 'Datumprikker';
  if (lower.includes('timeful.app') || lower.includes('schej.it')) return 'Timeful';
  return null;
}

function supportsBufferOverlapAsMaybe(provider: PollProvider | null): boolean {
  return provider === 'Datumprikker' || provider === 'Timeful';
}

function StatusBadge({ status }: { status: PollSyncStatus }) {
  const styles: Record<PollSyncStatus, string> = {
    Synced: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
    Pending: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
    Syncing: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/30',
    Failed: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
    ActionRequired: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
    Archived: 'bg-slate-700/40 text-slate-400 ring-slate-600/40',
  };

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${styles[status]}`}>
      {status === 'Synced' && <CheckCircle2 className="h-3.5 w-3.5" />}
      {(status === 'Pending' || status === 'Syncing') && <Clock className="h-3.5 w-3.5 animate-pulse" />}
      {status === 'Failed' && <XCircle className="h-3.5 w-3.5" />}
      {status === 'ActionRequired' && <ShieldAlert className="h-3.5 w-3.5" />}
      {status === 'Archived' && <Archive className="h-3.5 w-3.5" />}
      {status}
    </span>
  );
}

export function PollsPanel({
  polls,
  pollGroups,
  defaultName,
  defaultEmail,
  retryingIds,
  onRetry,
  onChanged,
}: Props) {
  const [filter, setFilter] = useState<FilterTab>('active');
  const [groupFilter, setGroupFilter] = useState<string>('all'); // 'all' | 'ungrouped' | groupId

  // Create form state
  const [pollUrl, setPollUrl] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [customizeGroupedPoll, setCustomizeGroupedPoll] = useState(false);
  const [participantName, setParticipantName] = useState(defaultName);
  const [participantEmail, setParticipantEmail] = useState(defaultEmail);
  const [respectWorkingHours, setRespectWorkingHours] = useState(true);
  const [markBufferOverlapAsMaybe, setMarkBufferOverlapAsMaybe] = useState(false);
  const [providerToken, setProviderToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Expanded history & edit drawer state
  const [expandedPollId, setExpandedPollId] = useState<string | null>(null);
  const [attemptsByPoll, setAttemptsByPoll] = useState<Record<string, PollAttemptSummaryDto[]>>({});
  const [editingPollId, setEditingPollId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<PollEditDraft | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const detected = detectProvider(pollUrl);
  const selectedGroup = pollGroups.find((g) => g.id === selectedGroupId) ?? null;

  const handleGroupSelectOnCreate = (nextGroupId: string) => {
    setSelectedGroupId(nextGroupId);
    setCustomizeGroupedPoll(false);
    const group = pollGroups.find((g) => g.id === nextGroupId);
    if (group) {
      setRespectWorkingHours(group.defaultRespectWorkingHours);
      setMarkBufferOverlapAsMaybe(group.defaultMarkBufferOverlapAsMaybe);
      setParticipantName(group.participantNameOverride ?? defaultName);
      setParticipantEmail(group.participantEmailOverride ?? defaultEmail);
    } else {
      setRespectWorkingHours(true);
      setMarkBufferOverlapAsMaybe(false);
      setParticipantName(defaultName);
      setParticipantEmail(defaultEmail);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const useGroupDefaults = selectedGroup !== null && !customizeGroupedPoll;

      await api.createPoll({
        pollUrl,
        pollGroupId: selectedGroup?.id ?? null,
        participantName: useGroupDefaults ? null : participantName || undefined,
        participantEmail: useGroupDefaults ? null : participantEmail || undefined,
        respectWorkingHours: useGroupDefaults ? null : respectWorkingHours,
        markBufferOverlapAsMaybe: useGroupDefaults
          ? null
          : supportsBufferOverlapAsMaybe(detected)
            ? markBufferOverlapAsMaybe
            : false,
        providerToken: providerToken || undefined,
      });
      setPollUrl('');
      setProviderToken('');
      setCustomizeGroupedPoll(false);
      await onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add poll.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleExpand = async (pollId: string) => {
    if (expandedPollId === pollId) {
      setExpandedPollId(null);
      return;
    }

    setExpandedPollId(pollId);
    try {
      const attempts = await api.getPollAttempts(pollId);
      setAttemptsByPoll((prev) => ({ ...prev, [pollId]: attempts }));
    } catch {
      // ignore transient load failure
    }
  };

  const toggleEditPoll = (poll: SyncedPollDto) => {
    if (editingPollId === poll.id) {
      setEditingPollId(null);
      setEditDraft(null);
      setEditError(null);
      return;
    }

    setEditingPollId(poll.id);
    setEditError(null);
    setEditDraft({
      pollGroupId: poll.pollGroupId ?? '',
      keepPollOverrides: false,
      participantName: poll.participantName,
      useCustomParticipantName: poll.pollGroupId ? poll.hasParticipantNameOverride : true,
      participantEmail: poll.participantEmail ?? '',
      useCustomParticipantEmail: poll.pollGroupId ? poll.hasParticipantEmailOverride : true,
      respectWorkingHours: poll.respectWorkingHours,
      useCustomRespectWorkingHours: poll.pollGroupId ? poll.hasRespectWorkingHoursOverride : true,
      markBufferOverlapAsMaybe: poll.markBufferOverlapAsMaybe,
      useCustomMarkBufferOverlapAsMaybe: poll.pollGroupId
        ? poll.hasMarkBufferOverlapAsMaybeOverride
        : true,
    });
  };

  const handleSavePollEdit = async (poll: SyncedPollDto) => {
    if (!editDraft) return;
    setSavingEdit(true);
    setEditError(null);

    try {
      const prevGroupId = poll.pollGroupId ?? '';
      const nextGroupId = editDraft.pollGroupId;
      const groupChanged = prevGroupId !== nextGroupId;
      const isGroupedAfter = nextGroupId !== '';

      const payload: Parameters<typeof api.updatePoll>[1] = {};

      if (groupChanged) {
        if (nextGroupId === '') {
          payload.clearPollGroup = true;
        } else {
          payload.pollGroupId = nextGroupId;
          payload.keepPollOverrides = editDraft.keepPollOverrides;
        }
      }

      const shouldApplyFieldEdits = !groupChanged || editDraft.keepPollOverrides || !isGroupedAfter;
      if (shouldApplyFieldEdits) {
        if (isGroupedAfter && !editDraft.useCustomParticipantName) {
          payload.clearParticipantNameOverride = true;
        } else {
          payload.participantName = editDraft.participantName;
        }

        if (isGroupedAfter && !editDraft.useCustomParticipantEmail) {
          payload.clearParticipantEmailOverride = true;
        } else {
          payload.participantEmail = editDraft.participantEmail;
        }

        if (isGroupedAfter && !editDraft.useCustomRespectWorkingHours) {
          payload.clearRespectWorkingHoursOverride = true;
        } else {
          payload.respectWorkingHours = editDraft.respectWorkingHours;
        }

        if (supportsBufferOverlapAsMaybe(poll.provider)) {
          if (isGroupedAfter && !editDraft.useCustomMarkBufferOverlapAsMaybe) {
            payload.clearMarkBufferOverlapAsMaybeOverride = true;
          } else {
            payload.markBufferOverlapAsMaybe = editDraft.markBufferOverlapAsMaybe;
          }
        }
      }

      await api.updatePoll(poll.id, payload);
      setEditingPollId(null);
      setEditDraft(null);
      await onChanged();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update poll.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleEnabled = async (poll: SyncedPollDto) => {
    await api.updatePoll(poll.id, { isEnabled: !poll.isEnabled });
    await onChanged();
  };

  const handleDelete = async (pollId: string) => {
    await api.deletePoll(pollId);
    if (editingPollId === pollId) {
      setEditingPollId(null);
      setEditDraft(null);
    }
    await onChanged();
  };

  const groupFilteredPolls = polls.filter((p) => {
    if (groupFilter === 'all') return true;
    if (groupFilter === 'ungrouped') return !p.pollGroupId;
    return p.pollGroupId === groupFilter;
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
      {/* Add Poll Form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Link2 className="h-5 w-5 text-indigo-400" />
          Track External Poll
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Paste a <span className="text-slate-200">LettuceMeet</span>,{' '}
          <span className="text-slate-200">Datumprikker</span>, or{' '}
          <span className="text-slate-200">Timeful</span> invitation URL. Optionally assign it to a Poll Group to inherit its working hours, buffers, identity, and calendar rules.
        </p>

        <form onSubmit={handleCreate} className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-300">Poll URL</label>
              <div className="relative">
                <input
                  type="url"
                  value={pollUrl}
                  onChange={(e) => setPollUrl(e.target.value)}
                  placeholder="https://lettucemeet.com/l/abc123, https://datumprikker.nl/p/xyz789, or https://timeful.app/e/abc123"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-28 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  required
                />
                {detected && (
                  <span className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded bg-indigo-500/20 px-2 py-0.5 text-xs font-medium text-indigo-300">
                    {detected}
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Layers className="h-3.5 w-3.5 text-indigo-400" />
                Poll Group <span className="text-slate-500">(optional)</span>
              </label>
              <select
                value={selectedGroupId}
                onChange={(e) => handleGroupSelectOnCreate(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="">None (Global settings)</option>
                {pollGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedGroup && (
            <div className="flex flex-col gap-2 rounded-lg border border-indigo-500/25 bg-indigo-950/20 px-3.5 py-2.5 text-xs text-indigo-200 sm:flex-row sm:items-center sm:justify-between">
              <div>
                Inheriting live from <strong className="text-white">{selectedGroup.name}</strong>:{' '}
                {selectedGroup.useCustomWorkingHours ? 'custom working hours' : 'global working hours'}
                {selectedGroup.useCustomCalendarSelection
                  ? `, ${selectedGroup.calendarRules.filter((r) => r.isIncluded).length} custom calendar(s)`
                  : ''}
                {selectedGroup.participantNameOverride
                  ? `, participant "${selectedGroup.participantNameOverride}"`
                  : ''}
                .
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-indigo-300">
                <input
                  type="checkbox"
                  checked={customizeGroupedPoll}
                  onChange={(e) => setCustomizeGroupedPoll(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                />
                Override poll fields
              </label>
            </div>
          )}

          {(!selectedGroup || customizeGroupedPoll) && (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Participant Name
                </label>
                <input
                  type="text"
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                  placeholder="Your display name"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  required={!selectedGroup}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Participant Email <span className="text-slate-500">(optional)</span>
                </label>
                <input
                  type="email"
                  value={participantEmail}
                  onChange={(e) => setParticipantEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {detected === 'LettuceMeet' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                LettuceMeet Session Token <span className="text-slate-500">(optional, encrypted)</span>
              </label>
              <input
                type="password"
                value={providerToken}
                onChange={(e) => setProviderToken(e.target.value)}
                placeholder="Optional Bearer token for authenticated polls"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {detected === 'Timeful' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Timeful Session Cookie{' '}
                <span className="text-slate-500">(optional, encrypted — leave blank for guest mode)</span>
              </label>
              <input
                type="password"
                value={providerToken}
                onChange={(e) => setProviderToken(e.target.value)}
                placeholder="Optional session cookie to sync under your Timeful account"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-5">
              {(!selectedGroup || customizeGroupedPoll) && (
                <>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                    <input
                      type="checkbox"
                      checked={respectWorkingHours}
                      onChange={(e) => setRespectWorkingHours(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    Respect working hours
                  </label>

                  {supportsBufferOverlapAsMaybe(detected) && (
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                      <input
                        type="checkbox"
                        checked={markBufferOverlapAsMaybe}
                        onChange={(e) => setMarkBufferOverlapAsMaybe(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                      Mark buffer overlaps as "If needed" (Maybe)
                    </label>
                  )}
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {submitting ? 'Adding…' : 'Add & Sync Poll'}
            </button>
          </div>

          {formError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-sm text-rose-300">
              {formError}
            </div>
          )}
        </form>
      </section>

      {/* Polls List */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {(
              [
                ['active', `Active (${activeCount})`],
                ['errors', `Alerts (${errorCount})`],
                ['archived', `Archived (${archivedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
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
              <Layers className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={groupFilter}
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

        {visiblePolls.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 py-12 text-center text-sm text-slate-500">
            No polls in this view yet. Paste a LettuceMeet, Datumprikker, or Timeful URL above to start auto-syncing.
          </div>
        ) : (
          <div className="space-y-3">
            {visiblePolls.map((poll) => {
              const isExpanded = expandedPollId === poll.id;
              const isEditing = editingPollId === poll.id && editDraft !== null;
              const isRetrying = retryingIds.has(poll.id);
              const attempts = attemptsByPoll[poll.id];
              const hasAnyOverride =
                poll.hasParticipantNameOverride ||
                poll.hasParticipantEmailOverride ||
                poll.hasRespectWorkingHoursOverride ||
                poll.hasMarkBufferOverlapAsMaybeOverride;

              return (
                <div
                  key={poll.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 transition hover:border-slate-700"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={poll.syncStatus} />
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
                          {poll.provider}
                        </span>
                        {poll.pollGroupName && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30">
                            <Layers className="h-3 w-3" />
                            {poll.pollGroupName}
                          </span>
                        )}
                        <a
                          href={poll.pollUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-white hover:text-indigo-300"
                        >
                          {poll.title ?? poll.externalPollId}
                          <ExternalLink className="h-3.5 w-3.5 opacity-60" />
                        </a>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>
                          Participant: <span className="text-slate-200">{poll.participantName}</span>
                          {poll.pollGroupId && poll.hasParticipantNameOverride && (
                            <span className="ml-1 text-[11px] text-amber-300">(override)</span>
                          )}
                        </span>
                        <span>
                          Working hours: {poll.respectWorkingHours ? 'Enforced' : 'Calendar only'}
                          {poll.pollGroupId && poll.hasRespectWorkingHoursOverride && (
                            <span className="ml-1 text-[11px] text-amber-300">(override)</span>
                          )}
                        </span>
                        {supportsBufferOverlapAsMaybe(poll.provider) && (
                          <span>
                            Buffer overlap: {poll.markBufferOverlapAsMaybe ? 'If needed' : 'Unavailable'}
                            {poll.pollGroupId && poll.hasMarkBufferOverlapAsMaybeOverride && (
                              <span className="ml-1 text-[11px] text-amber-300">(override)</span>
                            )}
                          </span>
                        )}
                        {poll.latestAttempt && poll.latestAttempt.slotsEvaluated > 0 && (
                          <span className="text-emerald-300/90">
                            {poll.latestAttempt.slotsMarkedAvailable}/{poll.latestAttempt.slotsEvaluated} available
                            {poll.latestAttempt.slotsMarkedMaybe > 0
                              ? ` · ${poll.latestAttempt.slotsMarkedMaybe} maybe`
                              : ''}
                          </span>
                        )}
                        {poll.lastSyncedAt && (
                          <span>Synced {new Date(poll.lastSyncedAt).toLocaleString()}</span>
                        )}
                      </div>

                      {poll.lastErrorMessage && (
                        <p className="text-xs text-rose-300">{poll.lastErrorMessage}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isRetrying}
                        onClick={() => onRetry(poll.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
                        {poll.syncStatus === 'Failed' || poll.syncStatus === 'ActionRequired'
                          ? 'Retry Sync'
                          : 'Sync Now'}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleEditPoll(poll)}
                        className={`rounded-lg border p-1.5 transition ${
                          isEditing
                            ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                        title="Assign group & poll settings"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {poll.syncStatus !== 'Archived' && (
                        <button
                          type="button"
                          onClick={() => handleToggleEnabled(poll)}
                          className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                          title={poll.isEnabled ? 'Pause auto-sync' : 'Resume auto-sync'}
                        >
                          {poll.isEnabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleExpand(poll.id)}
                        className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                        title="Sync history"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDelete(poll.id)}
                        className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300"
                        title="Delete poll"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Inline Group & Overrides Drawer */}
                  {isEditing && editDraft && (
                    <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-300">
                            Poll Group
                          </label>
                          <select
                            value={editDraft.pollGroupId}
                            onChange={(e) => {
                              const nextGroupId = e.target.value;
                              const nextGroup = pollGroups.find((g) => g.id === nextGroupId);
                              setEditDraft({
                                ...editDraft,
                                pollGroupId: nextGroupId,
                                ...(nextGroup && !editDraft.keepPollOverrides
                                  ? {
                                      useCustomParticipantName: false,
                                      useCustomParticipantEmail: false,
                                      useCustomRespectWorkingHours: false,
                                      useCustomMarkBufferOverlapAsMaybe: false,
                                      participantName: nextGroup.participantNameOverride ?? defaultName,
                                      participantEmail: nextGroup.participantEmailOverride ?? defaultEmail,
                                      respectWorkingHours: nextGroup.defaultRespectWorkingHours,
                                      markBufferOverlapAsMaybe: nextGroup.defaultMarkBufferOverlapAsMaybe,
                                    }
                                  : {}),
                              });
                            }}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                          >
                            <option value="">None (Global settings)</option>
                            {pollGroups.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {editDraft.pollGroupId !== (poll.pollGroupId ?? '') &&
                          editDraft.pollGroupId !== '' &&
                          hasAnyOverride && (
                            <label className="flex cursor-pointer items-end pb-1.5 text-xs text-slate-300">
                              <input
                                type="checkbox"
                                checked={editDraft.keepPollOverrides}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, keepPollOverrides: e.target.checked })
                                }
                                className="mr-2 h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                              />
                              Keep existing per-poll overrides when moving
                            </label>
                          )}
                      </div>

                      {(!editDraft.pollGroupId ||
                        editDraft.pollGroupId === (poll.pollGroupId ?? '') ||
                        editDraft.keepPollOverrides) && (
                        <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-300">Participant Name</span>
                              {editDraft.pollGroupId && (
                                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                                  <input
                                    type="checkbox"
                                    checked={editDraft.useCustomParticipantName}
                                    onChange={(e) =>
                                      setEditDraft({
                                        ...editDraft,
                                        useCustomParticipantName: e.target.checked,
                                      })
                                    }
                                    className="h-3 w-3 rounded border-slate-600 bg-slate-800 text-indigo-500"
                                  />
                                  Override group
                                </label>
                              )}
                            </div>
                            <input
                              type="text"
                              disabled={Boolean(editDraft.pollGroupId) && !editDraft.useCustomParticipantName}
                              value={editDraft.participantName}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, participantName: e.target.value })
                              }
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-300">Participant Email</span>
                              {editDraft.pollGroupId && (
                                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                                  <input
                                    type="checkbox"
                                    checked={editDraft.useCustomParticipantEmail}
                                    onChange={(e) =>
                                      setEditDraft({
                                        ...editDraft,
                                        useCustomParticipantEmail: e.target.checked,
                                      })
                                    }
                                    className="h-3 w-3 rounded border-slate-600 bg-slate-800 text-indigo-500"
                                  />
                                  Override group
                                </label>
                              )}
                            </div>
                            <input
                              type="email"
                              disabled={Boolean(editDraft.pollGroupId) && !editDraft.useCustomParticipantEmail}
                              value={editDraft.participantEmail}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, participantEmail: e.target.value })
                              }
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                              <input
                                type="checkbox"
                                disabled={
                                  Boolean(editDraft.pollGroupId) && !editDraft.useCustomRespectWorkingHours
                                }
                                checked={editDraft.respectWorkingHours}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, respectWorkingHours: e.target.checked })
                                }
                                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500 disabled:opacity-40"
                              />
                              Respect working hours
                            </label>
                            {editDraft.pollGroupId && (
                              <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                                <input
                                  type="checkbox"
                                  checked={editDraft.useCustomRespectWorkingHours}
                                  onChange={(e) =>
                                    setEditDraft({
                                      ...editDraft,
                                      useCustomRespectWorkingHours: e.target.checked,
                                    })
                                  }
                                  className="h-3 w-3 rounded border-slate-600 bg-slate-800 text-indigo-500"
                                />
                                Override
                              </label>
                            )}
                          </div>

                          {supportsBufferOverlapAsMaybe(poll.provider) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                                <input
                                  type="checkbox"
                                  disabled={
                                    Boolean(editDraft.pollGroupId) &&
                                    !editDraft.useCustomMarkBufferOverlapAsMaybe
                                  }
                                  checked={editDraft.markBufferOverlapAsMaybe}
                                  onChange={(e) =>
                                    setEditDraft({
                                      ...editDraft,
                                      markBufferOverlapAsMaybe: e.target.checked,
                                    })
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500 disabled:opacity-40"
                                />
                                Buffer overlap → Maybe
                              </label>
                              {editDraft.pollGroupId && (
                                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                                  <input
                                    type="checkbox"
                                    checked={editDraft.useCustomMarkBufferOverlapAsMaybe}
                                    onChange={(e) =>
                                      setEditDraft({
                                        ...editDraft,
                                        useCustomMarkBufferOverlapAsMaybe: e.target.checked,
                                      })
                                    }
                                    className="h-3 w-3 rounded border-slate-600 bg-slate-800 text-indigo-500"
                                  />
                                  Override
                                </label>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {editError && (
                        <p className="text-xs text-rose-300">{editError}</p>
                      )}

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPollId(null);
                            setEditDraft(null);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => handleSavePollEdit(poll)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {savingEdit ? 'Saving…' : 'Save & Re-sync'}
                        </button>
                      </div>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="mt-3 border-t border-slate-800 pt-3">
                      <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">
                        Recent Sync Attempts
                      </h4>
                      {!attempts || attempts.length === 0 ? (
                        <p className="text-xs text-slate-500">No recorded sync attempts yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="text-slate-500">
                              <tr>
                                <th className="py-1 pr-3">Started</th>
                                <th className="py-1 pr-3">Status</th>
                                <th className="py-1 pr-3">Slots</th>
                                <th className="py-1">Details</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70 text-slate-300">
                              {attempts.map((a) => (
                                <tr key={a.id}>
                                  <td className="py-1.5 pr-3 whitespace-nowrap">
                                    {new Date(a.startedAt).toLocaleString()}
                                  </td>
                                  <td className="py-1.5 pr-3">{a.status}</td>
                                  <td className="py-1.5 pr-3 whitespace-nowrap">
                                    {a.slotsMarkedAvailable}/{a.slotsEvaluated}
                                    {a.slotsMarkedMaybe > 0 ? ` (+${a.slotsMarkedMaybe} maybe)` : ''}
                                  </td>
                                  <td className="py-1.5 text-slate-400">
                                    {a.errorMessage ?? 'OK'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
