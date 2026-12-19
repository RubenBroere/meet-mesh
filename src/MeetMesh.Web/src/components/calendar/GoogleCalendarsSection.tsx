import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  Filter,
  Radio,
  RefreshCw,
  Save,
  Unplug,
  X,
} from 'lucide-react';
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
  CalendarFilterEditor,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from '../CalendarFilterEditor';
import { ConfirmDialog } from '../ConfirmDialog';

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

  const savedSelected = summary?.calendars.filter((c) => c.isEnabled).map((c) => c.googleCalendarId) ?? [];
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

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Calendar className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
            Google Calendar
          </h2>
          {!summary?.isConnected && (
            <p className="mt-0.5 text-xs text-slate-400">
              Sync events automatically from your Google account.
            </p>
          )}
        </div>

        {!summary?.isConnected ? (
          <button
            type="button"
            disabled={!isGoogleOAuthConfigured}
            onClick={handleConnectGoogle}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Calendar className="h-4 w-4" aria-hidden="true" />
            Connect Google
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshGoogleList()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            {isGoogleOAuthConfigured && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={handleConnectGoogle}
                title="Re-authorize Google Calendar without removing your monitored calendars or event filters"
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                Reconnect
              </button>
            )}
            {needsWatchRenewal && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => void handleRenewWatches()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                {busyAction === 'renew' ? 'Renewing…' : 'Renew Watches'}
              </button>
            )}
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => setConfirmDisconnectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-900/40 disabled:opacity-50"
            >
              <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
              Disconnect
            </button>
          </div>
        )}
      </div>

      {!summary?.isConnected && !isGoogleOAuthConfigured && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-slate-700/80 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300"
        >
          Google OAuth is not configured on this server (<code>Google__ClientId</code> /{' '}
          <code>Google__ClientSecret</code>). You can still subscribe to any iCalendar (<code>.ics</code>) URL below.
        </div>
      )}

      {oauthError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
        >
          <span>{oauthError}</span>
          <button
            type="button"
            onClick={onDismissOAuthError}
            aria-label="Dismiss Google OAuth error"
            className="rounded p-1 text-rose-300 hover:bg-rose-900/40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {message && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300"
        >
          {message}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {summary?.isConnected && (
        <div className="mt-6 space-y-4">
          <div className="flex items-center gap-2 text-sm text-emerald-300">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Connected as <span className="font-medium text-white">{summary.googleEmail}</span>
          </div>

          <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/50">
            {summary.calendars.map((cal) => {
              const checked = effectiveSelected.includes(cal.googleCalendarId);
              const filterBadges = summarizeCalendarFilter(cal);
              const isEditingFilter = editingGoogleFilterId === cal.id && googleFilterDraft !== null;

              return (
                <div key={cal.id} className="px-4 py-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCalendar(cal.googleCalendarId)}
                        className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-100">
                          {cal.summary}
                          {cal.isPrimary && (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
                              Primary
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs text-slate-500">{cal.googleCalendarId}</div>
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
                      </div>
                    </label>

                    <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                      <div className="text-right text-xs">
                        {cal.hasActiveWebhook ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                            Watch active
                            {cal.webhookExpiresAt
                              ? ` (exp ${new Date(cal.webhookExpiresAt).toLocaleDateString()})`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-slate-500">No push watch</span>
                        )}
                      </div>

                      <button
                        type="button"
                        aria-expanded={isEditingFilter}
                        onClick={() => toggleGoogleFilterEditor(cal)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          hasActiveCalendarFilter(cal) || isEditingFilter
                            ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                        Filter
                      </button>
                    </div>
                  </div>

                  {isEditingFilter && googleFilterDraft && (
                    <div className="mt-3 space-y-3 rounded-lg border border-slate-800 bg-slate-900/90 p-3.5">
                      <CalendarFilterEditor
                        compact
                        value={googleFilterDraft}
                        onChange={setGoogleFilterDraft}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setGoogleFilterDraft({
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
                              setEditingGoogleFilterId(null);
                              setGoogleFilterDraft(null);
                            }}
                            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingGoogleFilter}
                            onClick={() => void handleSaveGoogleFilter(cal.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            {savingGoogleFilter ? 'Saving…' : 'Save Filter'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-3">
            {hasUnsavedSelection && (
              <span className="text-xs text-amber-300">Unsaved selection changes</span>
            )}
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleSaveSelection()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {busyAction === 'save' ? 'Saving…' : 'Save Calendar Selection'}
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
    </section>
  );
}
