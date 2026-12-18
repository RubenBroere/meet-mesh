import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Calendar, ExternalLink, Plus } from 'lucide-react';
import { invalidatePollsAndGroups } from '../../api/queryClient';
import { useAssignPollsToGroup } from '../../generated/endpoints/poll-groups/poll-groups';
import { useCreatePoll, useUpdatePoll } from '../../generated/endpoints/polls/polls';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { detectProvider, isSafeHttpUrl } from '../../utils/pollUrl';

interface Props {
  group: PollGroupDto;
  groupPolls: SyncedPollDto[];
  assignablePolls: SyncedPollDto[];
  onViewInCalendar?: (poll: SyncedPollDto) => void;
  onBanner: (message: string) => void;
}

export function PollGroupPollsDrawer({
  group,
  groupPolls,
  assignablePolls,
  onViewInCalendar,
  onBanner,
}: Props) {
  const queryClient = useQueryClient();
  const createPollMutation = useCreatePoll();
  const assignPollsMutation = useAssignPollsToGroup();
  const updatePollMutation = useUpdatePoll();
  const [quickPollUrl, setQuickPollUrl] = useState('');
  const [quickProviderToken, setQuickProviderToken] = useState('');
  const [quickPollBusy, setQuickPollBusy] = useState(false);
  const [selectedAssignIds, setSelectedAssignIds] = useState<Set<string>>(new Set());
  const [keepOverridesOnAssign, setKeepOverridesOnAssign] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const quickUrlId = useId();
  const quickTokenId = useId();

  const quickDetected = detectProvider(quickPollUrl);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickPollBusy(true);
    setError(null);
    try {
      await createPollMutation.mutateAsync({
        data: {
          pollUrl: quickPollUrl.trim(),
          providerToken: quickProviderToken.trim() || undefined,
          pollGroupId: group.id,
        },
      });
      setQuickPollUrl('');
      setQuickProviderToken('');
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add poll to group.');
    } finally {
      setQuickPollBusy(false);
    }
  };

  const handleAssignExisting = async () => {
    if (selectedAssignIds.size === 0) return;
    setAssignBusy(true);
    setError(null);
    try {
      const res = await assignPollsMutation.mutateAsync({
        id: group.id,
        data: {
          pollIds: Array.from(selectedAssignIds),
          keepPollOverrides: keepOverridesOnAssign,
        },
      });
      setSelectedAssignIds(new Set());
      await invalidatePollsAndGroups(queryClient);
      onBanner(
        `Assigned ${res.assigned} poll(s) to "${group.name}"${res.resyncedPolls > 0 ? ` and queued ${res.resyncedPolls} for re-sync` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign polls.');
    } finally {
      setAssignBusy(false);
    }
  };

  const handleRemovePoll = async (pollId: string) => {
    setError(null);
    setRemovingIds((prev) => new Set(prev).add(pollId));
    try {
      await updatePollMutation.mutateAsync({
        id: pollId,
        data: { clearPollGroup: true },
      });
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove poll from group.');
    } finally {
      setRemovingIds((prev) => {
        const next = new Set(prev);
        next.delete(pollId);
        return next;
      });
    }
  };

  return (
    <div className="mt-4 space-y-5 border-t border-slate-800 pt-4">
      <div>
        <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">
          Polls in {group.name} ({groupPolls.length})
        </h4>
        {groupPolls.length === 0 ? (
          <p className="text-xs text-slate-500">No polls in this group yet.</p>
        ) : (
          <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
            {groupPolls.map((poll) => {
              const safeUrl = isSafeHttpUrl(poll.pollUrl) ? poll.pollUrl : null;
              const isRemoving = removingIds.has(poll.id);
              return (
                <div
                  key={poll.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                      {poll.provider}
                    </span>
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-white hover:text-indigo-300"
                      >
                        {poll.title ?? poll.externalPollId}
                        <ExternalLink className="h-3 w-3 opacity-60" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="font-medium text-white">
                        {poll.title ?? poll.externalPollId}
                      </span>
                    )}
                    <span className="text-slate-500">· {poll.syncStatus}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {onViewInCalendar && poll.syncStatus !== 'Archived' && (
                      <button
                        type="button"
                        onClick={() => onViewInCalendar(poll)}
                        aria-label={`View ${poll.title ?? poll.externalPollId} on calendar`}
                        title={
                          poll.earliestCandidateStartAt || poll.latestCandidateEndAt
                            ? 'Jump to poll on calendar'
                            : 'View on calendar'
                        }
                        className="rounded-md border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:border-indigo-500/40 hover:bg-indigo-500/15 hover:text-indigo-300"
                      >
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isRemoving}
                      onClick={() => void handleRemovePoll(poll.id)}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
                    >
                      {isRemoving ? 'Removing…' : 'Remove from group'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <form
        onSubmit={handleQuickAdd}
        className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3.5"
      >
        <div className="text-xs font-semibold text-slate-300">Add poll to {group.name}</div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <label htmlFor={quickUrlId} className="sr-only">
              New poll URL for {group.name}
            </label>
            <input
              id={quickUrlId}
              type="url"
              required
              maxLength={2048}
              value={quickPollUrl}
              onChange={(e) => setQuickPollUrl(e.target.value)}
              placeholder="https://lettucemeet.com/l/..., datumprikker.nl/p/..., or timeful.app/e/..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-24 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            {quickDetected && (
              <span className="absolute top-1/2 right-2 -translate-y-1/2 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] text-indigo-300">
                {quickDetected}
              </span>
            )}
          </div>
          {(quickDetected === 'LettuceMeet' || quickDetected === 'Timeful') && (
            <div>
              <label htmlFor={quickTokenId} className="sr-only">
                Optional provider token
              </label>
              <input
                id={quickTokenId}
                type="password"
                maxLength={4096}
                value={quickProviderToken}
                onChange={(e) => setQuickProviderToken(e.target.value)}
                placeholder={
                  quickDetected === 'LettuceMeet'
                    ? 'Optional session token'
                    : 'Optional session cookie'
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 sm:w-52"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={quickPollBusy}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {quickPollBusy ? 'Adding…' : 'Add & Sync'}
          </button>
        </div>
      </form>

      {assignablePolls.length > 0 && (
        <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3.5">
          <div className="text-xs font-semibold text-slate-300">
            Assign Existing Polls to &ldquo;{group.name}&rdquo;
          </div>
          <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
            {assignablePolls.map((poll) => {
              const checked = selectedAssignIds.has(poll.id);
              return (
                <label
                  key={poll.id}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-slate-900"
                >
                  <span className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(selectedAssignIds);
                        if (e.target.checked) next.add(poll.id);
                        else next.delete(poll.id);
                        setSelectedAssignIds(next);
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400">
                      {poll.provider}
                    </span>
                    <span>{poll.title ?? poll.externalPollId}</span>
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {poll.pollGroupName ? `Currently in ${poll.pollGroupName}` : 'Ungrouped'}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={keepOverridesOnAssign}
                onChange={(e) => setKeepOverridesOnAssign(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              Keep existing per-poll overrides (unchecked = inherit group defaults)
            </label>

            <button
              type="button"
              disabled={assignBusy || selectedAssignIds.size === 0}
              onClick={() => void handleAssignExisting()}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              {assignBusy ? 'Assigning…' : `Assign ${selectedAssignIds.size} Selected`}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300"
        >
          {error}
        </div>
      )}
    </div>
  );
}
