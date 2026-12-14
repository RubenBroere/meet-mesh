import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Check,
  Filter,
  Globe,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { invalidateCalendarsAndPolls } from '../../api/queryClient';
import {
  useCreateSubscription,
  useDeleteSubscription,
  useSyncSubscription,
  useUpdateSubscription,
} from '../../generated/endpoints/calendars/calendars';
import type { CalendarFilterConfig, SubscribedCalendarDto } from '../../types';
import {
  CalendarFilterEditor,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from '../CalendarFilterEditor';
import { ConfirmDialog } from '../ConfirmDialog';

interface Props {
  subscriptions: SubscribedCalendarDto[];
}

export function SubscribedCalendarsSection({ subscriptions }: Props) {
  const queryClient = useQueryClient();
  const createSubscriptionMutation = useCreateSubscription();
  const updateSubscriptionMutation = useUpdateSubscription();
  const syncSubscriptionMutation = useSyncSubscription();
  const deleteSubscriptionMutation = useDeleteSubscription();
  const [subName, setSubName] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subBusy, setSubBusy] = useState(false);
  const [subMessage, setSubMessage] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [syncingSubId, setSyncingSubId] = useState<string | null>(null);
  const [busySubIds, setBusySubIds] = useState<Set<string>>(new Set());

  const [renamingSubId, setRenamingSubId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [editingSubFilterId, setEditingSubFilterId] = useState<string | null>(null);
  const [subFilterDraft, setSubFilterDraft] = useState<CalendarFilterConfig | null>(null);
  const [savingSubFilter, setSavingSubFilter] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<SubscribedCalendarDto | null>(null);

  const nameInputId = useId();
  const urlInputId = useId();

  const markSubBusy = (id: string, busy: boolean) => {
    setBusySubIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleSubscribeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubBusy(true);
    setSubError(null);
    setSubMessage(null);
    try {
      const created = await createSubscriptionMutation.mutateAsync({
        data: {
          name: subName.trim(),
          feedUrl: subUrl.trim(),
        },
      });
      setSubName('');
      setSubUrl('');
      await invalidateCalendarsAndPolls(queryClient);
      setSubMessage(
        `Subscribed to "${created.name}" (${created.lastEventCount} events parsed) and queued active polls for re-sync.`,
      );
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Could not subscribe to calendar URL.');
    } finally {
      setSubBusy(false);
    }
  };

  const handleToggleSubscription = async (sub: SubscribedCalendarDto) => {
    setSubError(null);
    markSubBusy(sub.id, true);
    try {
      await updateSubscriptionMutation.mutateAsync({
        id: sub.id,
        data: { isEnabled: !sub.isEnabled },
      });
      await invalidateCalendarsAndPolls(queryClient);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to update subscription.');
    } finally {
      markSubBusy(sub.id, false);
    }
  };

  const handleSaveRename = async (subId: string) => {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setSubError('Calendar name cannot be empty.');
      return;
    }

    setSubError(null);
    markSubBusy(subId, true);
    try {
      await updateSubscriptionMutation.mutateAsync({
        id: subId,
        data: { name: trimmed },
      });
      setRenamingSubId(null);
      setRenameDraft('');
      await invalidateCalendarsAndPolls(queryClient);
      setSubMessage(`Renamed calendar to "${trimmed}".`);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to rename subscription.');
    } finally {
      markSubBusy(subId, false);
    }
  };

  const toggleSubFilterEditor = (sub: SubscribedCalendarDto) => {
    if (editingSubFilterId === sub.id) {
      setEditingSubFilterId(null);
      setSubFilterDraft(null);
      return;
    }

    setEditingSubFilterId(sub.id);
    setSubFilterDraft({
      includeEventRegex: sub.includeEventRegex,
      excludeEventRegex: sub.excludeEventRegex,
      eventFilterFields: sub.eventFilterFields,
      ignoreAllDayEvents: sub.ignoreAllDayEvents,
    });
    setSubError(null);
  };

  const handleSaveSubFilter = async (subId: string) => {
    if (!subFilterDraft) return;
    setSavingSubFilter(true);
    setSubError(null);
    setSubMessage(null);
    try {
      await updateSubscriptionMutation.mutateAsync({
        id: subId,
        data: {
          includeEventRegex: subFilterDraft.includeEventRegex?.trim() ?? '',
          excludeEventRegex: subFilterDraft.excludeEventRegex?.trim() ?? '',
          eventFilterFields: subFilterDraft.eventFilterFields,
          ignoreAllDayEvents: subFilterDraft.ignoreAllDayEvents,
        },
      });
      setEditingSubFilterId(null);
      setSubFilterDraft(null);
      await invalidateCalendarsAndPolls(queryClient);
      setSubMessage('Global filter saved for subscribed calendar and active polls queued for re-sync.');
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to save calendar filter.');
    } finally {
      setSavingSubFilter(false);
    }
  };

  const handleSyncSubscription = async (subId: string) => {
    setSyncingSubId(subId);
    setSubError(null);
    setSubMessage(null);
    try {
      const updated = await syncSubscriptionMutation.mutateAsync({ id: subId });
      await invalidateCalendarsAndPolls(queryClient);
      if (updated.lastError) {
        setSubError(`Feed error on "${updated.name}": ${updated.lastError}`);
      } else {
        setSubMessage(`Refreshed "${updated.name}" (${updated.lastEventCount} events parsed).`);
      }
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to refresh subscription.');
    } finally {
      setSyncingSubId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const subId = pendingDelete.id;
    setSubError(null);
    markSubBusy(subId, true);
    try {
      await deleteSubscriptionMutation.mutateAsync({ id: subId });
      if (editingSubFilterId === subId) {
        setEditingSubFilterId(null);
        setSubFilterDraft(null);
      }
      if (renamingSubId === subId) {
        setRenamingSubId(null);
        setRenameDraft('');
      }
      setPendingDelete(null);
      await invalidateCalendarsAndPolls(queryClient);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to delete subscription.');
    } finally {
      markSubBusy(subId, false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Globe className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          Subscribed URL Calendars (iCal / .ics)
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Subscribe to any public or secret iCalendar feed (<code className="text-slate-300">https://...ics</code> or{' '}
          <code className="text-slate-300">webcal://...</code>) from Outlook, Apple iCloud, Fastmail, Nextcloud, or Google secret ICS URLs. Configure global event filters per feed or override them inside Poll Groups.
        </p>
      </div>

      <form onSubmit={handleSubscribeUrl} className="mt-4 grid gap-3 sm:grid-cols-12">
        <div className="sm:col-span-4">
          <label htmlFor={nameInputId} className="mb-1 block text-xs font-medium text-slate-300">
            Calendar Name
          </label>
          <input
            id={nameInputId}
            type="text"
            maxLength={200}
            value={subName}
            onChange={(e) => setSubName(e.target.value)}
            placeholder="e.g. Work Outlook, Apple iCloud"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            required
          />
        </div>
        <div className="sm:col-span-6">
          <label htmlFor={urlInputId} className="mb-1 block text-xs font-medium text-slate-300">
            iCalendar Feed URL
          </label>
          <input
            id={urlInputId}
            type="text"
            maxLength={2048}
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
            placeholder="https://calendar.example.com/feed.ics or webcal://..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            required
          />
        </div>
        <div className="flex items-end sm:col-span-2">
          <button
            type="submit"
            disabled={subBusy}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {subBusy ? 'Adding…' : 'Subscribe'}
          </button>
        </div>
      </form>

      {subMessage && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300"
        >
          {subMessage}
        </div>
      )}
      {subError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
        >
          {subError}
        </div>
      )}

      {subscriptions.length === 0 ? (
        <div className="mt-5 rounded-lg border border-dashed border-slate-800 py-8 text-center text-sm text-slate-500">
          No URL calendars subscribed yet. Add an <code className="text-slate-400">.ics</code> or{' '}
          <code className="text-slate-400">webcal://</code> link above to include external calendars alongside (or instead of) Google Calendar.
        </div>
      ) : (
        <div className="mt-5 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50">
          {subscriptions.map((sub) => {
            const isRefreshing = syncingSubId === sub.id;
            const isBusy = busySubIds.has(sub.id);
            const isRenaming = renamingSubId === sub.id;
            const filterBadges = summarizeCalendarFilter(sub);
            const isEditingFilter = editingSubFilterId === sub.id && subFilterDraft !== null;

            return (
              <div key={sub.id} className="px-4 py-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <input
                      type="checkbox"
                      disabled={isBusy}
                      aria-label={`Enable subscribed calendar ${sub.name}`}
                      checked={sub.isEnabled}
                      onChange={() => void handleToggleSubscription(sub)}
                      className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500 disabled:opacity-50"
                    />
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={200}
                            aria-label={`Rename ${sub.name}`}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label="Save new calendar name"
                            onClick={() => void handleSaveRename(sub.id)}
                            className="rounded-md bg-indigo-600 p-1 text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename"
                            onClick={() => {
                              setRenamingSubId(null);
                              setRenameDraft('');
                            }}
                            className="rounded-md border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-100">{sub.name}</span>
                          {sub.lastError ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/30">
                              <AlertCircle className="h-3 w-3" aria-hidden="true" />
                              Fetch Error
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                              {sub.lastEventCount} events
                            </span>
                          )}
                        </div>
                      )}
                      <div className="truncate font-mono text-xs text-slate-500" title={sub.feedUrl}>
                        {sub.feedUrl}
                      </div>
                      {filterBadges.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {filterBadges.map((badge) => (
                            <span
                              key={badge}
                              className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300 ring-1 ring-indigo-500/25"
                            >
                              {badge}
                            </span>
                          ))}
                        </div>
                      )}
                      {sub.lastError ? (
                        <p className="mt-1 text-xs text-rose-300">{sub.lastError}</p>
                      ) : (
                        sub.lastSyncedAt && (
                          <p className="mt-0.5 text-xs text-slate-500">
                            Last fetched {new Date(sub.lastSyncedAt).toLocaleString()}
                          </p>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Rename ${sub.name}`}
                      onClick={() => {
                        setRenamingSubId(sub.id);
                        setRenameDraft(sub.name);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                      title="Rename calendar"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-expanded={isEditingFilter}
                      onClick={() => toggleSubFilterEditor(sub)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        hasActiveCalendarFilter(sub) || isEditingFilter
                          ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                      Filter
                    </button>
                    <button
                      type="button"
                      disabled={isRefreshing || isBusy}
                      onClick={() => void handleSyncSubscription(sub.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                      title="Refresh iCalendar feed now"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      Refresh
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Delete subscribed calendar ${sub.name}`}
                      onClick={() => setPendingDelete(sub)}
                      className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-50"
                      title="Remove subscription"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {isEditingFilter && subFilterDraft && (
                  <div className="mt-3 space-y-3 rounded-lg border border-slate-800 bg-slate-900/90 p-3.5">
                    <CalendarFilterEditor
                      compact
                      value={subFilterDraft}
                      onChange={setSubFilterDraft}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSubFilterDraft({
                            includeEventRegex: null,
                            excludeEventRegex: null,
                            eventFilterFields: 'SummaryOnly',
                            ignoreAllDayEvents: false,
                          })
                        }
                        className="text-xs text-slate-400 hover:text-slate-200"
                      >
                        Reset filter
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSubFilterId(null);
                            setSubFilterDraft(null);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingSubFilter}
                          onClick={() => void handleSaveSubFilter(sub.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          {savingSubFilter ? 'Saving…' : 'Save Filter'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Remove subscribed calendar?"
        description={
          pendingDelete
            ? `Remove "${pendingDelete.name}"? Active polls will re-sync without busy events from this feed.`
            : ''
        }
        confirmLabel="Remove Subscription"
        busy={pendingDelete !== null && busySubIds.has(pendingDelete.id)}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}
