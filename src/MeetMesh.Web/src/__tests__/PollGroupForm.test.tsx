import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { PollGroupForm } from '../components/poll-groups/PollGroupForm';
import { buildCalendarRulesForSubmit, type GroupFormState } from '../components/poll-groups/types';
import type { PollGroupCalendarRule } from '../types';

const baseForm: GroupFormState = {
  name: 'Work Group',
  description: '',
  useCustomWorkingHours: false,
  weeklyWindows: [],
  bufferBeforeText: '',
  bufferAfterText: '',
  defaultRespectWorkingHours: true,
  defaultMarkBufferOverlapAsMaybe: false,
  participantNameOverride: '',
  participantEmailOverride: '',
  useCustomCalendarSelection: true,
  rulesByKey: {},
};

describe('PollGroupForm & calendar rule preservation', () => {
  it('disables save when calendars have not loaded yet', () => {
    const testQueryClient = createQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <PollGroupForm
          editingGroupId="new"
          initialForm={baseForm}
          calendarItems={[]}
          calendarsLoaded={false}
          settings={null}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const saveButton = screen.getByRole('button', { name: /create group/i });
    expect(saveButton).toBeDisabled();
    expect(screen.getByText(/loading connected calendars/i)).toBeInTheDocument();
  });

  it('preserves unmatched calendar rules (e.g. temporarily disconnected calendars) on submit', () => {
    const disconnectedRule: PollGroupCalendarRule = {
      sourceKind: 'Google',
      calendarKey: 'archived-cal@group.calendar.google.com',
      isIncluded: true,
      inheritGlobalFilter: false,
      includeEventRegex: 'Shift',
      excludeEventRegex: null,
      eventFilterFields: 'SummaryOnly',
      ignoreAllDayEvents: false,
    };

    const form: GroupFormState = {
      ...baseForm,
      useCustomCalendarSelection: true,
      rulesByKey: {
        'Google:archived-cal@group.calendar.google.com': disconnectedRule,
      },
    };

    const submitted = buildCalendarRulesForSubmit(form, [
      {
        sourceKind: 'Subscribed',
        calendarKey: 'sub-1',
        label: 'Team ICS',
        sublabel: 'Subscribed ICS',
        globallyEnabled: true,
        globalFilter: {
          includeEventRegex: null,
          excludeEventRegex: null,
          eventFilterFields: 'SummaryOnly',
          ignoreAllDayEvents: false,
        },
      },
    ]);

    expect(submitted).toContainEqual(disconnectedRule);
  });
});
