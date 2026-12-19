import { useEffect, useId, useState } from 'react';
import { AlertTriangle, CalendarClock, KeyRound, UserPlus } from 'lucide-react';
import {
  useAcceptInvite,
  useCompletePasswordReset,
  useValidateAuthToken,
} from '../generated/endpoints/auth/auth';
import type { AuthStateDto, ValidateAuthTokenResponse } from '../types';

export interface ParsedHashToken {
  kind: 'invite' | 'reset';
  token: string;
}

export function parseHashToken(hash: string): ParsedHashToken | null {
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!cleaned) {
    return null;
  }

  const params = new URLSearchParams(cleaned);
  const invite = params.get('invite')?.trim();
  if (invite) {
    return { kind: 'invite', token: invite };
  }

  const reset = params.get('reset')?.trim();
  if (reset) {
    return { kind: 'reset', token: reset };
  }

  return null;
}

interface Props {
  hashToken: ParsedHashToken;
  onInviteAccepted: (authState: AuthStateDto) => void;
  onPasswordResetCompleted: () => void;
  onCancel: () => void;
}

export function TokenActionView({
  hashToken,
  onInviteAccepted,
  onPasswordResetCompleted,
  onCancel,
}: Props) {
  const validateMutation = useValidateAuthToken();
  const acceptInviteMutation = useAcceptInvite();
  const resetPasswordMutation = useCompletePasswordReset();

  const [tokenInfo, setTokenInfo] = useState<ValidateAuthTokenResponse | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validating, setValidating] = useState(true);

  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  const displayNameId = useId();
  const passwordId = useId();
  const confirmId = useId();

  useEffect(() => {
    let active = true;

    void validateMutation
      .mutateAsync({ data: { token: hashToken.token } })
      .then((info) => {
        if (!active) return;
        const expectedPurpose = hashToken.kind === 'invite' ? 'Invite' : 'PasswordReset';
        if (info.purpose !== expectedPurpose) {
          setValidationError('This link is invalid or has expired.');
          return;
        }
        setTokenInfo(info);
        setDisplayName(info.displayName ?? '');
      })
      .catch((err) => {
        if (!active) return;
        setValidationError(
          err instanceof Error ? err.message : 'This link is invalid or has expired.',
        );
      })
      .finally(() => {
        if (active) setValidating(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashToken.kind, hashToken.token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (hashToken.kind === 'invite' && !displayName.trim()) {
      setSubmitError('Please enter your display name.');
      return;
    }

    if (password.length < 12) {
      setSubmitError('Password must be at least 12 characters long.');
      return;
    }

    if (password.length > 128) {
      setSubmitError('Password must be at most 128 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setSubmitError('Passwords do not match.');
      return;
    }

    try {
      if (hashToken.kind === 'invite') {
        const authState = await acceptInviteMutation.mutateAsync({
          data: {
            token: hashToken.token,
            displayName: displayName.trim(),
            password,
          },
        });
        onInviteAccepted(authState);
      } else {
        await resetPasswordMutation.mutateAsync({
          data: {
            token: hashToken.token,
            newPassword: password,
          },
        });
        onPasswordResetCompleted();
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not complete request.');
    }
  };

  const isInvite = hashToken.kind === 'invite';
  const submitting = acceptInviteMutation.isPending || resetPasswordMutation.isPending;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">
              {isInvite ? 'Accept MeetMesh Invite' : 'Reset Your Password'}
            </h1>
            <p className="text-xs text-slate-400">
              {isInvite ? 'Create your account password' : 'Choose a new password'}
            </p>
          </div>
        </div>

        {validating && (
          <p role="status" className="py-6 text-center text-sm text-slate-400">
            Verifying link…
          </p>
        )}

        {!validating && validationError && (
          <div className="space-y-4">
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-3 text-sm text-rose-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              Back to Sign In
            </button>
          </div>
        )}

        {!validating && tokenInfo && (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-300">
              <span className="text-slate-500">Account email: </span>
              <span className="font-medium text-white">{tokenInfo.email}</span>
            </div>

            {isInvite && (
              <div>
                <label
                  htmlFor={displayNameId}
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Display Name
                </label>
                <input
                  id={displayNameId}
                  type="text"
                  autoComplete="name"
                  required
                  maxLength={200}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor={passwordId} className="mb-1 block text-xs font-medium text-slate-300">
                {isInvite ? 'Password' : 'New Password'}
              </label>
              <input
                id={passwordId}
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 12 characters"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor={confirmId} className="mb-1 block text-xs font-medium text-slate-300">
                Confirm Password
              </label>
              <input
                id={confirmId}
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200"
              >
                {submitError}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                {isInvite ? (
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                )}
                {submitting
                  ? 'Saving…'
                  : isInvite
                    ? 'Create Account & Sign In'
                    : 'Save New Password'}
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="w-full rounded-xl px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
