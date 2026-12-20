import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createQueryClient } from '../api/queryClient';
import { FailureAlertsBanner } from '../components/FailureAlertsBanner';
import { LandingPage } from '../components/LandingPage';
import { LoginView } from '../components/LoginView';
import { GoogleCalendarsSection } from '../components/calendar/GoogleCalendarsSection';
import type { CalendarConnectionSummary, SyncedPollDto } from '../types';

describe('Google OAuth production UI & public privacy links', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('renders public LandingPage with Google Calendar read-only info, /privacy, /terms, /login, and no login form', () => {
    const onSignIn = vi.fn();
    render(<LandingPage onSignIn={onSignIn} />);

    expect(
      screen.getByRole('heading', { level: 1, name: /^meetmesh$/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/www\.googleapis\.com\/auth\/calendar\.readonly/i)).toBeInTheDocument();
    expect(screen.getByText(/Google API Services User Data Policy/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    const privacyLinks = screen.getAllByRole('link', { name: /privacy policy/i });
    expect(privacyLinks.some((el) => el.getAttribute('href') === '/privacy')).toBe(true);

    const termsLinks = screen.getAllByRole('link', { name: /terms of service/i });
    expect(termsLinks.some((el) => el.getAttribute('href') === '/terms')).toBe(true);

    const signInLinks = screen.getAllByRole('link', { name: /sign in/i });
    expect(signInLinks.some((el) => el.getAttribute('href') === '/login')).toBe(true);

    expect(signInLinks[0]).toBeDefined();
    fireEvent.click(signInLinks[0]!);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('shows Open Workspace CTA linking to /app on LandingPage when authenticated', () => {
    const onOpenWorkspace = vi.fn();
    render(<LandingPage isAuthenticated onSignIn={vi.fn()} onOpenWorkspace={onOpenWorkspace} />);

    const workspaceLinks = screen.getAllByRole('link', { name: /open workspace/i });
    expect(workspaceLinks.length).toBeGreaterThan(0);
    expect(workspaceLinks.every((el) => el.getAttribute('href') === '/app')).toBe(true);

    fireEvent.click(workspaceLinks[0]!);
    expect(onOpenWorkspace).toHaveBeenCalledTimes(1);
  });

  it('renders public app description and /privacy + /terms links on LoginView', () => {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <LoginView
          sessionExpiredNotice={false}
          passwordResetSuccessNotice={false}
          onAuthenticated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Google Calendar/i)).toBeInTheDocument();
    const privacyLink = screen.getByRole('link', { name: /privacy policy/i });
    expect(privacyLink).toHaveAttribute('href', '/privacy');
    const termsLink = screen.getByRole('link', { name: /terms of service/i });
    expect(termsLink).toHaveAttribute('href', '/terms');
  });

  it('redirects authenticated users visiting /login to the `/app` workspace', async () => {
    window.history.replaceState(null, '', '/login');

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
                isAdmin: false,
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
              isConnected: false,
              googleEmail: null,
              connectedAt: null,
              calendars: [],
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
              updatedAt: '2026-12-19T00:00:00Z',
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

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(window.location.pathname).toBe('/app'));
    expect(screen.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true');
  });

  it('never flickers LandingPage while /app is checking auth on reload', async () => {
    window.history.replaceState(null, '', '/app');

    let resolveMe!: (resp: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/me')) {
        return new Promise<Response>((resolve) => {
          resolveMe = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/loading meetmesh/i);
    expect(
      screen.queryByRole('heading', { level: 1, name: /^meetmesh$/i }),
    ).not.toBeInTheDocument();

    resolveMe(
      new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('keeps `/` on LandingPage with an Open Workspace link when authenticated', async () => {
    window.history.replaceState(null, '', '/');

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
                isAdmin: false,
              },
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

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    const workspaceLinks = await screen.findAllByRole('link', { name: /open workspace/i });
    expect(workspaceLinks.some((el) => el.getAttribute('href') === '/app')).toBe(true);
    expect(window.location.pathname).toBe('/');
  });

  it('disables Connect Google and shows guidance when Google OAuth is not configured on the server', () => {
    const client = createQueryClient();
    const summary: CalendarConnectionSummary = {
      isConnected: false,
      googleEmail: null,
      connectedAt: null,
      calendars: [],
      subscriptions: [],
      isGoogleOAuthConfigured: false,
    };

    render(
      <QueryClientProvider client={client}>
        <GoogleCalendarsSection
          summary={summary}
          oauthError={null}
          onDismissOAuthError={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('button', { name: /connect google/i })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/Google OAuth is not configured/i);
  });

  it('renders an in-place Reconnect button when Google Calendar is already connected', () => {
    const client = createQueryClient();
    const summary: CalendarConnectionSummary = {
      isConnected: true,
      googleEmail: 'ruben@example.com',
      connectedAt: '2026-12-10T00:00:00Z',
      calendars: [],
      subscriptions: [],
      isGoogleOAuthConfigured: true,
    };

    render(
      <QueryClientProvider client={client}>
        <GoogleCalendarsSection
          summary={summary}
          oauthError={null}
          onDismissOAuthError={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('button', { name: /^reconnect$/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /refresh/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /disconnect/i })).toBeEnabled();
  });

  it('offers a direct Reconnect Calendar action in FailureAlertsBanner for CalendarAuthFailed polls', () => {
    const onOpenSources = vi.fn();
    const poll: SyncedPollDto = {
      id: 'poll-1',
      pollGroupId: null,
      pollGroupName: null,
      provider: 'LettuceMeet',
      pollUrl: 'https://lettucemeet.com/l/demo',
      externalPollId: 'demo',
      title: 'Team Sync',
      participantName: 'Ruben',
      participantEmail: null,
      hasParticipantNameOverride: false,
      hasParticipantEmailOverride: false,
      hasProviderToken: false,
      respectWorkingHours: true,
      hasRespectWorkingHoursOverride: false,
      markBufferOverlapAsMaybe: false,
      hasMarkBufferOverlapAsMaybeOverride: false,
      bufferBeforeMinutes: 15,
      hasBufferBeforeOverride: false,
      bufferAfterMinutes: 15,
      hasBufferAfterOverride: false,
      isEnabled: true,
      sortOrder: 0,
      syncStatus: 'ActionRequired',
      lastErrorCode: 'CalendarAuthFailed',
      lastErrorMessage: 'Google Calendar authorization expired or was revoked. Please reconnect Google Calendar in MeetMesh.',
      consecutiveFailures: 1,
      earliestCandidateStartAt: null,
      latestCandidateEndAt: null,
      lastSyncedAt: null,
      createdAt: '2026-12-19T10:00:00Z',
      updatedAt: '2026-12-19T12:00:00Z',
      latestAttempt: null,
    };

    render(
      <FailureAlertsBanner
        polls={[poll]}
        retryingIds={new Set()}
        onRetry={vi.fn()}
        onOpenSources={onOpenSources}
      />,
    );

    const reconnectBtn = screen.getByRole('button', { name: /reconnect calendar/i });
    fireEvent.click(reconnectBtn);
    expect(onOpenSources).toHaveBeenCalledTimes(1);
  });
});
