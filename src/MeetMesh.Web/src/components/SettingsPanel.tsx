import { useId, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateSettingsAndPolls } from '../api/queryClient';
import { useTestWebhook, useUpdateSettings } from '../generated/endpoints/settings/settings';
import type {
  AuthUserDto,
  CalendarConnectionSummary,
  DailyWorkingWindow,
  UserSettingsDto,
} from '../types';
import { AccountSettingsSection } from './AccountSettingsSection';
import { GoogleCalendarsSection } from './calendar/GoogleCalendarsSection';
import { SubscribedCalendarsSection } from './calendar/SubscribedCalendarsSection';
import { EventBufferFields } from './EventBufferFields';
import { AlertNotice } from './ui/AlertNotice';
import { SectionCard } from './ui/SectionCard';
import { SegmentedControl } from './ui/SegmentedControl';
import { normalizeAndValidateWindows, WorkingWindowsEditor } from './WorkingWindowsEditor';

export type SettingsSection = 'availability' | 'calendars' | 'alerts' | 'account';

interface Props {
  user: AuthUserDto;
  settings: UserSettingsDto;
  calendars: CalendarConnectionSummary | null;
  oauthError: string | null;
  onDismissOAuthError: () => void;
  onAccountDeleted?: () => void;
  section?: SettingsSection;
  onChangeSection?: (next: SettingsSection) => void;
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

const SECTION_OPTIONS = [
  { value: 'availability' as const, label: 'Availability' },
  { value: 'calendars' as const, label: 'Calendars' },
  { value: 'alerts' as const, label: 'Alerts' },
  { value: 'account' as const, label: 'Account' },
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
  section: controlledSection,
  onChangeSection,
}: Props) {
  const queryClient = useQueryClient();
  const updateSettingsMutation = useUpdateSettings();
  const testWebhookMutation = useTestWebhook();

  const [internalSection, setInternalSection] = useState<SettingsSection>('availability');
  const section = controlledSection ?? internalSection;
  const setSection = (next: SettingsSection) => {
    setInternalSection(next);
    onChangeSection?.(next);
  };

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
  const webhookUrlId = useId();

  const tzOptions = useMemo(
    () => getSupportedTimeZones(settings.timeZoneId),
    [settings.timeZoneId],
  );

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

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-4 py-2">
        <SegmentedControl
          options={SECTION_OPTIONS}
          value={section}
          onChange={setSection}
          ariaLabel="Settings sections"
          mode="tabs"
        />
      </div>

      <div className="max-w-[760px] space-y-4 p-4">
        {section === 'calendars' ? (
          <div className="space-y-4">
            <GoogleCalendarsSection
              summary={calendars}
              oauthError={oauthError}
              onDismissOAuthError={onDismissOAuthError}
            />
            <SubscribedCalendarsSection subscriptions={calendars?.subscriptions ?? []} />
          </div>
        ) : section === 'account' ? (
          <AccountSettingsSection user={user} onAccountDeleted={onAccountDeleted} />
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            {section === 'availability' && (
              <SectionCard title="Working hours & buffers" bodyClassName="space-y-4 p-4">
                <div className="grid gap-4 md:grid-cols-[minmax(0,240px)_1fr]">
                  <div>
                    <label
                      htmlFor={tzInputId}
                      className="mb-1 block text-[12px] font-medium text-ink-secondary"
                    >
                      Timezone
                    </label>
                    <input
                      id={tzInputId}
                      type="text"
                      list={tzListId}
                      required
                      value={timeZoneId}
                      onChange={(e) => setTimeZoneId(e.target.value)}
                      placeholder="e.g. Europe/Amsterdam"
                      className="input-well font-mono text-[12px]"
                    />
                    <datalist id={tzListId}>
                      {tzOptions.map((tz) => (
                        <option key={tz} value={tz} />
                      ))}
                    </datalist>
                  </div>

                  <div className="rounded-[var(--radius-control)] border border-hairline bg-canvas p-3">
                    <EventBufferFields
                      mode="direct"
                      beforeMinutes={bufferBefore}
                      afterMinutes={bufferAfter}
                      onChange={(nextBefore, nextAfter) => {
                        setBufferBefore(nextBefore);
                        setBufferAfter(nextAfter);
                      }}
                    />
                  </div>
                </div>

                <WorkingWindowsEditor windows={windows} onChange={setWindows} />
              </SectionCard>
            )}

            {section === 'alerts' && (
              <SectionCard
                title="Failure webhook"
                subtitle="Optional endpoint that receives POST alerts on sync failures (Discord, Slack, ntfy, or custom)."
                bodyClassName="p-4"
              >
                <label htmlFor={webhookUrlId} className="sr-only">
                  Failure Webhook URL
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={webhookUrlId}
                    type="url"
                    maxLength={2048}
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://ntfy.sh/meet-mesh-alerts"
                    className="input-well font-mono text-[12px]"
                  />
                  <button
                    type="button"
                    disabled={testing || !webhookUrl.trim()}
                    onClick={handleTestWebhook}
                    className="btn shrink-0"
                  >
                    {testing ? 'Sending…' : 'Send test'}
                  </button>
                </div>
              </SectionCard>
            )}

            {message && <AlertNotice tone="success">{message}</AlertNotice>}
            {error && <AlertNotice tone="error">{error}</AlertNotice>}

            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="btn btn-primary">
                {saving ? 'Saving…' : 'Save settings'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
