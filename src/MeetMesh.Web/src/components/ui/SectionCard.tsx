import type { ReactNode } from 'react';

interface Props {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  topAccent?: 'accent' | 'danger';
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function SectionCard({
  title,
  subtitle,
  actions,
  topAccent,
  className = '',
  bodyClassName = 'p-4',
  children,
}: Props) {
  const accentClass =
    topAccent === 'danger'
      ? 'border-t-2 border-t-conflict-bar'
      : topAccent === 'accent'
        ? 'border-t-2 border-t-accent'
        : '';

  return (
    <section
      className={`overflow-hidden rounded-[var(--radius-panel)] border border-border-strong bg-surface ${accentClass} ${className}`}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-2.5">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[13px] leading-[18px] font-bold text-ink-primary">{title}</h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[12px] leading-[17px] text-ink-secondary">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
