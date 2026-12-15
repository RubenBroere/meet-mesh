import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createQueryClient } from '../api/queryClient';
import { formatAppVersionDisplay } from '../utils/appVersion';

function mockWorkspaceFetch() {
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
              isAdmin: true,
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
    vi.restoreAllMocks();
  });

  it('defaults to the Calendar tab, renders 4 tabs, and omits Phase 3 / Hangfire jargon', async () => {
    mockWorkspaceFetch();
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
    expect(screen.getByRole('tab', { name: 'Groups' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();

    expect(screen.queryByText(/phase 3/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/booking links/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/hangfire/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sync queue/i })).toBeInTheDocument();
    expect(screen.getByTestId('app-version')).toHaveTextContent(/MeetMesh /i);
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
});
