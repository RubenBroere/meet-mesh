import { useId, useState } from 'react';
import { Clock, Save, UserCheck, X } from 'lucide-react';
import {
  useCreatePollGroup,
  useUpdatePollGroup,
} from '../../generated/endpoints/poll-groups/poll-groups';
import type {
  PollGroupCalendarRule,
  UpsertPollGroupRequest,
  UserSettingsDto,
} from '../../types';
import { normalizeAndValidateWindows, WorkingWindowsEditor } from '../WorkingWindowsEditor';
import { PollGroupCalendarRulesEditor } from './PollGroupCalendarRulesEditor';
import {
  buildCalendarRulesForSubmit,
  type GroupFormState,
  ruleMapKey,
  type UnifiedCalendarItem,
} from './types';

interface Props {
  editingGroupId: string | 'new';
  initialForm: GroupFormState;
  calendarItems: UnifiedCalendarItem[];
  calendarsLoaded: boolean;
  settings: UserSettingsDto | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

function parseOptionalBuffer(raw: string, label: string): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null, error: null };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 180) {
    return { value: null, error: `${label} must be a whole number between 0 and 180.` };
  }
  return { value: parsed, error: null };
}

export function PollGroupForm({
  editingGroupId,
  initialForm,
  calendarItems,
  calendarsLoaded,
  settings,
  onClose,
  onSaved,
}: Props) {
  const createPollGroupMutation = useCreatePollGroup();
  const updatePollGroupMutation = useUpdatePollGroup();
  const [form, setForm] = useState<GroupFormState>(initialForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const nameId = useId();
  const descriptionId = useId();
  const bufferBeforeId = useId();
  const bufferAfterId = useId();
  const participantNameId = useId();
  const participantEmailId = useId();

  const updateCalendarRule = (
    item: UnifiedCalendarItem,
    patch: Partial<PollGroupCalendarRule>,
  ) => {
    const key = ruleMapKey(item.sourceKind, item.calendarKey);
    const existing: PollGroupCalendarRule = form.rulesByKey[key] ?? {
      sourceKind: item.sourceKind,
      calendarKey: item.calendarKey,
      isIncluded: form.useCustomCalendarSelection ? false : item.globallyEnabled,
      inheritGlobalFilter: true,
      includeEventRegex: null,
      excludeEventRegex: null,
      eventFilterFields: 'SummaryOnly',
      ignoreAllDayEvents: false,
    };

    setForm({
      ...form,
      rulesByKey: {
        ...form.rulesByKey,
        [key]: { ...existing, ...patch },
      },
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!calendarsLoaded) {
      setFormError('Wait for connected calendars to finish loading before saving this poll group.');
      return;
    }

    const beforeRes = parseOptionalBuffer(form.bufferBeforeText, 'Buffer Before');
    if (beforeRes.error) {
      setFormError(beforeRes.error);
      return;
    }

    const afterRes = parseOptionalBuffer(form.bufferAfterText, 'Buffer After');
    if (afterRes.error) {
      setFormError(afterRes.error);
      return;
    }

    let weeklyWindowsToSave = form.weeklyWindows;
    if (form.useCustomWorkingHours) {
      const validation = normalizeAndValidateWindows(form.weeklyWindows);
      if (!validation.valid) {
        setFormError(validation.error);
        return;
      }
      weeklyWindowsToSave = validation.normalized;
    }

    setSaving(true);
    try {
      const rules = buildCalendarRulesForSubmit(form, calendarItems);

      const payload: UpsertPollGroupRequest = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        useCustomWorkingHours: form.useCustomWorkingHours,
        weeklyWindows: form.useCustomWorkingHours ? weeklyWindowsToSave : null,
        bufferBeforeMinutes: beforeRes.value,
        bufferAfterMinutes: afterRes.value,
        defaultRespectWorkingHours: form.defaultRespectWorkingHours,
        defaultMarkBufferOverlapAsMaybe: form.defaultMarkBufferOverlapAsMaybe,
        participantNameOverride: form.participantNameOverride.trim() || null,
        participantEmailOverride: form.participantEmailOverride.trim() || null,
        useCustomCalendarSelection: form.useCustomCalendarSelection,
        calendarRules: rules,
      };

      if (editingGroupId === 'new') {
        const created = await createPollGroupMutation.mutateAsync({ data: payload });
        await onSaved(`Created poll group "${created.name}".`);
      } else {
        const res = await updatePollGroupMutation.mutateAsync({ id: editingGroupId, data: payload });
        await onSaved(
          `Saved "${res.group.name}".${res.resyncedPolls > 0 ? ` Queued ${res.resyncedPolls} assigned poll(s) for re-sync.` : ''}`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save poll group.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="space-y-6 rounded-xl border border-indigo-500/40 bg-slate-900/90 p-6 shadow-xl"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <h3 className="text-base font-semibold text-white">
          {editingGroupId === 'new' ? 'Create Poll Group' : `Edit Poll Group — ${form.name}`}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close poll group form"
          title="Close"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* 1. Identity */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={nameId} className="mb-1 block text-xs font-medium text-slate-300">
            Group Name
          </label>
          <input
            id={nameId}
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. Evening Parties, Afternoons Only"
            maxLength={120}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor={descriptionId} className="mb-1 block text-xs font-medium text-slate-300">
            Description <span className="text-slate-500">(optional)</span>
          </label>
          <input
            id={descriptionId}
            type="text"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Short note about when to use this group"
            maxLength={500}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* 2. Working Hours */}
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Clock className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            Working Hours
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.useCustomWorkingHours}
              onChange={(e) => setForm({ ...form, useCustomWorkingHours: e.target.checked })}
              className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
            />
            Use custom working hours for this group
          </label>
        </div>

        {form.useCustomWorkingHours ? (
          <WorkingWindowsEditor
            windows={form.weeklyWindows}
            onChange={(weeklyWindows) => setForm({ ...form, weeklyWindows })}
            copyFromWindows={settings?.weeklyWindows}
          />
        ) : (
          <p className="text-xs text-slate-400">
            Inheriting your global weekly working hours from Working Hours &amp; Alerts.
          </p>
        )}
      </div>

      {/* 3. Buffers, Poll Defaults & Participant Identity */}
      <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <UserCheck className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          Buffers, Poll Defaults &amp; Participant Identity
        </div>

        <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
          <div>
            <label htmlFor={bufferBeforeId} className="mb-1 block text-xs font-medium text-slate-300">
              Buffer Before (min)
            </label>
            <input
              id={bufferBeforeId}
              type="number"
              min={0}
              max={180}
              step={1}
              value={form.bufferBeforeText}
              onChange={(e) => setForm({ ...form, bufferBeforeText: e.target.value })}
              placeholder={settings ? `Global (${settings.bufferBeforeMinutes})` : 'Inherit'}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={bufferAfterId} className="mb-1 block text-xs font-medium text-slate-300">
              Buffer After (min)
            </label>
            <input
              id={bufferAfterId}
              type="number"
              min={0}
              max={180}
              step={1}
              value={form.bufferAfterText}
              onChange={(e) => setForm({ ...form, bufferAfterText: e.target.value })}
              placeholder={settings ? `Global (${settings.bufferAfterMinutes})` : 'Inherit'}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={participantNameId} className="mb-1 block text-xs font-medium text-slate-300">
              Participant Name Override
            </label>
            <input
              id={participantNameId}
              type="text"
              value={form.participantNameOverride}
              onChange={(e) => setForm({ ...form, participantNameOverride: e.target.value })}
              placeholder="Optional (e.g. nickname)"
              maxLength={200}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={participantEmailId} className="mb-1 block text-xs font-medium text-slate-300">
              Participant Email Override
            </label>
            <input
              id={participantEmailId}
              type="email"
              value={form.participantEmailOverride}
              onChange={(e) => setForm({ ...form, participantEmailOverride: e.target.value })}
              placeholder="Optional"
              maxLength={320}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.defaultRespectWorkingHours}
              onChange={(e) => setForm({ ...form, defaultRespectWorkingHours: e.target.checked })}
              className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
            />
            Enforce working hours for inheriting polls
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.defaultMarkBufferOverlapAsMaybe}
              onChange={(e) =>
                setForm({ ...form, defaultMarkBufferOverlapAsMaybe: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
            />
            Mark buffer overlaps as &ldquo;If needed&rdquo; (Datumprikker / Timeful)
          </label>
        </div>
      </div>

      {/* 4. Calendar Selection & Per-Calendar Regex Rules */}
      <PollGroupCalendarRulesEditor
        form={form}
        calendarItems={calendarItems}
        calendarsLoaded={calendarsLoaded}
        onChangeMode={(useCustomCalendarSelection) =>
          setForm({ ...form, useCustomCalendarSelection })
        }
        onUpdateRule={updateCalendarRule}
      />

      {formError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
        >
          {formError}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !calendarsLoaded}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {saving ? 'Saving…' : editingGroupId === 'new' ? 'Create Group' : 'Save Changes'}
        </button>
      </div>
    </form>
  );
}
