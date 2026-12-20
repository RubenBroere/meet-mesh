import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createQueryClient } from '../api/queryClient';
import type { PollGroupDto, SyncedPollDto } from '../types';
import { formatAppVersionDisplay } from '../utils/appVersion';

interface MockWorkspaceData {
  polls?: SyncedPollDto[];
  pollGroups?: PollGroupDto[];
  isAdmin?: boolean;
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
            events: [],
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
            calendars: [],
            subscriptions: [],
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

describe('App navigation and de-jargoned UI', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('defaults to the Calendar tab, shows Users tab for admins only, and omits Phase 3 / Hangfire jargon', async () => {
    window.history.replaceState(null, '', '/app');
    mockWorkspaceFetch({ isAdmin: true });
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true'),
    );

    expect(screen.getByRole('tab', { name: 'Polls' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Groups' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Users' })).toBeInTheDocument();

    expect(screen.queryByText(/phase 3/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/booking links/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/hangfire/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sync queue/i })).toBeInTheDocument();
    expect(screen.getByTestId('app-version')).toHaveTextContent(/MeetMesh /i);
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
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true'),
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

  it('shows polls nested inside their collapsible group on the unified Polls tab and jumps to poll start date on calendar', async () => {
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
      bufferBeforeMinutes: 15,
      hasBufferBeforeOverride: false,
      bufferAfterMinutes: 15,
      hasBufferAfterOverride: false,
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
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true'),
    );

    // Unified Polls tab renders Evening Social group node with February Retreat nested inside
    fireEvent.click(screen.getByRole('tab', { name: /^polls$/i }));
    const groupNode = await screen.findByTestId('group-node-group-evening');
    expect(within(groupNode).getByText('Evening Social')).toBeInTheDocument();
    expect(within(groupNode).getByText('February Retreat')).toBeInTheDocument();

    // Collapsing Evening Social hides February Retreat; expanding reveals it again
    fireEvent.click(within(groupNode).getByRole('button', { name: /collapse group evening social/i }));
    expect(within(groupNode).queryByText('February Retreat')).not.toBeInTheDocument();
    fireEvent.click(within(groupNode).getByRole('button', { name: /expand group evening social/i }));
    expect(within(groupNode).getByText('February Retreat')).toBeInTheDocument();

    // Jump to poll on calendar from inside the group tree node
    fireEvent.click(
      within(groupNode).getByRole('button', { name: 'View February Retreat on calendar' }),
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true'),
    );
    // Calendar jumps to the week of 2027-02-17 (Feb 15 – 21, 2027) and activates the Evening Social group lens
    expect(screen.getByText('Feb 15 – 21, 2027')).toBeInTheDocument();
    expect(screen.getByLabelText('Active filters')).toHaveTextContent('Evening Social');

    const scheduleUrls = fetchMock.mock.calls
      .map(([input]) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url))
      .filter((u) => u.includes('/api/calendars/schedule'));
    expect(
      scheduleUrls.some(
        (u) => u.includes('start=2027-02-14T00%3A00%3A00Z') && u.includes('pollGroupId=group-evening'),
      ),
    ).toBe(true);
  });
});
