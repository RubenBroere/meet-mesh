import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  KeyRound,
  Mail,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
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

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteIsAdmin, setInviteIsAdmin] = useState(false);

  const [generatedLink, setGeneratedLink] = useState<GeneratedLinkBanner | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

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

  const handleDeleteUser = async (userId: string) => {
    setError(null);
    try {
      await deleteUserMutation.mutateAsync({ userId });
      setConfirmDeleteUserId(null);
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
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="rounded p-1 text-rose-300 hover:bg-rose-900/40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {generatedLink && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-sm text-emerald-100"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-emerald-200">{generatedLink.title}</p>
              <p className="mt-0.5 text-xs text-emerald-300/80">
                Shown once only (only its hash is stored). Expires {formatDateTime(generatedLink.expiresAt)}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setGeneratedLink(null)}
              aria-label="Dismiss generated link"
              className="rounded p-1 text-emerald-300 hover:bg-emerald-900/40"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              aria-label="Generated action link"
              value={generatedLink.url}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border border-emerald-500/30 bg-slate-950 px-3 py-2 font-mono text-xs text-emerald-200"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Link
                </>
              )}
            </button>
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreateInvite}
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <UserPlus className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
          Invite User
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Generate a single-use invite link bound to an email address and share it directly.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor={inviteEmailId} className="mb-1 block text-xs font-medium text-slate-300">
              Email Address
            </label>
            <input
              id={inviteEmailId}
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="friend@example.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={inviteNameId} className="mb-1 block text-xs font-medium text-slate-300">
              Suggested Name <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id={inviteNameId}
              type="text"
              maxLength={200}
              value={inviteDisplayName}
              onChange={(e) => setInviteDisplayName(e.target.value)}
              placeholder="Alex"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-end justify-between gap-3">
            <label
              htmlFor={inviteAdminId}
              className="inline-flex cursor-pointer items-center gap-2 py-2 text-xs font-medium text-slate-300"
            >
              <input
                id={inviteAdminId}
                type="checkbox"
                checked={inviteIsAdmin}
                onChange={(e) => setInviteIsAdmin(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-indigo-600 focus:ring-indigo-500"
              />
              Grant Admin
            </label>

            <button
              type="submit"
              disabled={createInviteMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {createInviteMutation.isPending ? 'Creating…' : 'Generate Invite'}
            </button>
          </div>
        </div>
      </form>

      {pendingInvites.length > 0 && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Mail className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
            Pending Invites ({pendingInvites.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Re-inviting the same email revokes the previous link and issues a fresh one.
          </p>

          <ul className="mt-4 divide-y divide-slate-800">
            {pendingInvites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-white">{invite.email}</span>
                    {invite.isAdmin && (
                      <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                        Admin
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    {invite.displayName ? `${invite.displayName} · ` : ''}
                    Expires {formatDateTime(invite.expiresAt)}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={revokeInviteMutation.isPending}
                  onClick={() => void handleRevokeInvite(invite.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <Users className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
          Users ({users.length})
        </h2>

        {overviewQuery.isLoading ? (
          <p className="mt-4 text-sm text-slate-400">Loading users…</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-800">
            {users.map((user) => {
              const isSelf = user.id === currentUserId;
              const confirmingDelete = confirmDeleteUserId === user.id;

              return (
                <li
                  key={user.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-white">{user.displayName}</span>
                      {isSelf && (
                        <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                          You
                        </span>
                      )}
                      {user.isAdmin && (
                        <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                          Admin
                        </span>
                      )}
                      {!user.isActive && (
                        <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                          Disabled
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      {user.email} · Last sign-in: {formatDateTime(user.lastLoginAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!user.isActive || createResetMutation.isPending}
                      onClick={() => void handleGenerateReset(user)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      Reset Password
                    </button>

                    <button
                      type="button"
                      disabled={isSelf || updateUserMutation.isPending}
                      onClick={() => void handleToggleAdmin(user)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    >
                      {user.isAdmin ? (
                        <>
                          <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove Admin
                        </>
                      ) : (
                        <>
                          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                          Make Admin
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isSelf || updateUserMutation.isPending}
                      onClick={() => void handleToggleActive(user)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                    >
                      {user.isActive ? (
                        <>
                          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                          Disable
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Enable
                        </>
                      )}
                    </button>

                    {!isSelf &&
                      (confirmingDelete ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deleteUserMutation.isPending}
                            onClick={() => void handleDeleteUser(user.id)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUserId(null)}
                            className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUserId(user.id)}
                          aria-label={`Delete ${user.displayName}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
                        </button>
                      ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
