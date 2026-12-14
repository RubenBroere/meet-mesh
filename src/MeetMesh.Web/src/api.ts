import type {
  AntiforgeryTokenDto,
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

const DEFAULT_TIMEOUT_MS = 20_000;

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function buildHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const isJson =
    contentType.includes('application/json') ||
    contentType.includes('application/problem+json') ||
    contentType.includes('+json');

  const rawText = await response.text();
  if (!rawText) {
    return null;
  }

  if (isJson) {
    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      return rawText;
    }
  }

  return rawText;
}

function extractErrorMessage(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error.trim().length > 0) {
      return record.error;
    }
    if (typeof record.detail === 'string' && record.detail.trim().length > 0) {
      return record.detail;
    }
    if (typeof record.title === 'string' && record.title.trim().length > 0) {
      return record.title;
    }
  }

  if (typeof body === 'string' && body.trim().length > 0) {
    return body;
  }

  return `Request failed with HTTP ${status}`;
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const { headers: _ignoredHeaders, signal: externalSignal, ...rest } = init ?? {};
  void _ignoredHeaders;

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      ...rest,
      credentials: 'include',
      headers: buildHeaders(init),
      signal: controller.signal,
    });

    if (response.status === 401) {
      unauthorizedHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const body = await parseResponseBody(response);

    if (!response.ok) {
      throw new ApiError(extractErrorMessage(body, response.status), response.status);
    }

    return body as T;
  } finally {
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export const api = {
  getMe: (signal?: AbortSignal) => request<AuthState>('/api/auth/me', { signal }),
  getAntiforgeryToken: (signal?: AbortSignal) =>
    request<AntiforgeryTokenDto>('/api/auth/antiforgery', { signal }),
  logout: () => request<{ signedOut?: boolean }>('/api/auth/logout', { method: 'POST' }),

  getCalendars: (signal?: AbortSignal) =>
    request<CalendarConnectionSummary>('/api/calendars', { signal }),
  refreshCalendars: () =>
    request<MonitoredCalendarDto[]>('/api/calendars/refresh', { method: 'POST' }),
  updateCalendarSelection: (enabledCalendarIds: string[]) =>
    request<MonitoredCalendarDto[]>('/api/calendars/selection', {
      method: 'PUT',
      body: JSON.stringify({ enabledCalendarIds }),
    }),
  updateGoogleCalendarFilter: (id: string, payload: CalendarFilterConfig) =>
    request<MonitoredCalendarDto>(`/api/calendars/google/${encodeURIComponent(id)}/filter`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  renewWatches: () =>
    request<{ renewed: number }>('/api/calendars/watch/renew', { method: 'POST' }),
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
      includeEventRegex?: string | null;
      excludeEventRegex?: string | null;
      eventFilterFields?: CalendarEventFilterFields;
      ignoreAllDayEvents?: boolean;
    },
  ) =>
    request<SubscribedCalendarDto>(`/api/calendars/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  syncSubscription: (id: string) =>
    request<SubscribedCalendarDto>(`/api/calendars/subscriptions/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
    }),
  deleteSubscription: (id: string) =>
    request<void>(`/api/calendars/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getPollGroups: (signal?: AbortSignal) =>
    request<PollGroupDto[]>('/api/poll-groups', { signal }),
  createPollGroup: (payload: UpsertPollGroupRequest) =>
    request<PollGroupDto>('/api/poll-groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePollGroup: (id: string, payload: UpsertPollGroupRequest) =>
    request<{ group: PollGroupDto; resyncedPolls: number }>(
      `/api/poll-groups/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),
  deletePollGroup: (id: string) =>
    request<void>(`/api/poll-groups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  assignPollsToGroup: (id: string, pollIds: string[], keepPollOverrides: boolean) =>
    request<{ assigned: number; resyncedPolls: number }>(
      `/api/poll-groups/${encodeURIComponent(id)}/polls`,
      {
        method: 'POST',
        body: JSON.stringify({ pollIds, keepPollOverrides }),
      },
    ),

  getPolls: (includeArchived = false, signal?: AbortSignal) =>
    request<SyncedPollDto[]>(`/api/polls?includeArchived=${includeArchived}`, { signal }),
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
      participantName?: string;
      participantEmail?: string;
      respectWorkingHours?: boolean;
      markBufferOverlapAsMaybe?: boolean;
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
    request<SyncedPollDto>(`/api/polls/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  retrySyncPoll: (id: string) =>
    request<{ pollId: string; jobId: string; status: string }>(
      `/api/polls/${encodeURIComponent(id)}/sync`,
      { method: 'POST' },
    ),
  getPollAttempts: (id: string, signal?: AbortSignal) =>
    request<PollAttemptSummaryDto[]>(`/api/polls/${encodeURIComponent(id)}/attempts`, { signal }),
  deletePoll: (id: string) =>
    request<void>(`/api/polls/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSettings: (signal?: AbortSignal) => request<UserSettingsDto>('/api/settings', { signal }),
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
