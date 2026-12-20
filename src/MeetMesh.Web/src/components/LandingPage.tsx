import { getAppVersionDisplay } from '../utils/appVersion';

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
  const primaryLabel = isAuthenticated ? 'Open Workspace' : 'Sign in';
  const primaryAction = isAuthenticated ? onOpenWorkspace : onSignIn;

  return (
    <div className="min-h-screen bg-[#020617] leading-[1.7] text-[#e2e8f0]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <nav
        aria-label="Primary navigation"
        className="sticky top-0 z-10 border-b border-[#1e293b] bg-[#020617]/92 backdrop-blur-sm"
      >
        <div className="mx-auto flex max-w-[54rem] flex-wrap items-center justify-between gap-3 px-6 py-[0.85rem]">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-[0.95rem] font-bold text-white no-underline"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-600/22 text-[0.8rem] font-bold text-[#818cf8]"
            >
              M
            </span>
            <span>MeetMesh</span>
          </a>

          <div className="flex flex-wrap items-center gap-4 text-[0.85rem]">
            <a href="/" aria-current="page" className="text-white no-underline">
              Home
            </a>
            <a href="/privacy" className="text-[#94a3b8] no-underline hover:text-white">
              Privacy Policy
            </a>
            <a href="/terms" className="text-[#94a3b8] no-underline hover:text-white">
              Terms of Service
            </a>
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="rounded-lg bg-[#4f46e5] px-[0.8rem] py-[0.35rem] font-semibold text-white no-underline hover:bg-[#6366f1]"
            >
              {primaryLabel}
            </a>
          </div>
        </div>
      </nav>

      <main id="main-content" className="mx-auto max-w-[54rem] px-6 pt-10 pb-16">
        <header className="mb-8 border-b border-[#1e293b] pb-6">
          <h1 className="m-0 text-[2rem] leading-[1.2] font-bold text-white">MeetMesh</h1>
          <p className="mt-2.5 mb-0 text-[0.95rem] text-[#94a3b8]">
            Invite-only, open-source calendar availability sync for scheduling polls.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-[0.88rem]">
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="rounded-lg bg-[#4f46e5] px-3.5 py-1.5 font-semibold text-white no-underline hover:bg-[#6366f1]"
            >
              {primaryLabel}
            </a>
            <a
              href="https://github.com/RubenBroere/meet-mesh"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              Source on GitHub
            </a>
          </div>
        </header>

        <section className="mt-9">
          <h2 className="mb-2.5 border-b border-[#1e293b]/85 pb-1.5 text-[1.22rem] font-bold text-[#f8fafc]">
            Overview
          </h2>
          <p className="my-2.5 text-[0.95rem] text-[#cbd5e1]">
            MeetMesh keeps your scheduling polls automatically in sync with your calendars. It
            connects to your Google Calendar (strictly read-only) and subscribed iCalendar (
            <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe]">
              .ics
            </code>
            ) feeds, applies your working hours and meeting buffers, and mirrors your availability
            onto LettuceMeet, Datumprikker, and Timeful.
          </p>
          <ul className="my-2 list-disc space-y-1.5 pl-5 text-[0.95rem] text-[#cbd5e1]">
            <li>
              <strong className="text-[#f8fafc]">Calendars:</strong> Selectable Google Calendars via
              read-only OAuth 2.0 or any{' '}
              <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe]">
                .ics
              </code>{' '}
              /{' '}
              <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe]">
                webcal://
              </code>{' '}
              feed.
            </li>
            <li>
              <strong className="text-[#f8fafc]">Availability rules:</strong> IANA timezone working
              hours, pre/post meeting buffers, poll groups, and per-calendar regex or all-day
              filters.
            </li>
            <li>
              <strong className="text-[#f8fafc]">Automatic sync:</strong> Google Calendar push
              notifications re-sync affected polls whenever your schedule changes.
            </li>
          </ul>
        </section>

        <section className="mt-9">
          <h2 className="mb-2.5 border-b border-[#1e293b]/85 pb-1.5 text-[1.22rem] font-bold text-[#f8fafc]">
            Google Calendar &amp; Privacy
          </h2>
          <p className="my-2.5 text-[0.95rem] text-[#cbd5e1]">
            Connecting Google Calendar is optional. When connected, MeetMesh requests only{' '}
            <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe]">
              openid
            </code>
            ,{' '}
            <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe]">
              email
            </code>
            , and{' '}
            <code className="rounded-[0.35rem] border border-[#1e293b] bg-[#0f172a] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c7d2fe] break-words">
              https://www.googleapis.com/auth/calendar.readonly
            </code>
            . MeetMesh never creates, edits, or deletes calendar events and never shares raw event
            details with poll providers. You can disconnect Google Calendar or delete your account
            at any time from Settings.
          </p>

          <div className="my-4 rounded-xl border border-indigo-500/40 bg-indigo-950/40 px-5 py-4">
            <p className="m-0 text-[0.95rem] text-[#e0e7ff]">
              MeetMesh&rsquo;s use and transfer to any other app of information received from Google
              APIs adheres to the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements.
            </p>
          </div>

          <p className="my-2.5 text-[0.95rem] text-[#cbd5e1]">
            For full details on data handling, retention, and deletion, read our{' '}
            <a
              href="/privacy"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              Privacy Policy
            </a>{' '}
            and{' '}
            <a
              href="/terms"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              Terms of Service
            </a>
            .
          </p>
        </section>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[#1e293b] pt-5 text-[0.85rem] text-[#64748b]">
          <span title={appVersion.title} data-testid="app-version">
            MeetMesh {appVersion.label}
            {appVersion.commit ? ` · ${appVersion.commit}` : ''}
          </span>

          <div className="flex flex-wrap gap-4">
            <a
              href="/privacy"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              Terms of Service
            </a>
            <a
              href={primaryHref}
              onClick={(e) => handleSpaClick(e, primaryAction)}
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              {primaryLabel}
            </a>
            <a
              href="https://github.com/RubenBroere/meet-mesh"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#818cf8] underline-offset-2 hover:text-[#a5b4fc] hover:underline"
            >
              GitHub
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
}
