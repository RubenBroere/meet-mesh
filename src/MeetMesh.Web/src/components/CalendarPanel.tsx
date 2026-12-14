import type { CalendarConnectionSummary } from '../types';
import { GoogleCalendarsSection } from './calendar/GoogleCalendarsSection';
import { SubscribedCalendarsSection } from './calendar/SubscribedCalendarsSection';

interface Props {
  summary: CalendarConnectionSummary | null;
  oauthError: string | null;
  onDismissOAuthError: () => void;
  onChanged: () => Promise<void>;
}

export function CalendarPanel({ summary, oauthError, onDismissOAuthError, onChanged }: Props) {
  return (
    <div className="space-y-6">
      <GoogleCalendarsSection
        summary={summary}
        oauthError={oauthError}
        onDismissOAuthError={onDismissOAuthError}
        onChanged={onChanged}
      />
      <SubscribedCalendarsSection
        subscriptions={summary?.subscriptions ?? []}
        onChanged={onChanged}
      />
    </div>
  );
}
