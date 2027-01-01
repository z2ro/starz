import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BattleDetails } from '../frontend/src/universe/BattleDetails';
import { ReportsBoard } from '../frontend/src/universe/relations/ReportsBoard';
import type { Universe } from '../frontend/src/universe/types';
import type { Catalog, Content } from '../frontend/src/types/game';
import base from './fixtures/fleet-api-catalog.json';

// What PersistentStore.overview, the answer of /api/universe, gave both sides of one battle on 31/12/2026; ids and empire names
// are replaced.
// A attacks with Ruptura. B has an Odyssey, electronic warfare and better sensors, and A had spied on the planet before.
const battle = {
  at: 114956.0,
  kind: "fleet",
  loot: {},
  rounds: [{"round":1,"attacker":{"shots":1,"damage":17.01,"losses":{},"hull_damage":0.0,"shield_absorbed":17.01},"defender":{"shots":3,"damage":136.07999999999998,"losses":{},"hull_damage":0.7714285714285702,"shield_absorbed":135.0},"targeting":{"attacker":{"shots":[{"source_id":"id-2","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-4","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-5","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"}],"doctrine":"balanced"},"defender":{"shots":[{"source_id":"id-3","redirected":false,"intended_target_id":"id-5","effective_target_id":"id-5"}],"doctrine":"balanced"}}},{"round":2,"attacker":{"shots":1,"damage":17.01,"losses":{},"hull_damage":0.0,"shield_absorbed":17.01},"defender":{"shots":3,"damage":136.07999999999998,"losses":{},"hull_damage":97.19999999999999,"shield_absorbed":0.0},"targeting":{"attacker":{"shots":[{"source_id":"id-2","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-4","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-5","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"}],"doctrine":"balanced"},"defender":{"shots":[{"source_id":"id-3","redirected":false,"intended_target_id":"id-5","effective_target_id":"id-5"}],"doctrine":"balanced"}}},{"round":3,"attacker":{"shots":1,"damage":17.01,"losses":{},"hull_damage":0.0,"shield_absorbed":17.01},"defender":{"shots":3,"damage":136.07999999999998,"losses":{},"hull_damage":97.19999999999999,"shield_absorbed":0.0},"targeting":{"attacker":{"shots":[{"source_id":"id-2","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-4","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"},{"source_id":"id-5","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"}],"doctrine":"balanced"},"defender":{"shots":[{"source_id":"id-3","redirected":false,"intended_target_id":"id-5","effective_target_id":"id-5"}],"doctrine":"balanced"}}},{"round":4,"attacker":{"shots":1,"damage":17.01,"losses":{},"hull_damage":8.42142857142858,"shield_absorbed":5.219999999999992},"defender":{"shots":1,"damage":45.36,"losses":{"odyssey_hull":1},"hull_damage":14.828571428571408,"shield_absorbed":0.0},"targeting":{"attacker":{"shots":[{"source_id":"id-2","redirected":false,"intended_target_id":"id-3","effective_target_id":"id-3"}],"doctrine":"balanced"},"defender":{"shots":[{"source_id":"id-3","redirected":false,"intended_target_id":"id-5","effective_target_id":"id-5"}],"doctrine":"balanced"}}}],
  outcome: "attacker",
  attacker: "id-1",
  defender: "id-6",
  planet_id: "id-7",
  coordinates: [0,-1,0],
  planet_name: "Z466-1 1",
  attacker_name: "Império A",
  combat_config: {"version":1,"doctrine":"rupture","experiment":"intermediate","weapon_profile":"standard"},
  defender_name: "Império B",
  defenses_after: [],
  attacker_losses: [],
  defender_losses: ["id-3"],
  defenses_before: [],
  economic_losses: {"attacker":{},"defender":{"components":2450.0,"refined_alloy":3850.0}},
  ammunition_after: {},
  ammunition_before: {},
  ammunition_consumed: {},
  defending_fleet_after: [],
};
const attackerBattle = { ...battle, technology: {"attacker":{"armor":{"bonus":0.4,"level":5,"effects":{"armor":0.4}},"shields":{"bonus":1.25,"level":5,"effects":{"shields":1.25}},"weapons":{"bonus":0.64,"level":5,"effects":{"weapons":0.64}},"naval_doctrine":{"bonus":0.25,"level":5,"effects":{"weapons":0.25}}}}, attacking_fleet_after: [{"hp":180.0,"id":"id-2","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":56.25,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}},{"hp":180.0,"id":"id-4","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":56.25,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}},{"hp":171.57857142857142,"id":"id-5","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":0.0,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}}], attacking_fleet_before: [{"hp":180.0,"id":"id-2","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":56.25,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}},{"hp":180.0,"id":"id-4","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":56.25,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}},{"hp":180.0,"id":"id-5","kind":"ship","type":"vanguard_hull","armor":1.4,"class":"light","damage":45.36,"shield":56.25,"modifiers":{"light":1.5,"medium":1.0,"capital":0.7}}], defending_fleet_before: [{"hp":210.0,"id":"id-3","kind":"ship","type":"odyssey_hull","class":"medium"}] };
const defenderBattle = { ...battle, technology: {"defender":{"armor":{"bonus":0.4,"level":5,"effects":{"armor":0.4}},"shields":{"bonus":1.25,"level":5,"effects":{"shields":1.25}},"weapons":{"bonus":0.64,"level":5,"effects":{"weapons":0.64}},"naval_doctrine":{"bonus":0.25,"level":5,"effects":{"weapons":0.25}}}}, attacking_fleet_after: [{"hp":180.0,"id":"id-2","kind":"ship","type":"vanguard_hull","class":"light"},{"hp":180.0,"id":"id-4","kind":"ship","type":"vanguard_hull","class":"light"},{"hp":171.57857142857142,"id":"id-5","kind":"ship","type":"vanguard_hull","class":"light"}], attacking_fleet_before: [{"hp":180.0,"id":"id-2","kind":"ship","type":"vanguard_hull","class":"light"},{"hp":180.0,"id":"id-4","kind":"ship","type":"vanguard_hull","class":"light"},{"hp":180.0,"id":"id-5","kind":"ship","type":"vanguard_hull","class":"light"}], defending_fleet_before: [{"hp":210.0,"id":"id-3","kind":"ship","type":"odyssey_hull","armor":1.4,"class":"medium","damage":17.01,"shield":135.0,"modifiers":{}}] };
const intelligence = [{"at":114890.0,"id":"id-8","ships":{"value":{"odyssey_hull":1},"status":"CONFIRMED"},"stocks":{"value":{"raw_ore":{"max":7083,"min":2360},"ion_fuel":{"max":150001,"min":50000},"volatiles":{"max":7484,"min":2494},"components":{"max":14996326,"min":4998775},"fusion_fuel":{"max":150001,"min":50000},"refined_alloy":{"max":14994226,"min":4998075}},"status":"ESTIMATED"},"mission":"ESPIONAGE","quality":2,"defenses":{"value":{},"status":"CONFIRMED"},"detected":false,"planet_id":"id-7","ammunition":{"value":{},"status":"ESTIMATED"},"expires_at":115790.0,"technology":{"value":null,"status":"UNKNOWN"},"coordinates":[0,-1,0],"planet_name":"Z466-1 1","interference":true,"probe_damage":{},"stellar_units":{"value":null,"status":"UNKNOWN"},"infrastructure":{"value":null,"status":"UNKNOWN"},"status":"CURRENT"}];
const attackerDiary = [{"at":114956.0,"message":"Batalha em Z466-1 1: vitória do atacante. Consulte o relatório detalhado."},{"at":114890.0,"message":"Inteligência de Z466-1 1: qualidade 2/3. Consulte Registros."},{"at":114796.0,"message":"Diplomacia com Império B: em guerra."}];
const defenderDiary = [{"at":114956.0,"message":"Batalha em Z466-1 1: vitória do atacante. Consulte o relatório detalhado."},{"at":114796.0,"message":"Império A declarou guerra a você."}];
/** Names of all the technologies in /api/catalog. */
const names: Record<string, string> = {"orbital_engineering":"Engenharia orbital","nuclear_propulsion":"Propulsão nuclear","automated_logistics":"Logística Automatizada","megastructure_engineering":"Engenharia de Megaestruturas","precision_manufacturing":"Manufatura de Precisão Extrema","stellar_logistics":"Logística Estelar","fire_control_doctrine":"Doutrina de Controle de Tiro","fleet_coordination":"Coordenação de Frotas","electronic_warfare":"Guerra Eletrônica","spatial_interdiction":"Interdição Espacial","shield_disruption":"Ruptura de Escudos","containment_warfare":"Guerra de Contenção","stellar_armaments":"Armamentos Estelares","gravitational_physics":"Física Gravitacional Avançada","extreme_materials":"Materiais Extremos","stellar_extraction":"Extração Estelar","mobile_stellar_confinement":"Confinamento Estelar Móvel","gravitational_propulsion":"Propulsão Gravitacional","energy_engineering":"Engenharia energética","extraction":"Extração mineral","industrial_automation":"Automação industrial","advanced_manufacturing":"Manufatura avançada","computing":"Computação de frotas","sensor_array":"Sensores de longo alcance","intelligence":"Inteligência e espionagem","counter_intelligence":"Contrainteligência","navigation":"Navegação interestelar","weapons":"Sistemas de armas","shields":"Escudos energéticos","armor":"Blindagem estrutural","logistics":"Logística de carga","fuel_efficiency":"Economia de combustível","astrophysics":"Astrofísica colonial","infrastructure":"Infraestrutura automatizada","survey_network":"Rede científica","science_infrastructure":"Infraestrutura científica","capital_architecture":"Arquitetura capital","carrier_operations":"Operações embarcadas","stellar_containment":"Contenção estelar","diplomatic_charter":"Carta interestelar","construction_engineering":"Engenharia de construção","metallurgy":"Metalurgia","habitation":"Habitação planetária","naval_doctrine":"Doutrina naval","expedition_science":"Ciência de expedições","storage":"Armazenamento modular","maintenance":"Manutenção naval","recruitment":"Apoio populacional","civil_tier_2":"Avanço Civil 2","civil_tier_3":"Avanço Civil 3","civil_tier_4":"Avanço Civil 4","civil_tier_5":"Avanço Civil 5","military_tier_2":"Avanço Militar 2","military_tier_3":"Avanço Militar 3","military_tier_4":"Avanço Militar 4","military_tier_5":"Avanço Militar 5","fundamental_tier_2":"Avanço Fundamental 2","fundamental_tier_3":"Avanço Fundamental 3","fundamental_tier_4":"Avanço Fundamental 4","fundamental_tier_5":"Avanço Fundamental 5"};

const catalog = { ...base, technologies: Object.entries(names).map(([id, name]) => ({ id, name }) as Content) } as unknown as Catalog;
const answer = (empire_id: string, battles: unknown[], reports: unknown[], intelligence: unknown[] = []) => ({ empire_id, battles, reports, intelligence }) as unknown as Universe;
const degraded = 'doutrina degradada por guerra eletrônica';

/** Technologies and levels in all the text on the screen, on hidden pages and tabs too, without the message on the doctrine. */
function shown() {
  const text = document.body.textContent!.replaceAll(degraded, '');
  return { names: Object.values(names).filter(name => text.toLowerCase().includes(name.toLowerCase())), levels: text.match(/n[íi]vel\s*\d+/gi) ?? [] };
}
/** What the report may say: the technologies of the reader, with their levels. */
function own(battle: typeof attackerBattle | typeof defenderBattle) {
  const [values] = Object.values(battle.technology) as Record<string, { level: number }>[];
  return { names: Object.keys(names).filter(id => id in values).map(id => names[id]), levels: Object.values(values).map(value => `nível ${value.level}`) };
}

beforeEach(() => { Object.assign(window, { innerWidth: 1440, innerHeight: 900 }); });
afterEach(cleanup);

describe.each([
  ['attacker', attackerBattle, 'Atacante', 'Defensor'],
  ['defender', defenderBattle, 'Defensor', 'Atacante'],
] as const)('the battle that the %s reads', (_, battle, me, enemy) => {
  it('names the degraded doctrine in each round, and only the technology of the reader', () => {
    render(<BattleDetails battle={battle} catalog={catalog}/>);
    fireEvent.click(screen.getByRole('button'));
    const report = within(screen.getByRole('dialog'));
    expect(report.getAllByText(new RegExp(`^Atacante · doutrina efetiva Equilibrada.*${degraded}`))).toHaveLength(battle.rounds.length);
    expect(report.getByText(/^Naves convencionais locais: 1 × Odyssey/)).toBeTruthy(); // The ship that jams was seen.
    const section = report.getByText('Tecnologias aplicadas na batalha').parentElement!;
    expect(section.textContent).toContain(`${me}: `);
    expect(section.textContent).not.toContain(`${enemy}: `);
    expect(shown()).toEqual(own(battle));
  });
});

describe('the reports', () => {
  const board = (universe: Universe) => render(<MemoryRouter><ReportsBoard universe={universe} catalog={catalog} now={intelligence[0].at + 60}/></MemoryRouter>);
  const open = (tab: RegExp) => {
    fireEvent.click(screen.getByRole('tab', { name: tab }));
    fireEvent.click(screen.getByRole('button', { name: 'Abrir relatório' }));
  };
  it('show the attacker no technology in the boards, the diary and the open observation', () => {
    board(answer(attackerBattle.attacker, [attackerBattle], attackerDiary, intelligence));
    expect(shown()).toEqual({ names: [], levels: [] });
    open(/^Inteligência/);
    expect(within(screen.getByRole('dialog')).getByText('Tecnologia').parentElement!.textContent).toBe('Tecnologia · Desconhecido');
    expect(shown()).toEqual({ names: [], levels: [] });
  });
  it.each([
    ['attacker', answer(attackerBattle.attacker, [attackerBattle], attackerDiary, intelligence), attackerBattle],
    ['defender', answer(defenderBattle.defender, [defenderBattle], defenderDiary), defenderBattle],
  ] as const)('open the battle for the %s with the message and the own technology', (_, universe, battle) => {
    board(universe);
    open(/^Batalhas/);
    expect(within(screen.getByRole('dialog')).getAllByText(new RegExp(degraded))).toHaveLength(battle.rounds.length);
    expect(shown()).toEqual(own(battle));
  });
});
