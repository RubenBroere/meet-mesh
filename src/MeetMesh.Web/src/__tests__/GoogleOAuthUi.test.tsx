import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { FailureAlertsBanner } from '../components/FailureAlertsBanner';
import { LoginView } from '../components/LoginView';
import { GoogleCalendarsSection } from '../components/calendar/GoogleCalendarsSection';
import type { CalendarConnectionSummary, SyncedPollDto } from '../types';

describe('Google OAuth production UI & public privacy links', () => {
  it('renders public app description and /privacy link on LoginView', () => {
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
