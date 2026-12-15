import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { CalendarConnectionSummary } from '../../types';
import { CalendarPanel } from '../CalendarPanel';

interface Props {
  open: boolean;
  summary: CalendarConnectionSummary | null;
  oauthError: string | null;
  onDismissOAuthError: () => void;
  onClose: () => void;
}

export function CalendarSourcesDrawer({
  open,
  summary,
  oauthError,
  onDismissOAuthError,
  onClose,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/75 backdrop-blur-xs"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Calendar Sources"
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">Calendar Sources</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calendar sources"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <CalendarPanel
            summary={summary}
            oauthError={oauthError}
            onDismissOAuthError={onDismissOAuthError}
          />
        </div>
      </aside>
    </div>
  );
}
