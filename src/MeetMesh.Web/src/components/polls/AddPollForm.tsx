import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Layers, Link2, Plus } from 'lucide-react';
import { invalidatePollsAndGroups } from '../../api/queryClient';
import { useCreatePoll } from '../../generated/endpoints/polls/polls';
import type { PollGroupDto } from '../../types';
import { detectProvider, supportsBufferOverlapAsMaybe } from '../../utils/pollUrl';

interface Props {
  pollGroups: PollGroupDto[];
  defaultName: string;
  defaultEmail: string;
}

export function AddPollForm({ pollGroups, defaultName, defaultEmail }: Props) {
  const queryClient = useQueryClient();
  const createPollMutation = useCreatePoll();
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

  const pollUrlId = useId();
  const groupSelectId = useId();
  const participantNameId = useId();
  const participantEmailId = useId();
  const providerTokenId = useId();

  const detected = detectProvider(pollUrl);
  const selectedGroup = pollGroups.find((g) => g.id === selectedGroupId) ?? null;
  const effectiveSelectedGroupId = selectedGroup ? selectedGroup.id : '';

  const handleGroupSelect = (nextGroupId: string) => {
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

      await createPollMutation.mutateAsync({
        data: {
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
        },
      });
      setPollUrl('');
      setProviderToken('');
      setCustomizeGroupedPoll(false);
      await invalidatePollsAndGroups(queryClient);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add poll.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
        <Link2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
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
            <label htmlFor={pollUrlId} className="mb-1 block text-xs font-medium text-slate-300">
              Poll URL
            </label>
            <div className="relative">
              <input
                id={pollUrlId}
                type="url"
                maxLength={2048}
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
            <label
              htmlFor={groupSelectId}
              className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300"
            >
              <Layers className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Poll Group <span className="text-slate-500">(optional)</span>
            </label>
            <select
              id={groupSelectId}
              value={effectiveSelectedGroupId}
              onChange={(e) => handleGroupSelect(e.target.value)}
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
              <label
                htmlFor={participantNameId}
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Participant Name
              </label>
              <input
                id={participantNameId}
                type="text"
                maxLength={200}
                value={participantName}
                onChange={(e) => setParticipantName(e.target.value)}
                placeholder="Your display name"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                required={!selectedGroup}
              />
            </div>

            <div>
              <label
                htmlFor={participantEmailId}
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Participant Email <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id={participantEmailId}
                type="email"
                maxLength={320}
                value={participantEmail}
                onChange={(e) => setParticipantEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {(detected === 'LettuceMeet' || detected === 'Timeful') && (
          <div>
            <label
              htmlFor={providerTokenId}
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              {detected === 'LettuceMeet' ? 'LettuceMeet Session Token' : 'Timeful Session Cookie'}{' '}
              <span className="text-slate-500">
                {detected === 'LettuceMeet'
                  ? '(optional, encrypted)'
                  : '(optional, encrypted — leave blank for guest mode)'}
              </span>
            </label>
            <input
              id={providerTokenId}
              type="password"
              maxLength={4096}
              value={providerToken}
              onChange={(e) => setProviderToken(e.target.value)}
              placeholder={
                detected === 'LettuceMeet'
                  ? 'Optional Bearer token for authenticated polls'
                  : 'Optional session cookie to sync under your Timeful account'
              }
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
                    Mark buffer overlaps as &ldquo;If needed&rdquo; (Maybe)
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
            <Plus className="h-4 w-4" aria-hidden="true" />
            {submitting ? 'Adding…' : 'Add & Sync Poll'}
          </button>
        </div>

        {formError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-sm text-rose-300"
          >
            {formError}
          </div>
        )}
      </form>
    </section>
  );
}
