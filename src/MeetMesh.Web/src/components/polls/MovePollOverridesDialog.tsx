import { useEffect, useId, useRef } from 'react';
import { Layers } from 'lucide-react';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { describePollOverrides } from './pollTreeUtils';

interface Props {
  open: boolean;
  poll: SyncedPollDto | null;
  targetGroup: PollGroupDto | null;
  busy?: boolean;
  onUseGroupDefaults: () => void;
  onKeepOverrides: () => void;
  onCancel: () => void;
}

export function MovePollOverridesDialog({
  open,
  poll,
  targetGroup,
  busy = false,
  onUseGroupDefaults,
  onKeepOverrides,
  onCancel,
}: Props) {
  const titleId = useId();
  const descId = useId();
  const primaryButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    primaryButtonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open || !poll || !targetGroup) return null;

  const pollLabel = poll.title ?? poll.externalPollId;
  const overrides = describePollOverrides(poll);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
            <Layers className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold text-white">
              Move &ldquo;{pollLabel}&rdquo; to &ldquo;{targetGroup.name}&rdquo;?
            </h2>
            <p id={descId} className="mt-1.5 text-sm leading-relaxed text-slate-300">
              This poll has custom per-poll overrides. Choose whether to inherit{' '}
              <strong className="text-white">{targetGroup.name}</strong>&rsquo;s defaults or keep
              the poll&rsquo;s existing overrides:
            </p>
            {overrides.length > 0 && (
              <ul className="mt-2.5 space-y-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-amber-200/90">
                {overrides.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onKeepOverrides}
            className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-sm font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
          >
            Keep custom overrides
          </button>
          <button
            ref={primaryButtonRef}
            type="button"
            disabled={busy}
            onClick={onUseGroupDefaults}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {busy ? 'Moving…' : 'Use group defaults'}
          </button>
        </div>
      </div>
    </div>
  );
}
