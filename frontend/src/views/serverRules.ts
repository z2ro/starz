import type { Catalog, Fleet, Hull, State } from '../types/game';

/** Sum of one effect over the researched levels: `effect` in starz/progression.py. */
export function effect(catalog: Catalog, state: State, key: string) {
  return catalog.technologies.reduce((sum, tech) => {
    const level = state.empire_levels?.[tech.id] ?? 0;
    return sum + Object.entries(tech.milestones ?? {}).reduce((n, [at, more]) => level >= Number(at) ? n + (more[key] ?? 0) : n, (tech.effects?.[key] ?? 0) * level);
  }, 0);
}

/** Real seconds until a ship ordered now is ready: `build_ship` in starz/simulation.py. */
export const assemblySeconds = (catalog: Catalog, state: State, hull: Hull) => hull.duration / (1 + effect(catalog, state, 'ship_speed')) / (state.speed ?? 1);

type Place = { x: number; y: number };
/** Fuel that this fleet needs from where it stands to a place: `way_home` in starz/persistent/service.py. Undefined when the state lacks a part of it. */
export function fuelTo(catalog: Catalog, state: State, fleet: Fleet, to: Place) {
  const mode = catalog.travel_modes.find(item => item.id === 'NORMAL'), distance = Math.sqrt((fleet.x - to.x) ** 2 + (fleet.y - to.y) ** 2) || .25;
  const each = fleet.ship_ids.map(id => {
    const ship = state.ships.find(item => item.id === id), drive = catalog.propulsion.find(item => item.id === ship?.propulsion_id), fuel = catalog.fuels.find(item => item.id === ship?.fuel_id);
    return ship && drive && fuel && mode ? Math.ceil(ship.mass * distance * mode.fuel_modifier / drive.fuel_efficiency / fuel.energy_density) : NaN;
  });
  const total = Math.ceil(each.reduce((sum, n) => sum + n, 0) / (1 + effect(catalog, state, 'fuel')));
  return each.length && !Number.isNaN(total) ? total : undefined;
}

type World = NonNullable<State['planets']>[number];
export type Stranded = { refusal: string; /** What the player can do. */ help?: string; /** What the way back takes, and what the fleet has. */ numbers?: string; /** Own planet that the next mission of the fleet should reinforce. */ target?: string };
/** The planet where the ships were built. The server sends it in each fleet. */
const originOf = (state: State, fleet: Fleet) => state.planets?.find(world => world.id === (fleet as Fleet & { origin_planet_id?: string | null }).origin_planet_id);
const worldsHere = (state: State, fleet: Fleet) => (state.planets ?? []).filter(world => world.x === fleet.x && world.y === fleet.y);

/** The own planets where an arrived fleet may stand, when its reserve does not reach its origin. */
export function berthsToAsk(catalog: Catalog, state: State, fleet: Fleet) {
  return lacksFuel(catalog, state, fleet) ? worldsHere(state, fleet) : [];
}
function lacksFuel(catalog: Catalog, state: State, fleet: Fleet) {
  const origin = originOf(state, fleet), need = origin && fuelTo(catalog, state, fleet, origin);
  return origin && need !== undefined && fleet.fuel_reserve !== undefined && fleet.fuel_reserve < need ? { origin, need, reserve: fleet.fuel_reserve } : undefined;
}

/**
 * Why the server refuses the return of an arrived fleet for its fuel, and what helps.
 * `berth` is the own planet where the fleet stands, null when it stands on none, undefined while that is not known.
 */
export function stranded(catalog: Catalog, state: State, fleet: Fleet, berth: string | null | undefined, number: (n: number) => string): Stranded | undefined {
  const lack = lacksFuel(catalog, state, fleet);
  if (!lack) return;
  const { origin, need, reserve } = lack, refusal = 'Falta combustível para voltar.', numbers = `A volta gasta ${number(need)} de combustível e a frota tem ${number(reserve)}.`;
  if (berth === undefined) return { refusal, numbers };
  const active = state.active_planet?.id, here = state.planets!.find(world => world.id === berth);
  if (here) {
    const stock = `a nova missão usa o combustível de ${here.name}.`;
    const order = here.id === active ? stock[0].toUpperCase() + stock.slice(1) : `Selecione ${here.name} em Planeta atual: ${stock}`;
    return here.id === origin.id ? { refusal: 'Já está na origem.', help: order } : { refusal, numbers, help: order, target: origin.id };
  }
  const away = (world: World) => (world.x - fleet.x) ** 2 + (world.y - fleet.y) ** 2, near = [...state.planets!].sort((a, b) => away(a) - away(b)), closest = near[0], farthest = near[near.length - 1];
  // From a planet of the same system the server refuses every order to ships that stand on none of its planets.
  const before = worldsHere(state, fleet).some(world => world.id === active) ? 'Selecione um planeta de outro sistema. ' : '';
  if ((fuelTo(catalog, state, fleet, closest) ?? Infinity) <= reserve) return { refusal, numbers, help: `${before}O combustível dá para reforçar ${closest.name} (${closest.x}:${closest.y}).`, target: closest.id };
  // A second fleet brings a surplus only from farther away than the planet where both go.
  if (away(farthest) > away(closest)) return { refusal, numbers, help: `Mande outra frota de ${farthest.name}, com o mesmo motor e combustível, e leve as duas a ${closest.name}.` };
  return { refusal, numbers, help: 'Pesquise Economia de combustível ou funde uma colônia mais perto.' };
}
