import { useEffect } from 'react';
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { serverNow } from '../universe/experience';
import type { Catalog, Galaxy, State } from '../types/game';

export const queryKeys = {
  catalog: ['catalog'] as const,
  state: (planetId?: string | null) => ['state', planetId ?? 'default'] as const,
  galaxy: (centerX?: number, centerY?: number, radius = 2) => ['galaxy', centerX ?? 'home', centerY ?? 'home', radius] as const,
};

export function useCatalogQuery() {
  return useQuery({ queryKey: queryKeys.catalog, queryFn: () => apiRequest<Catalog>('/api/catalog'), staleTime: Infinity });
}

const STATE_INTERVAL = 15000;
/** A browser fires a longer timer at once. */
const LONGEST_TIMER = 2 ** 31;
/** When the next work, research, ship or flight of this answer ends, on the clock of the server. Infinity when nothing is under way; an incomplete answer counts as that. */
export function nextEnd(state: State) {
  const now = state.observed_at ?? Date.now() / 1000, ends = [...(state.construction ?? []).map(job => job.complete_at), ...Object.values(state.research_domains ?? {}).map(job => job.active ? job.complete_at : null), ...(state.defenses?.queue ?? []).map(job => job.complete_at),
    ...(state.ships ?? []).map(ship => ship.ready_at), ...(state.fleets ?? []).map(fleet => fleet.status === 'TRANSIT' ? fleet.arrival_at : null), ...(state.stargraves ?? []).map(unit => unit.arrival_at)];
  return Math.min(...ends.filter((end): end is number => typeof end === 'number' && end > now));
}
/**
 * Asks once more when the next known end comes, so that the result is not heard of up to 15 s late.
 * A hidden page rests, as with the regular question, and asks when it is seen again if the end came meanwhile.
 * Each answer gives one question at most: an end that it has behind it counts no more, so an order that the server finishes late makes no loop.
 */
function useKnownEnd(state?: State) {
  const client = useQueryClient();
  useEffect(() => {
    if (!state) return;
    const end = nextEnd(state);
    let asked = false;
    const ask = () => {
      if (asked || !focusManager.isFocused()) return;
      asked = true;
      for (const key of ['state', 'universe', 'galaxy']) void client.refetchQueries({ queryKey: [key], type: 'active' }, { cancelRefetch: false });
    };
    const wait = (end - serverNow(state)) * 1000, timer = wait < LONGEST_TIMER ? setTimeout(ask, Math.max(0, wait)) : undefined;
    const forget = focusManager.subscribe(() => { if (serverNow(state) >= end) ask(); });
    return () => { clearTimeout(timer); forget(); };
  }, [state, client]);
}

export function useStateQuery(planetId?: string | null) {
  const query = planetId ? `/api/state?planet_id=${encodeURIComponent(planetId)}` : '/api/state';
  const answer = useQuery({ queryKey: queryKeys.state(planetId), queryFn: () => apiRequest<State>(query), refetchInterval: STATE_INTERVAL, refetchIntervalInBackground: false });
  useKnownEnd(answer.data);
  return answer;
}

export function useGalaxyQuery(center?: [number, number], enabled = true) {
  const query = center ? `/api/galaxy?radius=2&center_x=${center[0]}&center_y=${center[1]}` : '/api/galaxy?radius=2';
  return useQuery({ queryKey: queryKeys.galaxy(center?.[0], center?.[1]), queryFn: () => apiRequest<Galaxy>(query), enabled, staleTime: 5000 });
}
