import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createQueryClient } from '../api/queryClient';
import type { AccentTheme, PollGroupDto, SyncedPollDto } from '../types';
import { ACCENT_THEME_STORAGE_KEY } from '../utils/accentTheme';
import { formatAppVersionDisplay } from '../utils/appVersion';

interface MockWorkspaceData {
  polls?: SyncedPollDto[];
  pollGroups?: PollGroupDto[];
  isAdmin?: boolean;
  accentTheme?: AccentTheme;
  events?: Array<{
    id: string;
    title: string;
    start: string;
    end: string;
    isAllDay: boolean;
    source: 'Google' | 'Subscribed';
    calendarKey: string;
    calendarName: string;
    countsAsBusy: boolean;
    exclusionReason: 'None';
  }>;
  googleCalendars?: Array<{
    id: string;
    googleCalendarId: string;
    summary: string;
    isPrimary: boolean;
    isEnabled: boolean;
    hasActiveWebhook: boolean;
    webhookExpiresAt: string | null;
    includeEventRegex: string | null;
    excludeEventRegex: string | null;
    eventFilterFields: 'SummaryOnly';
    ignoreAllDayEvents: boolean;
  }>;
}

function mockWorkspaceFetch(data: MockWorkspaceData = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    if (url.includes('/api/auth/me')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              id: 'user-1',
              email: 'ruben@example.com',
              displayName: 'Ruben',
              isAdmin: data.isAdmin ?? true,
              accentTheme: data.accentTheme ?? 'SoftClay',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }

    if (url.includes('/api/calendars/schedule')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            start: '2026-12-13T00:00:00Z',
            end: '2026-12-22T00:00:00Z',
            timeZoneId: 'UTC',
            bufferBeforeMinutes: 15,
            bufferAfterMinutes: 15,
            effectiveWeeklyWindows: [],
            activePollGroupId: null,
            activePollGroupName: null,
            events: data.events ?? [],
            polls: [],
            warnings: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }

    if (url.includes('/api/calendars')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            isConnected: true,
            googleEmail: 'ruben@example.com',
            connectedAt: '2026-12-10T00:00:00Z',
            calendars: data.googleCalendars ?? [],
            subscriptions: [],
            isGoogleOAuthConfigured: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }

    if (url.includes('/api/settings')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            timeZoneId: 'UTC',
            bufferBeforeMinutes: 15,
            bufferAfterMinutes: 15,
            weeklyWindows: [],
            failureWebhookUrl: null,
            updatedAt: '2026-12-14T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    }

    if (url.includes('/api/poll-groups')) {
      return Promise.resolve(
        new Response(JSON.stringify(data.pollGroups ?? []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }

    if (url.includes('/api/polls/') && url.includes('/attempts')) {
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }

    if (url.includes('/api/polls')) {
      return Promise.resolve(
        new Response(JSON.stringify(data.polls ?? []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }

    return Promise.resolve(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
}

describe('App navigation and workspace shell', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1440,
    });
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('defaults to the Calendar tab, shows Users tab for admins only, renders live clock, and omits jargon', async () => {
    window.history.replaceState(null, '', '/app');
    mockWorkspaceFetch({ isAdmin: true });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );

    expect(screen.getByRole('tab', { name: 'Polls' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Groups' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Users' })).toBeInTheDocument();

    expect(screen.queryByText(/phase 3/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/booking links/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/hangfire/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sync queue/i })).toBeInTheDocument();
    expect(screen.getByTestId('live-clock')).toHaveTextContent(/\d{2}:\d{2}/);
    expect(screen.getByTestId('app-version')).toHaveTextContent(/MeetMesh /i);

    // Details inspector is visible on Calendar, auto-hides on Settings, and restores on Calendar
    expect(screen.getByLabelText('Details inspector')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.queryByLabelText('Details inspector')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }));
    expect(screen.getByLabelText('Details inspector')).toBeInTheDocument();
  });

  it('hides the Users tab and Sync Queue link for non-admin members', async () => {
    window.history.replaceState(null, '', '/app');
    mockWorkspaceFetch({ isAdmin: false });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );

    expect(screen.queryByRole('tab', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sync queue/i })).not.toBeInTheDocument();
  });

  it('formats release and dev version labels cleanly', () => {
    expect(formatAppVersionDisplay('1.2.3', 'd7d67d4abcdef')).toEqual({
      label: 'v1.2.3',
      commit: 'd7d67d4',
      title: 'MeetMesh v1.2.3 (d7d67d4)',
    });

    expect(formatAppVersionDisplay('0.0.0-dev', 'dev')).toEqual({
      label: 'dev',
      commit: null,
      title: 'MeetMesh dev',
    });
  });

  it('shows polls nested inside their collapsible group, inspects in Tier-1 Details inspector, and jumps to poll on calendar', async () => {
    const sampleGroup: PollGroupDto = {
      id: 'group-evening',
      name: 'Evening Social',
      description: null,
      useCustomWorkingHours: false,
      weeklyWindows: null,
      bufferBeforeMinutes: null,
      bufferAfterMinutes: null,
      defaultRespectWorkingHours: true,
      defaultMarkBufferOverlapAsMaybe: true,
      participantNameOverride: null,
      participantEmailOverride: null,
      useCustomCalendarSelection: false,
      calendarRules: [],
      sortOrder: 0,
      pollCount: 1,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
    };

    const futurePoll: SyncedPollDto = {
      id: 'poll-future',
      pollGroupId: 'group-evening',
      pollGroupName: 'Evening Social',
      provider: 'Timeful',
      pollUrl: 'https://timeful.app/e/future',
      externalPollId: 'future',
      title: 'February Retreat',
      participantName: 'Ruben',
      participantEmail: 'ruben@example.com',
      hasParticipantNameOverride: false,
      hasParticipantEmailOverride: false,
      hasProviderToken: false,
      respectWorkingHours: true,
      hasRespectWorkingHoursOverride: false,
      markBufferOverlapAsMaybe: true,
      hasMarkBufferOverlapAsMaybeOverride: false,
      bufferBeforeMinutes: 20,
      hasBufferBeforeOverride: true,
      bufferAfterMinutes: 10,
      hasBufferAfterOverride: true,
      isEnabled: true,
      sortOrder: 0,
      syncStatus: 'Synced',
      lastErrorCode: 'None',
      lastErrorMessage: null,
      consecutiveFailures: 0,
      earliestCandidateStartAt: '2027-02-17T18:00:00Z',
      latestCandidateEndAt: '2027-02-19T21:00:00Z',
      lastSyncedAt: '2026-12-14T08:00:00Z',
      createdAt: '2026-12-14T07:00:00Z',
      updatedAt: '2026-12-14T08:00:00Z',
      latestAttempt: null,
    };

    window.history.replaceState(null, '', '/app');
    const fetchMock = mockWorkspaceFetch({
      pollGroups: [sampleGroup],
      polls: [futurePoll],
    });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );

    fireEvent.click(screen.getByRole('tab', { name: /^polls$/i }));
    const groupNode = await screen.findByTestId('group-node-group-evening');
    expect(within(groupNode).getByText('Evening Social')).toBeInTheDocument();
    expect(within(groupNode).getByText('February Retreat')).toBeInTheDocument();

    // Collapsing Evening Social hides February Retreat; expanding reveals it again
    fireEvent.click(
      within(groupNode).getByRole('button', { name: /collapse group evening social/i }),
    );
    expect(within(groupNode).queryByText('February Retreat')).not.toBeInTheDocument();
    fireEvent.click(
      within(groupNode).getByRole('button', { name: /expand group evening social/i }),
    );
    expect(within(groupNode).getByText('February Retreat')).toBeInTheDocument();

    // Clicking the poll row populates the Tier-1 Details inspector
    fireEvent.click(within(groupNode).getByText('February Retreat'));
    const inspector = screen.getByTestId('details-inspector-poll');
    expect(within(inspector).getByText('February Retreat')).toBeInTheDocument();
    expect(within(inspector).getByText('Event buffers')).toBeInTheDocument();
    expect(within(inspector).getByText('20m / 10m')).toBeInTheDocument();
    expect(within(inspector).getByText('Override')).toBeInTheDocument();

    // Jump to poll on calendar from inside the Details inspector
    fireEvent.click(
      within(inspector).getByRole('button', { name: 'View February Retreat on calendar' }),
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(screen.getByText('Feb 15 – 21, 2027')).toBeInTheDocument();
    expect(screen.getByLabelText('Active filters')).toHaveTextContent('Evening Social');

    const scheduleUrls = fetchMock.mock.calls
      .map(([input]) =>
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      )
      .filter((u) => u.includes('/api/calendars/schedule'));
    expect(
      scheduleUrls.some(
        (u) =>
          u.includes('start=2027-02-14T00%3A00%3A00Z') && u.includes('pollGroupId=group-evening'),
      ),
    ).toBe(true);
  });

  it('toggles sidebar CALENDARS client-side without backend mutations and routes OAuth callback to Settings -> Calendars', async () => {
    window.history.replaceState(null, '', '/app?calendar=connected');
    const today = new Date().toISOString().slice(0, 10);
    const fetchMock = mockWorkspaceFetch({
      googleCalendars: [
        {
          id: 'gcal-1',
          googleCalendarId: 'primary',
          summary: 'Work Primary',
          isPrimary: true,
          isEnabled: true,
          hasActiveWebhook: true,
          webhookExpiresAt: null,
          includeEventRegex: null,
          excludeEventRegex: null,
          eventFilterFields: 'SummaryOnly',
          ignoreAllDayEvents: false,
        },
      ],
      events: [
        {
          id: 'ev-work',
          title: 'Sprint Review',
          start: `${today}T10:00:00Z`,
          end: `${today}T11:00:00Z`,
          isAllDay: false,
          source: 'Google',
          calendarKey: 'primary',
          calendarName: 'Work Primary',
          countsAsBusy: true,
          exclusionReason: 'None',
        },
      ],
    });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    // OAuth callback routes straight to Settings -> Calendars
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(await screen.findByRole('tab', { name: 'Calendars' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch to Calendar and test view-only sidebar calendar filter
    fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }));
    await waitFor(() => expect(screen.getByText('Sprint Review')).toBeInTheDocument());

    const callsBeforeToggle = fetchMock.mock.calls.length;
    const calCheckbox = screen.getByLabelText('Show Work Primary on calendar');
    fireEvent.click(calCheckbox);

    expect(screen.queryByText('Sprint Review')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Active filters')).toHaveTextContent('1 calendar hidden');
    // Zero backend mutations triggered
    expect(fetchMock.mock.calls.length).toBe(callsBeforeToggle);

    // Clicking the dismiss chip restores the calendar event
    fireEvent.click(screen.getByRole('button', { name: 'Show all calendars' }));
    expect(screen.getByText('Sprint Review')).toBeInTheDocument();
  });

  it('opens top-right AccountMenu, jumps directly to Settings -> Account, keeps Account in Settings, and signs out', async () => {
    window.history.replaceState(null, '', '/app');
    const fetchMock = mockWorkspaceFetch({ isAdmin: true });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );

    // No standalone Sign out button exposed in header before opening AccountMenu
    expect(screen.queryByRole('button', { name: /^sign out$/i })).not.toBeInTheDocument();

    // Open top-right AccountMenu
    const accountTrigger = screen.getByRole('button', { name: /ruben/i });
    expect(accountTrigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(accountTrigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(accountTrigger);

    const menu = screen.getByRole('menu', { name: 'Account menu' });
    expect(within(menu).getByText('Ruben')).toBeInTheDocument();
    expect(within(menu).getByText('ruben@example.com')).toBeInTheDocument();
    expect(within(menu).getByText('Admin')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Account settings' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();

    // Account settings closes popover and jumps directly to Settings -> Account
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Account settings' }));
    expect(screen.queryByRole('menu', { name: 'Account menu' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('tab', { name: 'Account' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Availability' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Calendars' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Alerts' })).toBeInTheDocument();
    expect(screen.getByText('Profile')).toBeInTheDocument();
    expect(screen.getByText('Change password')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delete account' })).toBeInTheDocument();

    // Sign out from AccountMenu logs out and returns to /login
    fireEvent.click(screen.getByRole('button', { name: /ruben/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/logout'),
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  it('omits the Admin chip in AccountMenu for non-admin users', async () => {
    window.history.replaceState(null, '', '/app');
    mockWorkspaceFetch({ isAdmin: false });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /ruben/i }));
    const menu = screen.getByRole('menu', { name: 'Account menu' });
    expect(within(menu).getByText('ruben@example.com')).toBeInTheDocument();
    expect(within(menu).queryByText('Admin')).not.toBeInTheDocument();
  });

  it('applies the user accent theme in /app and resets to SoftClay on sign out', async () => {
    delete document.documentElement.dataset.accent;
    window.localStorage.clear();
    window.history.replaceState(null, '', '/app');
    mockWorkspaceFetch({ accentTheme: 'SlateCyan' });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(document.documentElement.dataset.accent).toBe('SlateCyan');
    });
    expect(window.localStorage.getItem(ACCENT_THEME_STORAGE_KEY)).toBe('SlateCyan');

    fireEvent.click(screen.getByRole('button', { name: /ruben/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

    await waitFor(() => {
      expect(document.documentElement.dataset.accent).toBeUndefined();
    });
    expect(window.localStorage.getItem(ACCENT_THEME_STORAGE_KEY)).toBeNull();
  });
});
