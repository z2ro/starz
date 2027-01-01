import { duration, label, meetsRequirements } from '../app/format';
import type { Catalog, Fleet, Hull, Ship, State } from '../types/game';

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
type Body = Pick<Ship, 'mass' | 'propulsion_id' | 'fuel_id'>;
/** Fuel of one ship between two places before the bonuses: `preview_travel` in starz/travel.py. NaN when the catalog lacks a part of it. */
function rawFuel(catalog: Catalog, ship: Body | undefined, from: Place, to: Place) {
  const mode = catalog.travel_modes.find(item => item.id === 'NORMAL'), distance = Math.sqrt((from.x - to.x) ** 2 + (from.y - to.y) ** 2) || .25;
  const drive = catalog.propulsion.find(item => item.id === ship?.propulsion_id), fuel = catalog.fuels.find(item => item.id === ship?.fuel_id);
  return ship && drive && fuel && mode ? Math.ceil(ship.mass * distance * mode.fuel_modifier / drive.fuel_efficiency / fuel.energy_density) : NaN;
}
const paid = (catalog: Catalog, state: State, raw: number) => Math.ceil(raw / (1 + effect(catalog, state, 'fuel')));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const rawOf = (catalog: Catalog, state: State, fleet: Fleet, to: Place) => sum(fleet.ship_ids.map(id => rawFuel(catalog, state.ships.find(ship => ship.id === id), fleet, to)));
/** Fuel that this fleet needs from where it stands to a place: `way_home` in starz/persistent/service.py. Undefined when the state lacks a part of it. */
export function fuelTo(catalog: Catalog, state: State, fleet: Fleet, to: Place) {
  const total = paid(catalog, state, rawOf(catalog, state, fleet, to));
  return fleet.ship_ids.length && !Number.isNaN(total) ? total : undefined;
}

type World = NonNullable<State['planets']>[number];
export type Stranded = { refusal: string; /** What the player can do, one step after the other. */ help?: string[]; /** What the way back takes, and what the fleet has. */ numbers?: string; /** Own planet that the next mission should reinforce. */ target?: string;
  /** All fleets that go together from the selected planet, when this one needs the fuel of others. */ together?: string[]; /** The fleet that has to come first. */ second?: Second };
/** `count` ships of a class from one own planet to the place of the stranded fleet; `launch` is what `from` pays for them. */
export type Second = { count: number; hull: string; from: string; launch: number };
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

/** The most ships that one mission takes: `dispatch` in starz/persistent/service.py. */
const MISSION_SHIPS = 100;
type Rescue = { to: World; fleets: Fleet[]; second?: Second };
/**
 * How this fleet reaches an own planet with the fuel of others: together with fleets that are or will be here, or with
 * the fewest new ships. A mission from open space adds up the reserves of its fleets, and a fleet arrives with the fuel
 * of its way back, so ships from the planet farthest away bring the most, and the closest planet asks for the least.
 */
function rescue(catalog: Catalog, state: State, fleet: Fleet, worlds: World[], held: string[]): Rescue | undefined {
  const away = (world: World) => (world.x - fleet.x) ** 2 + (world.y - fleet.y) ** 2, near = [...worlds].sort((a, b) => away(a) - away(b)), to = near[0], from = near[near.length - 1];
  const engine = state.ships.find(ship => ship.id === fleet.ship_ids[0]), rate = 1 + effect(catalog, state, 'fuel');
  if (!to || !engine) return;
  const reserve = (item: Fleet) => item.fuel_reserve ?? 0, size = (fleets: Fleet[]) => sum(fleets.map(item => item.ship_ids.length));
  // A fleet on its way counts from the place where it arrives.
  const raw = (item: Fleet) => rawOf(catalog, state, { ...item, x: fleet.x, y: fleet.y }, to), surplus = (item: Fleet) => reserve(item) * rate - raw(item);
  const enough = (fleets: Fleet[], moreRaw = 0, moreReserve = 0) => size(fleets) <= MISSION_SHIPS && paid(catalog, state, sum(fleets.map(raw)) + moreRaw) <= sum(fleets.map(reserve)) + moreReserve;
  const others = (transit: boolean) => state.fleets.filter(item => {
    const ship = state.ships.find(one => one.id === item.ship_ids[0]), here = item.status === 'ARRIVED' ? item.x === fleet.x && item.y === fleet.y
      : transit && ['MOVE', 'REINFORCE'].includes(item.operation ?? item.mission) && item.destination_x === fleet.x && item.destination_y === fleet.y;
    return item.id !== fleet.id && here && !held.includes(item.id) && ship?.propulsion_id === engine.propulsion_id && ship.fuel_id === engine.fuel_id;
  }).sort((a, b) => surplus(b) - surplus(a));
  for (const transit of [false, true]) {
    const fleets = [fleet];
    for (const item of others(transit)) if (size([...fleets, item]) <= MISSION_SHIPS) { fleets.push(item); if (enough(fleets)) return { to, fleets }; }
  }
  const bases = [[fleet]];
  for (const item of others(true)) if (surplus(item) > 0 && size([...bases[0], item]) <= MISSION_SHIPS) bases[0] = [...bases[0], item];
  if (bases[0].length > 1) bases.push([fleet]);
  const own = fleet.ship_ids.map(id => state.ships.find(ship => ship.id === id)?.hull_id), drive = catalog.propulsion.find(item => item.id === engine.propulsion_id);
  const second = (hulls: Hull[]) => bases.flatMap(fleets => hulls.flatMap(hull => {
    const ship = { mass: hull.mass, propulsion_id: engine.propulsion_id, fuel_id: engine.fuel_id }, back = rawFuel(catalog, ship, fleet, to), out = rawFuel(catalog, ship, from, fleet);
    for (let count = 1; count <= MISSION_SHIPS - size(fleets); count++) {
      const brought = paid(catalog, state, count * out);
      if (enough(fleets, count * back, brought)) return [{ to, fleets, second: { count, hull: hull.id, from: from.id, launch: 2 * brought } }];
    }
    return [];
  })).sort((a, b) => a.second.count - b.second.count)[0];
  // Ships of the same class first; another class only where those are not enough and the player may build it.
  return second(catalog.ships.filter(hull => own.includes(hull.id))) ?? second(catalog.ships.filter(hull => !own.includes(hull.id) && !!drive && hull.compatible_propulsion.includes(drive.id) && meetsRequirements(catalog, state, hull) && meetsRequirements(catalog, state, drive)));
}

/** What would let a fleet come back that nothing helps now: a level of the technology of fuel, or a colony where it stands. */
function changes(catalog: Catalog, state: State, fleet: Fleet, worlds: World[], held: string[]) {
  const place = `${fleet.x}:${fleet.y}`, abroad = worlds.some(world => world.x !== fleet.x || world.y !== fleet.y);
  // From a system with own planets, a fleet that stands on none of them leaves only by an order from another system.
  if (!abroad) return 'uma colônia em outro sistema';
  const parts: string[] = [], tech = catalog.technologies.find(item => item.effects?.fuel), at = tech ? state.empire_levels?.[tech.id] ?? 0 : 0;
  for (let level = at + 1; tech && level <= 50; level++) {
    const later = { ...state, empire_levels: { ...state.empire_levels, [tech.id]: level } };
    if (worlds.some(world => (fuelTo(catalog, later, fleet, world) ?? Infinity) <= (fleet.fuel_reserve ?? 0))) { parts.push(`${tech.name} no nível ${level}`); break; }
  }
  const colony = { id: '', name: '', x: fleet.x, y: fleet.y, planet_index: 0, population_total: 0, home: false };
  if (!worldsHere(state, fleet).length && ((fuelTo(catalog, state, fleet, colony) ?? Infinity) <= (fleet.fuel_reserve ?? 0) || rescue(catalog, state, fleet, [...worlds, colony], held))) parts.push(`uma colônia em ${place}`);
  return parts.join(' ou ');
}

/**
 * Why the server refuses the return of an arrived fleet for its fuel, and what helps.
 * `berth` is the own planet where the fleet stands, null when it stands on none, undefined while that is not known.
 * `held` are the fleets that a core holds: they take no order.
 */
export function stranded(catalog: Catalog, state: State, fleet: Fleet, berth: string | null | undefined, number: (n: number) => string, held: string[] = []): Stranded | undefined {
  const lack = lacksFuel(catalog, state, fleet);
  if (!lack) return;
  const { origin, need, reserve } = lack, refusal = 'Falta combustível para voltar.', numbers = `A volta gasta ${number(need)} de combustível e a frota tem ${number(reserve)}.`;
  if (berth === undefined) return { refusal, numbers };
  const worlds = state.planets!, active = state.active_planet?.id, here = worlds.find(world => world.id === berth), fuel = state.ships.find(ship => ship.id === fleet.ship_ids[0])!.fuel_id;
  const select = (world: World) => world.id === active ? [] : [`Selecione ${world.name} em Planeta atual.`];
  /** What a planet pays, and what it still lacks for that. */
  const price = (world: World, amount: number) => { const stock = world.stocks?.[fuel]; return `${number(amount)} de ${label(catalog, fuel)}${stock !== undefined && stock < amount ? `: faltam ${number(Math.ceil(amount - stock))} em ${world.name}` : ''}`; };
  if (here?.id === origin.id) return { refusal: 'Já está na origem.', help: [...select(here), `A nova missão usa o combustível de ${here.name}.`] };
  if (here) return { refusal, numbers, help: [...select(here), `Reforçar ${origin.name} (${origin.x}:${origin.y}) gasta ${price(here, 2 * need)}.`], target: origin.id };
  // From a planet of the same system the server refuses every order to ships that stand on none of its planets.
  const abroad = worlds.some(world => world.x !== fleet.x || world.y !== fleet.y), before = worldsHere(state, fleet).some(world => world.id === active) ? ['Selecione um planeta de outro sistema.'] : [];
  const reached = worlds.map(world => ({ world, cost: fuelTo(catalog, state, fleet, world) ?? Infinity })).sort((a, b) => a.cost - b.cost)[0];
  if (abroad && reached.cost <= reserve) return { refusal, numbers, help: [...before, `O combustível dá para reforçar ${reached.world.name} (${reached.world.x}:${reached.world.y}).`], target: reached.world.id };
  const plan = abroad ? rescue(catalog, state, fleet, worlds, held) : undefined;
  if (!plan) { const change = changes(catalog, state, fleet, worlds, held); return { refusal, numbers, help: ['Nenhuma frota sua pode buscar esta agora.', ...(change ? [`O que muda isso: ${change}.`] : [])] }; }
  const goal = `${plan.to.name} (${plan.to.x}:${plan.to.y})`, together = plan.fleets.map(item => item.id), second = plan.second;
  if (!second) {
    const last = Math.max(...plan.fleets.map(item => item.status === 'TRANSIT' ? item.eta : 0)), all = `as ${plan.fleets.length} frotas`;
    return last ? { refusal, numbers, help: [`Espere ${duration(last)}: outra frota traz combustível.`, `Depois reforce ${goal} com ${all} juntas.`] }
      : { refusal, numbers, help: [...before, `Reforce ${goal} com ${all} juntas: o combustível somado dá.`], target: plan.to.id, together: before.length ? undefined : together };
  }
  const from = worlds.find(world => world.id === second.from)!, hull = catalog.ships.find(item => item.id === second.hull)!, more = plan.fleets.length > 1 ? ' mais' : '';
  const engine = hull.compatible_propulsion.length > 1 ? ` de ${label(catalog, state.ships.find(ship => ship.id === fleet.ship_ids[0])!.propulsion_id)}` : '';
  return { refusal, numbers, second, help: [...select(from), `Reposicione${more} ${second.count} ${hull.name}${engine} em ${fleet.x}:${fleet.y}.`, `A partida gasta ${price(from, second.launch)}.`, `Depois reforce ${goal} com todas juntas.`] };
}
