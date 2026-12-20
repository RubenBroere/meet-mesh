import type { ReactNode } from 'react';

export interface KeyValueItem {
  label: string;
  value: ReactNode;
  mono?: boolean;
}

interface Props {
  items: KeyValueItem[];
  className?: string;
}

export function KeyValueList({ items, className = '' }: Props) {
  return (
    <dl className={`kv-box ${className}`}>
      {items.map((item) => (
        <div key={item.label} className="kv-row">
          <dt className="shrink-0 text-ink-secondary">{item.label}</dt>
          <dd
            className={`min-w-0 text-right text-ink-primary ${
              item.mono ? 'font-mono text-[11px] num' : 'num'
            }`}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
