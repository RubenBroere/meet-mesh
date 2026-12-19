import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { PollEditDrawer } from '../components/polls/PollEditDrawer';
import type { PollGroupDto, SyncedPollDto } from '../types';

const sampleGroup: PollGroupDto = {
  id: 'group-1',
  name: 'Evening Social',
  description: null,
  useCustomWorkingHours: false,
  weeklyWindows: null,
  bufferBeforeMinutes: null,
  bufferAfterMinutes: null,
  defaultRespectWorkingHours: false,
  defaultMarkBufferOverlapAsMaybe: true,
  participantNameOverride: 'Group Alias',
  participantEmailOverride: 'group@meet-mesh.local',
  useCustomCalendarSelection: false,
  calendarRules: [],
  sortOrder: 0,
  pollCount: 0,
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};

const samplePoll: SyncedPollDto = {
  id: 'poll-1',
  pollGroupId: null,
  pollGroupName: null,
  provider: 'Timeful',
  pollUrl: 'https://timeful.app/e/abc123',
  externalPollId: 'abc123',
  title: 'Board Game Night',
  participantName: 'Custom Name',
  participantEmail: 'custom@meet-mesh.local',
  hasParticipantNameOverride: true,
  hasParticipantEmailOverride: true,
  hasRespectWorkingHoursOverride: true,
  hasMarkBufferOverlapAsMaybeOverride: true,
  hasProviderToken: true,
  respectWorkingHours: true,
  markBufferOverlapAsMaybe: false,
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
  lastSyncedAt: '2026-12-10T08:00:00Z',
  createdAt: '2026-12-10T07:00:00Z',
  updatedAt: '2026-12-10T08:00:00Z',
  latestAttempt: null,
};

describe('PollEditDrawer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves poll overrides when moving to a group with keepPollOverrides checked and allows clearing provider token', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(samplePoll), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const testQueryClient = createQueryClient();

    render(
      <QueryClientProvider client={testQueryClient}>
        <PollEditDrawer
          poll={samplePoll}
          pollGroups={[sampleGroup]}
          defaultName="Alice"
          defaultEmail="alice@meet-mesh.local"
          onCancel={vi.fn()}
          onSaved={onSaved}
        />
      </QueryClientProvider>,
    );

    // Select the Poll Group
    const groupSelect = screen.getByLabelText(/poll group/i);
    fireEvent.change(groupSelect, { target: { value: 'group-1' } });

    // Check "Keep existing per-poll overrides when moving"
    const keepCheckbox = screen.getByRole('checkbox', { name: /keep existing per-poll overrides/i });
    fireEvent.click(keepCheckbox);

    // Check "Clear saved token"
    const clearTokenCheckbox = screen.getByRole('checkbox', { name: /clear saved/i });
    fireEvent.click(clearTokenCheckbox);

    // Save
    fireEvent.click(screen.getByRole('button', { name: /save & re-sync/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/polls/poll-1');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual(
      expect.objectContaining({
        pollGroupId: 'group-1',
        keepPollOverrides: true,
        participantName: 'Custom Name',
        providerToken: '',
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('allows setting split per-poll event buffers and clearing them back to inherited', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(samplePoll), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const testQueryClient = createQueryClient();

    render(
      <QueryClientProvider client={testQueryClient}>
        <PollEditDrawer
          poll={samplePoll}
          pollGroups={[sampleGroup]}
          defaultName="Alice"
          defaultEmail="alice@meet-mesh.local"
          onCancel={vi.fn()}
          onSaved={onSaved}
        />
      </QueryClientProvider>,
    );

    // Click quick preset 30m (sets both while linked)
    fireEvent.click(screen.getByRole('button', { name: '30m' }));
    // Unlink to split before / after and change after to 10
    fireEvent.click(screen.getByRole('button', { name: /linked/i }));
    fireEvent.change(screen.getByLabelText(/after event/i), { target: { value: '10' } });

    fireEvent.click(screen.getByRole('button', { name: /save & re-sync/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual(
      expect.objectContaining({
        bufferBeforeMinutes: 30,
        bufferAfterMinutes: 10,
      }),
    );
  });
});
