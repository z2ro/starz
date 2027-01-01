import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverviewView } from '../frontend/src/views/OverviewView';
import type { ShellContext } from '../frontend/src/components/shell/AppShell';
import type { Catalog, State } from '../frontend/src/types/game';
import { idleResearch } from './fixtures/planetIntegration';

const catalog: Catalog = { resources: [], fuels: [], districts: [], technologies: [{ id: 'orbital_engineering', name: 'Engenharia orbital', category: 'science', description: '', cost: {}, requires: [], duration: 100, unlocks: [] }], ships: [], propulsion: [], travel_modes: [] };
const state: State = {
  system: { name: 'Asterion', x: 2, y: -1, star: { stellar_class: 'G', mass: 1, luminosity: 1, age: 4, activity: .2 }, planet: { name: 'Gaia', mass: 1, radius: 1, gravity: 1, orbital_distance: 1, temperature: 288, atmosphere: 'nitrogen', radiation: .2, magnetic_field: 1, water: 60, geological_activity: .2, mineral_profile: {}, usable_surface: 70 } },
  stocks: { raw_ore: 99 }, capacities: { energy_generation: 10, energy_consumption: 4, energy_coverage: 1, industrial_capacity: 1, construction_slots: 2, construction_slots_available: 1, shipyard_slots: 1, shipyard_slots_available: 1, effective_research_rate: 1, workforce_supply: 4, workforce_demand: 1, workforce_coverage: 1, crew_committed: 0 }, population: { total: 100, available: 90, capacity: 140 }, districts: {}, economic_districts: [], research_domains: idleResearch(), construction: [{ id: 'orbital_engineering', started_at: 0, complete_at: 100 }], research: { active: 'orbital_engineering', complete_at: 100, completed: [], remaining_work: 50 }, active_planet: { id: 'home', planet_index: 0, home: true }, planets: [{ id: 'home', name: 'Gaia', x: 2, y: -1, planet_index: 0, population_total: 100, home: true }, { id: 'colony', name: 'Aurelia', x: 3, y: -1, planet_index: 1, population_total: 20, home: false }], fleets: [{ id: 'ready', name: 'Pronta', status: 'ARRIVED', mission: 'MOVE', x: 2, y: -1, destination_x: 2, destination_y: -1, ship_ids: [], eta: 0, propulsion: 'ion', mode: 'NORMAL', fuel_cost: 0, departure_at: 0, arrival_at: 0 }, { id: 'transit', name: 'Em rota', status: 'TRANSIT', mission: 'SURVEY', x: 2, y: -1, destination_x: 3, destination_y: -1, ship_ids: [], eta: 30, propulsion: 'ion', mode: 'NORMAL', fuel_cost: 1, departure_at: 0, arrival_at: 100 }], ships: [{ id: 'ship', hull_id: 'scout_hull', propulsion_id: 'ion', fuel_id: 'ion_fuel', crew: 1, mass: 1, ready_at: 0 }], travel_modes: [], notices: ['Registro existente'], unlocked_content: [],
};

function renderOverview(nextState: State = state, known = catalog) {
  const setActivePlanetId = vi.fn();
  const context: ShellContext = { catalog: known, state: nextState, activePlanetId: nextState.active_planet?.id ?? undefined, setActivePlanetId, execute: vi.fn(), busy: false, setFeedback: vi.fn() };
  render(<MemoryRouter initialEntries={['/overview']}><Routes><Route element={<Outlet context={context} />}><Route path="/overview" element={<OverviewView />} /><Route path="/research" element={<span>Pesquisa aberta</span>} /><Route path="/fleets" element={<span>Frotas abertas</span>} /><Route path="/planet" element={<span>Planeta aberto</span>} /><Route path="/shipyard" element={<span>Estaleiro aberto</span>} /></Route></Routes></MemoryRouter>);
  return { setActivePlanetId };
}

const media = window.matchMedia;
afterEach(() => { cleanup(); window.matchMedia = media; });

describe('Imperial Command Overview', () => {
  it('aggregates real empire state and keeps local stocks out of the overview', () => {
    renderOverview();
    expect(screen.getByText('COMANDO IMPERIAL')).toBeInTheDocument();
    expect(screen.getByText('Mundos controlados')).toBeInTheDocument();
    expect(screen.getByText('População imperial')).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText('1 estacionada(s) · 1 em trânsito')).toBeInTheDocument();
    expect(screen.getByText('Engenharia orbital')).toBeInTheDocument();
    const current = screen.getByRole('region', { name: 'Planeta atual' });
    expect(current).toHaveTextContent('Gaia');
    expect(current).toHaveTextContent('100 / 140');
    expect(screen.queryByText('Recursos essenciais')).not.toBeInTheDocument();
    expect(screen.queryByText('REGISTRO RECENTE')).not.toBeInTheDocument();
  });

  it('renders real worlds, marks homeworld and selects through the shell context', () => {
    const { setActivePlanetId } = renderOverview();
    expect(screen.getAllByLabelText('Planeta natal: o mundo principal do império')).toHaveLength(1);
    const homeworld = screen.getByRole('button', { name: 'Selecionar planeta Gaia' });
    expect(homeworld).toHaveAttribute('aria-pressed', 'true');
    expect(homeworld.querySelector('.planet-thumb')).toBeInTheDocument();
    expect(homeworld).toHaveTextContent('100habitantesAtual');
    const colony = screen.getByRole('button', { name: 'Selecionar planeta Aurelia' });
    expect(colony.querySelector('.planet-thumb')).toBeNull();
    expect(colony).toHaveTextContent('Abrir');
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar planeta Aurelia' }));
    expect(setActivePlanetId).toHaveBeenCalledWith('colony');
  });

  it('points to the galaxy while there is a single world', () => {
    renderOverview();
    expect(screen.queryByRole('link', { name: 'Galáxia' })).toBeNull();
    cleanup();
    renderOverview({ ...state, planets: state.planets!.slice(0, 1) });
    expect(screen.getByRole('link', { name: 'Galáxia' })).toHaveAttribute('href', '/galaxy');
  });

  it('derives strategic actions from live state and routes them to real flows', () => {
    renderOverview({ ...state, districts: { research_lab: 1 }, research: { ...state.research, active: null } });
    expect(screen.getAllByText('Pesquisa inativa')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'Ordens' }));
    expect(screen.getByText('Capacidade de construção disponível')).toBeInTheDocument();
    expect(screen.getByText('Movimento em andamento')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pesquisa inativa/ }));
    expect(screen.getByText('Pesquisa aberta')).toBeInTheDocument();
  });

  it('says what to do first on a planet with nothing, and what a research needs', () => {
    const alone = { planets: state.planets!.slice(0, 1), construction: [], research: { ...state.research, active: null } };
    renderOverview({ ...state, ...alone });
    expect(screen.getAllByText('Construa o Campo solar').length).toBeGreaterThan(0);
    expect(screen.queryByText('Nenhum programa científico está em andamento.')).toBeNull();
    cleanup();
    renderOverview({ ...state, ...alone, districts: { solar_field: 1 } });
    expect(screen.getAllByText('Sem Centro de Pesquisa').length).toBeGreaterThan(0);
    cleanup();
    // The energy for it comes first: the order leads there.
    const lab = { category: '', description: '', cost: {}, requires: [], duration: 1, energy_generation: 0, production: {}, processing: {}, research_rate: 0, population_capacity: 0, shipyard_slots: 0, construction_slots: 0, industrial_capacity: 0, id: 'research_lab', name: 'Centro de Pesquisa', workforce: 0, energy_consumption: 3 }, field = { ...lab, id: 'solar_field', name: 'Campo solar', energy_consumption: 0 };
    renderOverview({ ...state, ...alone, districts: { solar_field: 1 }, capacities: { ...state.capacities, energy_generation: 8, energy_consumption: 6, construction_slots_available: 1 }, building_quotes: { solar_field: { cost: {}, duration: 1, level: 1, next_level: 2 } } }, { ...catalog, districts: [lab, field] } as unknown as Catalog);
    expect(screen.getAllByText('Centro de Pesquisa usa 3 de energia e há 2 livre. Amplie o Campo solar primeiro.').length).toBeGreaterThan(0);
  });

  it('gives no first advice where it does not hold: a busy team, a second world, a planet with something', () => {
    const alone = { planets: state.planets!.slice(0, 1), construction: [], research: { ...state.research, active: null } };
    const orders = (change: Partial<State>) => { cleanup(); renderOverview({ ...state, ...alone, ...change }); fireEvent.click(screen.getByRole('tab', { name: 'Ordens' })); return document.body.textContent!; };
    const TEAM = 'Capacidade de construção disponível';
    // One advice for the team of an empty planet, not two.
    const empty = orders({});
    expect(empty).toContain('Construa o Campo solar');
    expect(empty).not.toContain(TEAM);
    expect(orders({ capacities: { ...state.capacities, construction_slots_available: 0 } })).not.toContain('Construa o Campo solar');
    const built = orders({ districts: { solar_field: 1 } });
    expect(built).not.toContain('Construa o Campo solar');
    expect(built).toContain(TEAM);
    // The laboratory may stand on the other world.
    const two = orders({ districts: { solar_field: 1 }, planets: state.planets });
    expect(two).toContain('Pesquisa inativa');
    expect(two).not.toContain('Sem Centro de Pesquisa');
    expect(orders({ districts: { research_lab: 1 } })).not.toContain('Sem Centro de Pesquisa');
  });

  it('opens the current planet from its panel', () => {
    const { setActivePlanetId } = renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir planeta' }));
    expect(setActivePlanetId).toHaveBeenCalledExactlyOnceWith('home');
  });

  // jsdom applies no CSS: that the panel is on the screen at 1180 px and below was checked in Chromium.
  it('gives the panel of the current planet a tab in a narrow window only', () => {
    renderOverview();
    expect(screen.queryByRole('tab', { name: 'Planeta' })).toBeNull();
    cleanup();
    window.matchMedia = query => ({ ...media(query), matches: query === '(max-width: 1180px)' });
    renderOverview();
    fireEvent.click(screen.getByRole('tab', { name: 'Planeta' }));
    const panel = screen.getByRole('region', { name: 'Planeta atual' });
    expect(panel.closest('[hidden]')).toBeNull();
    expect(panel.parentElement).toHaveAttribute('data-area', 'planet');
    expect(within(panel).getByRole('link', { name: 'Produção' })).toHaveAttribute('href', '/economy');
  });
});
