import type { ReactNode } from 'react';

export type NoticeTone = 'error' | 'warning' | 'success' | 'info';

const LEFT_BAR: Record<NoticeTone, string> = {
  error: 'border-l-conflict-bar',
  warning: 'border-l-maybe-bar',
  success: 'border-l-available-bar',
  info: 'border-l-accent',
};

const TEXT_COLOR: Record<NoticeTone, string> = {
  error: 'text-conflict-ink',
  warning: 'text-maybe-ink',
  success: 'text-available-ink',
  info: 'text-ink-primary',
};

interface Props {
  tone: NoticeTone;
  children: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  role?: 'alert' | 'status';
  className?: string;
}

export function AlertNotice({
  tone,
  children,
  actions,
  onDismiss,
  dismissLabel = 'Dismiss',
  role,
  className = '',
}: Props) {
  const effectiveRole = role ?? (tone === 'error' ? 'alert' : 'status');

  return (
    <div
      role={effectiveRole}
      className={`flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-control)] border border-border-strong border-l-[3px] bg-surface px-3 py-2 text-[12px] leading-[18px] ${LEFT_BAR[tone]} ${TEXT_COLOR[tone]} ${className}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {(actions || onDismiss) && (
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className="glyph-btn"
            >
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}
