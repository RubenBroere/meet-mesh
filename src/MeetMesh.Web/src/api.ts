import type {
  AuthState,
  CalendarConnectionSummary,
  CalendarEventFilterFields,
  CalendarFilterConfig,
  MonitoredCalendarDto,
  PollAttemptSummaryDto,
  PollGroupDto,
  SubscribedCalendarDto,
  SyncedPollDto,
  UpsertPollGroupRequest,
  UserSettingsDto,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  const body = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body
        ? String((body as { error: unknown }).error)
        : typeof body === 'string' && body.length > 0
          ? body
          : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }

  return body as T;
}

export const api = {
  getMe: () => request<AuthState>('/api/auth/me'),
  logout: () => request<{ signedOut?: boolean }>('/api/auth/logout', { method: 'POST' }),

  getCalendars: () => request<CalendarConnectionSummary>('/api/calendars'),
  refreshCalendars: () => request<MonitoredCalendarDto[]>('/api/calendars/refresh', { method: 'POST' }),
  updateCalendarSelection: (enabledCalendarIds: string[]) =>
    request<MonitoredCalendarDto[]>('/api/calendars/selection', {
      method: 'PUT',
      body: JSON.stringify({ enabledCalendarIds }),
    }),
  updateGoogleCalendarFilter: (id: string, payload: CalendarFilterConfig) =>
    request<MonitoredCalendarDto>(`/api/calendars/google/${id}/filter`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  renewWatches: () => request<{ renewed: number }>('/api/calendars/watch/renew', { method: 'POST' }),
  disconnectCalendar: () => request<void>('/api/calendars/disconnect', { method: 'DELETE' }),

  createSubscription: (payload: { name: string; feedUrl: string }) =>
    request<SubscribedCalendarDto>('/api/calendars/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSubscription: (
    id: string,
    payload: {
      name?: string;
      isEnabled?: boolean;
      includeEventRegex?: string;
      excludeEventRegex?: string;
      eventFilterFields?: CalendarEventFilterFields;
      ignoreAllDayEvents?: boolean;
    },
  ) =>
    request<SubscribedCalendarDto>(`/api/calendars/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  syncSubscription: (id: string) =>
    request<SubscribedCalendarDto>(`/api/calendars/subscriptions/${id}/sync`, {
      method: 'POST',
    }),
  deleteSubscription: (id: string) =>
    request<void>(`/api/calendars/subscriptions/${id}`, { method: 'DELETE' }),

  getPollGroups: () => request<PollGroupDto[]>('/api/poll-groups'),
  createPollGroup: (payload: UpsertPollGroupRequest) =>
    request<PollGroupDto>('/api/poll-groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePollGroup: (id: string, payload: UpsertPollGroupRequest) =>
    request<{ group: PollGroupDto; resyncedPolls: number }>(`/api/poll-groups/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deletePollGroup: (id: string) =>
    request<void>(`/api/poll-groups/${id}`, { method: 'DELETE' }),
  assignPollsToGroup: (groupId: string, pollIds: string[], keepPollOverrides = false) =>
    request<{ assigned: number; resyncedPolls: number }>(`/api/poll-groups/${groupId}/polls`, {
      method: 'POST',
      body: JSON.stringify({ pollIds, keepPollOverrides }),
    }),

  getPolls: (includeArchived = true) =>
    request<SyncedPollDto[]>(`/api/polls?includeArchived=${includeArchived}`),
  createPoll: (payload: {
    pollUrl: string;
    participantName?: string | null;
    participantEmail?: string | null;
    respectWorkingHours?: boolean | null;
    markBufferOverlapAsMaybe?: boolean | null;
    providerToken?: string;
    pollGroupId?: string | null;
  }) =>
    request<SyncedPollDto>('/api/polls', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePoll: (
    id: string,
    payload: {
      participantName?: string | null;
      participantEmail?: string | null;
      respectWorkingHours?: boolean | null;
      markBufferOverlapAsMaybe?: boolean | null;
      isEnabled?: boolean;
      providerToken?: string;
      pollGroupId?: string | null;
      clearPollGroup?: boolean;
      keepPollOverrides?: boolean;
      clearParticipantNameOverride?: boolean;
      clearParticipantEmailOverride?: boolean;
      clearRespectWorkingHoursOverride?: boolean;
      clearMarkBufferOverlapAsMaybeOverride?: boolean;
    },
  ) =>
    request<SyncedPollDto>(`/api/polls/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  retrySyncPoll: (id: string) =>
    request<{ pollId: string; jobId: string; status: string }>(`/api/polls/${id}/sync`, {
      method: 'POST',
    }),
  getPollAttempts: (id: string) => request<PollAttemptSummaryDto[]>(`/api/polls/${id}/attempts`),
  deletePoll: (id: string) => request<void>(`/api/polls/${id}`, { method: 'DELETE' }),

  getSettings: () => request<UserSettingsDto>('/api/settings'),
  updateSettings: (payload: Omit<UserSettingsDto, 'updatedAt'>) =>
    request<UserSettingsDto & { resyncedPolls: number }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testWebhook: (webhookUrl?: string) =>
    request<{ success: boolean; message: string }>('/api/settings/webhook/test', {
      method: 'POST',
      body: JSON.stringify({ webhookUrl }),
    }),
};
