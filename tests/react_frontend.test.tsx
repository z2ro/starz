import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../frontend/src/app/App';
import { idleResearch } from './fixtures/planetIntegration';

const catalog = { resources: [{ id: 'raw_ore', name: 'Ferrita', category: 'natural', description: '', cost: {}, requires: [] }], fuels: [{ id: 'ion_fuel', name: 'Combustível', category: 'fuel', description: '', cost: {}, requires: [], energy_density: 1, storage_factor: 1 }], districts: [], technologies: [], ships: [], propulsion: [], travel_modes: [{ id: 'NORMAL', name: 'Normal', description: '', category: 'travel', cost: {}, requires: [], travel_time_modifier: 1, fuel_modifier: 1, thermal_modifier: 1, signature_modifier: 1 }] };
const state = { system: { name: 'Asterion', x: 0, y: 0, star: { stellar_class: 'G', mass: 1, luminosity: 1, age: 4, activity: .2 }, planet: { name: 'Gaia', mass: 1, radius: 1, gravity: 1, orbital_distance: 1, temperature: 288, atmosphere: 'nitrogen', radiation: .2, magnetic_field: 1, water: 60, geological_activity: .2, mineral_profile: {}, usable_surface: 70 } }, stocks: { raw_ore: 10, ion_fuel: 4 }, capacities: { energy_generation: 10, energy_consumption: 4, energy_coverage: 1, industrial_capacity: 1, construction_slots: 1, construction_slots_available: 1, shipyard_slots: 0, shipyard_slots_available: 0, effective_research_rate: 0, workforce_supply: 4, workforce_demand: 1, workforce_coverage: 1, crew_committed: 0 }, population: { total: 10, available: 9, capacity: 20 }, districts: {}, economic_districts: [], research_domains: idleResearch(), construction: [], research: { active: null, complete_at: null, completed: [], remaining_work: 0 }, active_planet: { id: 'home', planet_index: 0, home: true }, planets: [{ id: 'home', name: 'Gaia', x: 0, y: 0, planet_index: 0, population_total: 10, home: true, stocks: { raw_ore: 10 } }], fleets: [], ships: [], travel_modes: catalog.travel_modes, notices: ['Carga entregue.'], unlocked_content: [] };
const universe = { empire_id: 'react-qa', name: 'Civilização QA', colony_limit: 2 };
const galaxy = { center: [0, 0], home: [0, 0], radius: 2, systems: [{ id: '0:0', name: 'Asterion', x: 0, y: 0, distance: 0, home: true, knowledge_level: 'SURVEYED', star: { stellar_class: 'G', luminosity: 1, activity: .2 }, planet: { name: 'Gaia', gravity: 1, temperature: 288, water: 60, radiation: .2 } }, { id: '1:0', x: 1, y: 0, distance: 1, home: false, knowledge_level: 'UNKNOWN' }] };

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('/catalog') ? catalog : url.includes('/galaxy') ? galaxy : url.includes('/auth/me') ? { username: 'qa' } : url.includes('/api/universe') ? universe : state })) ); window.location.hash = '#/overview'; });
afterEach(() => cleanup());

describe('React frontend parity', () => {
  it('mounts the app, renders HUD and exposes all routes', async () => {
    render(<App />);
    await screen.findByText('COMANDO IMPERIAL');
    expect(screen.getAllByText('Ferrita').length).toBeGreaterThan(0);
    const navigation = within(screen.getByRole('navigation', { name: 'Navegação principal' }));
    for (const route of ['Visão geral', 'Instalações', 'Produção', 'Defesas', 'Pesquisa', 'Estaleiro', 'Frotas', 'Galáxia', 'Colônias', 'Diplomacia', 'Mercado']) expect(navigation.getByRole('link', { name: route })).toBeInTheDocument();
    expect(navigation.getByRole('link', { name: 'Colônias' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens the universe command for an unknown address', async () => {
    window.location.hash = '#/missing';
    render(<App />);
    await waitFor(() => expect(window.location.hash).toBe('#/universe'));
    expect(await screen.findByRole('region', { name: 'Planeta atual' })).toHaveTextContent('Gaia');
  });

  it('navigates to Planet and keeps image mode by default', async () => {
    render(<App />);
    await screen.findByText('COMANDO IMPERIAL');
    act(() => { window.location.hash = '#/planet'; });
    await waitFor(() => expect(screen.getByText('COMANDO PLANETÁRIO')).toBeInTheDocument(), { timeout: 10000 });
    expect(document.querySelector('.planet-art-layer img')).toHaveAttribute('src', '/static/planet-command-hero.png');
    expect(screen.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the notice log and the help with accessible labels', async () => {
    render(<App />);
    await screen.findByText('COMANDO IMPERIAL');
    fireEvent.click(screen.getByRole('button', { name: /^Registros/ }));
    expect(within(screen.getByRole('region', { name: 'Registros recentes' })).getByText('Carga entregue.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar registros' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
    expect(screen.getByRole('region', { name: 'Ajuda de comando' })).toHaveTextContent('Manual de bordo');
  });

  it('renders the Galaxy unknown state without physical details', async () => {
    render(<App />);
    await screen.findByText('COMANDO IMPERIAL');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Navegação principal' })).getByRole('link', { name: 'Galáxia' }));
    await screen.findByRole('button', { name: /Localização não identificada, coordenadas 1:0/ });
    fireEvent.click(screen.getByRole('button', { name: /Localização não identificada, coordenadas 1:0/ }));
    expect(screen.getByText('Localização não identificada. Faça um levantamento para revelar a estrela e seus planetas.')).toBeInTheDocument();
    expect(screen.getByText('Não identificado', { exact: true, selector: '.badge' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Localização não identificada, coordenadas 1:0/ })).toHaveAccessibleName('Localização não identificada, coordenadas 1:0, não identificado');
    expect(screen.queryByText('Gravidade')).not.toBeInTheDocument();
  });
});
