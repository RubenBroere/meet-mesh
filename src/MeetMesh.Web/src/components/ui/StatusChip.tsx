import type { ReactNode } from 'react';
import type { PollSlotVote, PollSyncStatus } from '../../types';

export type ChipTone = 'available' | 'maybe' | 'conflict' | 'syncing' | 'muted';

const TONE_CLASS: Record<ChipTone, string> = {
  available: 'chip-available',
  maybe: 'chip-maybe',
  conflict: 'chip-conflict',
  syncing: 'chip-syncing',
  muted: 'chip-muted',
};

interface Props {
  tone: ChipTone;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function StatusChip({ tone, children, className = '', title }: Props) {
  return (
    <span className={`chip ${TONE_CLASS[tone]} ${className}`} title={title}>
      {children}
    </span>
  );
}

export function getPollStatusChip(
  status: PollSyncStatus,
  isEnabled = true,
): { tone: ChipTone; label: string } {
  if (status === 'Archived') {
    return { tone: 'muted', label: 'Archived' };
  }
  if (!isEnabled) {
    return { tone: 'muted', label: 'Paused' };
  }
  switch (status) {
    case 'Synced':
      return { tone: 'available', label: 'Synced' };
    case 'Syncing':
      return { tone: 'syncing', label: 'Syncing' };
    case 'Pending':
      return { tone: 'syncing', label: 'Pending' };
    case 'Failed':
      return { tone: 'conflict', label: 'Failed' };
    case 'ActionRequired':
      return { tone: 'maybe', label: 'Action required' };
  }
}

export function getVoteChip(vote: PollSlotVote): { tone: ChipTone; label: string } {
  switch (vote) {
    case 'Available':
      return { tone: 'available', label: 'Available' };
    case 'Maybe':
      return { tone: 'maybe', label: 'If needed' };
    case 'Unavailable':
      return { tone: 'conflict', label: 'Unavailable' };
  }
}
