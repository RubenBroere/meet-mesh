import { useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { CalendarWorkspace, type GroupLens } from '../components/schedule/CalendarWorkspace';
import type { CalendarScheduleDto, PollGroupDto, UserSettingsDto } from '../types';

const sampleSettings: UserSettingsDto = {
  timeZoneId: 'UTC',
  bufferBeforeMinutes: 15,
  bufferAfterMinutes: 15,
  weeklyWindows: [
    { dayOfWeek: 'Monday', enabled: true, startTime: '09:00', endTime: '17:00' },
  ],
  failureWebhookUrl: null,
  updatedAt: '2026-12-14T00:00:00Z',
};

const sampleGroups: PollGroupDto[] = [
  {
    id: 'group-evening',
    name: 'Evening Social',
    description: null,
    useCustomWorkingHours: true,
    weeklyWindows: [
      { dayOfWeek: 'Monday', enabled: true, startTime: '18:00', endTime: '23:00' },
    ],
    bufferBeforeMinutes: null,
    bufferAfterMinutes: null,
    defaultRespectWorkingHours: true,
    defaultMarkBufferOverlapAsMaybe: true,
    participantNameOverride: null,
    participantEmailOverride: null,
    useCustomCalendarSelection: true,
    calendarRules: [],
    sortOrder: 0,
    pollCount: 1,
    createdAt: '2026-12-14T00:00:00Z',
    updatedAt: '2026-12-14T00:00:00Z',
  },
];

const sampleSchedule: CalendarScheduleDto = {
  start: '2026-12-13T00:00:00Z',
  end: '2026-12-22T00:00:00Z',
  timeZoneId: 'UTC',
  bufferBeforeMinutes: 15,
  bufferAfterMinutes: 15,
  effectiveWeeklyWindows: sampleSettings.weeklyWindows,
  activePollGroupId: null,
  activePollGroupName: null,
  events: [
    {
      id: 'ev-1',
      title: 'Team Standup',
      start: '2026-12-14T09:00:00Z',
      end: '2026-12-14T10:00:00Z',
      isAllDay: false,
      source: 'Google',
      calendarKey: 'primary',
      calendarName: 'Work',
      countsAsBusy: true,
      exclusionReason: 'None',
    },
    {
      id: 'ev-ignored',
      title: 'Optional Lunch',
      start: '2026-12-14T12:00:00Z',
      end: '2026-12-14T13:00:00Z',
      isAllDay: false,
      source: 'Google',
      calendarKey: 'primary',
      calendarName: 'Work',
      countsAsBusy: false,
      exclusionReason: 'FilteredOutByRule',
    },
  ],
  polls: [
    {
      pollId: 'poll-1',
      title: 'Board Game Night',
      provider: 'Timeful',
      pollUrl: 'https://timeful.app/e/abc',
      pollGroupId: 'group-evening',
      pollGroupName: 'Evening Social',
      syncStatus: 'Synced',
      isEnabled: true,
      lastSyncedAt: '2026-12-14T08:00:00Z',
      hasSlotData: true,
      earliestSlotStart: '2026-12-14T18:00:00Z',
      latestSlotEnd: '2026-12-14T21:00:00Z',
      slots: [
        {
          start: '2026-12-14T18:00:00Z',
          end: '2026-12-14T21:00:00Z',
          isAllDay: false,
          evaluationStatus: 'Available',
          submittedVote: 'Available',
        },
      ],
    },
    {
      pollId: 'poll-future',
      title: 'January Offsite',
      provider: 'Datumprikker',
      pollUrl: 'https://datumprikker.nl/p/xyz',
      pollGroupId: null,
      pollGroupName: null,
      syncStatus: 'Synced',
      isEnabled: true,
      lastSyncedAt: '2026-12-14T08:00:00Z',
      hasSlotData: true,
      earliestSlotStart: '2027-01-12T09:00:00Z',
      latestSlotEnd: '2027-01-14T17:00:00Z',
      slots: [],
    },
  ],
  warnings: [],
};

describe('CalendarWorkspace', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('unifies view filters in a toolbar popover with active-filter chips, opens details, and jumps to a poll start date', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(sampleSchedule), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    const onChangeLens = vi.fn();
    const onChangeAnchorDateKey = vi.fn();
    const onHighlightPoll = vi.fn();
    const client = createQueryClient();

    render(
      <QueryClientProvider client={client}>
        <CalendarWorkspace
          pollGroups={sampleGroups}
          calendars={{
            isConnected: true,
            googleEmail: 'ruben@example.com',
            connectedAt: '2026-12-10T00:00:00Z',
            calendars: [],
            subscriptions: [],
          }}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens="all"
          anchorDateKey="2026-12-14"
          highlightedPollId={null}
          onChangeLens={onChangeLens}
          onChangeAnchorDateKey={onChangeAnchorDateKey}
          onHighlightPoll={onHighlightPoll}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Wait for schedule data to render
    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());
    expect(screen.getByText('Board Game Night')).toBeInTheDocument();

    // No separate sub-bar or active filter chips when defaults are active
    expect(screen.queryByLabelText('Active filters')).not.toBeInTheDocument();

    // Open unified Filters popover
    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    expect(screen.getByRole('dialog', { name: 'Calendar filters' })).toBeInTheDocument();

    // Ignored event is hidden until "Show ignored calendar events" is checked
    expect(screen.queryByText('Optional Lunch')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/show ignored calendar events/i));
    expect(screen.getByText('Optional Lunch')).toBeInTheDocument();

    // Active-filter chip appears for ignored events
    expect(screen.getByLabelText('Active filters')).toBeInTheDocument();
    expect(screen.getByText('Ignored events')).toBeInTheDocument();

    // Clicking a Group lens option inside Filters triggers onChangeLens
    fireEvent.click(screen.getByRole('button', { name: 'Evening Social' }));
    expect(onChangeLens).toHaveBeenCalledWith('group-evening');

    // Clicking Jump on a future poll updates anchorDateKey to its earliestSlotStart and highlights it
    expect(screen.getByText('Jan 12 – 14')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Jump to January Offsite' }));
    expect(onChangeAnchorDateKey).toHaveBeenCalledWith('2027-01-12');
    expect(onHighlightPoll).toHaveBeenCalledWith('poll-future');
    expect(screen.queryByRole('dialog', { name: 'Calendar filters' })).not.toBeInTheDocument();

    // Clicking the ignored event opens the detail modal with its exclusion reason
    fireEvent.click(screen.getByText('Optional Lunch'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/excluded by event filter/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close details/i }));

    // Dismissing the ignored events chip hides ignored events again
    fireEvent.click(screen.getByRole('button', { name: 'Hide ignored events' }));
    expect(screen.queryByText('Optional Lunch')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Active filters')).not.toBeInTheDocument();

    // Switching to Month view renders the month heading and items
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('prefetches adjacent weeks and reuses cached data when navigating back and forth', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const parsed = new URL(url, 'http://localhost');
      const start = parsed.searchParams.get('start') ?? '';
      const events = start.startsWith('2026-12-20')
        ? [
            {
              id: 'ev-next-week',
              title: 'Next Week Sync',
              start: '2026-12-21T10:00:00Z',
              end: '2026-12-21T11:00:00Z',
              isAllDay: false,
              source: 'Google' as const,
              calendarKey: 'primary',
              calendarName: 'Work',
              countsAsBusy: true,
              exclusionReason: 'None' as const,
            },
          ]
        : sampleSchedule.events;
      return Promise.resolve(
        new Response(JSON.stringify({ ...sampleSchedule, events }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = createQueryClient();

    function ControlledHarness() {
      const [anchor, setAnchor] = useState('2026-12-14');
      const [lens, setLens] = useState<GroupLens>('all');
      return (
        <CalendarWorkspace
          pollGroups={sampleGroups}
          calendars={null}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens={lens}
          anchorDateKey={anchor}
          highlightedPollId={null}
          onChangeLens={setLens}
          onChangeAnchorDateKey={setAnchor}
          onHighlightPoll={vi.fn()}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      );
    }

    render(
      <QueryClientProvider client={client}>
        <ControlledHarness />
      </QueryClientProvider>,
    );

    // Wait for initial week + adjacent prefetches (prev week 2026-12-06 and next week 2026-12-20)
    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('start=2026-12-20T00%3A00%3A00Z'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('start=2026-12-06T00%3A00%3A00Z'))).toBe(true);
    });

    const nextWeekFetchesBefore = requestedUrls.filter((u) =>
      u.includes('start=2026-12-20T00%3A00%3A00Z'),
    ).length;
    const currentWeekFetchesBefore = requestedUrls.filter((u) =>
      u.includes('start=2026-12-13T00%3A00%3A00Z'),
    ).length;

    // Clicking Next Week renders prefetched data immediately without refetching next week
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(screen.getByText('Next Week Sync')).toBeInTheDocument());
    expect(
      requestedUrls.filter((u) => u.includes('start=2026-12-20T00%3A00%3A00Z')).length,
    ).toBe(nextWeekFetchesBefore);

    // Clicking Previous Week returns to cached Dec 14 week without refetching it
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());
    expect(
      requestedUrls.filter((u) => u.includes('start=2026-12-13T00%3A00%3A00Z')).length,
    ).toBe(currentWeekFetchesBefore);
  });

  it('manual refresh sends refresh=true once, updates normal cache, and does not stick across lens or view changes', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const isRefresh = url.includes('refresh=true');
      const events = isRefresh
        ? [
            {
              ...sampleSchedule.events[0]!,
              id: 'ev-refreshed',
              title: 'Freshly Synced Meeting',
            },
          ]
        : sampleSchedule.events;
      return Promise.resolve(
        new Response(JSON.stringify({ ...sampleSchedule, events }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = createQueryClient();

    function ControlledHarness() {
      const [anchor, setAnchor] = useState('2026-12-14');
      const [lens, setLens] = useState<GroupLens>('all');
      return (
        <CalendarWorkspace
          pollGroups={sampleGroups}
          calendars={null}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens={lens}
          anchorDateKey={anchor}
          highlightedPollId={null}
          onChangeLens={setLens}
          onChangeAnchorDateKey={setAnchor}
          onHighlightPoll={vi.fn()}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      );
    }

    render(
      <QueryClientProvider client={client}>
        <ControlledHarness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());

    // Trigger manual refresh
    fireEvent.click(screen.getByRole('button', { name: 'Refresh schedule' }));
    await waitFor(() => expect(screen.getByText('Freshly Synced Meeting')).toBeInTheDocument());

    const refreshCallsAfterClick = requestedUrls.filter((u) => u.includes('refresh=true'));
    expect(refreshCallsAfterClick).toHaveLength(1);

    // Switching to Month view must NOT send refresh=true
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.getByText('December 2026')).toBeInTheDocument());
    expect(requestedUrls.filter((u) => u.includes('refresh=true'))).toHaveLength(1);
  });

  it('keeps the week grid mounted with keepPreviousData while loading an uncached future week', async () => {
    let resolveFutureFetch!: (resp: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('start=2027-01-10')) {
        return new Promise<Response>((resolve) => {
          resolveFutureFetch = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify(sampleSchedule), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = createQueryClient();

    function ControlledHarness() {
      const [anchor, setAnchor] = useState('2026-12-14');
      return (
        <CalendarWorkspace
          pollGroups={sampleGroups}
          calendars={null}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens="all"
          anchorDateKey={anchor}
          highlightedPollId={null}
          onChangeLens={vi.fn()}
          onChangeAnchorDateKey={setAnchor}
          onHighlightPoll={vi.fn()}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      );
    }

    render(
      <QueryClientProvider client={client}>
        <ControlledHarness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());

    // Jump to an uncached future poll week (Jan 12, 2027 -> week starts Jan 11, query starts Jan 10)
    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Jump to January Offsite' }));

    // Grid stays mounted (no "Loading schedule…" replacement), heading updates immediately, and progressbar appears
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Updating schedule' })).toBeInTheDocument());
    expect(screen.queryByText(/loading schedule/i)).not.toBeInTheDocument();
    expect(screen.getByText('Jan 11 – 17, 2027')).toBeInTheDocument();

    // Resolve the future week fetch
    resolveFutureFetch(
      new Response(
        JSON.stringify({
          ...sampleSchedule,
          events: [
            {
              id: 'ev-jan',
              title: 'January Kickoff',
              start: '2027-01-12T09:00:00Z',
              end: '2027-01-12T10:00:00Z',
              isAllDay: false,
              source: 'Google',
              calendarKey: 'primary',
              calendarName: 'Work',
              countsAsBusy: true,
              exclusionReason: 'None',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await waitFor(() => expect(screen.getByText('January Kickoff')).toBeInTheDocument());
    expect(screen.queryByRole('progressbar', { name: 'Updating schedule' })).not.toBeInTheDocument();
  });
});
