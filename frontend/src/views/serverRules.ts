import { coverage, duration, label } from '../app/format';
import { missionNames } from '../universe/experience';
import type { Catalog, Fleet, Hull, Ship, State } from '../types/game';

const coreMissions: Record<string, string> = { CORE_PICKUP: 'Coleta do núcleo', CORE_TRANSPORT: 'Transporte do núcleo', CORE_RETURN: 'Retorno do núcleo' };
/** What a fleet does, in the words of the player. One that is not known here shows no id. */
export const missionName = (id: string) => missionNames[id] ?? coreMissions[id] ?? 'Missão';

/** Sum of one effect over the researched levels: `effect` in starz/progression.py. */
export function effect(catalog: Catalog, state: State, key: string) {
  return catalog.technologies.reduce((sum, tech) => {
    const level = state.empire_levels?.[tech.id] ?? 0;
    return sum + Object.entries(tech.milestones ?? {}).reduce((n, [at, more]) => level >= Number(at) ? n + (more[key] ?? 0) : n, (tech.effects?.[key] ?? 0) * level);
  }, 0);
}

/** Real seconds until a ship ordered now is ready: `build_ship` in starz/simulation.py. */
export const assemblySeconds = (catalog: Catalog, state: State, hull: Hull) => hull.duration / (1 + effect(catalog, state, 'ship_speed')) / (state.speed ?? 1);

/** Points of structure that the shipyard of this planet gives back in one real second, to all its docked ships together: `_repair_docked_ships` in starz/simulation.py. */
export const repairRate = (state: State) => 2 * (state.districts.orbital_shipyard ?? 0) * (state.speed ?? 1) * coverage(state);

/** An installation with the most batches that it can make, its inputs and its products. */
export type Plant = { id: string; most: number; processing: Record<string, number>; production: Record<string, number> };
/** Batches of each installation at this moment: `_paces` in starz/economy.py. A processor whose products are all full makes only what the others use now. */
export function pacesOf(installations: Plant[], empty: (id: string) => boolean, full: (id: string) => boolean): Record<string, number> {
  const plants = [...installations].sort((a, b) => a.id < b.id ? -1 : 1), processors = plants.filter(plant => Object.keys(plant.processing).length);
  const closed = new Set(processors.filter(plant => Object.keys(plant.production).every(full)).map(plant => plant.id));
  const still: Record<string, number> = Object.fromEntries(plants.map(plant => [plant.id, processors.includes(plant) ? 0 : plant.most])), paces = { ...still };
  const total = (kind: 'production' | 'processing', id: string, counts = (_other: string) => true) => plants.reduce((sum, plant) => counts(plant.id) ? sum + paces[plant.id] * (plant[kind][id] ?? 0) : sum, 0);
  for (let round = 0; round <= plants.length; round++) {
    const before = { ...paces };
    for (const { id: key, most, processing, production } of processors) {
      let pace = Math.min(most, ...Object.entries(processing).filter(([id]) => empty(id)).map(([id, amount]) => (total('production', id) - total('processing', id, other => other < key)) / amount));
      if (closed.has(key)) pace = Math.min(pace, Math.max(0, ...Object.entries(production).map(([id, amount]) => (total('processing', id) - total('production', id, other => other < key || !closed.has(other))) / amount)));
      paces[key] = Math.max(0, pace);
    }
    if (processors.every(({ id }) => paces[id] === before[id])) return paces;
  }
  return still;
}

type Place = { x: number; y: number };
type Body = Pick<Ship, 'mass' | 'propulsion_id' | 'fuel_id'>;
/** Fuel of one ship between two places before the bonuses: `preview_travel` in starz/travel.py. NaN for a ship that the state lacks. */
function rawFuel(catalog: Catalog, ship: Body | undefined, from: Place, to: Place) {
  if (!ship) return NaN;
  const mode = catalog.travel_modes.find(item => item.id === 'NORMAL')!, distance = Math.sqrt((from.x - to.x) ** 2 + (from.y - to.y) ** 2) || .25;
  const drive = catalog.propulsion.find(item => item.id === ship.propulsion_id)!, fuel = catalog.fuels.find(item => item.id === ship.fuel_id)!;
  return Math.ceil(ship.mass * distance * mode.fuel_modifier / drive.fuel_efficiency / fuel.energy_density);
}
const paid = (catalog: Catalog, state: State, raw: number) => Math.ceil(raw / (1 + effect(catalog, state, 'fuel')));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const rawOf = (catalog: Catalog, state: State, fleet: Fleet, to: Place) => sum(fleet.ship_ids.map(id => rawFuel(catalog, state.ships.find(ship => ship.id === id), fleet, to)));
/** Fuel that this fleet needs from where it stands to a place: `way_home` in starz/persistent/service.py. NaN when the state lacks one of its ships. */
export const fuelTo = (catalog: Catalog, state: State, fleet: Fleet, to: Place) => paid(catalog, state, rawOf(catalog, state, fleet, to));

/**
 * The fleets that stand still although their last order is open: it failed and the server set it aside (starz/persistent/set_aside.py).
 * The server refuses a new order for them and prices the return by the open one. The order of a fleet on its way is not due yet.
 */
export const setAside = (missions: { fleet_id: string; due_at: number }[], now: number) => missions.filter(order => order.due_at <= now).map(order => order.fleet_id);

/** Why a fleet that stands still takes no new mission, in Frotas and in "Planejar missão". */
export const ORDER_FAILED = 'A última ordem não pôde ser concluída. Tente chamar a frota de volta; se o servidor recusar, avise o administrador.', CORE_HOLDS = 'Retida no transporte do núcleo.';
export const LACKS_FUEL = 'Falta combustível para voltar.';

type World = NonNullable<State['planets']>[number];
export type Stranded = { /** Why the return is blocked. Without it the server decides. */ refusal?: string; /** What the player can do, one step after the other. */ help?: string[]; /** What the way back takes, and what the fleet has. */ numbers?: string; /** Own planet that the next mission should reinforce. */ target?: string;
  /** All fleets that go together from the selected planet, when this one needs the fuel of others. */ together?: string[]; /** The fleet that has to come first. */ second?: Second };
/** `count` ships of a class from one own planet to the place of the stranded fleet; `launch` is what `from` pays for them. */
export type Second = { count: number; hull: string; from: string; launch: number };
/** The planet where the ships were built. The server sends it in each fleet. */
const originOf = (state: State, fleet: Fleet) => state.planets!.find(world => world.id === (fleet as Fleet & { origin_planet_id?: string | null }).origin_planet_id);
const worldsHere = (state: State, fleet: Fleet) => state.planets!.filter(world => world.x === fleet.x && world.y === fleet.y);

const fleetOf = (state: State, id: string) => state.fleets.find(fleet => fleet.ship_ids.includes(id));
/** The system where a ship stands: `locate` in starz/persistent/service.py. */
export const placeOf = (state: State, ship: Ship): Place => { const fleet = fleetOf(state, ship.id); return { x: fleet?.x ?? ship.system_x ?? state.system.x, y: fleet?.y ?? ship.system_y ?? state.system.y }; };
const same = (a: Place, b: Place) => a.x === b.x && a.y === b.y;
export const inSelectedSystem = (state: State, ship: Ship) => same(placeOf(state, ship), state.system);
/** The least fuel that a mission takes is 1. */
const fuelled = (fleet?: Fleet) => !!fleet && (fleet.fuel_reserve ?? Infinity) >= 1;

/** The ships that take an order now, wherever they stand: `busy` in starz/persistent/service.py. `held` are the fleets that take none. */
export const freeToGo = (state: State, held: string[], now: number) => (ship: Ship) => { const fleet = fleetOf(state, ship.id); return ship.ready_at <= now && fleet?.status !== 'TRANSIT' && !(fleet && held.includes(fleet.id)); };
/** The free ships that stand on the selected planet, alone or in a fleet that is parked there. Frotas and "Planejar missão" count the same. */
export const readyHere = (state: State, free: (ship: Ship) => boolean) => state.ships.filter(ship => free(ship) && inSelectedSystem(state, ship) && !staysBehind(state, ship, [], free));

/** A stellar unit that may be a target. `seen` only where it is known by a report: the place and the time of that. */
export type KnownUnit = { id: string; planet_id: string; state: string; owner_id?: string; seen?: { at: number; expires_at: number; name: string; x: number; y: number; index: number } };
type Sighting = { planet_id: string; planet_name: string; coordinates: number[]; at: number; expires_at: number; status: string; quality: number; stellar_units?: { status: string; value: Record<string, { state: string; hp: number }> | null } };
/**
 * The units of other empires that the player knows: those in the orbit of an own planet, which the server lists, and those that a
 * valid report confirms, by the rule of `authorize_aim` in starz/persistent/stargrave.py. The newest report of a unit says where it is.
 */
export function knownUnits(stellar: { contacts?: KnownUnit[]; units?: { id: string }[] } | undefined, reports: Sighting[], now: number): KnownUnit[] {
  const contacts = stellar?.contacts ?? [], units = new Map(contacts.map(unit => [unit.id, unit])), own = new Set(stellar?.units?.map(unit => unit.id));
  for (const report of [...reports].sort((a, b) => b.at - a.at)) {
    if (report.status !== 'CURRENT' || report.quality !== 3 || report.at > now || now >= report.expires_at || report.stellar_units?.status !== 'CONFIRMED') continue;
    const [x, y, index] = report.coordinates;
    for (const [id, unit] of Object.entries(report.stellar_units.value ?? {})) if (!units.has(id) && !own.has(id)) units.set(id, { id, planet_id: report.planet_id, state: unit.state, seen: { at: report.at, expires_at: report.expires_at, name: report.planet_name, x, y, index } });
  }
  return [...units.values()];
}

/**
 * Why a free planet takes no colony. The server asks for the limit of colonies before the environment and stops at the first refusal,
 * so at the limit its answer alone would send a player to research for a planet that takes no colony anyway.
 */
export const colonyRefusal = (reason: string | null | undefined, viability?: string) => reason?.startsWith('Astrofísica insuficiente') && viability && viability !== 'VIABLE' ? `Ambiente não suporta colonização atual. ${reason}` : reason;

/**
 * What a colony on a free planet still lacks, from the selected planet, which pays for it: `colonization_status` in starz/simulation.py.
 * The map asks the server for the home planet, so people and resources are counted here. `reason`: what neither of them changes.
 */
export function colonyLacks(state: State, { reason, population, viability }: { reason: string | null; population: number; viability?: string }) {
  return { reason: reason && !/^(População|Recursos|Nenhuma)/.test(reason) ? colonyRefusal(reason, viability) : undefined, people: Math.max(0, population - state.population.available) };
}

/** The most ships that one mission takes: `dispatch` in starz/persistent/service.py. */
const MISSION_SHIPS = 100;

/**
 * Why a ship that is free to go does not leave by an order from the selected planet, for the place where it stands: `dispatch` in starz/persistent/service.py.
 * In the system of that planet the order takes only the ships that stand on it. From any other system ships leave with the reserves of
 * their fleets, so there a ship without fuel goes only beside a fleet that has some, with the same engine and fuel, and when both
 * fit whole in one mission: undefined once one is among the `chosen`.
 */
export function staysBehind(state: State, ship: Ship, chosen: string[], free: (ship: Ship) => boolean): string | undefined {
  const here = inSelectedSystem(state, ship), at = placeOf(state, ship);
  if (here ? ship.planet_id === undefined || ship.planet_id === state.active_planet?.id : fuelled(fleetOf(state, ship.id))) return;
  const size = fleetOf(state, ship.id)?.ship_ids.length ?? 1;
  const carriers = here ? [] : state.fleets.filter(fleet => fuelled(fleet) && same(fleet, at) && fleet.ship_ids.length + size <= MISSION_SHIPS
    && state.ships.some(other => fleet.ship_ids.includes(other.id) && free(other) && other.propulsion_id === ship.propulsion_id && other.fuel_id === ship.fuel_id));
  if (carriers.some(fleet => fleet.ship_ids.some(id => chosen.includes(id)))) return;
  const world = state.planets?.find(item => item.id === ship.planet_id);
  const other = carriers.length ? `antes uma frota de mesmo motor com combustível em ${at.x}:${at.y}` : '';
  if (world) return `Está em ${world.name}. Escolha esse planeta${other ? `, ou ${other}` : ' para usá-la'}.`;
  return other ? `Está sem combustível. Escolha ${other}.` : 'Está fora dos seus planetas. Veja em Frotas o que fazer.';
}

/**
 * The ships of a choice that the server lets leave in one mission. All leave from one system, that of the last one chosen.
 * Away from the selected planet a fleet is not divided, so one of its ships brings all.
 */
export function leaveTogether(state: State, ids: string[], free: (ship: Ship) => boolean): string[] {
  const find = (id: string) => state.ships.find(ship => ship.id === id), ready = (id: string) => { const ship = find(id); return ship && free(ship) ? [ship] : []; };
  const able = ids.flatMap(ready), chosen = able.filter(ship => !staysBehind(state, ship, able.map(item => item.id), free)), last = chosen[chosen.length - 1];
  if (!last) return [];
  const together = chosen.filter(ship => same(placeOf(state, ship), placeOf(state, last))).map(ship => ship.id);
  return inSelectedSystem(state, last) ? together : [...new Set(together.flatMap(id => fleetOf(state, id)?.ship_ids ?? [id]))];
}

/** The own planets where an arrived fleet may stand, when its reserve does not reach its origin. */
export function berthsToAsk(catalog: Catalog, state: State, fleet: Fleet) {
  return lacksFuel(catalog, state, fleet) ? worldsHere(state, fleet) : [];
}
function lacksFuel(catalog: Catalog, state: State, fleet: Fleet) {
  const origin = originOf(state, fleet), need = origin ? fuelTo(catalog, state, fleet, origin) : NaN, reserve = fleet.fuel_reserve ?? Infinity;
  return origin && reserve < need ? { origin, need, reserve } : undefined;
}

type Quote = { origin: number[]; destination: number[]; launch_fuel: number; return_at: number | null };
/**
 * What a calculated mission does to the fuel of fleets that leave from outside the selected planet: `dispatch` in starz/persistent/service.py.
 * They pay from their own reserves. From the selected planet the stock pays the way there and back, so nothing is said here.
 * `short`: the reserves do not pay the mission. `stuck`: it can go, and where it stands afterwards the fuel does not reach its origin.
 */
export function fuelAfter(catalog: Catalog, state: State, ids: string[], quote: Quote, target?: string): { short?: { need: number; reserve: number }; stuck?: { at: number[]; origin: World; need: number; reserve: number } } {
  const fleets = state.fleets.filter(fleet => fleet.ship_ids.some(id => ids.includes(id)));
  if (!fleets.length || quote.origin[0] === state.system.x && quote.origin[1] === state.system.y) return {};
  const reserve = sum(fleets.map(fleet => fleet.fuel_reserve ?? Infinity)), at = quote.return_at === null ? quote.destination : quote.origin;
  if (reserve < quote.launch_fuel) return { short: { need: quote.launch_fuel, reserve } };
  // Ships that leave together take the origin of the oldest one that has one: `load` in starz/db/store.py. The state has them in that order.
  const origin_planet_id = state.ships.find(ship => ids.includes(ship.id) && ship.origin_planet_id)?.origin_planet_id;
  const lack = lacksFuel(catalog, state, { ...fleets[0], origin_planet_id, ship_ids: ids, x: at[0], y: at[1], fuel_reserve: reserve - quote.launch_fuel } as Fleet);
  return lack && lack.origin.id !== target ? { stuck: { at, ...lack } } : {};
}

type Rescue = { to: World; fleets: Fleet[]; second?: Second };
/**
 * How this fleet, which reaches no own planet alone, gets to the closest one with the fuel of others: together with fleets
 * that are or will be here, or with the fewest new ships. A mission from open space adds up the reserves of its fleets, and
 * a fleet arrives with the fuel of its way back, so ships from the planet farthest away bring the most.
 */
function rescue(catalog: Catalog, state: State, fleet: Fleet, worlds: World[], held: string[]): Rescue | undefined {
  const away = (world: World) => (world.x - fleet.x) ** 2 + (world.y - fleet.y) ** 2, near = [...worlds].sort((a, b) => away(a) - away(b)), to = near[0], from = near[near.length - 1];
  const engine = state.ships.find(ship => ship.id === fleet.ship_ids[0])!, rate = 1 + effect(catalog, state, 'fuel');
  const reserve = (item: Fleet) => item.fuel_reserve!, size = (fleets: Fleet[]) => sum(fleets.map(item => item.ship_ids.length));
  // A fleet on its way counts from the place where it arrives.
  const raw = (item: Fleet) => rawOf(catalog, state, { ...item, x: fleet.x, y: fleet.y }, to), surplus = (item: Fleet) => reserve(item) * rate - raw(item);
  const enough = (fleets: Fleet[], moreRaw = 0, moreReserve = 0) => paid(catalog, state, sum(fleets.map(raw)) + moreRaw) <= sum(fleets.map(reserve)) + moreReserve;
  // The fleets that bring more than they burn; this one never does. Each engine takes one fuel, so the same engine is enough to travel together.
  const others = (transit: boolean) => state.fleets.filter(item => (item.status === 'ARRIVED' ? item.x === fleet.x && item.y === fleet.y
    : transit && ['MOVE', 'REINFORCE'].includes(item.operation!) && item.destination_x === fleet.x && item.destination_y === fleet.y)
    && !held.includes(item.id) && item.propulsion === engine.propulsion_id && surplus(item) > 0).sort((a, b) => surplus(b) - surplus(a));
  let fleets = [fleet];
  for (const transit of [false, true]) {
    fleets = [fleet];
    for (const item of others(transit)) if (size([...fleets, item]) <= MISSION_SHIPS) { fleets.push(item); if (enough(fleets)) return { to, fleets }; }
  }
  const own = fleet.ship_ids.map(id => state.ships.find(ship => ship.id === id)!.hull_id);
  // Fleets with many ships may leave too little room for new ones: then without them.
  const second = (hulls: Hull[]) => [fleets, [fleet]].flatMap(base => hulls.flatMap(hull => {
    const ship = { mass: hull.mass, propulsion_id: engine.propulsion_id, fuel_id: engine.fuel_id }, back = rawFuel(catalog, ship, fleet, to), out = rawFuel(catalog, ship, from, fleet);
    for (let count = 1; count <= MISSION_SHIPS - size(base); count++) {
      const brought = paid(catalog, state, count * out);
      if (enough(base, count * back, brought)) return [{ to, fleets: base, second: { count, hull: hull.id, from: from.id, launch: 2 * brought } }];
    }
    return [];
  })).sort((a, b) => a.second.count - b.second.count)[0];
  // The state has the buildings of the selected planet only, so a shipyard is never asked for here: the research is the same everywhere.
  const known = (hull: Hull) => hull.requires.every(id => state.research.completed.includes(id) || catalog.districts.some(item => item.id === id));
  // Ships of the same class first; another class only where those are not enough.
  return second(catalog.ships.filter(hull => own.includes(hull.id))) ?? second(catalog.ships.filter(hull => hull.compatible_propulsion.includes(engine.propulsion_id) && known(hull)));
}

/**
 * Why the server refuses the return of an arrived fleet for its fuel, and what helps.
 * `berth` is the own planet where the fleet stands, null when it stands on none, undefined while that is not known.
 * `held` are the fleets that take no order: a core holds them, or their last order was set aside.
 */
export function stranded(catalog: Catalog, state: State, fleet: Fleet, berth: string | null | undefined, number: (n: number) => string, held: string[] = []): Stranded | undefined {
  const lack = lacksFuel(catalog, state, fleet);
  if (!lack) return;
  const { origin, need, reserve } = lack, refusal = LACKS_FUEL, numbers = `A volta gasta ${number(need)} de combustível e a frota tem ${number(reserve)}.`;
  if (berth === undefined) return { refusal, numbers };
  const worlds = state.planets!, active = state.active_planet?.id, here = worlds.find(world => world.id === berth), fuel = state.ships.find(ship => ship.id === fleet.ship_ids[0])!.fuel_id;
  const select = (world: World) => world.id === active ? [] : [`Selecione ${world.name} em Planeta atual.`];
  /** What a planet pays, and what it still lacks for that. */
  const price = (world: World, amount: number) => { const stock = world.stocks?.[fuel] ?? 0; return `${number(amount)} de ${label(catalog, fuel)}${stock < amount ? `: faltam ${number(Math.ceil(amount - stock))} em ${world.name}` : ''}`; };
  if (here?.id === origin.id) return { refusal: 'Já está na origem.', help: [...select(here), `A nova missão usa o combustível de ${here.name}.`] };
  if (here) return { refusal, numbers, help: [...select(here), `Reforçar ${origin.name} (${origin.x}:${origin.y}) gasta ${price(here, 2 * need)}.`], target: origin.id };
  // From a planet of the same system the server refuses every order to ships that stand on none of its planets.
  const abroad = worlds.some(world => world.x !== fleet.x || world.y !== fleet.y), before = worldsHere(state, fleet).some(world => world.id === active) ? ['Selecione um planeta de outro sistema.'] : [];
  const reached = worlds.map(world => ({ world, cost: fuelTo(catalog, state, fleet, world) })).sort((a, b) => a.cost - b.cost)[0];
  if (reached.cost <= reserve) return { refusal, numbers, help: [...before, `O combustível dá para reforçar ${reached.world.name} (${reached.world.x}:${reached.world.y}).`], target: reached.world.id };
  const plan = abroad ? rescue(catalog, state, fleet, worlds, held) : undefined;
  if (!plan) return { refusal, numbers, help: ['Nenhuma frota sua pode buscar esta agora.', 'Uma colônia em outro sistema, perto dela, pode mudar isso.'] };
  const goal = `${plan.to.name} (${plan.to.x}:${plan.to.y})`, together = plan.fleets.map(item => item.id), second = plan.second;
  if (!second) {
    const all = `as ${plan.fleets.length} frotas`;
    return plan.fleets.some(item => item.status === 'TRANSIT') ? { refusal, numbers, help: [`Espere ${duration(Math.max(...plan.fleets.map(item => item.eta)))}: outra frota traz combustível.`, `Depois reforce ${goal} com ${all} juntas.`] }
      : { refusal, numbers, help: [...before, `Reforce ${goal} com ${all} juntas: o combustível somado dá.`], target: plan.to.id, together: before.length ? undefined : together };
  }
  const from = worlds.find(world => world.id === second.from)!, hull = catalog.ships.find(item => item.id === second.hull)!, more = plan.fleets.length > 1 ? ' mais' : '';
  return { refusal, numbers, second, help: [...select(from), `Reposicione${more} ${second.count} ${hull.name} de ${label(catalog, fleet.propulsion)} em ${fleet.x}:${fleet.y}.`, `Se faltarem naves em ${from.name}, reforce antes esse planeta.`, `A partida gasta ${price(from, second.launch)}.`, `Depois reforce ${goal} com todas juntas.`] };
}
