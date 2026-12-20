import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateCalendarsAndPolls } from '../../api/queryClient';
import {
  useDisconnectCalendar,
  useRefreshCalendars,
  useRenewWatches,
  useUpdateCalendarSelection,
  useUpdateGoogleCalendarFilter,
} from '../../generated/endpoints/calendars/calendars';
import type {
  CalendarConnectionSummary,
  CalendarFilterConfig,
  MonitoredCalendarDto,
} from '../../types';
import {
  CalendarFilterEditorBox,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from '../CalendarFilterEditor';
import { ConfirmDialog } from '../ConfirmDialog';
import { AlertNotice } from '../ui/AlertNotice';
import { SectionCard } from '../ui/SectionCard';
import { StatusChip } from '../ui/StatusChip';

type GoogleBusyAction = 'refresh' | 'save' | 'renew' | 'disconnect' | null;

interface Props {
  summary: CalendarConnectionSummary | null;
  oauthError: string | null;
  onDismissOAuthError: () => void;
}

export function GoogleCalendarsSection({
  summary,
  oauthError,
  onDismissOAuthError,
}: Props) {
  const queryClient = useQueryClient();
  const refreshCalendarsMutation = useRefreshCalendars();
  const updateSelectionMutation = useUpdateCalendarSelection();
  const renewWatchesMutation = useRenewWatches();
  const disconnectCalendarMutation = useDisconnectCalendar();
  const updateFilterMutation = useUpdateGoogleCalendarFilter();
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null);
  const [busyAction, setBusyAction] = useState<GoogleBusyAction>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const [editingGoogleFilterId, setEditingGoogleFilterId] = useState<string | null>(null);
  const [googleFilterDraft, setGoogleFilterDraft] = useState<CalendarFilterConfig | null>(null);
  const [savingGoogleFilter, setSavingGoogleFilter] = useState(false);

  const savedSelected =
    summary?.calendars.filter((c) => c.isEnabled).map((c) => c.googleCalendarId) ?? [];
  const effectiveSelected = selectedIds ?? savedSelected;
  const hasUnsavedSelection =
    selectedIds !== null &&
    (selectedIds.length !== savedSelected.length ||
      selectedIds.some((id) => !savedSelected.includes(id)));

  const [mountedAt] = useState(() => Date.now());
  const isAnyBusy = busyAction !== null;
  const isGoogleOAuthConfigured = summary?.isGoogleOAuthConfigured ?? true;
  const needsWatchRenewal = Boolean(
    summary?.calendars.some(
      (c) =>
        c.isEnabled &&
        (!c.hasActiveWebhook ||
          (c.webhookExpiresAt !== null &&
            new Date(c.webhookExpiresAt).getTime() - mountedAt < 24 * 60 * 60 * 1000)),
    ),
  );

  const toggleCalendar = (calId: string) => {
    const set = new Set(effectiveSelected);
    if (set.has(calId)) set.delete(calId);
    else set.add(calId);
    setSelectedIds(Array.from(set));
  };

  const handleConnectGoogle = () => {
    window.location.href = '/api/calendars/connect';
  };

  const handleRefreshGoogleList = async () => {
    setBusyAction('refresh');
    setError(null);
    setMessage(null);
    try {
      await refreshCalendarsMutation.mutateAsync();
      setSelectedIds(null);
      await invalidateCalendarsAndPolls(queryClient);
      setMessage('Refreshed calendar list from Google.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to refresh calendars.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSelection = async () => {
    setBusyAction('save');
    setError(null);
    setMessage(null);
    try {
      await updateSelectionMutation.mutateAsync({
        data: { enabledCalendarIds: effectiveSelected },
      });
      setSelectedIds(null);
      await invalidateCalendarsAndPolls(queryClient);
      setMessage('Monitored Google calendars saved and active polls queued for re-sync.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update calendars.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRenewWatches = async () => {
    setBusyAction('renew');
    setError(null);
    setMessage(null);
    try {
      const res = await renewWatchesMutation.mutateAsync();
      await invalidateCalendarsAndPolls(queryClient);
      setMessage(`Renewed ${res.renewed} Google Calendar push watch channel(s).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to renew watches.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDisconnect = async () => {
    setBusyAction('disconnect');
    setError(null);
    setMessage(null);
    try {
      await disconnectCalendarMutation.mutateAsync();
      setSelectedIds(null);
      setConfirmDisconnectOpen(false);
      await invalidateCalendarsAndPolls(queryClient);
      setMessage('Google Calendar disconnected.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to disconnect.');
    } finally {
      setBusyAction(null);
    }
  };

  const toggleGoogleFilterEditor = (cal: MonitoredCalendarDto) => {
    if (editingGoogleFilterId === cal.id) {
      setEditingGoogleFilterId(null);
      setGoogleFilterDraft(null);
      return;
    }

    setEditingGoogleFilterId(cal.id);
    setGoogleFilterDraft({
      includeEventRegex: cal.includeEventRegex,
      excludeEventRegex: cal.excludeEventRegex,
      eventFilterFields: cal.eventFilterFields,
      ignoreAllDayEvents: cal.ignoreAllDayEvents,
    });
    setError(null);
  };

  const handleSaveGoogleFilter = async (calId: string) => {
    if (!googleFilterDraft) return;
    setSavingGoogleFilter(true);
    setError(null);
    setMessage(null);
    try {
      await updateFilterMutation.mutateAsync({
        id: calId,
        data: {
          includeEventRegex: googleFilterDraft.includeEventRegex?.trim() || null,
          excludeEventRegex: googleFilterDraft.excludeEventRegex?.trim() || null,
          eventFilterFields: googleFilterDraft.eventFilterFields,
          ignoreAllDayEvents: googleFilterDraft.ignoreAllDayEvents,
        },
      });
      setEditingGoogleFilterId(null);
      setGoogleFilterDraft(null);
      await invalidateCalendarsAndPolls(queryClient);
      setMessage('Global calendar event filter saved and active polls queued for re-sync.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save calendar filter.');
    } finally {
      setSavingGoogleFilter(false);
    }
  };

  const headerActions = !summary?.isConnected ? (
    <button
      type="button"
      disabled={!isGoogleOAuthConfigured}
      onClick={handleConnectGoogle}
      className="btn btn-primary"
    >
      Connect Google
    </button>
  ) : (
    <>
      <button
        type="button"
        disabled={isAnyBusy}
        onClick={() => void handleRefreshGoogleList()}
        className="btn btn-sm"
      >
        {busyAction === 'refresh' ? 'Refreshing…' : 'Refresh'}
      </button>
      {isGoogleOAuthConfigured && (
        <button
          type="button"
          disabled={isAnyBusy}
          onClick={handleConnectGoogle}
          title="Re-authorize Google Calendar without removing your monitored calendars or event filters"
          className="btn btn-sm"
        >
          Reconnect
        </button>
      )}
      {needsWatchRenewal && (
        <button
          type="button"
          disabled={isAnyBusy}
          onClick={() => void handleRenewWatches()}
          className="btn btn-sm"
        >
          {busyAction === 'renew' ? 'Renewing…' : 'Renew watches'}
        </button>
      )}
      <button
        type="button"
        disabled={isAnyBusy}
        onClick={() => setConfirmDisconnectOpen(true)}
        className="btn btn-danger btn-sm"
      >
        Disconnect
      </button>
    </>
  );

  return (
    <SectionCard
      title="Google Calendar"
      subtitle={
        !summary?.isConnected
          ? 'Read-only OAuth sync for your Google calendars.'
          : undefined
      }
      actions={headerActions}
      bodyClassName="space-y-4 p-4"
    >
      {!summary?.isConnected && !isGoogleOAuthConfigured && (
        <AlertNotice tone="info">
          Google OAuth is not configured on this server (
          <code className="font-mono text-accent-text">Google__ClientId</code> /{' '}
          <code className="font-mono text-accent-text">Google__ClientSecret</code>). You can still
          subscribe to any iCalendar (<code className="font-mono text-accent-text">.ics</code>) URL
          below.
        </AlertNotice>
      )}

      {oauthError && (
        <AlertNotice
          tone="error"
          onDismiss={onDismissOAuthError}
          dismissLabel="Dismiss Google OAuth error"
        >
          {oauthError}
        </AlertNotice>
      )}

      {message && <AlertNotice tone="success">{message}</AlertNotice>}
      {error && <AlertNotice tone="error">{error}</AlertNotice>}

      {summary?.isConnected && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <StatusChip tone="available">Connected</StatusChip>
            <span className="font-medium text-ink-primary">{summary.googleEmail}</span>
          </div>

          <div className="divide-y divide-hairline overflow-hidden rounded-[var(--radius-control)] border border-hairline bg-canvas">
            {summary.calendars.map((cal) => {
              const checked = effectiveSelected.includes(cal.googleCalendarId);
              const filterBadges = summarizeCalendarFilter(cal);
              const isEditingFilter = editingGoogleFilterId === cal.id && googleFilterDraft !== null;

              return (
                <div key={cal.id} className="px-3.5 py-3">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex min-w-0 cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCalendar(cal.googleCalendarId)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink-primary">
                          <span className="truncate">{cal.summary}</span>
                          {cal.isPrimary && <StatusChip tone="syncing">Primary</StatusChip>}
                        </div>
                        <div className="truncate font-mono text-[11px] text-ink-muted">
                          {cal.googleCalendarId}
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
                      </div>
                    </label>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] num">
                        {cal.hasActiveWebhook ? (
                          <span className="text-available-ink">
                            Watch active
                            {cal.webhookExpiresAt
                              ? ` · exp ${new Date(cal.webhookExpiresAt).toLocaleDateString()}`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-ink-muted">No push watch</span>
                        )}
                      </span>

                      <button
                        type="button"
                        aria-expanded={isEditingFilter}
                        onClick={() => toggleGoogleFilterEditor(cal)}
                        className={`btn btn-sm ${
                          hasActiveCalendarFilter(cal) || isEditingFilter
                            ? 'border-accent text-accent-text'
                            : ''
                        }`}
                      >
                        Filter
                      </button>
                    </div>
                  </div>

                  {isEditingFilter && googleFilterDraft && (
                    <CalendarFilterEditorBox
                      value={googleFilterDraft}
                      saving={savingGoogleFilter}
                      onChange={setGoogleFilterDraft}
                      onCancel={() => {
                        setEditingGoogleFilterId(null);
                        setGoogleFilterDraft(null);
                      }}
                      onSave={() => void handleSaveGoogleFilter(cal.id)}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-3">
            {hasUnsavedSelection && (
              <span className="text-[12px] text-maybe-ink">Unsaved selection changes</span>
            )}
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleSaveSelection()}
              className="btn btn-primary"
            >
              {busyAction === 'save' ? 'Saving…' : 'Save calendar selection'}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDisconnectOpen}
        title="Disconnect Google Calendar?"
        description="This will remove your saved Google OAuth tokens, stop push webhook watches, and clear per-calendar Google filters. Active polls will re-sync using any remaining calendars."
        confirmLabel="Disconnect"
        busy={busyAction === 'disconnect'}
        onConfirm={() => void handleConfirmDisconnect()}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />
    </SectionCard>
  );
}
