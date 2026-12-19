import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, Save, User } from 'lucide-react';
import {
  getGetMeQueryKey,
  useChangePassword,
  useUpdateAccountProfile,
} from '../generated/endpoints/auth/auth';
import type { AuthUserDto } from '../types';

interface Props {
  user: AuthUserDto;
}

export function AccountSettingsSection({ user }: Props) {
  const queryClient = useQueryClient();
  const updateProfileMutation = useUpdateAccountProfile();
  const changePasswordMutation = useChangePassword();

  const [displayName, setDisplayName] = useState(user.displayName);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const displayNameId = useId();
  const currentPasswordId = useId();
  const newPasswordId = useId();
  const confirmPasswordId = useId();

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileMessage(null);

    const trimmed = displayName.trim();
    if (!trimmed) {
      setProfileError('Display name is required.');
      return;
    }

    try {
      await updateProfileMutation.mutateAsync({
        data: { displayName: trimmed },
      });
      await queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      setProfileMessage('Profile updated.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordMessage(null);

    if (!currentPassword) {
      setPasswordError('Current password is required.');
      return;
    }

    if (newPassword.length < 12) {
      setPasswordError('New password must be at least 12 characters long.');
      return;
    }

    if (newPassword.length > 128) {
      setPasswordError('New password must be at most 128 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    try {
      await changePasswordMutation.mutateAsync({
        data: {
          currentPassword,
          newPassword,
        },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('Password changed. Any other signed-in sessions have been revoked.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to change password.');
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSaveProfile}
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <User className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
          Profile
        </h2>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-1 block text-xs font-medium text-slate-300">Email</span>
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-400">
              {user.email}
            </div>
          </div>

          <div>
            <label htmlFor={displayNameId} className="mb-1 block text-xs font-medium text-slate-300">
              Display Name
            </label>
            <input
              id={displayNameId}
              type="text"
              required
              maxLength={200}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {profileMessage && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-2 text-sm text-emerald-300"
          >
            {profileMessage}
          </div>
        )}
        {profileError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-2 text-sm text-rose-300"
          >
            {profileError}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={updateProfileMutation.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {updateProfileMutation.isPending ? 'Saving…' : 'Save Profile'}
          </button>
        </div>
      </form>

      <form
        onSubmit={handleChangePassword}
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <KeyRound className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
          Change Password
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Minimum 12 characters. Changing your password automatically signs out all other devices.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor={currentPasswordId}
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Current Password
            </label>
            <input
              id={currentPasswordId}
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={newPasswordId} className="mb-1 block text-xs font-medium text-slate-300">
              New Password
            </label>
            <input
              id={newPasswordId}
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 12 characters"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor={confirmPasswordId}
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              Confirm New Password
            </label>
            <input
              id={confirmPasswordId}
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {passwordMessage && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-2 text-sm text-emerald-300"
          >
            {passwordMessage}
          </div>
        )}
        {passwordError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-2 text-sm text-rose-300"
          >
            {passwordError}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={changePasswordMutation.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {changePasswordMutation.isPending ? 'Updating…' : 'Update Password'}
          </button>
        </div>
      </form>
    </div>
  );
}
