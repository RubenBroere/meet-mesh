interface Props {
  showName?: boolean;
  className?: string;
}

export function BrandMark({ showName = true, className = '' }: Props) {
  return (
    <span className={`inline-flex items-center gap-2 font-bold text-ink-primary ${className}`}>
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-chip)] bg-accent font-mono text-[12px] leading-none font-bold text-ink-on-accent"
      >
        M
      </span>
      {showName && <span className="text-[13px] tracking-tight">MeetMesh</span>}
    </span>
  );
}
