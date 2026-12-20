import { useEffect, useId, useRef, useState } from 'react';
import type { AuthUserDto } from '../types';
import { StatusChip } from './ui/StatusChip';

interface Props {
  user: AuthUserDto;
  signingOut: boolean;
  accountActive: boolean;
  onOpenAccount: () => void;
  onLogout: () => void;
}

export function AccountMenu({
  user,
  signingOut,
  accountActive,
  onOpenAccount,
  onLogout,
}: Props) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:not(:disabled)',
        );
        if (!items || items.length === 0) return;
        e.preventDefault();
        const currentIndex = Array.from(items).findIndex((el) => el === document.activeElement);
        const nextIndex =
          e.key === 'ArrowDown'
            ? (currentIndex + 1) % items.length
            : (currentIndex - 1 + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={signingOut}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={user.email}
        onClick={() => setOpen((v) => !v)}
        className={`btn btn-sm ${
          open || accountActive ? 'border-accent text-accent-text' : ''
        }`}
      >
        <span className="max-w-[110px] truncate sm:max-w-[160px]">
          {signingOut ? 'Signing out…' : user.displayName}
        </span>
        <span
          aria-hidden="true"
          className={`text-[11px] leading-none ${
            open || accountActive ? 'text-accent-text' : 'text-ink-muted'
          }`}
        >
          ▾
        </span>
      </button>

      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Account menu"
          className="absolute top-full right-0 z-40 mt-1.5 w-64 max-w-[calc(100vw-24px)] overflow-hidden rounded-[var(--radius-panel)] border border-border-strong bg-surface"
        >
          <div className="border-b border-hairline px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[13px] leading-[18px] font-bold text-ink-primary">
                {user.displayName}
              </span>
              {user.isAdmin && <StatusChip tone="syncing">Admin</StatusChip>}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] leading-[15px] text-ink-muted">
              {user.email}
            </div>
          </div>

          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenAccount();
              }}
              className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-ink-primary transition-colors hover:bg-elevated focus:bg-elevated"
            >
              <span>Account settings</span>
            </button>

            <div className="my-1 border-t border-hairline" role="separator" />

            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-ink-secondary transition-colors hover:bg-elevated hover:text-ink-primary focus:bg-elevated focus:text-ink-primary disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
