import { useEffect, useId, useState } from 'react';
import {
  useAcceptInvite,
  useCompletePasswordReset,
  useValidateAuthToken,
} from '../generated/endpoints/auth/auth';
import type { AuthStateDto, ValidateAuthTokenResponse } from '../types';
import { AlertNotice } from './ui/AlertNotice';
import { BrandMark } from './ui/BrandMark';
import { SectionCard } from './ui/SectionCard';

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
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas p-6">
      <SectionCard
        topAccent="accent"
        className="w-full max-w-[360px]"
        bodyClassName="space-y-4 p-6"
      >
        <div className="space-y-1.5 border-b border-hairline pb-4">
          <BrandMark />
          <h1 className="text-[15px] leading-[22px] font-bold text-ink-primary">
            {isInvite ? 'Accept MeetMesh invite' : 'Reset your password'}
          </h1>
          <p className="text-[12px] text-ink-secondary">
            {isInvite ? 'Create your account password' : 'Choose a new password'}
          </p>
        </div>

        {validating && (
          <p role="status" className="py-6 text-center text-[13px] text-ink-muted">
            Verifying link…
          </p>
        )}

        {!validating && validationError && (
          <div className="space-y-3">
            <AlertNotice tone="error">{validationError}</AlertNotice>
            <button type="button" onClick={onCancel} className="btn w-full">
              Back to sign in
            </button>
          </div>
        )}

        {!validating && tokenInfo && (
          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            <div className="rounded-[var(--radius-control)] border border-hairline bg-canvas px-3 py-2 text-[12px]">
              <span className="text-ink-muted">Account email: </span>
              <span className="font-mono text-ink-primary">{tokenInfo.email}</span>
            </div>

            {isInvite && (
              <div>
                <label
                  htmlFor={displayNameId}
                  className="mb-1 block text-[12px] font-medium text-ink-secondary"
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
                  className="input-well"
                />
              </div>
            )}

            <div>
              <label
                htmlFor={passwordId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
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
                className="input-well"
              />
            </div>

            <div>
              <label
                htmlFor={confirmId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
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
                className="input-well"
              />
            </div>

            {submitError && <AlertNotice tone="error">{submitError}</AlertNotice>}

            <div className="flex flex-col gap-2 pt-1">
              <button type="submit" disabled={submitting} className="btn btn-primary w-full">
                {submitting
                  ? 'Saving…'
                  : isInvite
                    ? 'Create account & sign in'
                    : 'Save new password'}
              </button>
              <button type="button" onClick={onCancel} className="btn btn-ghost w-full">
                Cancel
              </button>
            </div>
          </form>
        )}
      </SectionCard>
    </div>
  );
}
