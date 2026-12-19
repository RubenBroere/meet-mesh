import { useId, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, Calendar, Clock, Globe, Save, Send, User } from 'lucide-react';
import { invalidateSettingsAndPolls } from '../api/queryClient';
import { useTestWebhook, useUpdateSettings } from '../generated/endpoints/settings/settings';
import type {
  AuthUserDto,
  CalendarConnectionSummary,
  DailyWorkingWindow,
  UserSettingsDto,
} from '../types';
import { AccountSettingsSection } from './AccountSettingsSection';
import { CalendarPanel } from './CalendarPanel';
import { normalizeAndValidateWindows, WorkingWindowsEditor } from './WorkingWindowsEditor';

type SettingsSection = 'availability' | 'calendars' | 'alerts' | 'account';

interface Props {
  user: AuthUserDto;
  settings: UserSettingsDto;
  calendars: CalendarConnectionSummary | null;
  oauthError: string | null;
  onDismissOAuthError: () => void;
  onAccountDeleted?: () => void;
  initialSection?: SettingsSection;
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

export function SettingsPanel({
  user,
  settings,
  calendars,
  oauthError,
  onDismissOAuthError,
  onAccountDeleted,
  initialSection = 'availability',
}: Props) {
  const queryClient = useQueryClient();
  const updateSettingsMutation = useUpdateSettings();
  const testWebhookMutation = useTestWebhook();
  const [section, setSection] = useState<SettingsSection>(initialSection);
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
      setError('Please select a valid timezone.');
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
        `Saved.${res.resyncedPolls > 0 ? ` Re-syncing ${res.resyncedPolls} poll(s).` : ''}`,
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

  const sections = [
    { key: 'availability' as const, label: 'Availability', Icon: Clock },
    { key: 'calendars' as const, label: 'Calendars', Icon: Calendar },
    { key: 'alerts' as const, label: 'Alerts', Icon: Bell },
    { key: 'account' as const, label: 'Account', Icon: User },
  ];

  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="Settings sections"
        className="inline-flex rounded-lg border border-slate-800 bg-slate-900/70 p-1"
      >
        {sections.map(({ key, label, Icon }) => {
          const active = section === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {section === 'calendars' ? (
        <CalendarPanel
          summary={calendars}
          oauthError={oauthError}
          onDismissOAuthError={onDismissOAuthError}
        />
      ) : section === 'account' ? (
        <AccountSettingsSection user={user} onAccountDeleted={onAccountDeleted} />
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          {section === 'availability' && (
            <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <Clock className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
                Working Hours &amp; Buffers
              </h2>

              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor={tzInputId}
                    className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300"
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" /> Timezone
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
                  <label
                    htmlFor={bufferBeforeId}
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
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
                  <label
                    htmlFor={bufferAfterId}
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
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

              <div className="mt-4">
                <WorkingWindowsEditor windows={windows} onChange={setWindows} />
              </div>
            </section>
          )}

          {section === 'alerts' && (
            <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <Bell className="h-4.5 w-4.5 text-indigo-400" aria-hidden="true" />
                Failure Webhook <span className="text-xs font-normal text-slate-500">(optional)</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                POST alerts on sync failures (Discord, Slack, ntfy, or custom endpoint).
              </p>

              <div className="mt-4">
                <label htmlFor={webhookUrlId} className="sr-only">
                  Failure Webhook URL
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    id={webhookUrlId}
                    type="url"
                    maxLength={2048}
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://ntfy.sh/meet-mesh-alerts"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={testing || !webhookUrl.trim()}
                    onClick={handleTestWebhook}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    {testing ? 'Sending…' : 'Send Test'}
                  </button>
                </div>
              </div>
            </section>
          )}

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
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
