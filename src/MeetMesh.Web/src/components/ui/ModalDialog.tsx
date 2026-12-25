import { useEffect, useId, type ReactNode } from 'react';

interface Props {
  open: boolean;
  title: string;
  tone?: 'destructive' | 'warning';
  busy?: boolean;
  role?: 'alertdialog' | 'dialog';
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

export function ModalDialog({
  open,
  title,
  tone = 'warning',
  busy = false,
  role = 'alertdialog',
  onClose,
  footer,
  children,
}: Props) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const topBorderClass =
    tone === 'destructive' ? 'border-t-2 border-t-conflict-bar' : 'border-t-2 border-t-accent';

  return (
    <div
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`w-[400px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[var(--radius-panel)] border border-border-strong bg-surface ${topBorderClass}`}
      >
        <div className="border-b border-hairline px-4 py-3">
          <h2 id={titleId} className="text-[13px] leading-[18px] font-bold text-ink-primary">
            {title}
          </h2>
        </div>

        <div id={descId} className="p-4 text-[13px] leading-[19px] text-ink-secondary">
          {children}
        </div>

        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline bg-canvas px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
