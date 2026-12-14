import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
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
  participantEmailOverride: 'group@meetmesh.local',
  useCustomCalendarSelection: false,
  calendarRules: [],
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
  participantEmail: 'custom@meetmesh.local',
  hasParticipantNameOverride: true,
  hasParticipantEmailOverride: true,
  hasRespectWorkingHoursOverride: true,
  hasMarkBufferOverlapAsMaybeOverride: true,
  hasProviderToken: true,
  respectWorkingHours: true,
  markBufferOverlapAsMaybe: false,
  isEnabled: true,
  syncStatus: 'Synced',
  lastErrorCode: 'None',
  lastErrorMessage: null,
  consecutiveFailures: 0,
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
    const updateSpy = vi.spyOn(api, 'updatePoll').mockResolvedValue(samplePoll);
    const onSaved = vi.fn().mockResolvedValue(undefined);

    render(
      <PollEditDrawer
        poll={samplePoll}
        pollGroups={[sampleGroup]}
        defaultName="Alice"
        defaultEmail="alice@meetmesh.local"
        onCancel={vi.fn()}
        onSaved={onSaved}
      />,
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

    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith(
      'poll-1',
      expect.objectContaining({
        pollGroupId: 'group-1',
        keepPollOverrides: true,
        participantName: 'Custom Name',
        providerToken: '',
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
