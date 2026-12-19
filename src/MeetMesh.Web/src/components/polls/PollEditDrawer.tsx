import { useId, useState } from 'react';
import { KeyRound, Save } from 'lucide-react';
import { useUpdatePoll } from '../../generated/endpoints/polls/polls';
import type {
  PollGroupDto,
  SyncedPollDto,
  UpdatePollRequest,
  UserSettingsDto,
} from '../../types';
import { supportsBufferOverlapAsMaybe } from '../../utils/pollUrl';
import { EventBufferFields, parseOptionalBufferText } from '../EventBufferFields';

interface OriginalOverrideSnapshot {
  participantName: string;
  useCustomParticipantName: boolean;
  participantEmail: string;
  useCustomParticipantEmail: boolean;
  respectWorkingHours: boolean;
  useCustomRespectWorkingHours: boolean;
  markBufferOverlapAsMaybe: boolean;
  useCustomMarkBufferOverlapAsMaybe: boolean;
  bufferBeforeText: string;
  bufferAfterText: string;
}

interface PollEditDraft extends OriginalOverrideSnapshot {
  pollGroupId: string; // '' = ungrouped
  keepPollOverrides: boolean;
  newProviderToken: string;
  clearProviderToken: boolean;
}

interface Props {
  poll: SyncedPollDto;
  pollGroups: PollGroupDto[];
  settings?: UserSettingsDto | null;
  defaultName: string;
  defaultEmail: string;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}

function buildInitialSnapshot(poll: SyncedPollDto): OriginalOverrideSnapshot {
  return {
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
    bufferBeforeText: poll.hasBufferBeforeOverride ? String(poll.bufferBeforeMinutes) : '',
    bufferAfterText: poll.hasBufferAfterOverride ? String(poll.bufferAfterMinutes) : '',
  };
}

export function PollEditDrawer({
  poll,
  pollGroups,
  settings = null,
  defaultName,
  defaultEmail,
  onCancel,
  onSaved,
}: Props) {
  const updatePollMutation = useUpdatePoll();
  const [originalSnapshot] = useState<OriginalOverrideSnapshot>(() => buildInitialSnapshot(poll));
  const [draft, setDraft] = useState<PollEditDraft>(() => ({
    ...buildInitialSnapshot(poll),
    pollGroupId: poll.pollGroupId ?? '',
    keepPollOverrides: false,
    newProviderToken: '',
    clearProviderToken: false,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groupSelectId = useId();
  const nameInputId = useId();
  const emailInputId = useId();
  const tokenInputId = useId();

  const hasAnyOverride =
    poll.hasParticipantNameOverride ||
    poll.hasParticipantEmailOverride ||
    poll.hasRespectWorkingHoursOverride ||
    poll.hasMarkBufferOverlapAsMaybeOverride ||
    poll.hasBufferBeforeOverride ||
    poll.hasBufferAfterOverride;

  const supportsProviderToken = poll.provider === 'LettuceMeet' || poll.provider === 'Timeful';
  const prevGroupId = poll.pollGroupId ?? '';
  const groupChanged = draft.pollGroupId !== prevGroupId;
  const activeTargetGroup = draft.pollGroupId
    ? (pollGroups.find((g) => g.id === draft.pollGroupId) ?? null)
    : null;
  const inheritedBufferBefore =
    activeTargetGroup?.bufferBeforeMinutes ?? settings?.bufferBeforeMinutes ?? null;
  const inheritedBufferAfter =
    activeTargetGroup?.bufferAfterMinutes ?? settings?.bufferAfterMinutes ?? null;
  const inheritedBufferSourceLabel = activeTargetGroup
    ? activeTargetGroup.bufferBeforeMinutes !== null ||
      activeTargetGroup.bufferAfterMinutes !== null
      ? activeTargetGroup.name
      : 'Global'
    : 'Global';

  const applyGroupDefaultsToDraft = (
    current: PollEditDraft,
    targetGroupId: string,
    keepOverrides: boolean,
  ): PollEditDraft => {
    const targetGroup = pollGroups.find((g) => g.id === targetGroupId);
    if (!targetGroup) {
      return {
        ...current,
        pollGroupId: targetGroupId,
        keepPollOverrides: keepOverrides,
      };
    }

    if (keepOverrides) {
      // Restore the poll's original per-poll overrides when keepPollOverrides is enabled
      return {
        ...current,
        ...originalSnapshot,
        pollGroupId: targetGroupId,
        keepPollOverrides: true,
      };
    }

    return {
      ...current,
      pollGroupId: targetGroupId,
      keepPollOverrides: false,
      useCustomParticipantName: false,
      useCustomParticipantEmail: false,
      useCustomRespectWorkingHours: false,
      useCustomMarkBufferOverlapAsMaybe: false,
      participantName: targetGroup.participantNameOverride ?? defaultName,
      participantEmail: targetGroup.participantEmailOverride ?? defaultEmail,
      respectWorkingHours: targetGroup.defaultRespectWorkingHours,
      markBufferOverlapAsMaybe: targetGroup.defaultMarkBufferOverlapAsMaybe,
      bufferBeforeText: '',
      bufferAfterText: '',
    };
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    try {
      const nextGroupId = draft.pollGroupId;
      const isGroupedAfter = nextGroupId !== '';
      const payload: UpdatePollRequest = {};

      if (groupChanged) {
        if (nextGroupId === '') {
          payload.clearPollGroup = true;
        } else {
          payload.pollGroupId = nextGroupId;
          payload.keepPollOverrides = draft.keepPollOverrides;
        }
      }

      const shouldApplyFieldEdits = !groupChanged || draft.keepPollOverrides || !isGroupedAfter;
      if (shouldApplyFieldEdits) {
        const beforeRes = parseOptionalBufferText(draft.bufferBeforeText, 'Before event buffer');
        if (beforeRes.error) {
          setError(beforeRes.error);
          setSaving(false);
          return;
        }

        const afterRes = parseOptionalBufferText(draft.bufferAfterText, 'After event buffer');
        if (afterRes.error) {
          setError(afterRes.error);
          setSaving(false);
          return;
        }

        if (isGroupedAfter && !draft.useCustomParticipantName) {
          payload.clearParticipantNameOverride = true;
        } else {
          payload.participantName = draft.participantName;
        }

        if (isGroupedAfter && !draft.useCustomParticipantEmail) {
          payload.clearParticipantEmailOverride = true;
        } else {
          payload.participantEmail = draft.participantEmail;
        }

        if (isGroupedAfter && !draft.useCustomRespectWorkingHours) {
          payload.clearRespectWorkingHoursOverride = true;
        } else {
          payload.respectWorkingHours = draft.respectWorkingHours;
        }

        if (supportsBufferOverlapAsMaybe(poll.provider)) {
          if (isGroupedAfter && !draft.useCustomMarkBufferOverlapAsMaybe) {
            payload.clearMarkBufferOverlapAsMaybeOverride = true;
          } else {
            payload.markBufferOverlapAsMaybe = draft.markBufferOverlapAsMaybe;
          }
        }

        if (beforeRes.value === null) {
          if (poll.hasBufferBeforeOverride) {
            payload.clearBufferBeforeOverride = true;
          }
        } else {
          payload.bufferBeforeMinutes = beforeRes.value;
        }

        if (afterRes.value === null) {
          if (poll.hasBufferAfterOverride) {
            payload.clearBufferAfterOverride = true;
          }
        } else {
          payload.bufferAfterMinutes = afterRes.value;
        }
      }

      if (supportsProviderToken) {
        if (draft.clearProviderToken) {
          payload.providerToken = '';
        } else if (draft.newProviderToken.trim().length > 0) {
          payload.providerToken = draft.newProviderToken.trim();
        }
      }

      await updatePollMutation.mutateAsync({ id: poll.id, data: payload });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update poll.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-slate-800 pt-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={groupSelectId} className="mb-1 block text-xs font-medium text-slate-300">
            Poll Group
          </label>
          <select
            id={groupSelectId}
            value={draft.pollGroupId}
            onChange={(e) => {
              const nextGroupId = e.target.value;
              if (nextGroupId === prevGroupId) {
                setDraft({
                  ...draft,
                  ...originalSnapshot,
                  pollGroupId: nextGroupId,
                  keepPollOverrides: false,
                });
              } else {
                setDraft(applyGroupDefaultsToDraft(draft, nextGroupId, draft.keepPollOverrides));
              }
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

        {groupChanged && draft.pollGroupId !== '' && hasAnyOverride && (
          <label className="flex cursor-pointer items-end pb-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={draft.keepPollOverrides}
              onChange={(e) =>
                setDraft(applyGroupDefaultsToDraft(draft, draft.pollGroupId, e.target.checked))
              }
              className="mr-2 h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500"
            />
            Keep existing per-poll overrides when moving
          </label>
        )}
      </div>

      {(!draft.pollGroupId || !groupChanged || draft.keepPollOverrides) && (
        <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor={nameInputId} className="font-medium text-slate-300">
                Participant Name
              </label>
              {draft.pollGroupId && (
                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={draft.useCustomParticipantName}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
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
              id={nameInputId}
              type="text"
              maxLength={200}
              disabled={Boolean(draft.pollGroupId) && !draft.useCustomParticipantName}
              value={draft.participantName}
              onChange={(e) => setDraft({ ...draft, participantName: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor={emailInputId} className="font-medium text-slate-300">
                Participant Email
              </label>
              {draft.pollGroupId && (
                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={draft.useCustomParticipantEmail}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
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
              id={emailInputId}
              type="email"
              maxLength={320}
              disabled={Boolean(draft.pollGroupId) && !draft.useCustomParticipantEmail}
              value={draft.participantEmail}
              onChange={(e) => setDraft({ ...draft, participantEmail: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                disabled={Boolean(draft.pollGroupId) && !draft.useCustomRespectWorkingHours}
                checked={draft.respectWorkingHours}
                onChange={(e) => setDraft({ ...draft, respectWorkingHours: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500 disabled:opacity-40"
              />
              Respect working hours
            </label>
            {draft.pollGroupId && (
              <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  checked={draft.useCustomRespectWorkingHours}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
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
                    Boolean(draft.pollGroupId) && !draft.useCustomMarkBufferOverlapAsMaybe
                  }
                  checked={draft.markBufferOverlapAsMaybe}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      markBufferOverlapAsMaybe: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-indigo-500 disabled:opacity-40"
                />
                Buffer overlap → Maybe
              </label>
              {draft.pollGroupId && (
                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={draft.useCustomMarkBufferOverlapAsMaybe}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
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

          <div className="border-t border-slate-800 pt-3 sm:col-span-2">
            <EventBufferFields
              mode="inherit"
              compact
              beforeText={draft.bufferBeforeText}
              afterText={draft.bufferAfterText}
              inheritedBefore={inheritedBufferBefore}
              inheritedAfter={inheritedBufferAfter}
              inheritedSourceLabel={inheritedBufferSourceLabel}
              onChange={(bufferBeforeText, bufferAfterText) =>
                setDraft({ ...draft, bufferBeforeText, bufferAfterText })
              }
            />
          </div>
        </div>
      )}

      {supportsProviderToken && (
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label
              htmlFor={tokenInputId}
              className="flex items-center gap-1.5 font-medium text-slate-300"
            >
              <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              {poll.provider === 'LettuceMeet' ? 'Session token' : 'Session cookie'}
              <span className="font-normal text-slate-500">
                ({poll.hasProviderToken ? 'saved' : 'not set'})
              </span>
            </label>
            {poll.hasProviderToken && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-rose-300">
                <input
                  type="checkbox"
                  checked={draft.clearProviderToken}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      clearProviderToken: e.target.checked,
                      newProviderToken: e.target.checked ? '' : draft.newProviderToken,
                    })
                  }
                  className="h-3 w-3 rounded border-slate-600 bg-slate-800 text-rose-500"
                />
                Clear saved token
              </label>
            )}
          </div>
          <input
            id={tokenInputId}
            type="password"
            maxLength={4096}
            disabled={draft.clearProviderToken}
            value={draft.newProviderToken}
            onChange={(e) => setDraft({ ...draft, newProviderToken: e.target.value })}
            placeholder={
              poll.hasProviderToken
                ? 'Leave blank to keep current'
                : poll.provider === 'LettuceMeet'
                  ? 'Optional session token'
                  : 'Optional session cookie'
            }
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 disabled:opacity-40"
          />
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          {saving ? 'Saving…' : 'Save & Re-sync'}
        </button>
      </div>
    </div>
  );
}
