import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LevelResearch, researchChain, researchDependencies } from '../frontend/src/universe/LevelResearch';
import type { Upgrade } from '../frontend/src/universe/types';
import type { ShellContext } from '../frontend/src/components/shell/AppShell';
import type { Catalog, State, Technology } from '../frontend/src/types/game';
import { idleResearch } from './fixtures/planetIntegration';

const data = vi.hoisted(() => ({ research: [] as Upgrade[] }));
const refresh = vi.hoisted(() => ({ isFetching: false }));
vi.mock('../frontend/src/universe/useUniverse', () => ({ useUniverse: () => ({ data, ...refresh }) }));

const technologies: Technology[] = [
  { id: 'orbital_engineering', domain: 'fundamental', name: 'Engenharia orbital', category: 'orbital', description: 'Estrutura orbital.', cost: { components: 12 }, requires: [], duration: 45, unlocks: ['orbital_shipyard'] },
  { id: 'nuclear_propulsion', domain: 'fundamental', name: 'Propulsão nuclear', category: 'propulsion', description: 'Propulsão avançada.', cost: { refined_alloy: 30 }, requires: ['orbital_engineering'], duration: 75, unlocks: [] },
  { id: 'lab_theory', domain: 'civil', name: 'Teoria de laboratório', category: 'science', description: 'Exige laboratório.', cost: {}, requires: ['research_lab'], duration: 30, unlocks: [] },
  { id: 'survey_theory', domain: 'civil', name: 'Teoria de levantamento', category: 'science', description: 'Programa disponível.', cost: {}, requires: [], duration: 20, unlocks: [] },
];
const catalog: Catalog = { resources: [{ id: 'components', name: 'Componentes', category: 'component', description: '', cost: {}, requires: [] }, { id: 'refined_alloy', name: 'Liga refinada', category: 'material', description: '', cost: {}, requires: [] }], fuels: [], districts: [{ id: 'research_lab', name: 'Laboratório de pesquisa', category: 'science', description: '', cost: {}, requires: [], duration: 1, workforce: 1, energy_generation: 0, energy_consumption: 1, production: {}, processing: {}, research_rate: 1, population_capacity: 0, industrial_capacity: 0, construction_slots: 0, shipyard_slots: 0 }, { id: 'orbital_shipyard', name: 'Estaleiro orbital', category: 'orbital', description: '', cost: {}, requires: [], duration: 1, workforce: 0, energy_generation: 0, energy_consumption: 0, production: {}, processing: {}, research_rate: 0, population_capacity: 0, industrial_capacity: 0, construction_slots: 0, shipyard_slots: 1 }], technologies, ships: [], propulsion: [], travel_modes: [] };
const state: State = {
  system: { name: 'Asterion', x: 2, y: -1, star: { stellar_class: 'G', mass: 1, luminosity: 1, age: 4, activity: .2 }, planet: { name: 'Gaia', mass: 1, radius: 1, gravity: 1, orbital_distance: 1, temperature: 288, atmosphere: 'nitrogen', radiation: .2, magnetic_field: 1, water: 60, geological_activity: .2, mineral_profile: {}, usable_surface: 70 } },
  stocks: { components: 20, refined_alloy: 40 }, capacities: { energy_generation: 10, energy_consumption: 4, energy_coverage: 1, industrial_capacity: 1, construction_slots: 1, construction_slots_available: 1, shipyard_slots: 0, shipyard_slots_available: 0, effective_research_rate: 2, workforce_supply: 4, workforce_demand: 1, workforce_coverage: 1, crew_committed: 0 }, population: { total: 10, available: 9, capacity: 20 }, districts: { research_lab: 0 }, economic_districts: catalog.districts, empire_levels: { orbital_engineering: 50 },
  research_domains: { ...idleResearch(), fundamental: { active: 'nuclear_propulsion', remaining_work: 30, total_work: 75, complete_at: Date.now() / 1000 + 30 } }, construction: [], research: { active: 'nuclear_propulsion', complete_at: Date.now() / 1000 + 30, completed: ['orbital_engineering'], remaining_work: 30 }, active_planet: { id: 'home', planet_index: 0, home: true }, planets: [{ id: 'home', name: 'Gaia', x: 2, y: -1, planet_index: 0, population_total: 10, home: true }], fleets: [], ships: [], travel_modes: [], notices: [], unlocked_content: [],
};

function renderResearch(nextState: State = state, nextCatalog: Catalog = catalog) {
  // The server sends the unmet requirements of each quote already worded.
  data.research = nextCatalog.technologies.map(item => { const level = nextState.empire_levels?.[item.id] ?? 0; return { id: item.id, domain: item.domain, level, next_level: level + 1, cost: item.cost, work: item.duration, effects: {}, requirements: item.id === 'lab_theory' ? ['Laboratório de pesquisa nível 1'] : [], cost_growth: 1.7, work_growth: 1.55 }; });
  const execute = vi.fn().mockResolvedValue({});
  const context: ShellContext = { catalog: nextCatalog, state: nextState, activePlanetId: 'home', setActivePlanetId: vi.fn(), execute, busy: false, setFeedback: vi.fn() };
  render(<MemoryRouter initialEntries={['/research']}><Routes><Route element={<Outlet context={context} />}><Route path="/research" element={<LevelResearch />} /></Route></Routes></MemoryRouter>);
  return { execute };
}
const openDomain = (name: RegExp) => fireEvent.click(within(screen.getByRole('navigation', { name: 'Domínio científico' })).getByRole('button', { name }));
const node = (id: string) => document.querySelector(`[data-tech-id="${id}"]`);
const inspector = () => screen.getByRole('region', { name: 'Detalhe da tecnologia' });

afterEach(cleanup);

describe('Research tree', () => {
  it('derives completed, active, available and locked states and opens on the active program', () => {
    renderResearch();
    expect(node('orbital_engineering')).toHaveAttribute('data-state', 'Concluído');
    expect(node('nuclear_propulsion')).toHaveAttribute('data-state', 'Em pesquisa');
    expect(node('nuclear_propulsion')).toHaveAttribute('aria-pressed', 'true');
    expect(within(inspector()).getByRole('heading', { name: 'Propulsão nuclear' })).toBeInTheDocument();
    expect(within(inspector()).getByRole('status')).toHaveTextContent('Em pesquisa');
    openDomain(/Civil/);
    expect(node('survey_theory')).toHaveAttribute('data-state', 'Disponível');
    expect(node('lab_theory')).toHaveAttribute('data-state', 'Bloqueado');
  });

  it('follows only technology requirements in the chain and remains finite on cycles', () => {
    expect(researchDependencies(technologies[1])).toEqual(['orbital_engineering']);
    expect([...researchChain(technologies, 'nuclear_propulsion')]).toEqual(['orbital_engineering']);
    expect([...researchChain(technologies, 'lab_theory')]).toEqual([]);
    const cycle = [{ ...technologies[0], requires: ['nuclear_propulsion'] }, technologies[1]];
    expect(researchChain(cycle, 'nuclear_propulsion')).toEqual(new Set(['orbital_engineering', 'nuclear_propulsion']));
  });

  it('shows real external requirements and unlocks in the inspector', () => {
    renderResearch();
    fireEvent.click(node('orbital_engineering')!);
    expect(within(inspector()).getByText('Estaleiro orbital')).toBeInTheDocument();
    openDomain(/Civil/);
    fireEvent.click(node('lab_theory')!);
    expect(within(inspector()).getByText('Laboratório de pesquisa nível 1')).toBeInTheDocument();
    expect(within(inspector()).getByRole('button', { name: /^Pesquisar Teoria de laboratório/ })).toBeDisabled();
  });

  it('shows only the technologies of the selected domain', () => {
    renderResearch();
    expect(node('survey_theory')).toBeNull();
    openDomain(/Civil/);
    expect(node('nuclear_propulsion')).toBeNull();
    expect(node('survey_theory')).toBeInTheDocument();
  });

  it('locks a second program in the same domain and starts an available one explicitly', () => {
    const busy = { ...state, research_domains: { ...state.research_domains, civil: { active: 'lab_theory', remaining_work: 10, total_work: 30, complete_at: null } } };
    renderResearch(busy);
    openDomain(/Civil/);
    fireEvent.click(node('survey_theory')!);
    expect(inspector()).toHaveTextContent('Programa deste domínio já ativo.');
    expect(within(inspector()).getByRole('button', { name: /^Pesquisar Teoria de levantamento/ })).toBeDisabled();
    cleanup();
    const { execute } = renderResearch();
    openDomain(/Civil/);
    fireEvent.click(node('survey_theory')!);
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(within(inspector()).getByRole('button', { name: /^Pesquisar Teoria de levantamento/ }));
    expect(execute).toHaveBeenCalledWith('research', { id: 'survey_theory', planet_id: 'home' });
  });

  it('renders safely with an empty catalog and with no active program', () => {
    renderResearch(state, { ...catalog, technologies: [] });
    expect(document.querySelectorAll('[data-tech-id]')).toHaveLength(0);
    expect(inspector()).toHaveTextContent('Carregando pesquisa…');
    cleanup();
    renderResearch({ ...state, research: { active: null, complete_at: null, completed: ['orbital_engineering'], remaining_work: 0 }, research_domains: idleResearch() });
    expect(document.querySelectorAll('[data-state="Em pesquisa"]')).toHaveLength(0);
  });
});

describe('the reason beside the grey button of research', () => {
  const beside = () => within(inspector()).getByRole('button', { name: /^Pesquisar / }).nextElementSibling;
  function choose(requirements: string[], change: Partial<State> = {}) {
    renderResearch({ ...state, research_domains: idleResearch(), ...change });
    data.research = data.research.map(quote => quote.id === 'survey_theory' ? { ...quote, requirements } : quote);
    openDomain(/Civil/);
    fireEvent.click(node('survey_theory')!);
  }
  it.each([
    [['Avanço Civil 3: nível 1'], 'Falta: Avanço Civil 3, nível 1.'],
    [['Avanço Civil 3: nível 1', 'Logística: nível 2'], 'Falta: Avanço Civil 3, nível 1, e mais 1 requisito.'],
    [['Avanço Civil 3: nível 1', 'Logística: nível 2', 'Computação: nível 1'], 'Falta: Avanço Civil 3, nível 1, e mais 2 requisitos.'],
    [['Construa o Laboratório de Engenharia Civil, em Instalações.'], 'Falta: construa o Laboratório de Engenharia Civil, em Instalações.'],
    [['Construa o Laboratório de Engenharia Civil, em Instalações.', 'Avanço Civil 2: nível 1'], 'Falta: construa o Laboratório de Engenharia Civil, em Instalações, e mais 1 requisito.'],
  ])('names what is missing: %j', (requirements, text) => { choose(requirements); expect(beside()).toHaveTextContent(text); });
  it('names another program of the domain', () => { choose([], { research_domains: { ...idleResearch(), civil: { active: 'lab_theory', remaining_work: 9, complete_at: 9 } } }); expect(beside()).toHaveTextContent(/^Programa deste domínio já ativo/); });
  it('names a domain without capacity', () => { choose([], { capacities: { ...state.capacities, effective_research_rate: 0 }, science: undefined }); expect(beside()).toHaveTextContent('Sem capacidade efetiva'); });
  it('names the missing resources', () => {
    renderResearch({ ...state, research_domains: idleResearch(), stocks: { refined_alloy: 1 } }); fireEvent.click(node('nuclear_propulsion')!);
    expect(beside()).toHaveTextContent('Recursos insuficientes: Liga refinada (29 faltando)');
  });
  it('says nothing beside a button that works', () => { choose([]); expect(beside()).toBeNull(); });
});

describe('an order of research and a refresh', () => {
  afterEach(() => { refresh.isFetching = false; vi.useRealTimers(); });
  const idle = { ...state, research_domains: idleResearch() };
  const button = () => within(inspector()).getByRole('button', { name: /^Pesquisar Teoria de levantamento/ });
  const choose = () => { openDomain(/Civil/); fireEvent.click(node('survey_theory')!); };
  it('goes during a refresh in the background', () => { refresh.isFetching = true; const { execute } = renderResearch(idle); choose(); expect(button()).toBeEnabled(); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(1); });
  it('goes once, until an answer counts it', async () => {
    vi.useFakeTimers(); const { execute } = renderResearch(idle); choose(); fireEvent.click(button()); fireEvent.click(button());
    await act(async () => void await vi.advanceTimersByTimeAsync(5000)); expect(button()).toBeDisabled(); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(1);
  });
  it('may go again after a refusal', async () => {
    vi.useFakeTimers(); const { execute } = renderResearch(idle); execute.mockRejectedValue(new Error('recusada')); choose(); fireEvent.click(button());
    await act(async () => void await vi.advanceTimersByTimeAsync(800)); expect(button()).toBeEnabled(); fireEvent.click(button()); expect(execute).toHaveBeenCalledTimes(2);
  });
});
