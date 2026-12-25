import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAdminUsersQueryKey,
  useCreateUserInvite,
  useCreateUserPasswordReset,
  useDeleteAdminUser,
  useGetAdminUsers,
  useRevokeUserInvite,
  useUpdateAdminUser,
} from '../generated/endpoints/admin-users/admin-users';
import type { AdminUserDto } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { AlertNotice } from './ui/AlertNotice';
import { SectionCard } from './ui/SectionCard';
import { SlideOverSheet } from './ui/SlideOverSheet';
import { StatusChip } from './ui/StatusChip';

interface Props {
  currentUserId: string;
}

interface GeneratedLinkBanner {
  title: string;
  url: string;
  expiresAt: string;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function AdminUsersPanel({ currentUserId }: Props) {
  const queryClient = useQueryClient();
  const overviewQuery = useGetAdminUsers();
  const createInviteMutation = useCreateUserInvite();
  const revokeInviteMutation = useRevokeUserInvite();
  const updateUserMutation = useUpdateAdminUser();
  const createResetMutation = useCreateUserPasswordReset();
  const deleteUserMutation = useDeleteAdminUser();

  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteIsAdmin, setInviteIsAdmin] = useState(false);

  const [generatedLink, setGeneratedLink] = useState<GeneratedLinkBanner | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingDeleteUser, setPendingDeleteUser] = useState<AdminUserDto | null>(null);

  const inviteEmailId = useId();
  const inviteNameId = useId();
  const inviteAdminId = useId();

  const refreshOverview = () =>
    queryClient.invalidateQueries({ queryKey: getGetAdminUsersQueryKey() });

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCopied(false);

    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail) {
      setError('Email address is required.');
      return;
    }

    try {
      const res = await createInviteMutation.mutateAsync({
        data: {
          email: trimmedEmail,
          displayName: inviteDisplayName.trim() || null,
          isAdmin: inviteIsAdmin,
        },
      });
      setInviteEmail('');
      setInviteDisplayName('');
      setInviteIsAdmin(false);
      setInviteSheetOpen(false);
      setGeneratedLink({
        title: `One-time invite link for ${res.invite.email}`,
        url: res.inviteUrl,
        expiresAt: res.invite.expiresAt,
      });
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite.');
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setError(null);
    try {
      await revokeInviteMutation.mutateAsync({ inviteId });
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke invite.');
    }
  };

  const handleToggleAdmin = async (user: AdminUserDto) => {
    setError(null);
    try {
      await updateUserMutation.mutateAsync({
        userId: user.id,
        data: { isAdmin: !user.isAdmin },
      });
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin role.');
    }
  };

  const handleToggleActive = async (user: AdminUserDto) => {
    setError(null);
    try {
      await updateUserMutation.mutateAsync({
        userId: user.id,
        data: { isActive: !user.isActive },
      });
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account status.');
    }
  };

  const handleGenerateReset = async (user: AdminUserDto) => {
    setError(null);
    setCopied(false);
    try {
      const res = await createResetMutation.mutateAsync({ userId: user.id });
      setGeneratedLink({
        title: `One-time password reset link for ${user.email}`,
        url: res.resetUrl,
        expiresAt: res.expiresAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate password reset link.');
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!pendingDeleteUser) return;
    setError(null);
    try {
      await deleteUserMutation.mutateAsync({ userId: pendingDeleteUser.id });
      setPendingDeleteUser(null);
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    }
  };

  const handleCopyLink = async () => {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink.url);
      setCopied(true);
    } catch {
      setError('Could not copy automatically. Please copy the link manually.');
    }
  };

  const users = overviewQuery.data?.users ?? [];
  const pendingInvites = overviewQuery.data?.pendingInvites ?? [];

  return (
    <div className="space-y-4 p-4">
      {error && (
        <AlertNotice tone="error" onDismiss={() => setError(null)} dismissLabel="Dismiss error">
          {error}
        </AlertNotice>
      )}

      {generatedLink && (
        <div
          role="status"
          className="space-y-2.5 rounded-[var(--radius-panel)] border border-l-[3px] border-border-strong border-l-available-bar bg-surface p-3.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] font-bold text-available-ink">{generatedLink.title}</p>
              <p className="num mt-0.5 text-[12px] text-ink-secondary">
                Shown once only (only its hash is stored). Expires{' '}
                {formatDateTime(generatedLink.expiresAt)}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGeneratedLink(null)}
              aria-label="Dismiss generated link"
              className="glyph-btn"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              aria-label="Generated action link"
              value={generatedLink.url}
              onFocus={(e) => e.currentTarget.select()}
              className="input-well font-mono text-[12px] text-available-ink"
            />
            <button type="button" onClick={handleCopyLink} className="btn btn-primary shrink-0">
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </div>
      )}

      <SectionCard
        title={`Users (${users.length})`}
        actions={
          <button
            type="button"
            onClick={() => {
              setError(null);
              setInviteSheetOpen(true);
            }}
            className="btn btn-primary btn-sm"
          >
            Invite user
          </button>
        }
        bodyClassName="p-0"
      >
        {overviewQuery.isLoading ? (
          <p className="p-4 text-[13px] text-ink-muted">Loading users…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border-strong bg-well">
                  <th className="micro-heading px-4 py-2">User</th>
                  <th className="micro-heading px-4 py-2">Status</th>
                  <th className="micro-heading px-4 py-2">Last sign-in</th>
                  <th className="micro-heading px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline bg-canvas">
                {users.map((user) => {
                  const isSelf = user.id === currentUserId;
                  return (
                    <tr key={user.id} className="hover:bg-elevated">
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-ink-primary">
                            {user.displayName}
                          </span>
                          {isSelf && <StatusChip tone="muted">You</StatusChip>}
                          {user.isAdmin && <StatusChip tone="syncing">Admin</StatusChip>}
                        </div>
                        <div className="font-mono text-[11px] text-ink-muted">{user.email}</div>
                      </td>

                      <td className="px-4 py-2.5">
                        {user.isActive ? (
                          <StatusChip tone="available">Active</StatusChip>
                        ) : (
                          <StatusChip tone="conflict">Disabled</StatusChip>
                        )}
                      </td>

                      <td className="num px-4 py-2.5 font-mono text-[11px] whitespace-nowrap text-ink-secondary">
                        {formatDateTime(user.lastLoginAt)}
                      </td>

                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={!user.isActive || createResetMutation.isPending}
                            onClick={() => void handleGenerateReset(user)}
                            className="btn btn-sm"
                          >
                            Reset password
                          </button>

                          <button
                            type="button"
                            disabled={isSelf || updateUserMutation.isPending}
                            onClick={() => void handleToggleAdmin(user)}
                            className="btn btn-sm"
                          >
                            {user.isAdmin ? 'Remove admin' : 'Make admin'}
                          </button>

                          <button
                            type="button"
                            disabled={isSelf || updateUserMutation.isPending}
                            onClick={() => void handleToggleActive(user)}
                            className="btn btn-sm"
                          >
                            {user.isActive ? 'Disable' : 'Enable'}
                          </button>

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteUser(user)}
                              aria-label={`Delete ${user.displayName}`}
                              className="btn btn-danger btn-sm"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {pendingInvites.length > 0 && (
        <SectionCard
          title={`Pending invites (${pendingInvites.length})`}
          subtitle="Re-inviting the same email revokes the previous link and issues a fresh one."
          bodyClassName="p-0"
        >
          <ul className="divide-y divide-hairline bg-canvas">
            {pendingInvites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-medium text-ink-primary">{invite.email}</span>
                    {invite.isAdmin && <StatusChip tone="syncing">Admin</StatusChip>}
                  </div>
                  <p className="num text-[11px] text-ink-muted">
                    {invite.displayName ? `${invite.displayName} · ` : ''}
                    Expires {formatDateTime(invite.expiresAt)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={revokeInviteMutation.isPending}
                  onClick={() => void handleRevokeInvite(invite.id)}
                  className="btn btn-danger btn-sm"
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* Tier-2 Slide-Over Sheet: Invite User */}
      <SlideOverSheet
        open={inviteSheetOpen}
        title="Invite user"
        subtitle="Generate a single-use invite link bound to an email address."
        closeLabel="Close invite user form"
        onClose={() => setInviteSheetOpen(false)}
      >
        <form onSubmit={handleCreateInvite} className="space-y-4">
          <div>
            <label
              htmlFor={inviteEmailId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
              Email Address
            </label>
            <input
              id={inviteEmailId}
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="friend@example.com"
              className="input-well"
            />
          </div>

          <div>
            <label
              htmlFor={inviteNameId}
              className="mb-1 block text-[12px] font-medium text-ink-secondary"
            >
              Suggested name <span className="text-ink-muted">(optional)</span>
            </label>
            <input
              id={inviteNameId}
              type="text"
              maxLength={200}
              value={inviteDisplayName}
              onChange={(e) => setInviteDisplayName(e.target.value)}
              placeholder="Alex"
              className="input-well"
            />
          </div>

          <label
            htmlFor={inviteAdminId}
            className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-primary"
          >
            <input
              id={inviteAdminId}
              type="checkbox"
              checked={inviteIsAdmin}
              onChange={(e) => setInviteIsAdmin(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            Grant admin privileges
          </label>

          <div className="flex justify-end gap-2 border-t border-hairline pt-3">
            <button type="button" onClick={() => setInviteSheetOpen(false)} className="btn">
              Cancel
            </button>
            <button
              type="submit"
              disabled={createInviteMutation.isPending}
              className="btn btn-primary"
            >
              {createInviteMutation.isPending ? 'Creating…' : 'Generate invite'}
            </button>
          </div>
        </form>
      </SlideOverSheet>

      {/* Tier-3 Confirmation Dialog: Delete User */}
      <ConfirmDialog
        open={pendingDeleteUser !== null}
        title="Delete user account?"
        description={
          pendingDeleteUser
            ? `Permanently delete "${pendingDeleteUser.displayName}" (${pendingDeleteUser.email}) and all of their calendars, poll groups, and synced polls? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete user"
        destructive
        busy={deleteUserMutation.isPending}
        onConfirm={() => void handleConfirmDeleteUser()}
        onCancel={() => setPendingDeleteUser(null)}
      />
    </div>
  );
}
