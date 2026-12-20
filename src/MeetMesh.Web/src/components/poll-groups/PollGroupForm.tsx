import { useId, useState } from 'react';
import {
  useCreatePollGroup,
  useUpdatePollGroup,
} from '../../generated/endpoints/poll-groups/poll-groups';
import type {
  PollGroupCalendarRule,
  UpsertPollGroupRequest,
  UserSettingsDto,
} from '../../types';
import { EventBufferFields, parseOptionalBufferText } from '../EventBufferFields';
import { AlertNotice } from '../ui/AlertNotice';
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

    const beforeRes = parseOptionalBufferText(form.bufferBeforeText, 'Before event buffer');
    if (beforeRes.error) {
      setFormError(beforeRes.error);
      return;
    }

    const afterRes = parseOptionalBufferText(form.bufferAfterText, 'After event buffer');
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
        const res = await updatePollGroupMutation.mutateAsync({
          id: editingGroupId,
          data: payload,
        });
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
    <form onSubmit={handleSave} className="space-y-5">
      {/* 1. Identity */}
      <div className="space-y-3">
        <div>
          <label htmlFor={nameId} className="mb-1 block text-[12px] font-medium text-ink-secondary">
            Group name
          </label>
          <input
            id={nameId}
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. Evening Social, Afternoons Only"
            maxLength={120}
            required
            className="input-well"
          />
        </div>

        <div>
          <label
            htmlFor={descriptionId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            Description <span className="text-ink-muted">(optional)</span>
          </label>
          <input
            id={descriptionId}
            type="text"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Short note about when to use this group"
            maxLength={500}
            className="input-well"
          />
        </div>
      </div>

      {/* 2. Working Hours */}
      <div className="space-y-3 border-t border-hairline pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-bold text-ink-primary">Working hours</h3>
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-secondary">
            <input
              type="checkbox"
              checked={form.useCustomWorkingHours}
              onChange={(e) => setForm({ ...form, useCustomWorkingHours: e.target.checked })}
              className="h-3.5 w-3.5"
            />
            Use custom working hours
          </label>
        </div>

        {form.useCustomWorkingHours ? (
          <WorkingWindowsEditor
            windows={form.weeklyWindows}
            onChange={(weeklyWindows) => setForm({ ...form, weeklyWindows })}
            copyFromWindows={settings?.weeklyWindows}
            compactHeight
          />
        ) : (
          <p className="text-[12px] text-ink-muted">Uses global working hours.</p>
        )}
      </div>

      {/* 3. Event Buffers & Defaults */}
      <div className="space-y-3 border-t border-hairline pt-4">
        <h3 className="text-[13px] font-bold text-ink-primary">Event buffers &amp; defaults</h3>

        <div className="rounded-[var(--radius-control)] border border-hairline bg-canvas p-3">
          <EventBufferFields
            mode="inherit"
            compact
            beforeText={form.bufferBeforeText}
            afterText={form.bufferAfterText}
            inheritedBefore={settings?.bufferBeforeMinutes ?? null}
            inheritedAfter={settings?.bufferAfterMinutes ?? null}
            inheritedSourceLabel="Global"
            onChange={(bufferBeforeText, bufferAfterText) =>
              setForm({ ...form, bufferBeforeText, bufferAfterText })
            }
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor={participantNameId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
              Participant name override
            </label>
            <input
              id={participantNameId}
              type="text"
              value={form.participantNameOverride}
              onChange={(e) => setForm({ ...form, participantNameOverride: e.target.value })}
              placeholder="Optional (e.g. nickname)"
              maxLength={200}
              className="input-well"
            />
          </div>

          <div>
            <label
              htmlFor={participantEmailId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
              Participant email override
            </label>
            <input
              id={participantEmailId}
              type="email"
              value={form.participantEmailOverride}
              onChange={(e) => setForm({ ...form, participantEmailOverride: e.target.value })}
              placeholder="Optional"
              maxLength={320}
              className="input-well"
            />
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
            <input
              type="checkbox"
              checked={form.defaultRespectWorkingHours}
              onChange={(e) => setForm({ ...form, defaultRespectWorkingHours: e.target.checked })}
              className="h-3.5 w-3.5"
            />
            Enforce working hours for inheriting polls
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary">
            <input
              type="checkbox"
              checked={form.defaultMarkBufferOverlapAsMaybe}
              onChange={(e) =>
                setForm({ ...form, defaultMarkBufferOverlapAsMaybe: e.target.checked })
              }
              className="h-3.5 w-3.5"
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

      {formError && <AlertNotice tone="error">{formError}</AlertNotice>}

      <div className="flex justify-end gap-2 border-t border-hairline pt-3">
        <button type="button" onClick={onClose} className="btn">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !calendarsLoaded}
          className="btn btn-primary"
        >
          {saving ? 'Saving…' : editingGroupId === 'new' ? 'Create group' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}
