import type { Catalog, Content, Hull, State } from '../types/game';

export const fmt = (value: number | undefined, digits = 0) => Number(value ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: digits });
/** A number with its word: 1 míssil, 2 mísseis. */
export const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** API planetary temperatures are Kelvin; convert only at player-facing boundaries. */
export function formatTemperatureKelvin(value:unknown):string {
  if(typeof value!=='number'||!Number.isFinite(value)||value<0)return 'Não informado';
  const celsius=value-273.15;
  return `${fmt(Math.abs(celsius)<.5?0:celsius)} °C`;
}
export const duration = (seconds: number) => {
  if (seconds < 60) return `${Math.max(0, Math.ceil(seconds))}s`;
  const total = Math.ceil(seconds / 60), days = Math.floor(total / 1440), hours = Math.floor(total / 60) % 24, minutes = total % 60;
  if (days) return [`${days}d`, hours && `${hours}h`, minutes && `${minutes}min`].filter(Boolean).join(' ');
  return total < 60 ? `${total}min` : `${hours}h ${minutes}min`;
};
/** A designed duration in real seconds at the speed of the universe, as `seconds` in starz/pace.py. */
export const atSpeed = (seconds: number, speed = 1) => Math.max(1, Math.ceil(seconds / speed));
export const remaining = (stamp: number | null, now = Date.now() / 1000) => stamp === null ? 'Pausada' : duration(stamp - now);
export const percent = (value: number) => Math.max(0, Math.min(100, value));
export const term = (id: string) => ({ corvette: 'Corveta', freighter: 'Cargueiro', frigate: 'Fragata', destroyer: 'Destróier', science_cruiser: 'Cruzador científico', cruiser: 'Cruzador', battlecruiser: 'Cruzador de batalha', battleship: 'Encouraçado', carrier: 'Porta-naves', dreadnought: 'Dreadnought', logistics: 'Logística', escort: 'Escolta', defense: 'Defesa', science: 'Ciência', line_combat: 'Combate de linha', power_projection: 'Projeção de poder', capital: 'Capital', carrier_operations: 'Operações aéreas', command: 'Comando', exploration: 'Exploração', MOVE: 'Movimento', SURVEY: 'Levantamento', COLONIZE: 'Colonização', ARRIVED: 'Estacionada', TRANSIT: 'Em trânsito', VIABLE: 'Viável', HOSTILE: 'Hostil', UNINHABITABLE: 'Inabitável' } as Record<string, string>)[id] ?? id.replaceAll('_', ' ');
/** The name of anything in the catalogue. What is not there has no name that a player knows, and its id is none. */
export const label = (catalog: Catalog, id: string) => [...catalog.resources, ...catalog.fuels, ...catalog.districts, ...catalog.technologies, ...(catalog.defenses??[]), ...catalog.ships, ...catalog.propulsion, ...catalog.travel_modes].find(item => item.id === id)?.name ?? 'Item não identificado';
export const hullRole = (hull: Hull) => `${term(hull.classification)} · ${term(hull.role)}`;
export const cost = (catalog: Catalog, values: Record<string, number>) => Object.keys(values).length ? Object.entries(values).map(([id, amount]) => `${label(catalog, id)} ${fmt(amount, 1)}`).join(' · ') : 'Sem custo';
export function strategicResources(catalog: Catalog, state: State): Content[] {
  const stocked = [...catalog.resources, ...catalog.fuels].filter(item => item.id in state.stocks);
  return ['natural', 'material', 'component', 'fuel'].map(category => stocked.find(item => item.category === category)).filter((item): item is Content => !!item);
}
/** What the installations of the planet make in one real minute at the speed of the universe, with enough energy, workers and raw material. */
export const nominalRate = (_catalog: Catalog, state: State, resourceId: string) => (state.speed ?? 1) * state.economic_districts.reduce((total, district) => total + (state.districts[district.id] ?? 0) * (district.production[resourceId] ?? 0), 0);
/** The share of its nominal rate at which everything on the planet works now: `_produce` in starz/simulation.py. */
export const coverage = (state: State) => Math.min(state.capacities.energy_coverage, state.capacities.workforce_coverage);
/** The store takes no more. The server rounds the stock to two decimals and sends the limit whole, so half a hundredth may be missing. */
export const storeFull = (stock: number, limit?: number) => (limit ?? Infinity) - stock < .0051;
export const isUnlocked = (catalog: Catalog, state: State, item: Content) => {
  const gated = catalog.technologies.some(technology => technology.unlocks.includes(item.id));
  return !gated || state.unlocked_content.includes(item.id);
};
export const meetsRequirements = (catalog: Catalog, state: State, item: Content) => item.requires.every(id => state.research.completed.includes(id) || (state.districts[id] ?? 0) > 0) && isUnlocked(catalog, state, item);
