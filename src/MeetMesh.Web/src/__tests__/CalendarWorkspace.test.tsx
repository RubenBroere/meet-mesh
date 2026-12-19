import { useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { CalendarWorkspace, type GroupLens } from '../components/schedule/CalendarWorkspace';
import type { CalendarScheduleDto, PollGroupDto, UserSettingsDto } from '../types';

const sampleSettings: UserSettingsDto = {
  timeZoneId: 'UTC',
  bufferBeforeMinutes: 15,
  bufferAfterMinutes: 15,
  weeklyWindows: [
    {
      dayOfWeek: 'Monday',
      enabled: true,
      startTime: '09:00',
      endTime: '17:00',
      availability: 'Available',
    },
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
      {
        dayOfWeek: 'Monday',
        enabled: true,
        startTime: '18:00',
        endTime: '23:00',
        availability: 'Available',
      },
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

  it('connects multi-day all-day and >=24h timed events as spanning bars with start/end timed blocks in Week and Month views', async () => {
    const multiDaySchedule: CalendarScheduleDto = {
      ...sampleSchedule,
      polls: [],
      events: [
        {
          id: 'ev-portugal',
          title: 'Portugal',
          start: '2026-12-14T00:00:00Z',
          end: '2026-12-21T00:00:00Z',
          isAllDay: true,
          source: 'Google',
          calendarKey: 'primary',
          calendarName: 'Personal',
          countsAsBusy: true,
          exclusionReason: 'None',
        },
        {
          id: 'ev-alpes',
          title: 'Les Deux Alpes!!',
          start: '2026-12-15T15:00:00Z',
          end: '2026-12-18T09:00:00Z',
          isAllDay: false,
          source: 'Google',
          calendarKey: 'primary',
          calendarName: 'Personal',
          countsAsBusy: true,
          exclusionReason: 'None',
        },
        {
          id: 'ev-overnight',
          title: 'Late Flight',
          start: '2026-12-18T22:00:00Z',
          end: '2026-12-19T02:00:00Z',
          isAllDay: false,
          source: 'Google',
          calendarKey: 'primary',
          calendarName: 'Personal',
          countsAsBusy: true,
          exclusionReason: 'None',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(multiDaySchedule), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <CalendarWorkspace
          pollGroups={[]}
          calendars={null}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens="all"
          anchorDateKey="2026-12-14"
          highlightedPollId={null}
          onChangeLens={vi.fn()}
          onChangeAnchorDateKey={vi.fn()}
          onHighlightPoll={vi.fn()}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const allDayGrid = await waitFor(() => screen.getByTestId('week-all-day-grid'));

    // Portugal renders once as a 7-day spanning bar (not 7 disconnected pills)
    const portugalBars = within(allDayGrid).getAllByRole('button', { name: /Portugal/i });
    expect(portugalBars).toHaveLength(1);
    expect(portugalBars[0]).toHaveAttribute('data-span-cols', '7');

    // Les Deux Alpes!! (>= 24h timed) renders once in the top spanning strip across 4 days (Tue-Fri)
    const alpesBannerBars = within(allDayGrid).getAllByRole('button', { name: /Les Deux Alpes!!/i });
    expect(alpesBannerBars).toHaveLength(1);
    expect(alpesBannerBars[0]).toHaveAttribute('data-span-cols', '4');

    // Short overnight (< 24h) does NOT appear in the top spanning strip
    expect(within(allDayGrid).queryByRole('button', { name: /Late Flight/i })).not.toBeInTheDocument();

    // In the 24h grid, Les Deux Alpes!! appears ONLY on start day (Tue 15:00->) and end day (->Fri 09:00), NOT Wed/Thu
    const allAlpesButtons = screen.getAllByRole('button', { name: /Les Deux Alpes!!/i });
    expect(allAlpesButtons).toHaveLength(3); // 1 top banner + 1 start timed block + 1 end timed block
    expect(screen.getByText('Starts 15:00 →')).toBeInTheDocument();
    expect(screen.getByText('→ Ends 09:00')).toBeInTheDocument();

    // Short overnight event renders start & end timed continuation blocks in the 24h grid
    const flightButtons = screen.getAllByRole('button', { name: /Late Flight/i });
    expect(flightButtons).toHaveLength(2);
    expect(flightButtons[0]).toHaveAttribute('data-segment-kind', 'overnightStart');
    expect(flightButtons[1]).toHaveAttribute('data-segment-kind', 'overnightEnd');

    // Clicking the spanning bar opens the detail modal with full multi-day range
    fireEvent.click(alpesBannerBars[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Les Deux Alpes!!' });
    expect(within(dialog).getByText(/15:00.*09:00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close details/i }));

    // Switching to Month view connects both Portugal and Les Deux Alpes!! into single spanning bars
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.getByText('December 2026')).toBeInTheDocument());

    const monthPortugalBars = screen.getAllByRole('button', { name: /Portugal/i });
    expect(monthPortugalBars).toHaveLength(1);
    expect(monthPortugalBars[0]).toHaveAttribute('data-span-cols', '7');

    const monthAlpesBars = screen.getAllByRole('button', { name: /Les Deux Alpes!!/i });
    expect(monthAlpesBars).toHaveLength(1);
    expect(monthAlpesBars[0]).toHaveAttribute('data-span-cols', '4');
  });

  it('renders distinct Yes and Maybe working-hours bands and toggleable event buffer zones on the week grid', async () => {
    const scheduleWithMaybe: CalendarScheduleDto = {
      ...sampleSchedule,
      effectiveWeeklyWindows: [
        {
          dayOfWeek: 'Monday',
          enabled: true,
          startTime: '08:00',
          endTime: '09:00',
          availability: 'Maybe',
        },
        {
          dayOfWeek: 'Monday',
          enabled: true,
          startTime: '09:00',
          endTime: '17:00',
          availability: 'Available',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify(scheduleWithMaybe), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <CalendarWorkspace
          pollGroups={[]}
          calendars={null}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          lens="all"
          anchorDateKey="2026-12-14"
          highlightedPollId={null}
          onChangeLens={vi.fn()}
          onChangeAnchorDateKey={vi.fn()}
          onHighlightPoll={vi.fn()}
          onRetryPoll={vi.fn()}
          onEditPoll={vi.fn()}
          onOpenSources={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('Team Standup')).toBeInTheDocument());

    const workingBands = screen.getAllByTestId('working-hours-band');
    expect(
      workingBands.some((el) => el.getAttribute('data-working-availability') === 'Available'),
    ).toBe(true);
    expect(
      workingBands.some((el) => el.getAttribute('data-working-availability') === 'Maybe'),
    ).toBe(true);

    // Event buffer bands render before and after busy Team Standup (09:00-10:00 with 15m/15m buffers)
    expect(screen.getAllByTestId('event-buffer-band').length).toBe(2);
    expect(screen.getByText(/Event buffer \(15m \/ 15m\)/i)).toBeInTheDocument();

    // Toggling "Show event buffers" off hides buffer bands
    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /show event buffers/i }));
    expect(screen.queryAllByTestId('event-buffer-band')).toHaveLength(0);
  });
});
