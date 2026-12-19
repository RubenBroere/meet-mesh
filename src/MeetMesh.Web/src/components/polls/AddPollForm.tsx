import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Plus, SlidersHorizontal } from 'lucide-react';
import { invalidatePollsAndGroups } from '../../api/queryClient';
import { useCreatePoll } from '../../generated/endpoints/polls/polls';
import type { PollGroupDto, UserSettingsDto } from '../../types';
import { detectProvider, supportsBufferOverlapAsMaybe } from '../../utils/pollUrl';
import { EventBufferFields, parseOptionalBufferText } from '../EventBufferFields';

interface Props {
  pollGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  initialGroupId?: string;
  onAdded?: () => void;
  compact?: boolean;
}

export function AddPollForm({
  pollGroups,
  settings = null,
  defaultName,
  defaultEmail,
  initialGroupId = '',
  onAdded,
  compact = false,
}: Props) {
  const queryClient = useQueryClient();
  const createPollMutation = useCreatePoll();
  const [pollUrl, setPollUrl] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>(initialGroupId);
  const [showOptions, setShowOptions] = useState(false);
  const [customizeGroupedPoll, setCustomizeGroupedPoll] = useState(false);
  const [participantName, setParticipantName] = useState(defaultName);
  const [participantEmail, setParticipantEmail] = useState(defaultEmail);
  const [respectWorkingHours, setRespectWorkingHours] = useState(true);
  const [markBufferOverlapAsMaybe, setMarkBufferOverlapAsMaybe] = useState(false);
  const [bufferBeforeText, setBufferBeforeText] = useState('');
  const [bufferAfterText, setBufferAfterText] = useState('');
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
    setBufferBeforeText('');
    setBufferAfterText('');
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

  const inheritedBufferBefore =
    selectedGroup?.bufferBeforeMinutes ?? settings?.bufferBeforeMinutes ?? null;
  const inheritedBufferAfter =
    selectedGroup?.bufferAfterMinutes ?? settings?.bufferAfterMinutes ?? null;
  const inheritedSourceLabel = selectedGroup ? selectedGroup.name : 'Global';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const useGroupDefaults = selectedGroup !== null && !customizeGroupedPoll;
    const shouldSendCustom = showOptions && (!selectedGroup || customizeGroupedPoll);

    let bufferBeforeMinutes: number | null = null;
    let bufferAfterMinutes: number | null = null;
    if (shouldSendCustom && !useGroupDefaults) {
      const beforeRes = parseOptionalBufferText(bufferBeforeText, 'Before event buffer');
      if (beforeRes.error) {
        setFormError(beforeRes.error);
        return;
      }
      const afterRes = parseOptionalBufferText(bufferAfterText, 'After event buffer');
      if (afterRes.error) {
        setFormError(afterRes.error);
        return;
      }
      bufferBeforeMinutes = beforeRes.value;
      bufferAfterMinutes = afterRes.value;
    }

    setSubmitting(true);
    try {
      await createPollMutation.mutateAsync({
        data: {
          pollUrl,
          pollGroupId: selectedGroup?.id ?? null,
          participantName: useGroupDefaults || !shouldSendCustom ? null : participantName || undefined,
          participantEmail: useGroupDefaults || !shouldSendCustom ? null : participantEmail || undefined,
          respectWorkingHours: useGroupDefaults || !shouldSendCustom ? null : respectWorkingHours,
          markBufferOverlapAsMaybe:
            useGroupDefaults || !shouldSendCustom
              ? null
              : supportsBufferOverlapAsMaybe(detected)
                ? markBufferOverlapAsMaybe
                : false,
          bufferBeforeMinutes,
          bufferAfterMinutes,
          providerToken: providerToken || undefined,
        },
      });
      setPollUrl('');
      setProviderToken('');
      setBufferBeforeText('');
      setBufferAfterText('');
      setCustomizeGroupedPoll(false);
      setShowOptions(false);
      await invalidatePollsAndGroups(queryClient);
      onAdded?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add poll.');
    } finally {
      setSubmitting(false);
    }
  };

  const supportsToken = detected === 'LettuceMeet' || detected === 'Timeful';

  return (
    <section
      className={
        compact
          ? ''
          : 'rounded-xl border border-slate-800 bg-slate-900/70 p-4'
      }
    >
      <form onSubmit={handleCreate} className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <label htmlFor={pollUrlId} className="sr-only">
              Poll URL
            </label>
            <input
              id={pollUrlId}
              type="url"
              maxLength={2048}
              value={pollUrl}
              onChange={(e) => setPollUrl(e.target.value)}
              placeholder="Paste a LettuceMeet, Datumprikker, or Timeful link…"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 pr-28 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              required
            />
            {detected && (
              <span className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded bg-indigo-500/20 px-2 py-0.5 text-xs font-medium text-indigo-300">
                {detected}
              </span>
            )}
          </div>

          {pollGroups.length > 0 && (
            <div className="sm:w-48">
              <label htmlFor={groupSelectId} className="sr-only">
                Poll Group
              </label>
              <select
                id={groupSelectId}
                value={effectiveSelectedGroupId}
                onChange={(e) => handleGroupSelect(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="">Global defaults</option>
                {pollGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-expanded={showOptions}
              onClick={() => setShowOptions((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition ${
                showOptions
                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                  : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Options
              {showOptions ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Adding…' : 'Add Poll'}
            </button>
          </div>
        </div>

        {showOptions && (
          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
            {selectedGroup && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-200">
                <span>
                  Inherits from <strong className="text-white">{selectedGroup.name}</strong>
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-indigo-300">
                  <input
                    type="checkbox"
                    checked={customizeGroupedPoll}
                    onChange={(e) => setCustomizeGroupedPoll(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  Override group defaults
                </label>
              </div>
            )}

            {(!selectedGroup || customizeGroupedPoll) && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={participantNameId}
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Name
                    </label>
                    <input
                      id={participantNameId}
                      type="text"
                      maxLength={200}
                      value={participantName}
                      onChange={(e) => setParticipantName(e.target.value)}
                      placeholder="Your display name"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                      required={!selectedGroup}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={participantEmailId}
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Email <span className="text-slate-500">(optional)</span>
                    </label>
                    <input
                      id={participantEmailId}
                      type="email"
                      maxLength={320}
                      value={participantEmail}
                      onChange={(e) => setParticipantEmail(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={respectWorkingHours}
                      onChange={(e) => setRespectWorkingHours(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                    />
                    Respect working hours
                  </label>

                  {supportsBufferOverlapAsMaybe(detected) && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={markBufferOverlapAsMaybe}
                        onChange={(e) => setMarkBufferOverlapAsMaybe(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
                      />
                      Buffer overlap → If needed
                    </label>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/40 p-3">
                  <EventBufferFields
                    mode="inherit"
                    compact
                    beforeText={bufferBeforeText}
                    afterText={bufferAfterText}
                    inheritedBefore={inheritedBufferBefore}
                    inheritedAfter={inheritedBufferAfter}
                    inheritedSourceLabel={inheritedSourceLabel}
                    onChange={(b, a) => {
                      setBufferBeforeText(b);
                      setBufferAfterText(a);
                    }}
                  />
                </div>
              </>
            )}

            {supportsToken && (
              <div>
                <label
                  htmlFor={providerTokenId}
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  {detected === 'LettuceMeet' ? 'Session token' : 'Session cookie'}{' '}
                  <span className="text-slate-500">(optional)</span>
                </label>
                <input
                  id={providerTokenId}
                  type="password"
                  maxLength={4096}
                  value={providerToken}
                  onChange={(e) => setProviderToken(e.target.value)}
                  placeholder={
                    detected === 'LettuceMeet'
                      ? 'For authenticated LettuceMeet polls'
                      : 'Leave blank for guest mode'
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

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
