export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

export interface AuthState {
  authenticated: boolean;
  user?: AuthUser;
}

export interface AntiforgeryTokenDto {
  token: string;
  formFieldName: string;
}

export type CalendarEventFilterFields = 'SummaryOnly' | 'SummaryDescriptionLocation';
export type CalendarSourceKind = 'Google' | 'Subscribed';

export interface CalendarFilterConfig {
  includeEventRegex: string | null;
  excludeEventRegex: string | null;
  eventFilterFields: CalendarEventFilterFields;
  ignoreAllDayEvents: boolean;
}

export interface MonitoredCalendarDto extends CalendarFilterConfig {
  id: string;
  googleCalendarId: string;
  summary: string;
  isPrimary: boolean;
  isEnabled: boolean;
  hasActiveWebhook: boolean;
  webhookExpiresAt: string | null;
}

export interface SubscribedCalendarDto extends CalendarFilterConfig {
  id: string;
  name: string;
  feedUrl: string;
  isEnabled: boolean;
  lastSyncedAt: string | null;
  lastEventCount: number;
  lastError: string | null;
  createdAt: string;
}

export interface CalendarConnectionSummary {
  isConnected: boolean;
  googleEmail: string | null;
  connectedAt: string | null;
  calendars: MonitoredCalendarDto[];
  subscriptions: SubscribedCalendarDto[];
}

export type PollProvider = 'LettuceMeet' | 'Datumprikker' | 'Timeful';
export type PollSyncStatus = 'Pending' | 'Syncing' | 'Synced' | 'Failed' | 'ActionRequired' | 'Archived';

export interface PollAttemptSummaryDto {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: PollSyncStatus;
  slotsEvaluated: number;
  slotsMarkedAvailable: number;
  slotsMarkedMaybe: number;
  errorCode: string;
  errorMessage: string | null;
}

export interface SyncedPollDto {
  id: string;
  pollGroupId: string | null;
  pollGroupName: string | null;
  provider: PollProvider;
  pollUrl: string;
  externalPollId: string;
  title: string | null;
  participantName: string;
  participantEmail: string | null;
  hasParticipantNameOverride: boolean;
  hasParticipantEmailOverride: boolean;
  hasProviderToken: boolean;
  respectWorkingHours: boolean;
  hasRespectWorkingHoursOverride: boolean;
  markBufferOverlapAsMaybe: boolean;
  hasMarkBufferOverlapAsMaybeOverride: boolean;
  isEnabled: boolean;
  syncStatus: PollSyncStatus;
  lastErrorCode: string;
  lastErrorMessage: string | null;
  consecutiveFailures: number;
  latestCandidateEndAt: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  latestAttempt: PollAttemptSummaryDto | null;
}

export type DayOfWeekName =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export interface DailyWorkingWindow {
  dayOfWeek: DayOfWeekName;
  enabled: boolean;
  startTime: string;
  endTime: string;
}

export interface PollGroupCalendarRule extends CalendarFilterConfig {
  sourceKind: CalendarSourceKind;
  calendarKey: string;
  isIncluded: boolean;
  inheritGlobalFilter: boolean;
}

export interface PollGroupDto {
  id: string;
  name: string;
  description: string | null;
  useCustomWorkingHours: boolean;
  weeklyWindows: DailyWorkingWindow[] | null;
  bufferBeforeMinutes: number | null;
  bufferAfterMinutes: number | null;
  defaultRespectWorkingHours: boolean;
  defaultMarkBufferOverlapAsMaybe: boolean;
  participantNameOverride: string | null;
  participantEmailOverride: string | null;
  useCustomCalendarSelection: boolean;
  calendarRules: PollGroupCalendarRule[];
  pollCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPollGroupRequest {
  name: string;
  description: string | null;
  useCustomWorkingHours: boolean;
  weeklyWindows: DailyWorkingWindow[] | null;
  bufferBeforeMinutes: number | null;
  bufferAfterMinutes: number | null;
  defaultRespectWorkingHours: boolean;
  defaultMarkBufferOverlapAsMaybe: boolean;
  participantNameOverride: string | null;
  participantEmailOverride: string | null;
  useCustomCalendarSelection: boolean;
  calendarRules: PollGroupCalendarRule[];
}

export interface UserSettingsDto {
  timeZoneId: string;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  weeklyWindows: DailyWorkingWindow[];
  failureWebhookUrl: string | null;
  updatedAt: string;
}
