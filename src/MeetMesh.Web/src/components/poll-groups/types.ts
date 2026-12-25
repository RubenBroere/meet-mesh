import type {
  CalendarConnectionSummary,
  CalendarFilterConfig,
  CalendarSourceKind,
  DailyWorkingWindow,
  PollGroupCalendarRule,
  PollGroupDto,
  UserSettingsDto,
} from '../../types';
import { createPresetWindows } from '../WorkingWindowsEditor';

export interface UnifiedCalendarItem {
  sourceKind: CalendarSourceKind;
  calendarKey: string;
  label: string;
  sublabel: string;
  globallyEnabled: boolean;
  globalFilter: CalendarFilterConfig;
}

export interface GroupFormState {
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

export function ruleMapKey(sourceKind: CalendarSourceKind, calendarKey: string): string {
  return `${sourceKind}:${calendarKey.toLowerCase()}`;
}

export function buildCalendarItems(
  summary: CalendarConnectionSummary | null,
): UnifiedCalendarItem[] {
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

export function createEmptyForm(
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

export function createFormFromGroup(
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

/**
 * Builds the calendarRules payload while preserving any stored rules for calendars
 * that are currently disconnected or not present in `calendarItems`, preventing data loss.
 */
export function buildCalendarRulesForSubmit(
  form: GroupFormState,
  calendarItems: UnifiedCalendarItem[],
): PollGroupCalendarRule[] {
  const rules: PollGroupCalendarRule[] = [];
  const handledKeys = new Set<string>();

  for (const item of calendarItems) {
    const key = ruleMapKey(item.sourceKind, item.calendarKey);
    handledKeys.add(key);
    const rule = form.rulesByKey[key];
    if (!rule) continue;

    if (form.useCustomCalendarSelection) {
      if (rule.isIncluded) {
        rules.push(rule);
      }
    } else if (!rule.inheritGlobalFilter) {
      rules.push({ ...rule, isIncluded: true });
    }
  }

  // Preserve unmatched stored rules (e.g. Google calendars while temporarily disconnected)
  for (const [key, rule] of Object.entries(form.rulesByKey)) {
    if (handledKeys.has(key)) continue;
    if (form.useCustomCalendarSelection ? rule.isIncluded : !rule.inheritGlobalFilter) {
      rules.push(rule);
    }
  }

  return rules;
}
