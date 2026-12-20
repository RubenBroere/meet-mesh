import { getAppVersionDisplay } from '../utils/appVersion';
import { BrandMark } from './ui/BrandMark';

interface Props {
  isAuthenticated?: boolean;
  onSignIn: () => void;
  onOpenWorkspace?: () => void;
}

function handleSpaClick(e: React.MouseEvent<HTMLAnchorElement>, navigate?: () => void) {
  if (!navigate || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
    return;
  }
  e.preventDefault();
  navigate();
}

export function LandingPage({ isAuthenticated = false, onSignIn, onOpenWorkspace }: Props) {
  const appVersion = getAppVersionDisplay();
  const primaryHref = isAuthenticated ? '/app' : '/login';
  const primaryLabel = isAuthenticated ? 'Open workspace' : 'Sign in';
  const primaryAction = isAuthenticated ? onOpenWorkspace : onSignIn;

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[var(--radius-control)] focus:bg-accent focus:px-3 focus:py-2 focus:text-[12px] focus:font-bold focus:text-ink-on-accent"
      >
        Skip to main content
      </a>

      <nav
        aria-label="Primary navigation"
        className="sticky top-0 z-10 h-12 border-b border-hairline bg-surface"
      >
        <div className="mx-auto flex h-full max-w-[760px] items-center justify-between gap-3 px-6">
          <a href="/" className="no-underline">
            <BrandMark />
          </a>

          <div className="flex flex-wrap items-center gap-4 text-[13px]">
            <a href="/" aria-current="page" className="font-medium text-ink-primary no-underline">
              Home
            </a>
            <a
              href="/privacy"
              className="text-ink-secondary no-underline hover:text-ink-primary"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="text-ink-secondary no-underline hover:text-ink-primary"
            >
              Terms of Service
            </a>
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="btn btn-primary btn-sm no-underline"
            >
              {primaryLabel}
            </a>
          </div>
        </div>
      </nav>

      <main id="main-content" className="mx-auto max-w-[760px] px-6 pt-9 pb-14">
        <header className="mb-8 border-b border-hairline pb-6">
          <h1 className="m-0 text-[22px] leading-[28px] font-bold text-ink-primary">MeetMesh</h1>
          <p className="mt-2 mb-0 text-[14px] leading-[23px] text-ink-secondary">
            Invite-only, open-source calendar availability sync for scheduling polls.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-[13px]">
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="btn btn-primary no-underline"
            >
              {primaryLabel}
            </a>
            <a
              href="https://github.com/RubenBroere/meet-mesh"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-accent-text underline-offset-2 hover:underline"
            >
              Source on GitHub
              <span aria-hidden="true" className="text-[12px] text-ink-muted">
                ↗
              </span>
            </a>
          </div>
        </header>

        <section className="mt-8">
          <h2 className="mb-3 border-b border-hairline pb-1.5 text-[16px] leading-[22px] font-bold text-ink-primary">
            Overview
          </h2>
          <p className="my-2.5 text-[14px] leading-[23px] text-ink-secondary">
            MeetMesh keeps your scheduling polls automatically in sync with your calendars. It
            connects to your Google Calendar (strictly read-only) and subscribed iCalendar (
            <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-primary">
              .ics
            </code>
            ) feeds, applies your working hours and meeting buffers, and mirrors your availability
            onto LettuceMeet, Datumprikker, and Timeful.
          </p>
          <ul className="my-3 list-disc space-y-2 pl-5 text-[14px] leading-[23px] text-ink-secondary">
            <li>
              <strong className="font-medium text-ink-primary">Calendars:</strong> Selectable Google
              Calendars via read-only OAuth 2.0 or any{' '}
              <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-primary">
                .ics
              </code>{' '}
              /{' '}
              <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-primary">
                webcal://
              </code>{' '}
              feed.
            </li>
            <li>
              <strong className="font-medium text-ink-primary">Availability rules:</strong> IANA
              timezone working hours, pre/post meeting buffers, poll groups, and per-calendar regex
              or all-day filters.
            </li>
            <li>
              <strong className="font-medium text-ink-primary">Automatic sync:</strong> Google
              Calendar push notifications re-sync affected polls whenever your schedule changes.
            </li>
          </ul>
        </section>

        <section className="mt-8">
          <h2 className="mb-3 border-b border-hairline pb-1.5 text-[16px] leading-[22px] font-bold text-ink-primary">
            Google Calendar &amp; Privacy
          </h2>
          <p className="my-2.5 text-[14px] leading-[23px] text-ink-secondary">
            Connecting Google Calendar is optional. When connected, MeetMesh requests only{' '}
            <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-primary">
              openid
            </code>
            ,{' '}
            <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-primary">
              email
            </code>
            , and{' '}
            <code className="rounded-[var(--radius-chip)] border border-hairline bg-well px-1.5 py-0.5 font-mono text-[12px] break-words text-ink-primary">
              https://www.googleapis.com/auth/calendar.readonly
            </code>
            . MeetMesh never creates, edits, or deletes calendar events and never shares raw event
            details with poll providers. You can disconnect Google Calendar or delete your account
            at any time from Settings.
          </p>

          <div className="my-4 rounded-[var(--radius-control)] border border-border-strong border-l-[3px] border-l-accent bg-surface px-4 py-3.5">
            <p className="m-0 text-[14px] leading-[23px] text-ink-primary">
              MeetMesh&rsquo;s use and transfer to any other app of information received from Google
              APIs adheres to the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-text underline-offset-2 hover:underline"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements.
            </p>
          </div>

          <p className="my-2.5 text-[14px] leading-[23px] text-ink-secondary">
            For full details on data handling, retention, and deletion, read our{' '}
            <a href="/privacy" className="text-accent-text underline-offset-2 hover:underline">
              Privacy Policy
            </a>{' '}
            and{' '}
            <a href="/terms" className="text-accent-text underline-offset-2 hover:underline">
              Terms of Service
            </a>
            .
          </p>
        </section>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-[12px] text-ink-muted">
          <span title={appVersion.title} data-testid="app-version" className="font-mono num">
            MeetMesh {appVersion.label}
            {appVersion.commit ? ` · ${appVersion.commit}` : ''}
          </span>

          <div className="flex flex-wrap gap-4">
            <a href="/privacy" className="text-accent-text underline-offset-2 hover:underline">
              Privacy Policy
            </a>
            <a href="/terms" className="text-accent-text underline-offset-2 hover:underline">
              Terms of Service
            </a>
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="text-accent-text underline-offset-2 hover:underline"
            >
              {primaryLabel}
            </a>
            <a
              href="https://github.com/RubenBroere/meet-mesh"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-text underline-offset-2 hover:underline"
            >
              GitHub
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
}
