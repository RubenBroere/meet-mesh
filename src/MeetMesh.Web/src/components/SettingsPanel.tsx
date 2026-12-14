import { useId, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, Clock, Globe, Save, Send } from 'lucide-react';
import { invalidateSettingsAndPolls } from '../api/queryClient';
import { useTestWebhook, useUpdateSettings } from '../generated/endpoints/settings/settings';
import type { DailyWorkingWindow, UserSettingsDto } from '../types';
import { normalizeAndValidateWindows, WorkingWindowsEditor } from './WorkingWindowsEditor';

interface Props {
  settings: UserSettingsDto;
}

const FALLBACK_TIMEZONES = [
  'UTC',
  'Europe/Amsterdam',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/Dublin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
];

function getSupportedTimeZones(currentTz: string): string[] {
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let allZones: string[];
  try {
    const intlWithSupported = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    allZones =
      typeof intlWithSupported.supportedValuesOf === 'function'
        ? intlWithSupported.supportedValuesOf('timeZone')
        : FALLBACK_TIMEZONES;
  } catch {
    allZones = FALLBACK_TIMEZONES;
  }

  return Array.from(new Set([currentTz, browserTz, 'UTC', ...allZones].filter(Boolean)));
}

export function SettingsPanel({ settings }: Props) {
  const queryClient = useQueryClient();
  const updateSettingsMutation = useUpdateSettings();
  const testWebhookMutation = useTestWebhook();
  const [timeZoneId, setTimeZoneId] = useState(settings.timeZoneId);
  const [bufferBefore, setBufferBefore] = useState(settings.bufferBeforeMinutes);
  const [bufferAfter, setBufferAfter] = useState(settings.bufferAfterMinutes);
  const [windows, setWindows] = useState<DailyWorkingWindow[]>(settings.weeklyWindows);
  const [webhookUrl, setWebhookUrl] = useState(settings.failureWebhookUrl ?? '');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tzInputId = useId();
  const tzListId = useId();
  const bufferBeforeId = useId();
  const bufferAfterId = useId();
  const webhookUrlId = useId();

  const tzOptions = useMemo(() => getSupportedTimeZones(settings.timeZoneId), [settings.timeZoneId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    const trimmedTz = timeZoneId.trim();
    if (!trimmedTz) {
      setError('Please select a valid IANA timezone.');
      return;
    }

    if (
      !Number.isInteger(bufferBefore) ||
      bufferBefore < 0 ||
      bufferBefore > 180 ||
      !Number.isInteger(bufferAfter) ||
      bufferAfter < 0 ||
      bufferAfter > 180
    ) {
      setError('Buffer minutes must be whole numbers between 0 and 180.');
      return;
    }

    const validation = normalizeAndValidateWindows(windows);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    setSaving(true);
    try {
      const res = await updateSettingsMutation.mutateAsync({
        data: {
          timeZoneId: trimmedTz,
          bufferBeforeMinutes: bufferBefore,
          bufferAfterMinutes: bufferAfter,
          weeklyWindows: validation.normalized,
          failureWebhookUrl: webhookUrl.trim() || null,
        },
      });
      setWindows(validation.normalized);
      await invalidateSettingsAndPolls(queryClient);
      setMessage(
        `Settings saved.${res.resyncedPolls > 0 ? ` Queued ${res.resyncedPolls} active poll(s) for re-sync.` : ''}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    setTesting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await testWebhookMutation.mutateAsync({
        data: { webhookUrl: webhookUrl.trim() || null },
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Webhook test failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Clock className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          Global Working Hours &amp; Buffer Times
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Default schedule used by unassigned polls and any Poll Group that inherits global working hours or buffers. Supports multiple time ranges per day and overnight windows.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor={tzInputId}
              className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" /> Timezone (IANA)
            </label>
            <input
              id={tzInputId}
              type="text"
              list={tzListId}
              required
              value={timeZoneId}
              onChange={(e) => setTimeZoneId(e.target.value)}
              placeholder="e.g. Europe/Amsterdam"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <datalist id={tzListId}>
              {tzOptions.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
          </div>

          <div>
            <label htmlFor={bufferBeforeId} className="mb-1 block text-xs font-medium text-slate-300">
              Buffer Before (min)
            </label>
            <input
              id={bufferBeforeId}
              type="number"
              min={0}
              max={180}
              step={1}
              value={bufferBefore}
              onChange={(e) => setBufferBefore(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label htmlFor={bufferAfterId} className="mb-1 block text-xs font-medium text-slate-300">
              Buffer After (min)
            </label>
            <input
              id={bufferAfterId}
              type="number"
              min={0}
              max={180}
              step={1}
              value={bufferAfter}
              onChange={(e) => setBufferAfter(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div className="mt-5">
          <WorkingWindowsEditor windows={windows} onChange={setWindows} />
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Bell className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          Failure Alert Webhook <span className="text-xs font-normal text-slate-500">(optional)</span>
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Receive a JSON alert whenever a poll sync fails or requires manual action (compatible with Discord, Slack, ntfy, or custom webhooks).
        </p>

        <div className="mt-4">
          <label htmlFor={webhookUrlId} className="sr-only">
            Failure Alert Webhook URL
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id={webhookUrlId}
              type="url"
              maxLength={2048}
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://ntfy.sh/my-meetmesh-alerts or Discord/Slack webhook URL"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={testing || !webhookUrl.trim()}
              onClick={handleTestWebhook}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {testing ? 'Sending…' : 'Send Test Alert'}
            </button>
          </div>
        </div>
      </section>

      {message && (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-sm text-emerald-300"
        >
          {message}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-2.5 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
      </div>
    </form>
  );
}
