import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { CalendarWorkspace } from '../components/schedule/CalendarWorkspace';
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
});
