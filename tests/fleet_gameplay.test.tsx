import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { ShipyardView } from '../frontend/src/views/ShipyardView';
import { FleetsView } from '../frontend/src/views/FleetsView';
import { buildConfiguration } from '../frontend/src/components/ships/buildConfiguration';
import { SHIP_DESIGNS, designForHull } from '../frontend/src/visual/ShipDesignRegistry';
import { createVisualDescriptor } from '../frontend/src/visual-state/VisualStateAdapter';
import { homeworld, systemWithFleet } from './fixtures/visualState';
import captured from './fixtures/fleet-api-catalog.json';
import { duration } from '../frontend/src/app/format';
import { ApiError } from '../frontend/src/api/client';
import type { Catalog } from '../frontend/src/types/game';
// jsdom has no WebGL: a small picture would log that after its test, and vitest then ends with an error now and then.
vi.mock('../frontend/src/components/ships/ShipThumb', () => ({ ShipThumb: () => null }));
vi.mock('../frontend/src/components/ships/ShipPreview', () => ({ ShipPreview: ({ hull, action }: { hull?: { name: string }; action?: React.ReactNode }) => <><div data-testid="preview">{hull?.name}</div>{action}</> }));
const desktop = [window.innerWidth, window.innerHeight], media = window.matchMedia;
function phone(width: number, height: number) { Object.assign(window, { innerWidth: width, innerHeight: height }); window.matchMedia = query => ({ ...media(query), matches: /max-width: 700px/.test(query) }); }
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); execute.mockClear(); Object.assign(window, { innerWidth: desktop[0], innerHeight: desktop[1] }); window.matchMedia = media; });
const catalog = captured as Catalog;
function ready() { const state = homeworld(); state.districts.orbital_shipyard = 1; state.capacities.shipyard_slots = 1; state.capacities.shipyard_slots_available = 1; state.research.completed = ['orbital_engineering', 'nuclear_propulsion', 'military_tier_2', 'military_tier_3', 'military_tier_4', 'military_tier_5']; state.unlocked_content = ['nuclear_drive', 'fusion_fuel']; state.stocks = { refined_alloy: 50000, components: 50000, ion_fuel: 10000, fusion_fuel: 10000 }; state.population.available = 1000; return state; }
const execute = vi.fn(async () => ({}));
function view(element: React.ReactNode, state = ready(), shell = {}) { return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Routes><Route element={<Outlet context={{ catalog, state, execute, busy: false, ...shell }} />}><Route path="/" element={element} /></Route></Routes></MemoryRouter></QueryClientProvider>); }
it('maps exactly eleven visual designs and ten gameplay hulls without Stargrave or substitution', () => {
  expect(SHIP_DESIGNS).toHaveLength(11); expect(catalog.ships).toHaveLength(10);
  for (const hull of catalog.ships) { expect(designForHull(hull)).not.toBeNull(); expect(designForHull({ ...hull, role: 'wrong' })).toBeNull(); }
  expect(catalog.ships.some(h => h.name.includes('Stargrave'))).toBe(false);
});
it('filters and migrates propulsion/fuel with a coherent build payload and real planet ID', () => {
  view(<ShipyardView />); fireEvent.click(screen.getByRole('button', { name: /Dominion/ }));
  expect((screen.getByLabelText('Propulsão') as HTMLSelectElement).value).toBe('nuclear_drive');
  expect((screen.getByLabelText('Combustível') as HTMLSelectElement).value).toBe('fusion_fuel');
  fireEvent.click(screen.getByRole('button', { name: 'Construir nave' }));
  expect(execute).toHaveBeenLastCalledWith('build-ship', { planet_id: ready().active_planet!.id, hull_id: 'dominion_hull', propulsion_id: 'nuclear_drive', fuel_id: 'fusion_fuel' });
  fireEvent.click(screen.getByRole('button', { name: /Wayfarer/ })); expect((screen.getByLabelText('Propulsão') as HTMLSelectElement).value).toBe('chemical_drive');
});
it('explains locked requirements and blocks insufficient resources, crew, fuel and slots', () => {
  const state = ready(); state.research.completed = []; view(<ShipyardView />, state); fireEvent.click(screen.getByRole('button', { name: /Dominion/ }));
  expect(screen.getByRole('button', { name: 'Construir nave' })).toBeDisabled(); expect(screen.getByRole('button', { name: /Dominion.*Bloqueada/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Por que não pode construir')).toHaveTextContent(/Falta para este modelo: .+\./);
  for (const mutate of [(s: typeof state) => { s.stocks.components = 0; }, (s: typeof state) => { s.population.available = 0; }, (s: typeof state) => { s.capacities.shipyard_slots_available = 0; }, (s: typeof state) => { s.stocks.fusion_fuel = 0; }]) {
    const s = ready(); mutate(s); expect(buildConfiguration(catalog, s, catalog.ships.find(h => h.id === 'dominion_hull'), 'chemical_drive', 'ion_fuel').valid).toBe(false);
  }
});
it.each(catalog.ships)('grounds $name only in the local system and excludes transit/unknown designs', hull => {
  const state = systemWithFleet(); state.ships = state.ships!.map(ship => ({ ...ship, hull_id: hull.id }));
  const d = createVisualDescriptor(state, catalog); expect(d.ships.entities[0]).toMatchObject({ visible: true, design: `${designForHull(hull)}-prototype` });
  state.fleets = state.fleets!.map(f => ({ ...f, status: 'TRANSIT' })); expect(createVisualDescriptor(state, catalog).ships.visibleCount).toBe(0);
});
it('inspects actual ships by ID without changing fleet status, mission or location', () => {
  const state = ready(), source = systemWithFleet(); state.ships = source.ships as typeof state.ships; state.fleets = source.fleets as typeof state.fleets;
  state.ships[0].hull_id = 'atlas_hull'; view(<FleetsView />, state);
  fireEvent.click(screen.getByRole('button', { name: /Atlas.*ID/ })); expect(screen.getByTestId('preview')).toHaveTextContent('Atlas'); expect(screen.getByText(/NO SISTEMA/)).toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Reposicionar' })).toBeInTheDocument(); expect(screen.getByText('0:0')).toBeInTheDocument(); expect(screen.getByText('Normal')).toBeInTheDocument();
});
it('lists every reason that blocks the order of an unlocked model', () => {
  const state = ready(); state.stocks = { refined_alloy: 0, components: 0, ion_fuel: 0 }; state.population.available = 1; state.capacities.shipyard_slots = 1; state.capacities.shipyard_slots_available = 0;
  view(<ShipyardView />, state); fireEvent.click(screen.getByRole('button', { name: /^Horizon/ }));
  const reasons = screen.getByLabelText('Por que não pode construir');
  for (const text of ['Nenhuma vaga de montagem livre', 'Recursos insuficientes', 'Faltam tripulantes: 1 de 3', 'Falta 1 de Combustível iônico']) expect(reasons).toHaveTextContent(text);
  expect(screen.getByRole('button', { name: /^Horizon.*Sem vaga livre/ })).toBeInTheDocument();
});
it('sends the player to Instalações when the planet has no shipyard', () => {
  const state = ready(); state.capacities.shipyard_slots = 0; state.capacities.shipyard_slots_available = 0; view(<ShipyardView />, state);
  expect(screen.getByRole('link', { name: /Construir em Instalações/ })).toHaveAttribute('href', '/development?building=orbital_shipyard');
});
it('shows free slots, ships in assembly and the count of ready ships', () => {
  const state = ready(); state.capacities.shipyard_slots = 2; state.observed_at = 1000;
  const ship = { id: 'a', hull_id: 'scout_hull', propulsion_id: 'chemical_drive', fuel_id: 'ion_fuel', crew: 3, mass: 1, ready_at: 0 };
  state.ships = [ship, { ...ship, id: 'b', ready_at: 1120 }, { ...ship, id: 'c', ready_at: 1200, origin_planet_id: 'other' }] as typeof state.ships;
  view(<ShipyardView />, state);
  expect(screen.getByText('1 de 2')).toBeInTheDocument(); expect(screen.getByLabelText('Naves em montagem').children).toHaveLength(1); expect(screen.getByLabelText('Naves em montagem')).toHaveTextContent('Horizon pronta em 2min');
  expect(screen.getByRole('button', { name: /^Horizon.*1 no inventário/ })).toBeInTheDocument();
});
it('compares the ten classes in a dialog', () => {
  view(<ShipyardView />); fireEvent.click(screen.getByRole('button', { name: 'Comparar classes' }));
  expect(screen.getByRole('dialog', { name: 'Comparar classes' }).querySelectorAll('tbody tr')).toHaveLength(10);
});
it('keeps ships in assembly out of the available count and guides an empty hangar to the shipyard', () => {
  const state = ready(); state.observed_at = 1000; state.fleets = [];
  const ship = { id: 'a', hull_id: 'scout_hull', propulsion_id: 'chemical_drive', fuel_id: 'ion_fuel', crew: 3, mass: 1, ready_at: 0 };
  state.ships = [ship, { ...ship, id: 'b', ready_at: 1120 }] as typeof state.ships; view(<FleetsView />, state);
  expect(screen.getByRole('button', { name: 'Naves sem frota, 1 nave, Mais 1 em montagem' })).toBeInTheDocument(); expect(screen.getByText(/Em montagem · 2min/)).toBeInTheDocument();
  cleanup(); view(<FleetsView />, { ...state, ships: [] });
  expect(screen.getByRole('link', { name: 'Construir minha primeira nave' })).toHaveAttribute('href', '/shipyard'); expect(screen.getByTestId('preview')).toHaveTextContent('Horizon');
});
/** The Estaleiro with a clock of the test. `answer` brings the next answer of the server, which is another object each time. */
function shipyard() {
  vi.useFakeTimers(); let state = ready();
  const client = new QueryClient(), tree = () => <QueryClientProvider client={client}><MemoryRouter><Routes><Route element={<Outlet context={{ catalog, state, execute, busy: false }} />}><Route path="/" element={<ShipyardView />} /></Route></Routes></MemoryRouter></QueryClientProvider>, shown = render(tree());
  return { answer: () => { state = ready(); shown.rerender(tree()); }, button: () => screen.getByRole('button', { name: 'Construir nave' }), wait: (ms: number) => act(async () => void await vi.advanceTimersByTimeAsync(ms)) };
}
it.each([50, 200, 500, 650])('sends one order of a ship for a double click with %i ms, also when the answer comes between both clicks', async gap => {
  const { answer, button, wait } = shipyard(); fireEvent.click(button()); await wait(20); answer(); await wait(gap - 20); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(1);
  await wait(700 - gap); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(2); await wait(700);
});
it('rests until the answer that counts the ship, and one refresh in the background stops no click', async () => {
  const { answer, button, wait } = shipyard(); fireEvent.click(button()); await wait(3000); expect(button()).toBeDisabled(); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(1);
  answer(); expect(button()).toBeEnabled(); answer(); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(2); await wait(700);
});
it('frees the button at once after a refusal, and after the time of a double click when no answer came', async () => {
  execute.mockImplementationOnce(() => Promise.reject(new ApiError('Sem vaga', 400))); const { button, wait } = shipyard();
  fireEvent.click(button()); await wait(0); expect(button()).toBeEnabled(); expect(execute).toHaveBeenCalledTimes(1);
  // The order may count: the line fell before the answer, or the server broke after it.
  for (const lost of [new TypeError('Failed to fetch'), new ApiError('', 502)]) { execute.mockImplementationOnce(() => Promise.reject(lost)); fireEvent.click(button()); await wait(650); expect(button()).toBeDisabled(); await wait(60); expect(button()).toBeEnabled(); }
});
it('blocks the order while the planet synchronizes', () => {
  view(<ShipyardView />, ready(), { snapshotReady: false }); const button = screen.getByRole('button', { name: 'Construir nave' });
  expect(button).toBeDisabled(); fireEvent.click(button); expect(execute).not.toHaveBeenCalled();
});
it('shortens the assembly time by the research bonus', () => {
  const horizon = catalog.ships.find(h => h.id === 'scout_hull')!, bonus = { ...catalog.technologies[0], id: 'assembly', effects: { ship_speed: .05 } }, shell = { catalog: { ...catalog, technologies: [...catalog.technologies, bonus] } }, state = ready();
  const shown = () => screen.getByLabelText('Montagem').querySelector('dd')!.textContent;
  view(<ShipyardView />, state, shell); fireEvent.click(screen.getByRole('button', { name: /^Horizon/ })); expect(shown()).toBe(duration(horizon.duration)); cleanup();
  state.empire_levels = { ...state.empire_levels, assembly: 10 }; const faster = duration(horizon.duration / 1.5); expect(faster).not.toBe(duration(horizon.duration));
  view(<ShipyardView />, state, shell); fireEvent.click(screen.getByRole('button', { name: /^Horizon/ })); expect(shown()).toBe(faster);
});
// jsdom has no layout: that the pages, fields and arrows are free on the phone was checked in Chromium.
it('puts cost and reasons in the pages of the panel on a phone and leaves the button outside', () => {
  const state = ready(); state.stocks.components = 0; const placed = () => [screen.getByLabelText('Custo no planeta atual'), screen.getByLabelText('Por que não pode construir')].map(item => !!item.closest('.content-pages'));
  view(<ShipyardView />, state); expect(placed()).toEqual([false, false]); cleanup();
  phone(390, 650); view(<ShipyardView />, state); expect(placed()).toEqual([true, true]); expect(screen.getByRole('button', { name: 'Construir nave' }).closest('.content-pages')).toBeNull();
});
it('reaches the ten models by pages on a short phone, with the panel about a model of the page', () => {
  phone(390, 650); view(<ShipyardView />); const seen = new Set<string>(), next = () => screen.getByRole('button', { name: 'Próxima página · Modelos navais' });
  for (let page = 0; page < 3; page++) {
    if (page) fireEvent.click(next());
    const cards = within(screen.getByRole('group', { name: 'Modelos navais' })); cards.getAllByRole('button').forEach(card => seen.add(card.querySelector('strong')!.textContent!));
    expect(within(screen.getByRole('region', { name: 'Montagem da nave' })).getByRole('heading', { level: 2 })).toHaveTextContent(cards.getByRole('button', { pressed: true }).querySelector('strong')!.textContent!);
  }
  expect(seen.size).toBe(10); expect(next()).toBeDisabled();
});
// The refusals are those of recall in starz/persistent/service.py and stellar_transport.py.
function fleetView(fleet: object, custody: unknown[] = []) {
  const state = ready(), source = systemWithFleet(); state.ships = source.ships as typeof state.ships;
  state.fleets = [{ ...source.fleets![0], status: 'TRANSIT', mission: 'MOVE', fuel_cost: 4, fuel_reserve: 4, ...fleet }] as typeof state.fleets;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ units: [], operations: custody.map(item => ({ fleet_id: state.fleets[0].id, ...item as object })) }))));
  view(<FleetsView />, state); return within(screen.getByRole('region', { name: 'Detalhe da frota' }));
}
it.each([
  ['CORE_RETURN', {}, 'Já está voltando.'], ['RETURN', {}, 'Já está voltando.'], ['COLONIZE', {}, 'Colonizando: não pode voltar.'], ['MOVE', { fuel_reserve: 3 }, 'Falta combustível para voltar.'],
])('does not offer to recall a fleet in %s that the server refuses', (operation, fleet, reason) => {
  const panel = fleetView({ operation, ...fleet }); expect(panel.getByRole('button', { name: 'Recolher frota' })).toBeDisabled(); expect(panel.getByText(reason)).toBeInTheDocument();
});
it.each(['MOVE', 'SURVEY', 'ATTACK', 'CORE_PICKUP', 'CORE_TRANSPORT'])('offers to recall a fleet in %s', operation => {
  expect(fleetView({ operation }).getByRole('button', { name: 'Recolher frota' })).toBeEnabled();
});
it('offers neither the return nor a new mission to a fleet held with a core', async () => {
  const panel = fleetView({ status: 'ARRIVED', operation: 'MOVE' }, [{ status: 'returning', held_reason: 'no_reachable_owned_anchor' }]);
  expect(await panel.findByText('Retida no transporte do núcleo.')).toBeInTheDocument(); expect(panel.getByRole('button', { name: 'Retornar à origem' })).toBeDisabled(); expect(panel.queryByRole('link', { name: 'Nova missão com esta frota' })).toBeNull();
});
it('offers the return of a fleet that arrived and is not held', async () => {
  const panel = fleetView({ status: 'ARRIVED', operation: 'COLONIZE' }, [{ status: 'completed' }]);
  await waitFor(() => expect(fetch).toHaveBeenCalled()); expect(panel.getByRole('button', { name: 'Retornar à origem' })).toBeEnabled(); expect(panel.getByRole('link', { name: 'Nova missão com esta frota' })).toBeInTheDocument();
});
it('sends one return of a fleet for a double click, and rests until the state counts it', async () => {
  vi.useFakeTimers(); const setFeedback = vi.fn(), client = new QueryClient(), source = systemWithFleet(), wait = (ms: number) => act(async () => void await vi.advanceTimersByTimeAsync(ms));
  const state = (operation: string, status: string) => { const next = ready(); next.ships = source.ships as typeof next.ships; next.fleets = [{ ...source.fleets![0], mission: 'MOVE', fuel_cost: 4, fuel_reserve: 4, operation, status }] as typeof next.fleets; return next; };
  const tree = (now: ReturnType<typeof ready>) => <QueryClientProvider client={client}><MemoryRouter><Routes><Route element={<Outlet context={{ catalog, state: now, execute, busy: false, activePlanetId: 'home', setFeedback }} />}><Route path="/" element={<FleetsView />} /></Route></Routes></MemoryRouter></QueryClientProvider>;
  let refuse = true; const sent: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { if (url !== '/api/universe/recall') return new Response(JSON.stringify({ units: [], operations: [] })); sent.push(JSON.parse(init!.body as string)); return new Response(JSON.stringify(refuse ? { detail: 'Sem reserva de retorno.' } : {}), { status: refuse ? 400 : 200 }); }));
  const shown = render(tree(state('MOVE', 'ARRIVED'))), back = () => screen.getByRole('button', { name: 'Retornar à origem' }); await wait(0);
  fireEvent.click(back()); await wait(50); fireEvent.click(back()); await wait(0); expect(sent).toHaveLength(1); expect(setFeedback).toHaveBeenCalledWith({ kind: 'error', message: 'Sem reserva de retorno.' }); await wait(700); expect(back()).toBeEnabled();
  refuse = false; sent.length = 0; fireEvent.click(back()); await wait(3000); expect(back()).toBeDisabled(); fireEvent.click(back()); await wait(0);
  expect(sent).toEqual([{ planet_id: 'home', fleet_id: source.fleets![0].id }]); expect(setFeedback).toHaveBeenLastCalledWith({ kind: 'success', message: 'Retorno ordenado. Acompanhe a chegada à origem.' });
  shown.rerender(tree(state('RETURN', 'TRANSIT'))); expect(screen.getByText('Já está voltando.')).toBeInTheDocument(); shown.rerender(tree(state('MOVE', 'ARRIVED'))); expect(back()).toBeEnabled();
});
