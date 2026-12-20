import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateCalendarsAndPolls } from '../../api/queryClient';
import {
  useCreateSubscription,
  useDeleteSubscription,
  useSyncSubscription,
  useUpdateSubscription,
} from '../../generated/endpoints/calendars/calendars';
import type { CalendarFilterConfig, SubscribedCalendarDto } from '../../types';
import {
  CalendarFilterEditorBox,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from '../CalendarFilterEditor';
import { ConfirmDialog } from '../ConfirmDialog';
import { AlertNotice } from '../ui/AlertNotice';
import { SectionCard } from '../ui/SectionCard';
import { StatusChip } from '../ui/StatusChip';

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
      setSubMessage(
        'Global filter saved for subscribed calendar and active polls queued for re-sync.',
      );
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
    <SectionCard
      title="Calendar feeds (.ics)"
      subtitle="Add any .ics or webcal:// URL (Outlook, iCloud, Fastmail, Nextcloud)."
      bodyClassName="space-y-4 p-4"
    >
      <form onSubmit={handleSubscribeUrl} className="grid gap-3 sm:grid-cols-12">
        <div className="sm:col-span-4">
          <label
            htmlFor={nameInputId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            Calendar name
          </label>
          <input
            id={nameInputId}
            type="text"
            maxLength={200}
            value={subName}
            onChange={(e) => setSubName(e.target.value)}
            placeholder="e.g. Work Outlook"
            className="input-well"
            required
          />
        </div>
        <div className="sm:col-span-6">
          <label
            htmlFor={urlInputId}
            className="mb-1 block text-[12px] font-medium text-ink-secondary"
          >
            iCalendar feed URL
          </label>
          <input
            id={urlInputId}
            type="text"
            maxLength={2048}
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
            placeholder="https://calendar.example.com/feed.ics or webcal://..."
            className="input-well font-mono text-[12px]"
            required
          />
        </div>
        <div className="flex items-end sm:col-span-2">
          <button type="submit" disabled={subBusy} className="btn btn-primary w-full">
            {subBusy ? 'Adding…' : 'Subscribe'}
          </button>
        </div>
      </form>

      {subMessage && <AlertNotice tone="success">{subMessage}</AlertNotice>}
      {subError && <AlertNotice tone="error">{subError}</AlertNotice>}

      {subscriptions.length === 0 ? (
        <div className="rounded-[var(--radius-control)] border border-hairline bg-canvas py-6 text-center text-[12px] text-ink-muted">
          No calendar feeds subscribed yet.
        </div>
      ) : (
        <div className="divide-y divide-hairline overflow-hidden rounded-[var(--radius-control)] border border-hairline bg-canvas">
          {subscriptions.map((sub) => {
            const isRefreshing = syncingSubId === sub.id;
            const isBusy = busySubIds.has(sub.id);
            const isRenaming = renamingSubId === sub.id;
            const filterBadges = summarizeCalendarFilter(sub);
            const isEditingFilter = editingSubFilterId === sub.id && subFilterDraft !== null;

            return (
              <div key={sub.id} className="px-3.5 py-3">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      disabled={isBusy}
                      aria-label={`Enable subscribed calendar ${sub.name}`}
                      checked={sub.isEnabled}
                      onChange={() => void handleToggleSubscription(sub)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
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
                            className="input-well !h-7 !w-48 text-[12px]"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label="Save new calendar name"
                            onClick={() => void handleSaveRename(sub.id)}
                            className="btn btn-primary btn-sm"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename"
                            onClick={() => {
                              setRenamingSubId(null);
                              setRenameDraft('');
                            }}
                            className="btn btn-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-ink-primary">
                            {sub.name}
                          </span>
                          {sub.lastError ? (
                            <StatusChip tone="conflict">Fetch error</StatusChip>
                          ) : (
                            <StatusChip tone="available">{sub.lastEventCount} events</StatusChip>
                          )}
                        </div>
                      )}
                      <div
                        className="truncate font-mono text-[11px] text-ink-muted"
                        title={sub.feedUrl}
                      >
                        {sub.feedUrl}
                      </div>
                      {filterBadges.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {filterBadges.map((badge) => (
                            <span
                              key={badge}
                              className="rounded-[var(--radius-chip)] border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-accent-text"
                            >
                              {badge}
                            </span>
                          ))}
                        </div>
                      )}
                      {sub.lastError ? (
                        <p className="mt-1 text-[12px] text-conflict-ink">{sub.lastError}</p>
                      ) : (
                        sub.lastSyncedAt && (
                          <p className="mt-0.5 text-[11px] text-ink-muted num">
                            Last fetched {new Date(sub.lastSyncedAt).toLocaleString()}
                          </p>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Rename ${sub.name}`}
                      onClick={() => {
                        setRenamingSubId(sub.id);
                        setRenameDraft(sub.name);
                      }}
                      className="btn btn-sm"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      aria-expanded={isEditingFilter}
                      onClick={() => toggleSubFilterEditor(sub)}
                      className={`btn btn-sm ${
                        hasActiveCalendarFilter(sub) || isEditingFilter
                          ? 'border-accent text-accent-text'
                          : ''
                      }`}
                    >
                      Filter
                    </button>
                    <button
                      type="button"
                      disabled={isRefreshing || isBusy}
                      onClick={() => void handleSyncSubscription(sub.id)}
                      className="btn btn-sm"
                      title="Refresh iCalendar feed now"
                    >
                      {isRefreshing ? 'Refreshing…' : 'Refresh'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Delete subscribed calendar ${sub.name}`}
                      onClick={() => setPendingDelete(sub)}
                      className="btn btn-danger btn-sm"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                {isEditingFilter && subFilterDraft && (
                  <CalendarFilterEditorBox
                    value={subFilterDraft}
                    saving={savingSubFilter}
                    onChange={setSubFilterDraft}
                    onCancel={() => {
                      setEditingSubFilterId(null);
                      setSubFilterDraft(null);
                    }}
                    onSave={() => void handleSaveSubFilter(sub.id)}
                  />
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
        confirmLabel="Remove subscription"
        busy={pendingDelete !== null && busySubIds.has(pendingDelete.id)}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </SectionCard>
  );
}
