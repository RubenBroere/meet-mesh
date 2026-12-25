import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createQueryClient } from '../api/queryClient';
import { AccountSettingsSection } from '../components/AccountSettingsSection';
import { AdminUsersPanel } from '../components/AdminUsersPanel';
import { parseHashToken } from '../components/TokenActionView';

describe('Built-in authentication & admin users UI', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/login');
    vi.restoreAllMocks();
  });

  it('parses #invite= and #reset= hash tokens cleanly', () => {
    expect(parseHashToken('#invite=abc-123')).toEqual({ kind: 'invite', token: 'abc-123' });
    expect(parseHashToken('#reset=xyz_789')).toEqual({ kind: 'reset', token: 'xyz_789' });
    expect(parseHashToken('')).toBeNull();
    expect(parseHashToken('#other=1')).toBeNull();
  });

  it('renders login form at `/login` and surfaces invalid credentials error', async () => {
    window.history.replaceState(null, '', '/login');

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/me')) {
        return Promise.resolve(
          new Response(JSON.stringify({ authenticated: false }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }

      if (url.includes('/api/auth/login')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Invalid email or password.' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }

      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    const emailInput = await screen.findByLabelText('Email');
    const passwordInput = screen.getByLabelText('Password');

    fireEvent.change(emailInput, { target: { value: 'alice@meet-mesh.local' } });
    fireEvent.change(passwordInput, { target: { value: 'wrong-password-1234' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
  });

  it('renders invite acceptance view from /login#invite= hash token and validates password length', async () => {
    window.history.replaceState(null, '', '/login#invite=demo-invite-token');

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/tokens/validate')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              purpose: 'Invite',
              email: 'friend@example.com',
              displayName: 'Alex',
              expiresAt: '2026-12-22T12:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      return Promise.resolve(
        new Response(JSON.stringify({ authenticated: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('friend@example.com')).toBeInTheDocument();
    expect(screen.getByLabelText('Display Name')).toHaveValue('Alex');

    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('at least 12 characters');
  });

  it('allows admins to generate one-time invite links and disables self-destructive actions', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/admin/users') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              users: [
                {
                  id: 'admin-1',
                  email: 'alice@meet-mesh.local',
                  displayName: 'Alice Admin',
                  isAdmin: true,
                  isActive: true,
                  createdAt: '2026-12-10T10:00:00Z',
                  lastLoginAt: '2026-12-19T10:00:00Z',
                },
                {
                  id: 'user-2',
                  email: 'bob@meet-mesh.local',
                  displayName: 'Bob Host',
                  isAdmin: false,
                  isActive: true,
                  createdAt: '2026-12-11T10:00:00Z',
                  lastLoginAt: null,
                },
              ],
              pendingInvites: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      if (url.endsWith('/api/admin/users/invites') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              invite: {
                id: 'inv-1',
                email: 'charlie@example.com',
                displayName: 'Charlie',
                isAdmin: false,
                createdAt: '2026-12-19T12:00:00Z',
                expiresAt: '2026-12-22T12:00:00Z',
              },
              inviteUrl: 'https://meet-mesh.example.com/login#invite=secret-token-value',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }

      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <AdminUsersPanel currentUserId="admin-1" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Alice Admin')).toBeInTheDocument();
    expect(screen.getByText('Bob Host')).toBeInTheDocument();

    // Admin's own row should not expose a delete button
    expect(screen.queryByRole('button', { name: 'Delete Alice Admin' })).not.toBeInTheDocument();
    const deleteBobBtn = screen.getByRole('button', { name: 'Delete Bob Host' });
    expect(deleteBobBtn).toBeInTheDocument();

    // Deleting a user opens a Tier-3 confirmation dialog
    fireEvent.click(deleteBobBtn);
    const deleteDialog = screen.getByRole('alertdialog');
    expect(deleteDialog).toHaveTextContent(/Bob Host/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // Open Invite user Tier-2 sheet and generate invite link
    fireEvent.click(screen.getByRole('button', { name: /invite user/i }));
    fireEvent.change(screen.getByLabelText('Email Address'), {
      target: { value: 'charlie@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /generate invite/i }));

    await waitFor(() =>
      expect(screen.getByLabelText('Generated action link')).toHaveValue(
        'https://meet-mesh.example.com/login#invite=secret-token-value',
      ),
    );
  });

  it('supports self-service account deletion with password confirmation dialog', async () => {
    const onAccountDeleted = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/account/delete') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(JSON.stringify({ deleted: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }

      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <AccountSettingsSection
          user={{
            id: 'user-2',
            email: 'bob@meet-mesh.local',
            displayName: 'Bob Host',
            isAdmin: false,
            accentTheme: 'SoftClay',
          }}
          onAccountDeleted={onAccountDeleted}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('Confirm with Current Password'), {
      target: { value: 'bob-dev-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^delete account$/i }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/delete your meetmesh account/i);
    fireEvent.click(screen.getByRole('button', { name: /permanently delete/i }));

    await waitFor(() => expect(onAccountDeleted).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/account/delete'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('renders all 10 accent themes in Appearance and persists selection immediately on click', async () => {
    delete document.documentElement.dataset.accent;
    window.localStorage.clear();
    document.head.innerHTML = `<link rel="icon" type="image/svg+xml" href="initial" />`;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/account/theme') && init?.method === 'PUT') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'user-2',
              email: 'bob@meet-mesh.local',
              displayName: 'Bob Host',
              isAdmin: false,
              accentTheme: 'OliveSage',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <AccountSettingsSection
          user={{
            id: 'user-2',
            email: 'bob@meet-mesh.local',
            displayName: 'Bob Host',
            isAdmin: false,
            accentTheme: 'SoftClay',
          }}
        />
      </QueryClientProvider>,
    );

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(10);
    expect(screen.getByRole('radio', { name: /soft clay/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    const oliveRadio = screen.getByRole('radio', { name: /olive sage/i });
    fireEvent.click(oliveRadio);

    expect(oliveRadio).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.accent).toBe('OliveSage');

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/account/theme'),
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ accentTheme: 'OliveSage' }),
        }),
      ),
    );
  });

  it('rolls back accent theme and shows an error alert if saving fails', async () => {
    delete document.documentElement.dataset.accent;
    window.localStorage.clear();

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/account/theme') && init?.method === 'PUT') {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Theme save failed.' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <AccountSettingsSection
          user={{
            id: 'user-2',
            email: 'bob@meet-mesh.local',
            displayName: 'Bob Host',
            isAdmin: false,
            accentTheme: 'SoftClay',
          }}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('radio', { name: /steel blue/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Theme save failed.');
    expect(screen.getByRole('radio', { name: /soft clay/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(document.documentElement.dataset.accent).toBeUndefined();
  });
});
