import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import type { State } from '../types/game';
import { useCustody } from '../universe/stellar';
import type { Universe } from '../universe/types';
import { setAside } from './serverRules';

/** The fleets that stand still and take no new order: a core holds them, or their last order was set aside. `failed` is undefined until the server has answered. Nothing is asked while no fleet stands. */
export function useHeldFleets(state: State, planetId?: string): { locked: string[]; failed?: string[] } {
  const arrivals = state.fleets.filter(item => item.status === 'ARRIVED').map(item => item.arrival_at), enabled = arrivals.length > 0;
  const locked = (useCustody(planetId, enabled).data?.operations ?? []).filter(item => item.status === 'returning' && item.held_reason).map(item => item.fleet_id!);
  // Asked again after each arrival: an answer from before it still has the order of a fleet that only arrived.
  const open = useQuery({ queryKey: ['universe', 'orders', Math.max(...arrivals)], queryFn: () => apiRequest<Universe>('/api/universe'), refetchInterval: 10000, enabled }).data?.missions;
  return { locked, failed: open && setAside(open, state.observed_at ?? Date.now() / 1000) };
}
