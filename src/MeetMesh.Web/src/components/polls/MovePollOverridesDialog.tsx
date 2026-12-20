import { useEffect, useRef } from 'react';
import type { PollGroupDto, SyncedPollDto } from '../../types';
import { ModalDialog } from '../ui/ModalDialog';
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
  const primaryButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      primaryButtonRef.current?.focus();
    }
  }, [open]);

  if (!open || !poll || !targetGroup) return null;

  const pollLabel = poll.title ?? poll.externalPollId;
  const overrides = describePollOverrides(poll);

  return (
    <ModalDialog
      open={open}
      title={`Move "${pollLabel}" to "${targetGroup.name}"?`}
      tone="warning"
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onCancel} className="btn">
            Cancel
          </button>
          <button type="button" disabled={busy} onClick={onKeepOverrides} className="btn">
            Keep custom overrides
          </button>
          <button
            ref={primaryButtonRef}
            type="button"
            disabled={busy}
            onClick={onUseGroupDefaults}
            className="btn btn-primary"
          >
            {busy ? 'Moving…' : 'Use group defaults'}
          </button>
        </>
      }
    >
      <p>
        This poll has custom per-poll overrides. Choose whether to inherit{' '}
        <strong className="text-ink-primary">{targetGroup.name}</strong>&rsquo;s defaults or keep
        the poll&rsquo;s existing overrides:
      </p>
      {overrides.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-[var(--radius-control)] border border-hairline bg-canvas px-3 py-2 text-[12px] text-maybe-ink">
          {overrides.map((item) => (
            <li key={item}>· {item}</li>
          ))}
        </ul>
      )}
    </ModalDialog>
  );
}
