import { useEffect, useId, type ReactNode } from 'react';

interface Props {
  open: boolean;
  title: string;
  subtitle?: string;
  side?: 'right' | 'left';
  widthClassName?: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}

export function SlideOverSheet({
  open,
  title,
  subtitle,
  side = 'right',
  widthClassName = 'w-[480px] max-w-full',
  closeLabel = 'Close panel',
  onClose,
  children,
}: Props) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isLeft = side === 'left';

  return (
    <div
      className={`scrim fixed inset-0 z-50 flex ${isLeft ? 'justify-start' : 'justify-end'}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex h-full flex-col bg-surface ${widthClassName} ${
          isLeft ? 'border-r border-border-strong' : 'border-l border-border-strong'
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="truncate text-[13px] leading-[18px] font-bold text-ink-primary"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 truncate text-[12px] text-ink-secondary">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="glyph-btn shrink-0"
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}
