import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { queryKeys } from './queries';
import type { ActionName } from '../types/game';

export function useGameMutation(planetId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: ActionName; body: Record<string, unknown> }) => apiRequest<Record<string, unknown>>(`/api/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['universe'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.state(planetId) });
    },
  });
}
