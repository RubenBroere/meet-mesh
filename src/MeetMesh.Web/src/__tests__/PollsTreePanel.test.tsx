import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { MovePollOverridesDialog } from '../components/polls/MovePollOverridesDialog';
import { PollsPanel } from '../components/PollsPanel';
import type {
  CalendarConnectionSummary,
  PollGroupDto,
  SyncedPollDto,
  UserSettingsDto,
} from '../types';

const sampleCalendars: CalendarConnectionSummary = {
  isConnected: true,
  googleEmail: 'ruben@example.com',
  connectedAt: '2026-12-10T00:00:00Z',
  calendars: [],
  subscriptions: [],
};

const sampleSettings: UserSettingsDto = {
  timeZoneId: 'UTC',
  bufferBeforeMinutes: 15,
  bufferAfterMinutes: 15,
  weeklyWindows: [],
  failureWebhookUrl: null,
  updatedAt: '2026-12-14T00:00:00Z',
};

const groupWork: PollGroupDto = {
  id: 'group-work',
  name: 'Work Meetings',
  description: 'Weekday business hours',
  useCustomWorkingHours: true,
  weeklyWindows: null,
  bufferBeforeMinutes: 10,
  bufferAfterMinutes: 10,
  defaultRespectWorkingHours: true,
  defaultMarkBufferOverlapAsMaybe: false,
  participantNameOverride: null,
  participantEmailOverride: null,
  useCustomCalendarSelection: false,
  calendarRules: [],
  sortOrder: 0,
  pollCount: 1,
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};

const groupSocial: PollGroupDto = {
  id: 'group-social',
  name: 'Evening Social',
  description: null,
  useCustomWorkingHours: false,
  weeklyWindows: null,
  bufferBeforeMinutes: null,
  bufferAfterMinutes: null,
  defaultRespectWorkingHours: false,
  defaultMarkBufferOverlapAsMaybe: true,
  participantNameOverride: 'Rube',
  participantEmailOverride: null,
  useCustomCalendarSelection: false,
  calendarRules: [],
  sortOrder: 1,
  pollCount: 1,
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};

const workPoll: SyncedPollDto = {
  id: 'poll-work-1',
  pollGroupId: 'group-work',
  pollGroupName: 'Work Meetings',
  provider: 'LettuceMeet',
  pollUrl: 'https://lettucemeet.com/l/work1',
  externalPollId: 'work1',
  title: 'Q1 Planning',
  participantName: 'Custom Work Name',
  participantEmail: 'ruben@example.com',
  hasParticipantNameOverride: true,
  hasParticipantEmailOverride: false,
  hasProviderToken: false,
  respectWorkingHours: true,
  hasRespectWorkingHoursOverride: false,
  markBufferOverlapAsMaybe: false,
  hasMarkBufferOverlapAsMaybeOverride: false,
  bufferBeforeMinutes: 15,
  hasBufferBeforeOverride: false,
  bufferAfterMinutes: 15,
  hasBufferAfterOverride: false,
  isEnabled: true,
  sortOrder: 0,
  syncStatus: 'Synced',
  lastErrorCode: 'None',
  lastErrorMessage: null,
  consecutiveFailures: 0,
  earliestCandidateStartAt: null,
  latestCandidateEndAt: null,
  lastSyncedAt: '2026-12-14T08:00:00Z',
  createdAt: '2026-12-14T07:00:00Z',
  updatedAt: '2026-12-14T08:00:00Z',
  latestAttempt: null,
};

const alertPoll: SyncedPollDto = {
  ...workPoll,
  id: 'poll-social-alert',
  pollGroupId: 'group-social',
  pollGroupName: 'Evening Social',
  externalPollId: 'social1',
  title: 'Friday Dinner',
  hasParticipantNameOverride: false,
  syncStatus: 'Failed',
  lastErrorCode: 'SchemaChanged',
  lastErrorMessage: 'Provider changed layout',
};

const ungroupedPoll: SyncedPollDto = {
  ...workPoll,
  id: 'poll-ungrouped-1',
  pollGroupId: null,
  pollGroupName: null,
  externalPollId: 'coffee1',
  title: 'Quick Coffee',
  hasParticipantNameOverride: false,
  syncStatus: 'Synced',
};

describe('Combined Polls & Groups tree panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders groups and ungrouped polls in a collapsible tree with Expand/Collapse all and collapsed alert badges', () => {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PollsPanel
          polls={[workPoll, alertPoll, ungroupedPoll]}
          pollGroups={[groupWork, groupSocial]}
          calendars={sampleCalendars}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          onRetry={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const workNode = screen.getByTestId('group-node-group-work');
    const socialNode = screen.getByTestId('group-node-group-social');
    const ungroupedNode = screen.getByTestId('ungrouped-node');

    expect(within(workNode).getByText('Q1 Planning')).toBeInTheDocument();
    expect(within(socialNode).getByText('Friday Dinner')).toBeInTheDocument();
    expect(within(ungroupedNode).getByText('Quick Coffee')).toBeInTheDocument();

    // Drag handles exist for both groups and polls
    expect(screen.getByRole('button', { name: 'Drag group Work Meetings' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Drag poll Q1 Planning' })).toBeInTheDocument();

    // Collapse Evening Social -> hides Friday Dinner and displays collapsed alert badge
    fireEvent.click(within(socialNode).getByRole('button', { name: /collapse group evening social/i }));
    expect(within(socialNode).queryByText('Friday Dinner')).not.toBeInTheDocument();
    expect(within(socialNode).getByText('1 alert')).toBeInTheDocument();

    // Collapse all collapses every branch, then Expand all restores them
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(within(workNode).queryByText('Q1 Planning')).not.toBeInTheDocument();
    expect(within(ungroupedNode).queryByText('Quick Coffee')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(within(workNode).getByText('Q1 Planning')).toBeInTheDocument();
    expect(within(socialNode).getByText('Friday Dinner')).toBeInTheDocument();
    expect(within(ungroupedNode).getByText('Quick Coffee')).toBeInTheDocument();
  });

  it('opens the group creation form and supports quick-adding a poll directly into a group', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(workPoll), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PollsPanel
          polls={[workPoll]}
          pollGroups={[groupWork]}
          calendars={sampleCalendars}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          onRetry={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Open New Group form inline
    fireEvent.click(screen.getByRole('button', { name: /new group/i }));
    expect(screen.getByText('Create Poll Group')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Create Poll Group')).not.toBeInTheDocument();

    // Quick-add a poll directly to Work Meetings
    const workNode = screen.getByTestId('group-node-group-work');
    fireEvent.click(within(workNode).getByRole('button', { name: 'Add poll to Work Meetings' }));
    const urlInput = within(workNode).getByLabelText('New poll URL for Work Meetings');
    fireEvent.change(urlInput, { target: { value: 'https://lettucemeet.com/l/sprint2' } });
    fireEvent.click(within(workNode).getByRole('button', { name: /add & sync/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect(JSON.parse(String(firstCall?.[1]?.body))).toMatchObject({
      pollUrl: 'https://lettucemeet.com/l/sprint2',
      pollGroupId: 'group-work',
    });
  });

  it('renders MovePollOverridesDialog with custom override details and triggers all three choices', () => {
    const onUseGroupDefaults = vi.fn();
    const onKeepOverrides = vi.fn();
    const onCancel = vi.fn();

    render(
      <MovePollOverridesDialog
        open
        poll={workPoll}
        targetGroup={groupSocial}
        onUseGroupDefaults={onUseGroupDefaults}
        onKeepOverrides={onKeepOverrides}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText(/Participant name \(Custom Work Name\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use group defaults' }));
    expect(onUseGroupDefaults).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep custom overrides' }));
    expect(onKeepOverrides).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('centers poll card drag handles and terminates sharp 90° tree connectors on the last poll', () => {
    const workPoll2: SyncedPollDto = {
      ...workPoll,
      id: 'poll-work-2',
      externalPollId: 'work2',
      title: 'Q2 Planning',
      sortOrder: 1,
    };
    const workPoll3: SyncedPollDto = {
      ...workPoll,
      id: 'poll-work-3',
      externalPollId: 'work3',
      title: 'Q3 Planning',
      sortOrder: 2,
    };

    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PollsPanel
          polls={[workPoll, workPoll2, workPoll3, alertPoll, ungroupedPoll]}
          pollGroups={[groupWork, groupSocial]}
          calendars={sampleCalendars}
          settings={sampleSettings}
          defaultName="Ruben"
          defaultEmail="ruben@example.com"
          retryingIds={new Set()}
          onRetry={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Multi-poll group: non-last items have a continuous vertical trunk + centered horizontal branch;
    // first item extends flush to header divider (-top-3), middle bridges gap (-top-2).
    const firstTrunk = screen.getByTestId('tree-trunk-poll-work-1');
    const middleTrunk = screen.getByTestId('tree-trunk-poll-work-2');
    expect(firstTrunk).toHaveClass('-top-3', 'bottom-0', 'w-px', 'bg-slate-700/80');
    expect(middleTrunk).toHaveClass('-top-2', 'bottom-0', 'w-px', 'bg-slate-700/80');
    expect(screen.queryByTestId('tree-trunk-poll-work-3')).not.toBeInTheDocument();

    const firstBranch = screen.getByTestId('tree-branch-connector-poll-work-1');
    const middleBranch = screen.getByTestId('tree-branch-connector-poll-work-2');
    const lastBranch = screen.getByTestId('tree-branch-connector-poll-work-3');
    expect(firstBranch).toHaveClass('bottom-1/2', 'h-px', 'bg-slate-700/80');
    expect(middleBranch).toHaveClass('bottom-1/2', 'h-px', 'bg-slate-700/80');
    expect(lastBranch).toHaveClass(
      'bottom-1/2',
      '-top-[calc(0.5rem+1px)]',
      'border-b',
      'border-l',
      'border-slate-700/80',
    );

    // Single-poll group and single ungrouped poll: no full-height trunk, L-elbow starts flush with divider
    expect(screen.queryByTestId('tree-trunk-poll-social-alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-branch-connector-poll-social-alert')).toHaveClass(
      'bottom-1/2',
      '-top-[calc(0.75rem+1px)]',
      'border-b',
      'border-l',
    );
    expect(screen.queryByTestId('tree-trunk-poll-ungrouped-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('tree-branch-connector-poll-ungrouped-1')).toHaveClass(
      'bottom-1/2',
      '-top-[calc(0.75rem+1px)]',
      'border-b',
      'border-l',
    );

    // Poll card drag handle is vertically centered (flex button + items-center wrapper, no mt-0.5)
    const dragBtn = screen.getByRole('button', { name: 'Drag poll Q1 Planning' });
    expect(dragBtn).toHaveClass('inline-flex', 'items-center', 'justify-center');
    expect(dragBtn.parentElement).not.toHaveClass('mt-0.5');
    expect(dragBtn.parentElement?.parentElement).toHaveClass('items-center');

    // Group header itself is the draggable handle (no separate grip icon button)
    const groupDragHeader = screen.getByRole('button', { name: 'Drag group Work Meetings' });
    expect(groupDragHeader.tagName).toBe('DIV');
    expect(groupDragHeader).toHaveClass('cursor-grab', 'touch-none', 'sm:items-center');
  });
});
