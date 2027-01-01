import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {PixelCommand} from '../frontend/src/pixel-command/PixelCommand';
import {PlanetInspector} from '../frontend/src/components/planet/PlanetInspector';
import {BattleDetails} from '../frontend/src/universe/BattleDetails';
import type {BattleReport} from '../frontend/src/universe/defenseTypes';
import type {Catalog} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import raw from './fixtures/fleet-api-catalog.json';
const mock=vi.hoisted(()=>({contacts:undefined as object[]|undefined,unknown:undefined as string|undefined}));
const catalog=raw as unknown as Catalog;
vi.mock('../frontend/src/components/planet/PlanetProceduralView',()=>({PlanetProceduralView:()=>null}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:{empire_id:'self',players:[['ana','neutral'],['bia','allied'],['caio','war']].map(([id,status])=>({id,name:id,self:false,planets:[],relation:{status,proposal:null}}))}})}));
vi.mock('../frontend/src/universe/stellar',async original=>({...await original<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({data:mock.contacts&&{contacts:mock.contacts}})}));
// `label` may also answer a word of its own for what the catalogue does not know.
vi.mock('../frontend/src/app/format',async original=>{const real=await original<typeof import('../frontend/src/app/format')>();return {...real,label:(of:Catalog,id:string)=>{const text=real.label(of,id);return mock.unknown&&text===id.replaceAll('_',' ')?mock.unknown:text;}};});
beforeEach(()=>{mock.contacts=mock.unknown=undefined;});
afterEach(()=>{cleanup();localStorage.clear();});
const overview=()=>render(<MemoryRouter><Routes><Route element={<Outlet context={{state:planetSnapshot(),catalog,snapshotReady:true,activePlanetId:'home',setActivePlanetId:vi.fn()}}/>}><Route path="/" element={<PixelCommand/>}/></Route></Routes></MemoryRouter>);

describe('who is in the orbit of the planet of Visão geral',()=>{
 const unit=(change:object={})=>({id:'u',owner_id:'ana',planet_id:'home',system_id:'s',state:'operational',...change}),said=()=>{overview();const lines=screen.queryAllByText(/na sua órbita/).map(line=>line.textContent);cleanup();return lines;};
 it('is named with the Stargrave',()=>{for(const state of ['operational','damaged','incapacitated']){mock.contacts=[unit({state})];expect(said()).toEqual(['Stargrave na sua órbita: ana.']);}});
 it('is nobody while the answer has not come, for another own planet and for a sealed core',()=>{
  expect(said()).toEqual([]);mock.contacts=[unit({planet_id:'colony'})];expect(said()).toEqual([]);mock.contacts=[unit({state:'sealed_wreck'})];expect(said()).toEqual([]);
 });
 it('is a warning unless it is an ally',()=>{
  for(const [owner_id,warning]of [['ana',true],['bia',false],['caio',true],['gone',true]]as const){mock.contacts=[unit({owner_id})];overview();expect(screen.getByText(/na sua órbita/).classList.contains('ux-warning'),owner_id).toBe(warning);cleanup();}
 });
 it('is one line for several, which names each empire once and who is no ally first',()=>{
  const line=(...owners:string[])=>{mock.contacts=owners.map((owner_id,i)=>unit({id:`${i}`,owner_id}));overview();const at=screen.getByText(/na sua órbita/),seen=[at.textContent,at.classList.contains('ux-warning')];cleanup();return seen;};
  expect(line('bia','ana','caio','ana')).toEqual(['4 Stargraves na sua órbita: ana, caio, bia (aliado).',true]);
  expect(line('bia','bia')).toEqual(['2 Stargraves na sua órbita: bia.',false]);
 });
 it('is another empire when no answer names it',()=>{mock.contacts=[unit({owner_id:'gone'})];expect(said()).toEqual(['Stargrave na sua órbita: outro império.']);});
});
it('opens the transmission in a window, and a hidden one does not come back open',()=>{
 overview();const line=within(screen.getByRole('complementary',{name:'Missão recomendada'}));expect(screen.queryByRole('dialog')).toBeNull();
 fireEvent.click(line.getByRole('button',{name:/^Transmissão · /}));const window=within(screen.getByRole('dialog',{name:/^Transmissão · /}));expect(window.getByRole('link')).toBeTruthy();
 fireEvent.click(window.getByRole('button',{name:'Ocultar recomendações'}));expect(screen.queryByRole('dialog')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Ativar recomendações contextuais'}));expect(screen.queryByRole('dialog')).toBeNull();
});
it('names each atmosphere of the game data in Portuguese, and none that it does not know',()=>{
 const file=readFileSync('game_data/planets/planets.yaml','utf8'),profiles=[...file.matchAll(/atmosphere_profiles: \[(.+)\]/g)].flatMap(match=>match[1].split(', '));
 const shown=(atmosphere:string)=>{const state=planetSnapshot();state.system.planet.atmosphere=atmosphere;render(<PlanetInspector catalog={catalog} state={state} tab="overview" onTab={vi.fn()} onNavigate={vi.fn()}/>);const text=screen.getByText('Atmosfera').parentElement!.textContent!.replace('Atmosfera','');cleanup();return text;};
 expect(profiles.length).toBeGreaterThan(0);for(const profile of profiles)expect(shown(profile),profile).toMatch(/^(Nitrogênio|Metano) /);expect(shown('new gas')).toBe('Não informada');
});
it.each([undefined,'Item não identificado'])('names the technologies of a battle when `label` answers %s for what it does not know',unknown=>{
 mock.unknown=unknown;const value={level:2,bonus:.1,effects:{}},battle={kind:'fleet',planet_id:'p',at:1,outcome:'draw',attacker:'a',defender:'b',defenses_before:[],defenses_after:[],loot:{},technology:{attacker:{fleet_slots:value,orbital_engineering:value}}} as unknown as BattleReport;
 expect(catalog.technologies.some(t=>t.id==='fleet_slots')).toBe(false);const name=catalog.technologies.find(t=>t.id==='orbital_engineering')!.name;
 render(<BattleDetails battle={battle} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));expect(screen.getByText(/nível 2/)).toHaveTextContent(`Atacante: Frotas simultâneas nível 2 (+10%) · ${name} nível 2 (+10%)`);
});
