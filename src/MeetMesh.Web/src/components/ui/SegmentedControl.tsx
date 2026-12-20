export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface Props<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  mode?: 'tabs' | 'toggle';
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  mode = 'toggle',
  className = '',
}: Props<T>) {
  return (
    <div
      role={mode === 'tabs' ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      className={`segmented ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role={mode === 'tabs' ? 'tab' : undefined}
            aria-selected={mode === 'tabs' ? active : undefined}
            aria-pressed={mode === 'toggle' ? active : undefined}
            onClick={() => onChange(opt.value)}
            className={`segmented-btn ${active ? 'segmented-btn-active' : ''}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
