import { useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Filter,
  FolderPlus,
  Layers,
  Link2,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  CalendarConnectionSummary,
  CalendarFilterConfig,
  CalendarSourceKind,
  DailyWorkingWindow,
  PollGroupCalendarRule,
  PollGroupDto,
  PollProvider,
  SyncedPollDto,
  UpsertPollGroupRequest,
  UserSettingsDto,
} from '../types';
import {
  CalendarFilterEditor,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from './CalendarFilterEditor';
import { createPresetWindows, WorkingWindowsEditor } from './WorkingWindowsEditor';

interface Props {
  groups: PollGroupDto[];
  polls: SyncedPollDto[];
  calendars: CalendarConnectionSummary | null;
  settings: UserSettingsDto | null;
  onChanged: () => Promise<void>;
}

interface UnifiedCalendarItem {
  sourceKind: CalendarSourceKind;
  calendarKey: string;
  label: string;
  sublabel: string;
  globallyEnabled: boolean;
  globalFilter: CalendarFilterConfig;
}

interface GroupFormState {
  name: string;
  description: string;
  useCustomWorkingHours: boolean;
  weeklyWindows: DailyWorkingWindow[];
  bufferBeforeText: string;
  bufferAfterText: string;
  defaultRespectWorkingHours: boolean;
  defaultMarkBufferOverlapAsMaybe: boolean;
  participantNameOverride: string;
  participantEmailOverride: string;
  useCustomCalendarSelection: boolean;
  rulesByKey: Record<string, PollGroupCalendarRule>;
}

function ruleMapKey(sourceKind: CalendarSourceKind, calendarKey: string): string {
  return `${sourceKind}:${calendarKey.toLowerCase()}`;
}

function detectProvider(url: string): PollProvider | null {
  const lower = url.toLowerCase();
  if (lower.includes('lettucemeet.com')) return 'LettuceMeet';
  if (lower.includes('datumprikker.nl') || lower.includes('datumprikker.com')) return 'Datumprikker';
  if (lower.includes('timeful.app') || lower.includes('schej.it')) return 'Timeful';
  return null;
}

function buildCalendarItems(summary: CalendarConnectionSummary | null): UnifiedCalendarItem[] {
  if (!summary) return [];
  const items: UnifiedCalendarItem[] = [];

  for (const cal of summary.calendars) {
    items.push({
      sourceKind: 'Google',
      calendarKey: cal.googleCalendarId,
      label: cal.summary,
      sublabel: cal.isPrimary ? 'Google · Primary' : 'Google Calendar',
      globallyEnabled: cal.isEnabled,
      globalFilter: {
        includeEventRegex: cal.includeEventRegex,
        excludeEventRegex: cal.excludeEventRegex,
        eventFilterFields: cal.eventFilterFields,
        ignoreAllDayEvents: cal.ignoreAllDayEvents,
      },
    });
  }

  for (const sub of summary.subscriptions) {
    items.push({
      sourceKind: 'Subscribed',
      calendarKey: sub.id,
      label: sub.name,
      sublabel: 'Subscribed .ics feed',
      globallyEnabled: sub.isEnabled,
      globalFilter: {
        includeEventRegex: sub.includeEventRegex,
        excludeEventRegex: sub.excludeEventRegex,
        eventFilterFields: sub.eventFilterFields,
        ignoreAllDayEvents: sub.ignoreAllDayEvents,
      },
    });
  }

  return items;
}

function createEmptyForm(
  calendarItems: UnifiedCalendarItem[],
  settings: UserSettingsDto | null,
): GroupFormState {
  const rulesByKey: Record<string, PollGroupCalendarRule> = {};
  for (const item of calendarItems) {
    rulesByKey[ruleMapKey(item.sourceKind, item.calendarKey)] = {
      sourceKind: item.sourceKind,
      calendarKey: item.calendarKey,
      isIncluded: item.globallyEnabled,
      inheritGlobalFilter: true,
      includeEventRegex: null,
      excludeEventRegex: null,
      eventFilterFields: 'SummaryOnly',
      ignoreAllDayEvents: false,
    };
  }

  return {
    name: '',
    description: '',
    useCustomWorkingHours: true,
    weeklyWindows:
      settings?.weeklyWindows && settings.weeklyWindows.length > 0
        ? settings.weeklyWindows.map((w) => ({ ...w }))
        : createPresetWindows('evenings'),
    bufferBeforeText: '',
    bufferAfterText: '',
    defaultRespectWorkingHours: true,
    defaultMarkBufferOverlapAsMaybe: false,
    participantNameOverride: '',
    participantEmailOverride: '',
    useCustomCalendarSelection: false,
    rulesByKey,
  };
}

function createFormFromGroup(
  group: PollGroupDto,
  calendarItems: UnifiedCalendarItem[],
  settings: UserSettingsDto | null,
): GroupFormState {
  const rulesByKey: Record<string, PollGroupCalendarRule> = {};

  for (const item of calendarItems) {
    rulesByKey[ruleMapKey(item.sourceKind, item.calendarKey)] = {
      sourceKind: item.sourceKind,
      calendarKey: item.calendarKey,
      isIncluded: group.useCustomCalendarSelection ? false : item.globallyEnabled,
      inheritGlobalFilter: true,
      includeEventRegex: null,
      excludeEventRegex: null,
      eventFilterFields: 'SummaryOnly',
      ignoreAllDayEvents: false,
    };
  }

  for (const r of group.calendarRules) {
    rulesByKey[ruleMapKey(r.sourceKind, r.calendarKey)] = { ...r };
  }

  return {
    name: group.name,
    description: group.description ?? '',
    useCustomWorkingHours: group.useCustomWorkingHours,
    weeklyWindows:
      group.weeklyWindows && group.weeklyWindows.length > 0
        ? group.weeklyWindows.map((w) => ({ ...w }))
        : settings?.weeklyWindows && settings.weeklyWindows.length > 0
          ? settings.weeklyWindows.map((w) => ({ ...w }))
          : createPresetWindows('evenings'),
    bufferBeforeText: group.bufferBeforeMinutes !== null ? String(group.bufferBeforeMinutes) : '',
    bufferAfterText: group.bufferAfterMinutes !== null ? String(group.bufferAfterMinutes) : '',
    defaultRespectWorkingHours: group.defaultRespectWorkingHours,
    defaultMarkBufferOverlapAsMaybe: group.defaultMarkBufferOverlapAsMaybe,
    participantNameOverride: group.participantNameOverride ?? '',
    participantEmailOverride: group.participantEmailOverride ?? '',
    useCustomCalendarSelection: group.useCustomCalendarSelection,
    rulesByKey,
  };
}

export function PollGroupsPanel({ groups, polls, calendars, settings, onChanged }: Props) {
  const calendarItems = buildCalendarItems(calendars);

  const [editingGroupId, setEditingGroupId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<GroupFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // Per-group "Manage Polls" drawer state
  const [expandedPollsGroupId, setExpandedPollsGroupId] = useState<string | null>(null);
  const [quickPollUrl, setQuickPollUrl] = useState('');
  const [quickProviderToken, setQuickProviderToken] = useState('');
  const [quickPollBusy, setQuickPollBusy] = useState(false);
  const [quickPollError, setQuickPollError] = useState<string | null>(null);
  const [selectedAssignIds, setSelectedAssignIds] = useState<Set<string>>(new Set());
  const [keepOverridesOnAssign, setKeepOverridesOnAssign] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);

  const openCreateForm = () => {
    setEditingGroupId('new');
    setForm(createEmptyForm(calendarItems, settings));
    setFormError(null);
    setBannerMessage(null);
  };

  const openEditForm = (group: PollGroupDto) => {
    setEditingGroupId(group.id);
    setForm(createFormFromGroup(group, calendarItems, settings));
    setFormError(null);
    setBannerMessage(null);
  };

  const closeForm = () => {
    setEditingGroupId(null);
    setForm(null);
    setFormError(null);
  };

  const updateCalendarRule = (
    item: UnifiedCalendarItem,
    patch: Partial<PollGroupCalendarRule>,
  ) => {
    if (!form) return;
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

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !editingGroupId) return;

    setSaving(true);
    setFormError(null);
    setBannerMessage(null);

    try {
      const bufferBefore =
        form.bufferBeforeText.trim() === '' ? null : Number(form.bufferBeforeText.trim());
      const bufferAfter =
        form.bufferAfterText.trim() === '' ? null : Number(form.bufferAfterText.trim());

      const rules: PollGroupCalendarRule[] = [];
      for (const item of calendarItems) {
        const rule = form.rulesByKey[ruleMapKey(item.sourceKind, item.calendarKey)];
        if (!rule) continue;

        if (form.useCustomCalendarSelection) {
          if (rule.isIncluded) {
            rules.push(rule);
          }
        } else if (!rule.inheritGlobalFilter) {
          rules.push({ ...rule, isIncluded: true });
        }
      }

      const payload: UpsertPollGroupRequest = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        useCustomWorkingHours: form.useCustomWorkingHours,
        weeklyWindows: form.useCustomWorkingHours ? form.weeklyWindows : null,
        bufferBeforeMinutes: bufferBefore,
        bufferAfterMinutes: bufferAfter,
        defaultRespectWorkingHours: form.defaultRespectWorkingHours,
        defaultMarkBufferOverlapAsMaybe: form.defaultMarkBufferOverlapAsMaybe,
        participantNameOverride: form.participantNameOverride.trim() || null,
        participantEmailOverride: form.participantEmailOverride.trim() || null,
        useCustomCalendarSelection: form.useCustomCalendarSelection,
        calendarRules: rules,
      };

      if (editingGroupId === 'new') {
        const created = await api.createPollGroup(payload);
        await onChanged();
        closeForm();
        setBannerMessage(`Created poll group "${created.name}".`);
      } else {
        const res = await api.updatePollGroup(editingGroupId, payload);
        await onChanged();
        closeForm();
        setBannerMessage(
          `Saved "${res.group.name}".${res.resyncedPolls > 0 ? ` Queued ${res.resyncedPolls} assigned poll(s) for re-sync.` : ''}`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save poll group.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGroup = async (group: PollGroupDto) => {
    const confirmText =
      group.pollCount > 0
        ? `Delete poll group "${group.name}"? Its ${group.pollCount} assigned poll(s) will NOT be deleted — they will revert to global rules and re-sync.`
        : `Delete poll group "${group.name}"?`;

    if (!window.confirm(confirmText)) return;

    setBannerMessage(null);
    await api.deletePollGroup(group.id);
    if (editingGroupId === group.id) closeForm();
    if (expandedPollsGroupId === group.id) setExpandedPollsGroupId(null);
    await onChanged();
    setBannerMessage(`Deleted poll group "${group.name}".`);
  };

  const toggleManagePolls = (groupId: string) => {
    if (expandedPollsGroupId === groupId) {
      setExpandedPollsGroupId(null);
      return;
    }
    setExpandedPollsGroupId(groupId);
    setQuickPollUrl('');
    setQuickProviderToken('');
    setQuickPollError(null);
    setSelectedAssignIds(new Set());
    setKeepOverridesOnAssign(false);
  };

  const handleQuickAddPollToGroup = async (e: React.FormEvent, groupId: string) => {
    e.preventDefault();
    setQuickPollBusy(true);
    setQuickPollError(null);
    try {
      await api.createPoll({
        pollUrl: quickPollUrl.trim(),
        providerToken: quickProviderToken.trim() || undefined,
        pollGroupId: groupId,
      });
      setQuickPollUrl('');
      setQuickProviderToken('');
      await onChanged();
    } catch (err) {
      setQuickPollError(err instanceof Error ? err.message : 'Could not add poll to group.');
    } finally {
      setQuickPollBusy(false);
    }
  };

  const handleAssignExistingPolls = async (groupId: string) => {
    if (selectedAssignIds.size === 0) return;
    setAssignBusy(true);
    setQuickPollError(null);
    try {
      const res = await api.assignPollsToGroup(
        groupId,
        Array.from(selectedAssignIds),
        keepOverridesOnAssign,
      );
      setSelectedAssignIds(new Set());
      await onChanged();
      setBannerMessage(
        `Assigned ${res.assigned} poll(s) to the group${res.resyncedPolls > 0 ? ` and queued ${res.resyncedPolls} for re-sync` : ''}.`,
      );
    } catch (err) {
      setQuickPollError(err instanceof Error ? err.message : 'Failed to assign polls.');
    } finally {
      setAssignBusy(false);
    }
  };

  const handleRemovePollFromGroup = async (pollId: string) => {
    await api.updatePoll(pollId, { clearPollGroup: true });
    await onChanged();
  };

  const quickDetected = detectProvider(quickPollUrl);

  return (
    <div className="space-y-6">
      {/* Header & Create Button */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Layers className="h-5 w-5 text-indigo-400" />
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
              <FolderPlus className="h-4 w-4" />
              New Poll Group
            </button>
          )}
        </div>

        {bannerMessage && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300">
            {bannerMessage}
          </div>
        )}
      </section>

      {/* Create / Edit Poll Group Form */}
      {editingGroupId && form && (
        <form
          onSubmit={handleSaveGroup}
          className="space-y-6 rounded-xl border border-indigo-500/40 bg-slate-900/90 p-6 shadow-xl"
        >
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <h3 className="text-base font-semibold text-white">
              {editingGroupId === 'new' ? 'Create Poll Group' : `Edit Poll Group — ${form.name}`}
            </h3>
            <button
              type="button"
              onClick={closeForm}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 1. Identity */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Group Name</label>
              <input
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
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Description <span className="text-slate-500">(optional)</span>
              </label>
              <input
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
                <Clock className="h-4 w-4 text-indigo-400" />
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
              <UserCheck className="h-4 w-4 text-indigo-400" />
              Buffers, Poll Defaults &amp; Participant Identity
            </div>

            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Buffer Before (min)
                </label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.bufferBeforeText}
                  onChange={(e) => setForm({ ...form, bufferBeforeText: e.target.value })}
                  placeholder={settings ? `Global (${settings.bufferBeforeMinutes})` : 'Inherit'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Buffer After (min)
                </label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.bufferAfterText}
                  onChange={(e) => setForm({ ...form, bufferAfterText: e.target.value })}
                  placeholder={settings ? `Global (${settings.bufferAfterMinutes})` : 'Inherit'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Participant Name Override
                </label>
                <input
                  type="text"
                  value={form.participantNameOverride}
                  onChange={(e) => setForm({ ...form, participantNameOverride: e.target.value })}
                  placeholder="Optional (e.g. nickname)"
                  maxLength={200}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Participant Email Override
                </label>
                <input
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
                  onChange={(e) =>
                    setForm({ ...form, defaultRespectWorkingHours: e.target.checked })
                  }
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
                Mark buffer overlaps as "If needed" (Datumprikker / Timeful)
              </label>
            </div>
          </div>

          {/* 4. Calendar Selection & Per-Calendar Regex Rules */}
          <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Calendar className="h-4 w-4 text-indigo-400" />
                Calendar Selection &amp; Event Filters
              </div>

              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, useCustomCalendarSelection: false })}
                  className={`rounded-lg px-3 py-1.5 font-medium transition ${
                    !form.useCustomCalendarSelection
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Use globally enabled calendars
                </button>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, useCustomCalendarSelection: true })}
                  className={`rounded-lg px-3 py-1.5 font-medium transition ${
                    form.useCustomCalendarSelection
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Select specific calendars
                </button>
              </div>
            </div>

            {calendarItems.length === 0 ? (
              <p className="text-xs text-slate-500">
                No Google Calendars or subscribed .ics feeds connected yet. Connect a calendar in the Calendars tab to configure per-calendar selection or regex rules.
              </p>
            ) : (
              <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
                {calendarItems.map((item) => {
                  const key = ruleMapKey(item.sourceKind, item.calendarKey);
                  const rule = form.rulesByKey[key] ?? {
                    sourceKind: item.sourceKind,
                    calendarKey: item.calendarKey,
                    isIncluded: form.useCustomCalendarSelection ? false : item.globallyEnabled,
                    inheritGlobalFilter: true,
                    includeEventRegex: null,
                    excludeEventRegex: null,
                    eventFilterFields: 'SummaryOnly',
                    ignoreAllDayEvents: false,
                  };

                  const activeInGroup = form.useCustomCalendarSelection
                    ? rule.isIncluded
                    : item.globallyEnabled;
                  const globalBadges = summarizeCalendarFilter(item.globalFilter);

                  return (
                    <div key={key} className="space-y-3 p-3.5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3">
                          {form.useCustomCalendarSelection ? (
                            <input
                              type="checkbox"
                              checked={rule.isIncluded}
                              onChange={(e) =>
                                updateCalendarRule(item, { isIncluded: e.target.checked })
                              }
                              className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                            />
                          ) : (
                            <span
                              className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                                item.globallyEnabled ? 'bg-emerald-400' : 'bg-slate-600'
                              }`}
                              title={item.globallyEnabled ? 'Enabled globally' : 'Disabled globally'}
                            />
                          )}

                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-100">
                              {item.label}
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-normal text-slate-400">
                                {item.sublabel}
                              </span>
                              {!item.globallyEnabled && (
                                <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-normal text-amber-300">
                                  globally off
                                </span>
                              )}
                            </div>

                            {activeInGroup && rule.inheritGlobalFilter && (
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                                <span>Filter:</span>
                                {globalBadges.length === 0 ? (
                                  <span className="text-slate-500">All busy events (global)</span>
                                ) : (
                                  globalBadges.map((b) => (
                                    <span
                                      key={b}
                                      className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-indigo-300"
                                    >
                                      {b}
                                    </span>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {activeInGroup && (
                          <div className="flex shrink-0 items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                updateCalendarRule(item, {
                                  inheritGlobalFilter: !rule.inheritGlobalFilter,
                                  ...(rule.inheritGlobalFilter
                                    ? {
                                        includeEventRegex: item.globalFilter.includeEventRegex,
                                        excludeEventRegex: item.globalFilter.excludeEventRegex,
                                        eventFilterFields: item.globalFilter.eventFilterFields,
                                        ignoreAllDayEvents: item.globalFilter.ignoreAllDayEvents,
                                      }
                                    : {}),
                                })
                              }
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                                !rule.inheritGlobalFilter
                                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                              }`}
                            >
                              <Filter className="h-3.5 w-3.5" />
                              {rule.inheritGlobalFilter ? 'Override filter' : 'Using custom filter'}
                            </button>
                          </div>
                        )}
                      </div>

                      {activeInGroup && !rule.inheritGlobalFilter && (
                        <div className="rounded-lg border border-indigo-500/20 bg-slate-900/80 p-3">
                          <CalendarFilterEditor
                            compact
                            value={{
                              includeEventRegex: rule.includeEventRegex,
                              excludeEventRegex: rule.excludeEventRegex,
                              eventFilterFields: rule.eventFilterFields,
                              ignoreAllDayEvents: rule.ignoreAllDayEvents,
                            }}
                            onChange={(next) => updateCalendarRule(item, next)}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {formError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeForm}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving…' : editingGroupId === 'new' ? 'Create Group' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {/* Existing Poll Groups List */}
      {groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-14 text-center">
          <Layers className="mx-auto h-8 w-8 text-slate-600" />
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
            const customFilterCount = group.calendarRules.filter(
              (r) => !r.inheritGlobalFilter && hasActiveCalendarFilter(r),
            ).length;
            const isPollsOpen = expandedPollsGroupId === group.id;

            return (
              <div
                key={group.id}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 transition hover:border-slate-700"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-white">{group.name}</h3>
                      <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30">
                        {group.pollCount} active poll{group.pollCount === 1 ? '' : 's'}
                      </span>
                    </div>

                    {group.description && (
                      <p className="text-sm text-slate-400">{group.description}</p>
                    )}

                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                        <Clock className="h-3.5 w-3.5 text-indigo-400" />
                        {group.useCustomWorkingHours ? 'Custom working hours' : 'Global working hours'}
                        {!group.defaultRespectWorkingHours && ' (default off)'}
                      </span>

                      {(group.bufferBeforeMinutes !== null || group.bufferAfterMinutes !== null) && (
                        <span className="rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                          Buffers: {group.bufferBeforeMinutes ?? 'global'}m /{' '}
                          {group.bufferAfterMinutes ?? 'global'}m
                        </span>
                      )}

                      {group.participantNameOverride && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                          <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                          {group.participantNameOverride}
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 text-slate-300">
                        <Calendar className="h-3.5 w-3.5 text-sky-400" />
                        {group.useCustomCalendarSelection
                          ? `${group.calendarRules.filter((r) => r.isIncluded).length} selected calendar(s)`
                          : 'Global calendars'}
                        {customFilterCount > 0 ? ` · ${customFilterCount} filter override(s)` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleManagePolls(group.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Link2 className="h-3.5 w-3.5 text-indigo-400" />
                      Manage Polls
                      {isPollsOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditForm(group)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteGroup(group)}
                      className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300"
                      title="Delete poll group"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Manage Polls Drawer */}
                {isPollsOpen && (
                  <div className="mt-4 space-y-5 border-t border-slate-800 pt-4">
                    {/* Assigned polls */}
                    <div>
                      <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">
                        Polls in {group.name} ({groupPolls.length})
                      </h4>
                      {groupPolls.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No active polls assigned to this group yet. Add a new poll or assign existing polls below.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
                          {groupPolls.map((poll) => (
                            <div
                              key={poll.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                                  {poll.provider}
                                </span>
                                <a
                                  href={poll.pollUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-white hover:text-indigo-300"
                                >
                                  {poll.title ?? poll.externalPollId}
                                  <ExternalLink className="h-3 w-3 opacity-60" />
                                </a>
                                <span className="text-slate-500">· {poll.syncStatus}</span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemovePollFromGroup(poll.id)}
                                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                              >
                                Remove from group
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Add a new poll directly into this group */}
                    <form
                      onSubmit={(e) => handleQuickAddPollToGroup(e, group.id)}
                      className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3.5"
                    >
                      <div className="text-xs font-semibold text-slate-300">
                        Add New Poll Straight to "{group.name}"
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <div className="relative flex-1">
                          <input
                            type="url"
                            required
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
                          <input
                            type="password"
                            value={quickProviderToken}
                            onChange={(e) => setQuickProviderToken(e.target.value)}
                            placeholder={
                              quickDetected === 'LettuceMeet'
                                ? 'Optional Bearer token'
                                : 'Optional session cookie'
                            }
                            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 sm:w-52"
                          />
                        )}
                        <button
                          type="submit"
                          disabled={quickPollBusy}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {quickPollBusy ? 'Adding…' : 'Add & Sync'}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        The new poll automatically inherits live working hours, calendar rules, buffers, and identity from this group.
                      </p>
                    </form>

                    {/* Assign existing polls into this group */}
                    {assignablePolls.length > 0 && (
                      <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3.5">
                        <div className="text-xs font-semibold text-slate-300">
                          Assign Existing Polls to "{group.name}"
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
                            onClick={() => handleAssignExistingPolls(group.id)}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
                          >
                            {assignBusy
                              ? 'Assigning…'
                              : `Assign ${selectedAssignIds.size} Selected`}
                          </button>
                        </div>
                      </div>
                    )}

                    {quickPollError && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                        {quickPollError}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
