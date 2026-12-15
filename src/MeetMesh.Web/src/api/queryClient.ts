import { QueryClient } from '@tanstack/react-query';
import {
  getGetCalendarScheduleQueryKey,
  getGetCalendarsQueryKey,
} from '../generated/endpoints/calendars/calendars';
import { getGetPollGroupsQueryKey } from '../generated/endpoints/poll-groups/poll-groups';
import { getGetPollsQueryKey } from '../generated/endpoints/polls/polls';
import { getGetSettingsQueryKey } from '../generated/endpoints/settings/settings';
import { ApiError } from './mutator';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
            return false;
          }
          return failureCount < 1;
        },
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export const queryClient = createQueryClient();

export async function invalidateWorkspaceQueries(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: getGetPollsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetPollGroupsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetCalendarsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() }),
    client.invalidateQueries({ queryKey: getGetSettingsQueryKey() }),
  ]);
}

export async function invalidatePollsAndGroups(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: getGetPollsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetPollGroupsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() }),
  ]);
}

export async function invalidateCalendarsAndPolls(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: getGetCalendarsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() }),
    client.invalidateQueries({ queryKey: getGetPollsQueryKey() }),
  ]);
}

export async function invalidateSettingsAndPolls(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: getGetSettingsQueryKey() }),
    client.invalidateQueries({ queryKey: getGetCalendarScheduleQueryKey() }),
    client.invalidateQueries({ queryKey: getGetPollsQueryKey() }),
  ]);
}
