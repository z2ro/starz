import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EconomyView, economyLayers } from '../frontend/src/views/EconomyView';
import type { ShellContext } from '../frontend/src/components/shell/AppShell';
import type { Catalog, State } from '../frontend/src/types/game';
import { idleResearch } from './fixtures/planetIntegration';

const catalog: Catalog = {
  resources: [{ id: 'raw_ore', name: 'Ferrita bruta', category: 'natural', description: '', cost: {}, requires: [] }, { id: 'volatiles', name: 'Voláteis', category: 'natural', description: '', cost: {}, requires: [] }, { id: 'refined_alloy', name: 'Liga refinada', category: 'material', description: '', cost: {}, requires: [] }, { id: 'components', name: 'Componentes', category: 'component', description: '', cost: {}, requires: [] }],
  fuels: [{ id: 'ion_fuel', name: 'Combustível iônico', category: 'fuel', description: '', cost: {}, requires: [], energy_density: 1, storage_factor: 1 }],
  districts: [{ id: 'ore_extractor', name: 'Extrator de ferrita', category: 'Mining', description: 'Extrai minério.', cost: {}, requires: [], duration: 1, workforce: 4, energy_generation: 0, energy_consumption: 2, production: { raw_ore: 2 }, processing: {}, research_rate: 0, population_capacity: 0, industrial_capacity: 0, construction_slots: 0, shipyard_slots: 0 }, { id: 'processor', name: 'Processador de materiais', category: 'Industrial', description: 'Converte matéria-prima.', cost: {}, requires: [], duration: 1, workforce: 6, energy_generation: 0, energy_consumption: 4, production: { refined_alloy: 1, components: .25 }, processing: { raw_ore: 1.5, volatiles: .5 }, research_rate: 0, population_capacity: 0, industrial_capacity: 2, construction_slots: 0, shipyard_slots: 0 }],
  technologies: [], ships: [], propulsion: [], travel_modes: [],
};
const state: State = {
  system: { name: 'Asterion', x: 2, y: -1, star: { stellar_class: 'G', mass: 1, luminosity: 1, age: 4, activity: .2 }, planet: { name: 'Gaia', mass: 1, radius: 1, gravity: 1, orbital_distance: 1, temperature: 288, atmosphere: 'nitrogen', radiation: .2, magnetic_field: 1, water: 60, geological_activity: .2, mineral_profile: {}, usable_surface: 70 } },
  stocks: { raw_ore: 32, volatiles: 10, refined_alloy: 4, components: 1, ion_fuel: 6 }, capacities: { energy_generation: 10, energy_consumption: 6, energy_coverage: 1, industrial_capacity: 2, construction_slots: 2, construction_slots_available: 1, shipyard_slots: 1, shipyard_slots_available: 1, effective_research_rate: 0, workforce_supply: 20, workforce_demand: 14, workforce_coverage: 1, crew_committed: 0 }, population: { total: 20, available: 6, capacity: 40 }, districts: { ore_extractor: 2, processor: 1 }, economic_districts: catalog.districts, research_domains: idleResearch(), construction: [], research: { active: null, complete_at: null, completed: [], remaining_work: 0 }, active_planet: { id: 'home', planet_index: 0, home: true }, planets: [{ id: 'home', name: 'Gaia', x: 2, y: -1, planet_index: 0, population_total: 20, home: true }], fleets: [], ships: [], travel_modes: [], notices: ['Registro que permanece no diário de comando'], unlocked_content: [],
};

function renderEconomy(nextState: State = state) {
  const context: ShellContext = { catalog, state: nextState, activePlanetId: 'home', setActivePlanetId: vi.fn(), execute: vi.fn(), busy: false, setFeedback: vi.fn() };
  return render(<MemoryRouter initialEntries={['/economy']}><Routes><Route element={<Outlet context={context} />}><Route path="/economy" element={<EconomyView />} /><Route path="/planet" element={<span>Planeta aberto</span>} /></Route></Routes></MemoryRouter>);
}

afterEach(cleanup);

describe('Industrial Command Network', () => {
  it('renders only local stock with its production and local capacities', () => {
    renderEconomy();
    expect(screen.getByText('REDE INDUSTRIAL LOCAL').parentElement).toHaveTextContent('Produção');
    expect(screen.getAllByText('Ferrita bruta').length).toBeGreaterThan(0);
    expect(screen.getAllByText('+4/min').length).toBeGreaterThan(0);
    expect(screen.getByText('Geração')).toBeInTheDocument();
    expect(screen.getAllByText('Demanda')).toHaveLength(2);
    expect(screen.getAllByText('Cobertura: 100%')).toHaveLength(2);
    expect(screen.getByText('Capacidade nominal')).toBeInTheDocument();
    expect(screen.queryByText(/produção efetiva/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/estoque imperial/i)).not.toBeInTheDocument();
    expect(screen.queryByText('REGISTRO RECENTE')).not.toBeInTheDocument();
  });

  it('maps processing inputs and production outputs from active district data', () => {
    renderEconomy();
    const flow = within(screen.getByLabelText('Rede industrial local'));
    expect(flow.getByText('Processador de materiais')).toBeInTheDocument();
    expect(flow.getByText('Voláteis')).toBeInTheDocument();
    expect(flow.getByText('Liga refinada')).toBeInTheDocument();
    expect(flow.getByText('Nível 1')).toBeInTheDocument();
  });

  it('selects resource and processor details without changing routes', () => {
    renderEconomy();
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar recurso Liga refinada' }));
    const resourceDetail = screen.getByLabelText('Detalhe do recurso');
    expect(within(resourceDetail).getByText('Liga refinada')).toBeInTheDocument();
    expect(within(resourceDetail).getByText('Produtores')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar infraestrutura Processador de materiais' }));
    const processorDetail = screen.getByLabelText('Detalhe da infraestrutura');
    expect(within(processorDetail).getByText('Processador de materiais')).toBeInTheDocument();
    expect(within(processorDetail).getByLabelText('Impacto local')).toHaveTextContent('Trabalhadores6');
  });

  it('puts the balance, the next cost and the order of a resource in the panel', () => {
    renderEconomy({ ...state, storage: { raw_ore: 32 }, building_quotes: { ore_extractor: { next_level: 3, cost: { refined_alloy: 9 } } } } as unknown as State);
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar recurso Ferrita bruta' }));
    const detail = within(screen.getByLabelText('Detalhe do recurso'));
    expect(detail.getByLabelText('Estoque e fluxo')).toHaveTextContent(/Estoque32Limite32Saldo\+0\/min/);
    expect(detail.getByText(/Armazém cheio/)).toBeInTheDocument();
    expect(detail.getByText('Extrator de ferrita · nível 3')).toBeInTheDocument();
    expect(detail.getByText('Faltam 5, em cerca de 5min')).toBeInTheDocument();
    expect(detail.getByRole('link', { name: 'Ampliar em Instalações' })).toHaveAttribute('href', '/development?building=ore_extractor');
  });

  // The rules of starz.economy.produce: an empty stock stops a processor only when nothing on the planet yields that input.
  const processorOf = (next: State) => { renderEconomy(next); fireEvent.click(screen.getByRole('button', { name: 'Selecionar infraestrutura Processador de materiais' })); return { panel: screen.getByLabelText('Detalhe da infraestrutura'), node: screen.getByRole('button', { name: 'Selecionar infraestrutura Processador de materiais' }) }; };

  it('says which input stopped a processor', () => {
    const { panel, node } = processorOf({ ...state, stocks: { ...state.stocks, volatiles: 0 } });
    expect(panel).toHaveTextContent('Parado: falta Voláteis no estoque, sem produção neste planeta.');
    expect(node).toHaveTextContent('Sem Voláteis');
    expect(node).toHaveAttribute('data-starved', 'true');
  });

  it('does not call a processor stopped while the planet yields the input with an empty stock', () => {
    const well = { ...catalog.districts[0], id: 'volatile_well', name: 'Poço de voláteis', production: { volatiles: 1 } };
    const { panel, node } = processorOf({ ...state, stocks: { ...state.stocks, raw_ore: 0, volatiles: 0 }, districts: { ...state.districts, volatile_well: 1 }, economic_districts: [...catalog.districts, well] });
    expect(panel).not.toHaveTextContent('Parado');
    expect(panel).toHaveTextContent('Estoque zerado: Ferrita bruta, Voláteis. Trabalha no máximo no ritmo em que o planeta produz.');
    expect(node).toHaveAttribute('data-starved', 'false');
  });

  it('does not call a processor stopped with less than one unit in stock', () => {
    const { panel, node } = processorOf({ ...state, stocks: { ...state.stocks, volatiles: 0.4 } });
    expect(panel.querySelector('.ux-warning')).toBeNull();
    expect(node).toHaveTextContent('Processando');
  });

  it('says that full storage or no energy stops a processor', () => {
    const full = { ...state, storage: { refined_alloy: 4, components: 1 } };
    expect(processorOf(full).panel).toHaveTextContent('Parado: o armazém do que ele produz está cheio.'); cleanup();
    expect(processorOf({ ...full, storage: { refined_alloy: 4, components: 2 } }).panel).not.toHaveTextContent('Parado'); cleanup();
    expect(processorOf({ ...state, capacities: { ...state.capacities, energy_coverage: 0 } }).panel).toHaveTextContent('Parado: sem energia neste planeta.');
  });

  it('lets an extractor work with a full store, and counts nothing for it', () => {
    renderEconomy({ ...state, districts: { ore_extractor: 2 }, storage: { raw_ore: 32 } });
    const node = screen.getByRole('button', { name: 'Selecionar infraestrutura Extrator de ferrita' });
    expect(node).toHaveTextContent('Extraindo');
    expect(node).toHaveAttribute('data-starved', 'false');
    fireEvent.click(node);
    expect(screen.getByText('Fluxo').closest('section')).toHaveTextContent(/armazém cheio$/);
  });

  // jsdom measures no pages: that both fit on the first one at 1440x900 and 390x844 was checked in Chromium.
  it('puts the cost of the next level right after the summary, for a resource and a processor', () => {
    const quote = { next_level: 3, cost: { refined_alloy: 9 } };
    const { panel } = processorOf({ ...state, building_quotes: { ore_extractor: quote, processor: quote } } as unknown as State);
    const order = (root: HTMLElement) => [...root.querySelectorAll('.page-item')].map(item => item.querySelector('.installation-stats') ? 'summary' : item.querySelector('.ux-costs') ? 'cost' : 'other');
    expect(order(panel).slice(0, 2)).toEqual(['summary', 'cost']);
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar recurso Ferrita bruta' }));
    expect(order(screen.getByLabelText('Detalhe do recurso')).slice(0, 2)).toEqual(['summary', 'cost']);
  });

  it('says that the next level is free where the server takes nothing, and names the price elsewhere', () => {
    const next = (cost: object) => processorOf({ ...state, building_quotes: { processor: { next_level: 1, cost } } } as unknown as State).panel;
    const free = next({});
    expect(free).toHaveTextContent('Não custa nada: as peças vieram com a nave que pousou.');
    expect(free.querySelector('.ux-costs')).toBeNull();
    cleanup();
    const priced = next({ refined_alloy: 9 });
    expect(priced).not.toHaveTextContent('Não custa nada');
    expect(priced.querySelector('.ux-costs')).toBeTruthy();
  });

  it('opens the detail area when a node of the chain is chosen', () => {
    renderEconomy();
    expect(screen.getByRole('tab', { name: 'Cadeia' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar recurso Liga refinada' }));
    expect(screen.getByRole('tab', { name: 'Detalhe' })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the flow stable when no economic district is active', () => {
    renderEconomy({ ...state, districts: { ore_extractor: 0, processor: 0 } });
    expect(screen.getByText('Nenhuma cadeia industrial ativa')).toBeInTheDocument();
  });

  it('shows the net balance of a resource and lays the chain out from extraction to products', () => {
    renderEconomy();
    // 2 extractors × 2 minus 1 processor × 1.5.
    expect(screen.getByLabelText('Saldo de Ferrita bruta')).toHaveTextContent(/\+2[.,]5\/min/);
    const layers = economyLayers(catalog.districts, catalog.resources);
    expect(layers.map(layer => layer.map(node => node.item.id))).toEqual([['ore_extractor'], ['raw_ore', 'volatiles'], ['processor'], ['refined_alloy', 'components']]);
  });
});
