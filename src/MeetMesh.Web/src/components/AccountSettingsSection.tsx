import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetMeQueryKey,
  useChangePassword,
  useDeleteAccount,
  useUpdateAccountProfile,
  useUpdateAccountTheme,
} from '../generated/endpoints/auth/auth';
import type { AccentTheme, AuthStateDto, AuthUserDto } from '../types';
import {
  ACCENT_THEMES,
  applyAccentTheme,
  resolveAccentTheme,
  saveCachedAccentTheme,
} from '../utils/accentTheme';
import { ConfirmDialog } from './ConfirmDialog';
import { AlertNotice } from './ui/AlertNotice';
import { SectionCard } from './ui/SectionCard';

interface Props {
  user: AuthUserDto;
  onAccountDeleted?: () => void;
}

export function AccountSettingsSection({ user, onAccountDeleted }: Props) {
  const queryClient = useQueryClient();
  const updateProfileMutation = useUpdateAccountProfile();
  const updateThemeMutation = useUpdateAccountTheme();
  const changePasswordMutation = useChangePassword();
  const deleteAccountMutation = useDeleteAccount();

  const [displayName, setDisplayName] = useState(user.displayName);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const persistedTheme = resolveAccentTheme(user.accentTheme);
  const [optimisticTheme, setOptimisticTheme] = useState<{
    base: AccentTheme;
    value: AccentTheme;
  } | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  const themeRequestSeqRef = useRef(0);
  const selectedTheme =
    optimisticTheme && optimisticTheme.base === persistedTheme
      ? optimisticTheme.value
      : persistedTheme;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const displayNameId = useId();
  const currentPasswordId = useId();
  const newPasswordId = useId();
  const confirmPasswordId = useId();
  const deletePasswordId = useId();

  const handleSelectTheme = async (nextTheme: AccentTheme) => {
    if (nextTheme === selectedTheme && !themeError) {
      return;
    }

    const seq = ++themeRequestSeqRef.current;
    setThemeError(null);
    setOptimisticTheme({ base: persistedTheme, value: nextTheme });
    applyAccentTheme(nextTheme);
    saveCachedAccentTheme(nextTheme);

    try {
      const updatedUser = await updateThemeMutation.mutateAsync({
        data: { accentTheme: nextTheme },
      });
      if (seq !== themeRequestSeqRef.current) {
        return;
      }
      const savedTheme = resolveAccentTheme(updatedUser.accentTheme);
      queryClient.setQueryData<AuthStateDto>(getGetMeQueryKey(), {
        authenticated: true,
        user: updatedUser,
      });
      setOptimisticTheme({ base: persistedTheme, value: savedTheme });
      applyAccentTheme(savedTheme);
      saveCachedAccentTheme(savedTheme);
    } catch (err) {
      if (seq !== themeRequestSeqRef.current) {
        return;
      }
      setOptimisticTheme(null);
      applyAccentTheme(persistedTheme);
      saveCachedAccentTheme(persistedTheme);
      setThemeError(err instanceof Error ? err.message : 'Failed to update accent theme.');
    }
  };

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

  const handleRequestDeleteAccount = (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError(null);

    if (!deletePassword) {
      setDeleteError('Enter your current password to delete your account.');
      return;
    }

    setConfirmDeleteOpen(true);
  };

  const handleConfirmDeleteAccount = async () => {
    setDeleteError(null);
    try {
      await deleteAccountMutation.mutateAsync({
        data: { currentPassword: deletePassword },
      });
      setConfirmDeleteOpen(false);
      setDeletePassword('');
      onAccountDeleted?.();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete account.');
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleSaveProfile}>
        <SectionCard title="Profile" bodyClassName="space-y-4 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-[12px] font-medium text-ink-secondary">Email</span>
              <div className="flex h-8 items-center rounded-[var(--radius-control)] border border-hairline bg-canvas px-2.5 text-[13px] text-ink-secondary">
                {user.email}
              </div>
            </div>

            <div>
              <label
                htmlFor={displayNameId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
                Display name
              </label>
              <input
                id={displayNameId}
                type="text"
                required
                maxLength={200}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="input-well"
              />
            </div>
          </div>

          {profileMessage && <AlertNotice tone="success">{profileMessage}</AlertNotice>}
          {profileError && <AlertNotice tone="error">{profileError}</AlertNotice>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={updateProfileMutation.isPending}
              className="btn btn-primary"
            >
              {updateProfileMutation.isPending ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </SectionCard>
      </form>

      <SectionCard
        title="Appearance"
        subtitle="Choose the accent color for your signed-in workspace. Public pages and the sign-in screen always use Soft Clay."
        bodyClassName="space-y-3 p-4"
      >
        <div
          role="radiogroup"
          aria-label="Accent color theme"
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {ACCENT_THEMES.map((option) => {
            const isSelected = selectedTheme === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => void handleSelectTheme(option.id)}
                className={`flex min-h-[40px] cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-control)] border px-3 py-2 text-left transition-colors ${
                  isSelected
                    ? 'border-accent border-l-2 border-l-accent bg-elevated text-ink-primary'
                    : 'border-border-strong bg-canvas text-ink-secondary hover:border-border-hover hover:bg-elevated hover:text-ink-primary'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 shrink-0 rounded-[var(--radius-chip)] border border-well"
                    style={{ backgroundColor: option.accent }}
                  />
                  <span
                    className={`truncate text-[13px] leading-[18px] ${
                      isSelected ? 'font-bold text-ink-primary' : 'font-medium'
                    }`}
                  >
                    {option.label}
                  </span>
                  {option.isDefault && (
                    <span className="shrink-0 rounded-[var(--radius-chip)] border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted">
                      Default
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-ink-muted num">
                  {option.accent}
                </span>
              </button>
            );
          })}
        </div>

        {themeError && <AlertNotice tone="error">{themeError}</AlertNotice>}
      </SectionCard>

      <form onSubmit={handleChangePassword}>
        <SectionCard
          title="Change password"
          subtitle="Minimum 12 characters. Changing your password automatically signs out all other devices."
          bodyClassName="space-y-4 p-4"
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor={currentPasswordId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
                Current password
              </label>
              <input
                id={currentPasswordId}
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="input-well"
              />
            </div>

            <div>
              <label
                htmlFor={newPasswordId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
                New password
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
                className="input-well"
              />
            </div>

            <div>
              <label
                htmlFor={confirmPasswordId}
                className="mb-1 block text-[12px] font-medium text-ink-secondary"
              >
                Confirm new password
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
                className="input-well"
              />
            </div>
          </div>

          {passwordMessage && <AlertNotice tone="success">{passwordMessage}</AlertNotice>}
          {passwordError && <AlertNotice tone="error">{passwordError}</AlertNotice>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={changePasswordMutation.isPending}
              className="btn btn-primary"
            >
              {changePasswordMutation.isPending ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </SectionCard>
      </form>

      <form onSubmit={handleRequestDeleteAccount}>
        <SectionCard
          title="Delete account"
          topAccent="danger"
          bodyClassName="space-y-4 p-4"
        >
          <p className="text-[12px] leading-[18px] text-ink-secondary">
            Permanently delete your MeetMesh account and all associated data, including Google
            Calendar OAuth tokens, active push watches, subscribed{' '}
            <code className="font-mono text-ink-primary">.ics</code> feeds, poll groups, synced
            polls, and preferences. This action cannot be undone.
          </p>

          <div className="max-w-sm">
            <label
              htmlFor={deletePasswordId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
              Confirm with Current Password
            </label>
            <input
              id={deletePasswordId}
              type="password"
              autoComplete="current-password"
              required
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Enter your password"
              className="input-well"
            />
          </div>

          {deleteError && <AlertNotice tone="error">{deleteError}</AlertNotice>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={deleteAccountMutation.isPending}
              className="btn btn-danger"
            >
              {deleteAccountMutation.isPending ? 'Deleting…' : 'Delete account'}
            </button>
          </div>
        </SectionCard>
      </form>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete your MeetMesh account?"
        description="This permanently stops any active Google Calendar push watches and deletes your account, OAuth tokens, subscribed calendars, poll groups, synced polls, and settings. This cannot be undone."
        confirmLabel="Permanently delete"
        destructive
        busy={deleteAccountMutation.isPending}
        onConfirm={() => void handleConfirmDeleteAccount()}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
