import {
  ArrowRight,
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { getAppVersionDisplay } from '../utils/appVersion';

interface Props {
  onSignIn: () => void;
}

const FEATURES = [
  {
    icon: Calendar,
    title: 'Google Calendar (Read-Only) & .ics Feeds',
    description:
      'Connect selectable Google Calendars via read-only OAuth 2.0 or subscribe to any .ics / webcal:// feed (Outlook, iCloud, Fastmail, Nextcloud).',
  },
  {
    icon: RefreshCw,
    title: 'Automated Poll Mirroring',
    description:
      'Paste links from LettuceMeet, Datumprikker, or Timeful once. MeetMesh automatically keeps your availability mirrored whenever your calendar changes.',
  },
  {
    icon: Clock,
    title: 'Timezone-Accurate Working Hours & Buffers',
    description:
      'Define IANA timezone schedules with DST handling, multiple daily windows, and pre/post meeting buffers that map buffer overlaps to "If needed / Maybe".',
  },
  {
    icon: Filter,
    title: 'Poll Groups & Per-Calendar Event Filters',
    description:
      'Group polls (such as Work or Social) with inherited working hours, calendar selections, all-day toggles, and include/exclude regex event filters.',
  },
  {
    icon: Bell,
    title: 'Real-Time Push Updates & Failure Alerts',
    description:
      'Google Calendar push notifications trigger near-instant poll re-syncs, backed by one-click retry and optional Discord, Slack, or ntfy failure webhooks.',
  },
  {
    icon: Users,
    title: 'Private, Invite-Only Workspaces',
    description:
      'Each invited user gets an isolated workspace with PBKDF2-hashed credentials, immediate session revocation, one-click calendar disconnect, and self-service account deletion.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Connect your calendars (read-only)',
    description:
      'Sign in to your invited workspace and connect Google Calendar using read-only OAuth 2.0 permissions, or subscribe to external .ics calendar URLs.',
  },
  {
    step: '02',
    title: 'Set working hours, buffers & filters',
    description:
      'Configure your timezone, weekly availability windows, meeting buffers, and optional poll groups with per-calendar regex or all-day filters.',
  },
  {
    step: '03',
    title: 'Add scheduling polls & let MeetMesh sync',
    description:
      'Paste LettuceMeet, Datumprikker, or Timeful poll links. MeetMesh computes free/busy slots and keeps your votes up to date automatically.',
  },
];

function handleSpaClick(e: React.MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
    return;
  }
  e.preventDefault();
  navigate();
}

export function LandingPage({ onSignIn }: Props) {
  const appVersion = getAppVersionDisplay();

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <a href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <CalendarClock className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <span className="text-base font-bold tracking-tight text-white">MeetMesh</span>
          </a>

          <nav aria-label="Primary navigation" className="hidden items-center gap-6 text-sm md:flex">
            <a href="#features" className="text-slate-400 transition hover:text-white">
              Features
            </a>
            <a href="#how-it-works" className="text-slate-400 transition hover:text-white">
              How it works
            </a>
            <a href="#google-privacy" className="text-slate-400 transition hover:text-white">
              Google Calendar &amp; Privacy
            </a>
            <a href="/privacy" className="text-slate-400 transition hover:text-white">
              Privacy Policy
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <a
              href="/privacy"
              className="text-xs font-medium text-slate-400 hover:text-white md:hidden"
            >
              Privacy
            </a>
            <a
              href="/login"
              onClick={(e) => handleSpaClick(e, onSignIn)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 sm:text-sm"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Sign in
            </a>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-slate-900 bg-gradient-to-b from-slate-950 via-slate-900/50 to-slate-950">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
            <div className="space-y-6 lg:col-span-7">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-950/40 px-3 py-1 text-xs font-medium text-indigo-300">
                <Lock className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                <span>Invite-only workspace</span>
                <span aria-hidden="true" className="text-indigo-500/60">
                  &middot;
                </span>
                <span>Open-source &amp; self-hostable</span>
              </div>

              <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-5xl">
                Keep your scheduling polls automatically in sync with your calendars.
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-slate-300">
                <strong className="text-white">MeetMesh</strong> connects to your Google Calendar
                (strictly read-only) and subscribed <code className="text-indigo-300">.ics</code>{' '}
                feeds, applies your working hours and meeting buffers, and automatically mirrors
                your real availability onto{' '}
                <span className="text-slate-100">LettuceMeet</span>,{' '}
                <span className="text-slate-100">Datumprikker</span>, and{' '}
                <span className="text-slate-100">Timeful</span> scheduling polls.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="/login"
                  onClick={(e) => handleSpaClick(e, onSignIn)}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500"
                >
                  Sign in to Workspace
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="/privacy"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                >
                  <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Privacy Policy
                </a>
                <a
                  href="https://github.com/RubenBroere/meet-mesh"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2 py-2 text-sm font-medium text-slate-400 transition hover:text-indigo-300"
                >
                  Self-host on GitHub
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>

              <p className="text-xs text-slate-400">
                Accounts on this MeetMesh instance are provisioned by administrator invitation only.
                Have an invite link? Open it directly to set your password and activate your account.
              </p>
            </div>

            {/* Illustrated Sync Flow Preview Card */}
            <div className="lg:col-span-5">
              <div
                aria-label="Illustration of MeetMesh calendar-to-poll availability sync"
                className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                    <span className="text-xs font-semibold tracking-wide text-slate-200 uppercase">
                      Live Availability Mirror
                    </span>
                  </div>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                    Read-only calendar access
                  </span>
                </div>

                {/* Sources */}
                <div className="mt-4 space-y-2">
                  <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                    1. Calendar Sources
                  </p>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">Google Calendar (Primary)</span>
                      <span className="text-[11px] text-indigo-300">Push webhook active</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-md bg-rose-500/15 px-2 py-0.5 text-rose-200">
                        Tue 10:00–11:00 · Busy
                      </span>
                      <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-200">
                        15m buffer
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-white">Subscribed .ics Feed</span>
                      <span className="text-[11px] text-slate-400">Regex &amp; all-day filter</span>
                    </div>
                  </div>
                </div>

                {/* Synced Polls */}
                <div className="mt-4 space-y-2">
                  <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                    2. Synced Scheduling Polls
                  </p>
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-white">LettuceMeet · Team Planning</p>
                        <p className="text-[11px] text-slate-400">Tue 09:00–12:00</p>
                      </div>
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        Available
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
                      <div>
                        <p className="font-medium text-white">Datumprikker · Friday Dinner</p>
                        <p className="text-[11px] text-slate-400">Buffer overlap slot</p>
                      </div>
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                        If needed
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
                      <div>
                        <p className="font-medium text-white">Timeful · Project Kickoff</p>
                        <p className="text-[11px] text-slate-400">Conflicts with 10:00 event</p>
                      </div>
                      <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                        Unavailable
                      </span>
                    </div>
                  </div>
                </div>

                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  Only computed availability votes are submitted to poll providers — raw Google
                  Calendar event titles and details are never shared.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-indigo-400 uppercase">
              Features
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Built for accurate, hands-free group scheduling
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Stop manually re-checking external scheduling polls every time a meeting moves.
              MeetMesh combines your calendars and availability preferences in one place.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <div
                key={title}
                className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-5 transition hover:border-slate-700"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600/15 text-indigo-400 ring-1 ring-indigo-500/30">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-white">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="border-y border-slate-900 bg-slate-900/30 py-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-wider text-indigo-400 uppercase">
                How it works
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Three steps to automatic poll availability
              </h2>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {STEPS.map(({ step, title, description }) => (
                <div
                  key={step}
                  className="rounded-2xl border border-slate-800 bg-slate-950/70 p-6"
                >
                  <span className="inline-flex rounded-lg bg-indigo-600/20 px-2.5 py-1 font-mono text-xs font-semibold text-indigo-300 ring-1 ring-indigo-500/30">
                    Step {step}
                  </span>
                  <h3 className="mt-4 text-base font-semibold text-white">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Google Calendar Data & Limited Use Transparency */}
        <section id="google-privacy" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-950/35 via-slate-900/80 to-slate-950 p-6 sm:p-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="max-w-2xl space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-300 uppercase">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Google Calendar Access &amp; Data Privacy
                </div>
                <h2 className="text-2xl font-bold tracking-tight text-white">
                  Transparent, least-privilege, strictly read-only Google Calendar integration
                </h2>
                <p className="text-sm leading-relaxed text-slate-300">
                  Connecting Google Calendar is optional. When you choose to connect your Google
                  account, MeetMesh requests only{' '}
                  <code className="rounded bg-slate-950 px-1.5 py-0.5 text-xs text-indigo-200">
                    openid
                  </code>
                  ,{' '}
                  <code className="rounded bg-slate-950 px-1.5 py-0.5 text-xs text-indigo-200">
                    email
                  </code>
                  , and{' '}
                  <code className="rounded bg-slate-950 px-1.5 py-0.5 text-xs text-indigo-200">
                    https://www.googleapis.com/auth/calendar.readonly
                  </code>{' '}
                  so it can list your calendars, calculate free/busy conflicts, apply your event
                  filters, preview your schedule, and receive push change notifications.
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap gap-3">
                <a
                  href="/privacy"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
                >
                  Read Full Privacy Policy
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="/terms"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  Terms of Service
                </a>
              </div>
            </div>

            <div className="mt-6 grid gap-4 border-t border-slate-800/80 pt-6 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Read-Only Access
                </p>
                <p className="text-xs leading-relaxed text-slate-400">
                  MeetMesh never creates, edits, or deletes events or calendars in your Google
                  account.
                </p>
              </div>
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Encrypted &amp; Ephemeral
                </p>
                <p className="text-xs leading-relaxed text-slate-400">
                  OAuth tokens are encrypted at rest; calendar events are cached only in short-lived
                  memory (5 min max) and never archived in the database.
                </p>
              </div>
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Limited Use Compliant
                </p>
                <p className="text-xs leading-relaxed text-slate-400">
                  Adheres to the{' '}
                  <a
                    href="https://developers.google.com/terms/api-services-user-data-policy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-indigo-300 underline-offset-2 hover:underline"
                  >
                    Google API Services User Data Policy
                  </a>{' '}
                  — never sold, advertised, or used to train AI/ML models.
                </p>
              </div>
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Full User Control
                </p>
                <p className="text-xs leading-relaxed text-slate-400">
                  Disconnect Google Calendar or permanently delete your MeetMesh account and all
                  data directly from Settings at any time.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-900 bg-slate-950 py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span title={appVersion.title} data-testid="app-version">
              MeetMesh {appVersion.label}
              {appVersion.commit ? ` · ${appVersion.commit}` : ''}
            </span>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-5 text-xs">
            <a
              href="/privacy"
              className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              Terms of Service
            </a>
            <a
              href="/login"
              onClick={(e) => handleSpaClick(e, onSignIn)}
              className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              Sign in
            </a>
            <a
              href="https://github.com/RubenBroere/meet-mesh"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
            >
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
