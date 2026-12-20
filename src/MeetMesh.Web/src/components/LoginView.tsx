import { useId, useState } from 'react';
import { useLogin } from '../generated/endpoints/auth/auth';
import type { AuthStateDto } from '../types';
import { getAppVersionDisplay } from '../utils/appVersion';
import { AlertNotice } from './ui/AlertNotice';
import { BrandMark } from './ui/BrandMark';
import { SectionCard } from './ui/SectionCard';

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
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas p-6">
      <div className="mb-3 w-full max-w-[360px]">
        <a
          href="/"
          onClick={(e) => {
            if (
              !onNavigateHome ||
              e.metaKey ||
              e.ctrlKey ||
              e.shiftKey ||
              e.altKey ||
              e.button !== 0
            ) {
              return;
            }
            e.preventDefault();
            onNavigateHome();
          }}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-secondary hover:text-accent-text"
        >
          <span aria-hidden="true">‹</span>
          Back to MeetMesh home
        </a>
      </div>

      <SectionCard
        topAccent="accent"
        className="w-full max-w-[360px]"
        bodyClassName="space-y-4 p-6"
      >
        <div className="flex items-center justify-between gap-3 border-b border-hairline pb-4">
          <BrandMark />
          <span className="font-mono text-[10px] font-bold tracking-[0.07em] text-ink-muted uppercase">
            Invite-only
          </span>
        </div>

        <p className="text-[12px] leading-[18px] text-ink-secondary">
          Reads your Google Calendar or <code className="font-mono text-ink-primary">.ics</code>{' '}
          feeds (read-only) to sync availability onto LettuceMeet, Datumprikker, and Timeful polls.
        </p>

        {sessionExpiredNotice && (
          <AlertNotice tone="warning" role="alert">
            Session expired. Please sign in again.
          </AlertNotice>
        )}

        {passwordResetSuccessNotice && (
          <AlertNotice tone="success">
            Password updated. Sign in with your new password.
          </AlertNotice>
        )}

        {accountDeletedNotice && (
          <AlertNotice tone="success">
            Your account and all associated data have been permanently deleted.
          </AlertNotice>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div>
            <label
              htmlFor={emailId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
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
              className="input-well"
            />
          </div>

          <div>
            <label
              htmlFor={passwordId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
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
              className="input-well"
            />
          </div>

          {error && <AlertNotice tone="error">{error}</AlertNotice>}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="btn btn-primary w-full"
          >
            {loginMutation.isPending ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </SectionCard>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] text-ink-muted num">
        <span title={appVersion.title} data-testid="app-version" className="font-mono">
          MeetMesh {appVersion.label}
          {appVersion.commit ? ` · ${appVersion.commit}` : ''}
        </span>
        <span aria-hidden="true">·</span>
        <a href="/privacy" className="text-ink-secondary hover:text-accent-text hover:underline">
          Privacy Policy
        </a>
        <span aria-hidden="true">·</span>
        <a href="/terms" className="text-ink-secondary hover:text-accent-text hover:underline">
          Terms of Service
        </a>
      </div>
    </div>
  );
}
