import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidatePollsAndGroups } from '../../api/queryClient';
import { useCreatePoll } from '../../generated/endpoints/polls/polls';
import type { PollGroupDto, UserSettingsDto } from '../../types';
import { detectProvider, supportsBufferOverlapAsMaybe } from '../../utils/pollUrl';
import { EventBufferFields, parseOptionalBufferText } from '../EventBufferFields';
import { AlertNotice } from '../ui/AlertNotice';
import { StatusChip } from '../ui/StatusChip';

interface Props {
  pollGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  initialGroupId?: string;
  onAdded?: () => void;
  onCancel?: () => void;
}

export function AddPollForm({
  pollGroups,
  settings = null,
  defaultName,
  defaultEmail,
  initialGroupId = '',
  onAdded,
  onCancel,
}: Props) {
  const queryClient = useQueryClient();
  const createPollMutation = useCreatePoll();
  const [pollUrl, setPollUrl] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string>(initialGroupId);
  const [showOptions, setShowOptions] = useState(false);
  const [customizeGroupedPoll, setCustomizeGroupedPoll] = useState(false);
  const [participantName, setParticipantName] = useState(() => {
    const initialGroup = pollGroups.find((g) => g.id === initialGroupId);
    return initialGroup?.participantNameOverride ?? defaultName;
  });
  const [participantEmail, setParticipantEmail] = useState(() => {
    const initialGroup = pollGroups.find((g) => g.id === initialGroupId);
    return initialGroup?.participantEmailOverride ?? defaultEmail;
  });
  const [respectWorkingHours, setRespectWorkingHours] = useState(() => {
    const initialGroup = pollGroups.find((g) => g.id === initialGroupId);
    return initialGroup ? initialGroup.defaultRespectWorkingHours : true;
  });
  const [markBufferOverlapAsMaybe, setMarkBufferOverlapAsMaybe] = useState(() => {
    const initialGroup = pollGroups.find((g) => g.id === initialGroupId);
    return initialGroup ? initialGroup.defaultMarkBufferOverlapAsMaybe : false;
  });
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
  const inheritedSourceLabel = selectedGroup
    ? selectedGroup.bufferBeforeMinutes !== null || selectedGroup.bufferAfterMinutes !== null
      ? selectedGroup.name
      : 'Global'
    : 'Global';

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
          pollUrl: pollUrl.trim(),
          pollGroupId: selectedGroup?.id ?? null,
          participantName:
            useGroupDefaults || !shouldSendCustom ? null : participantName || undefined,
          participantEmail:
            useGroupDefaults || !shouldSendCustom ? null : participantEmail || undefined,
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
    <form onSubmit={handleCreate} className="space-y-4">
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label htmlFor={pollUrlId} className="text-[12px] font-medium text-ink-secondary">
            Poll URL
          </label>
          {detected && <StatusChip tone="syncing">{detected}</StatusChip>}
        </div>
        <input
          id={pollUrlId}
          type="url"
          maxLength={2048}
          value={pollUrl}
          onChange={(e) => setPollUrl(e.target.value)}
          placeholder="Paste a LettuceMeet, Datumprikker, or Timeful link…"
          className="input-well"
          required
        />
      </div>

      {pollGroups.length > 0 && (
        <div>
          <label
            htmlFor={groupSelectId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            Poll group
          </label>
          <select
            id={groupSelectId}
            value={effectiveSelectedGroupId}
            onChange={(e) => handleGroupSelect(e.target.value)}
            className="input-well"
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

      <div className="border-t border-hairline pt-3">
        <button
          type="button"
          aria-expanded={showOptions}
          onClick={() => setShowOptions((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-secondary hover:text-ink-primary"
        >
          <span aria-hidden="true" className="text-[12px] text-ink-muted">
            {showOptions ? '▾' : '▸'}
          </span>
          Options
        </button>

        {showOptions && (
          <div className="mt-3 space-y-3 rounded-[var(--radius-control)] border border-hairline bg-canvas p-3">
            {selectedGroup && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-secondary">
                <span>
                  Inherits from <strong className="text-ink-primary">{selectedGroup.name}</strong>
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-ink-primary">
                  <input
                    type="checkbox"
                    checked={customizeGroupedPoll}
                    onChange={(e) => setCustomizeGroupedPoll(e.target.checked)}
                    className="h-3.5 w-3.5"
                  />
                  Override group defaults
                </label>
              </div>
            )}

            {(!selectedGroup || customizeGroupedPoll) && (
              <>
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor={participantNameId}
                      className="mb-1 block text-[12px] font-medium text-ink-secondary"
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
                      className="input-well"
                      required={!selectedGroup}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={participantEmailId}
                      className="mb-1 block text-[12px] font-medium text-ink-secondary"
                    >
                      Email <span className="text-ink-muted">(optional)</span>
                    </label>
                    <input
                      id={participantEmailId}
                      type="email"
                      maxLength={320}
                      value={participantEmail}
                      onChange={(e) => setParticipantEmail(e.target.value)}
                      className="input-well"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
                    <input
                      type="checkbox"
                      checked={respectWorkingHours}
                      onChange={(e) => setRespectWorkingHours(e.target.checked)}
                      className="h-3.5 w-3.5"
                    />
                    Respect working hours
                  </label>

                  {supportsBufferOverlapAsMaybe(detected) && (
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
                      <input
                        type="checkbox"
                        checked={markBufferOverlapAsMaybe}
                        onChange={(e) => setMarkBufferOverlapAsMaybe(e.target.checked)}
                        className="h-3.5 w-3.5"
                      />
                      Buffer overlap → If needed
                    </label>
                  )}
                </div>

                <div className="border-t border-hairline pt-3">
                  <EventBufferFields
                    mode="inherit"
                    compact
                    beforeText={bufferBeforeText}
                    afterText={bufferAfterText}
                    inheritedBefore={inheritedBufferBefore}
                    inheritedAfter={inheritedBufferAfter}
                    inheritedSourceLabel={inheritedSourceLabel}
                    onChange={(nextBefore, nextAfter) => {
                      setBufferBeforeText(nextBefore);
                      setBufferAfterText(nextAfter);
                    }}
                  />
                </div>
              </>
            )}

            {supportsToken && (
              <div>
                <label
                  htmlFor={providerTokenId}
                  className="mb-1 block text-[12px] font-medium text-ink-secondary"
                >
                  {detected === 'LettuceMeet' ? 'Session token' : 'Session cookie'}{' '}
                  <span className="text-ink-muted">(optional)</span>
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
                  className="input-well"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {formError && <AlertNotice tone="error">{formError}</AlertNotice>}

      <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn">
            Cancel
          </button>
        )}
        <button type="submit" disabled={submitting} className="btn btn-primary">
          {submitting ? 'Adding…' : 'Add & sync'}
        </button>
      </div>
    </form>
  );
}
