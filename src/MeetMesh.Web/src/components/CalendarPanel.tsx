import { useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Filter,
  Globe,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Trash2,
  Unplug,
} from 'lucide-react';
import { api } from '../api';
import type {
  CalendarConnectionSummary,
  CalendarFilterConfig,
  MonitoredCalendarDto,
  SubscribedCalendarDto,
} from '../types';
import {
  CalendarFilterEditor,
  hasActiveCalendarFilter,
  summarizeCalendarFilter,
} from './CalendarFilterEditor';

interface Props {
  summary: CalendarConnectionSummary | null;
  oauthError: string | null;
  onChanged: () => Promise<void>;
}

export function CalendarPanel({ summary, oauthError, onChanged }: Props) {
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Global Google Calendar filter editor state
  const [editingGoogleFilterId, setEditingGoogleFilterId] = useState<string | null>(null);
  const [googleFilterDraft, setGoogleFilterDraft] = useState<CalendarFilterConfig | null>(null);
  const [savingGoogleFilter, setSavingGoogleFilter] = useState(false);

  // URL Calendar subscription form
  const [subName, setSubName] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subBusy, setSubBusy] = useState(false);
  const [subMessage, setSubMessage] = useState<string | null>(null);
  const [subError, setSubError] = useState<string | null>(null);
  const [syncingSubId, setSyncingSubId] = useState<string | null>(null);

  // Global Subscribed Calendar filter editor state
  const [editingSubFilterId, setEditingSubFilterId] = useState<string | null>(null);
  const [subFilterDraft, setSubFilterDraft] = useState<CalendarFilterConfig | null>(null);
  const [savingSubFilter, setSavingSubFilter] = useState(false);

  const effectiveSelected =
    selectedIds ?? summary?.calendars.filter((c) => c.isEnabled).map((c) => c.googleCalendarId) ?? [];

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
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.refreshCalendars();
      setSelectedIds(null);
      await onChanged();
      setMessage('Refreshed calendar list from Google.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to refresh calendars.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSelection = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.updateCalendarSelection(effectiveSelected);
      setSelectedIds(null);
      await onChanged();
      setMessage('Monitored Google calendars saved and active polls queued for re-sync.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update calendars.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenewWatches = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.renewWatches();
      await onChanged();
      setMessage(`Renewed ${res.renewed} Google Calendar push watch channel(s).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to renew watches.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.disconnectCalendar();
      setSelectedIds(null);
      await onChanged();
      setMessage('Google Calendar disconnected.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to disconnect.');
    } finally {
      setBusy(false);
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
      await api.updateGoogleCalendarFilter(calId, {
        includeEventRegex: googleFilterDraft.includeEventRegex?.trim() || null,
        excludeEventRegex: googleFilterDraft.excludeEventRegex?.trim() || null,
        eventFilterFields: googleFilterDraft.eventFilterFields,
        ignoreAllDayEvents: googleFilterDraft.ignoreAllDayEvents,
      });
      setEditingGoogleFilterId(null);
      setGoogleFilterDraft(null);
      await onChanged();
      setMessage('Global calendar event filter saved and active polls queued for re-sync.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save calendar filter.');
    } finally {
      setSavingGoogleFilter(false);
    }
  };

  const handleSubscribeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubBusy(true);
    setSubError(null);
    setSubMessage(null);
    try {
      const created = await api.createSubscription({
        name: subName.trim(),
        feedUrl: subUrl.trim(),
      });
      setSubName('');
      setSubUrl('');
      await onChanged();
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
    try {
      await api.updateSubscription(sub.id, { isEnabled: !sub.isEnabled });
      await onChanged();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to update subscription.');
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
      await api.updateSubscription(subId, {
        includeEventRegex: subFilterDraft.includeEventRegex?.trim() ?? '',
        excludeEventRegex: subFilterDraft.excludeEventRegex?.trim() ?? '',
        eventFilterFields: subFilterDraft.eventFilterFields,
        ignoreAllDayEvents: subFilterDraft.ignoreAllDayEvents,
      });
      setEditingSubFilterId(null);
      setSubFilterDraft(null);
      await onChanged();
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
      const updated = await api.syncSubscription(subId);
      await onChanged();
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

  const handleDeleteSubscription = async (subId: string) => {
    setSubError(null);
    try {
      await api.deleteSubscription(subId);
      if (editingSubFilterId === subId) {
        setEditingSubFilterId(null);
        setSubFilterDraft(null);
      }
      await onChanged();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Failed to delete subscription.');
    }
  };

  const subscriptions = summary?.subscriptions ?? [];

  return (
    <div className="space-y-6">
      {/* Section 1: Google Calendar OAuth */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Calendar className="h-5 w-5 text-indigo-400" />
              Google Calendar (OAuth 2.0)
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Connect your Google account and select globally monitored calendars. You can also configure default regex or all-day filters per calendar (overridable inside Poll Groups).
            </p>
          </div>

          {!summary?.isConnected ? (
            <button
              type="button"
              onClick={handleConnectGoogle}
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              <Calendar className="h-4 w-4" />
              Connect Google Calendar
            </button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleRefreshGoogleList}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
                Refresh List
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleRenewWatches}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <Radio className="h-4 w-4" />
                Renew Watches
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-300 hover:bg-rose-900/40 disabled:opacity-50"
              >
                <Unplug className="h-4 w-4" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {oauthError && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300">
            Google Calendar connection failed: {oauthError}
          </div>
        )}
        {message && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300">
            {message}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300">
            {error}
          </div>
        )}

        {summary?.isConnected && (
          <div className="mt-6 space-y-4">
            <div className="flex items-center gap-2 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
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
                          {cal.webhookChannelId ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <Radio className="h-3.5 w-3.5" />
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
                          onClick={() => toggleGoogleFilterEditor(cal)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                            hasActiveCalendarFilter(cal) || isEditingFilter
                              ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                              : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          <Filter className="h-3.5 w-3.5" />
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
                              onClick={() => handleSaveGoogleFilter(cal.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                            >
                              <Save className="h-3.5 w-3.5" />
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

            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveSelection}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Save Calendar Selection
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Subscribed URL Calendars (.ics / webcal://) */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <Globe className="h-5 w-5 text-indigo-400" />
            Subscribed URL Calendars (iCal / .ics)
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Subscribe to any public or secret iCalendar feed (<code className="text-slate-300">https://...ics</code> or{' '}
            <code className="text-slate-300">webcal://...</code>) from Outlook, Apple iCloud, Fastmail, Nextcloud, or Google secret ICS URLs. Configure global event filters per feed or override them inside Poll Groups.
          </p>
        </div>

        <form onSubmit={handleSubscribeUrl} className="mt-4 grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <label className="mb-1 block text-xs font-medium text-slate-300">Calendar Name</label>
            <input
              type="text"
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="e.g. Work Outlook, Apple iCloud"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              required
            />
          </div>
          <div className="sm:col-span-6">
            <label className="mb-1 block text-xs font-medium text-slate-300">iCalendar Feed URL</label>
            <input
              type="text"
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
              <Plus className="h-4 w-4" />
              {subBusy ? 'Adding…' : 'Subscribe'}
            </button>
          </div>
        </form>

        {subMessage && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3.5 py-2.5 text-sm text-emerald-300">
            {subMessage}
          </div>
        )}
        {subError && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-sm text-rose-300">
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
              const filterBadges = summarizeCalendarFilter(sub);
              const isEditingFilter = editingSubFilterId === sub.id && subFilterDraft !== null;

              return (
                <div key={sub.id} className="px-4 py-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <input
                        type="checkbox"
                        checked={sub.isEnabled}
                        onChange={() => handleToggleSubscription(sub)}
                        className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-100">{sub.name}</span>
                          {sub.lastError ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 ring-1 ring-rose-500/30">
                              <AlertCircle className="h-3 w-3" />
                              Fetch Error
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                              {sub.lastEventCount} events
                            </span>
                          )}
                        </div>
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
                        onClick={() => toggleSubFilterEditor(sub)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          hasActiveCalendarFilter(sub) || isEditingFilter
                            ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        <Filter className="h-3.5 w-3.5" />
                        Filter
                      </button>
                      <button
                        type="button"
                        disabled={isRefreshing}
                        onClick={() => handleSyncSubscription(sub.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                        title="Refresh iCalendar feed now"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                        Refresh
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSubscription(sub.id)}
                        className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-300"
                        title="Remove subscription"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
                            onClick={() => handleSaveSubFilter(sub.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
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
      </section>
    </div>
  );
}
