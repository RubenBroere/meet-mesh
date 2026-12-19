import { useId, useState } from 'react';
import { ArrowLeft, CalendarClock, CheckCircle2, LogIn } from 'lucide-react';
import { useLogin } from '../generated/endpoints/auth/auth';
import type { AuthStateDto } from '../types';
import { getAppVersionDisplay } from '../utils/appVersion';

interface Props {
  sessionExpiredNotice: boolean;
  passwordResetSuccessNotice: boolean;
  accountDeletedNotice?: boolean;
  onAuthenticated: (authState: AuthStateDto) => void;
  onNavigateHome?: () => void;
}

export function LoginView({
  sessionExpiredNotice,
  passwordResetSuccessNotice,
  accountDeletedNotice = false,
  onAuthenticated,
  onNavigateHome,
}: Props) {
  const appVersion = getAppVersionDisplay();
  const loginMutation = useLogin();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const emailId = useId();
  const passwordId = useId();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter your email address and password.');
      return;
    }

    try {
      const authState = await loginMutation.mutateAsync({
        data: {
          email: trimmedEmail,
          password,
        },
      });
      onAuthenticated(authState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed. Please try again.');
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 p-6">
      <div className="mb-4 w-full max-w-sm">
        <a
          href="/"
          onClick={(e) => {
            if (!onNavigateHome || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
              return;
            }
            e.preventDefault();
            onNavigateHome();
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-indigo-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to MeetMesh home
        </a>
      </div>

      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">MeetMesh</h1>
            <p className="text-xs text-slate-400">Calendar &amp; poll auto-sync</p>
          </div>
        </div>

        <p className="mb-5 text-xs leading-relaxed text-slate-400">
          Invite-only calendar sync that reads your Google Calendar or <code className="text-slate-300">.ics</code>{' '}
          availability (read-only) and mirrors it onto LettuceMeet, Datumprikker, and Timeful scheduling polls.
        </p>

        {sessionExpiredNotice && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3.5 py-2 text-xs text-amber-200"
          >
            Session expired. Please sign in again.
          </div>
        )}

        {passwordResetSuccessNotice && (
          <div
            role="status"
            className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2 text-xs text-emerald-200"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>Password updated. Sign in with your new password.</span>
          </div>
        )}

        {accountDeletedNotice && (
          <div
            role="status"
            className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2 text-xs text-emerald-200"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>Your account and all associated data have been permanently deleted.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor={emailId} className="mb-1 block text-xs font-medium text-slate-300">
              Email
            </label>
            <input
              id={emailId}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={passwordId} className="mb-1 block text-xs font-medium text-slate-300">
              Password
            </label>
            <input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {loginMutation.isPending ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-500">
        <span title={appVersion.title} data-testid="app-version">
          MeetMesh {appVersion.label}
          {appVersion.commit ? ` · ${appVersion.commit}` : ''}
        </span>
        <span aria-hidden="true">·</span>
        <a
          href="/privacy"
          className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
        >
          Privacy Policy
        </a>
        <span aria-hidden="true">·</span>
        <a
          href="/terms"
          className="text-slate-400 underline-offset-2 transition hover:text-indigo-300 hover:underline"
        >
          Terms of Service
        </a>
      </div>
    </div>
  );
}
