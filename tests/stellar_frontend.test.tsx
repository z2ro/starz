import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {StellarView} from '../frontend/src/universe/StellarView';
import {custodyAttempts,stellarStateLabels,type StellarSnapshot,type StellarUnit} from '../frontend/src/universe/stellar';
import {confirmedSubsystems,IntelligenceReport,type IntelligenceReportData} from '../frontend/src/universe/IntelligenceReport';
import {readMissionDraft,saveMissionDraft} from '../frontend/src/universe/missionDraft';
import {duration} from '../frontend/src/app/format';
import {ApiError} from '../frontend/src/api/client';
import {planetSnapshot} from './fixtures/planetIntegration';
import catalog from './fixtures/fleet-api-catalog.json';
const mock=vi.hoisted(()=>({api:vi.fn(),answeredAt:undefined as number|undefined,/** The custody answers at its own time, when a test sets it. */custodyAt:undefined as number|undefined,industry:{},stellar:{} as StellarSnapshot,custody:{units:[] as StellarUnit[],operations:[]},invalidate:vi.fn().mockResolvedValue(undefined)}));
vi.mock('../frontend/src/universe/stellar',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({data:mock.stellar,dataUpdatedAt:mock.answeredAt}),useCustody:()=>({data:mock.custody,dataUpdatedAt:mock.custodyAt??mock.answeredAt})}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:{empire_id:'self',players:[{id:'self',name:'Meu império',self:true,planets:[{id:'home',x:0,y:0,index:0}]},{id:'other',name:'Outro império',self:false,planets:[{id:'target',x:1,y:0,index:0}]}],intelligence:[]}})}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:mock.invalidate})}));
vi.mock('../frontend/src/api/client',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/api/client')>(),apiRequest:mock.api}));
vi.mock('../frontend/src/components/ships/ShipPreviewScene',()=>({default:()=> <p>Modelo aprovado</p>}));
beforeEach(()=>{mock.answeredAt=mock.custodyAt=undefined;mock.industry={};mock.api.mockReset().mockResolvedValue({});const unit:StellarUnit={id:'unit',source_id:'source',system_id:'system',planet_id:'home',state:'operational',roles:{operational_owner:true,historical_owner:true,custodian:false,controller:true},payload:{hp:100,shield:50,energy:1000,subsystems:{containment:100,shielding:100,control:100,propulsion:100,weapons:100}}};mock.stellar={projects:[],modules:[],units:[unit],contacts:[],profile:'experimental-stellar-v1',experimental:true,module_cargo:50,module_cost:{components:100},module_work:600,phase_seconds:600,phases:[]};mock.custody={units:[unit],operations:[]};});
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks();});
function mount(tab='projects',shipCount=0,speed?:number,setFeedback=vi.fn()){const state=planetSnapshot();state.speed=speed;Object.assign(state.capacities,mock.industry);if(shipCount)state.ships=Array.from({length:shipCount},(_,i)=>({id:`ship-${i}`,hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:1,mass:1,ready_at:0}));state.fleets=[];state.empire_levels={stellar_extraction:1,megastructure_engineering:1,precision_manufacturing:1};return render(<MemoryRouter initialEntries={[`/stellar?tab=${tab}`]}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'home',setFeedback}}/>}><Route path='/stellar' element={<StellarView/>}/></Route></Routes></MemoryRouter>);}
it('keeps the UUID idempotency key on retry and surfaces the exact server blocker',async()=>{mock.api.mockRejectedValueOnce(new ApiError('Estrela já reservada.',400));mount();fireEvent.click(screen.getByRole('button',{name:'Reservar estrela'}));expect(await screen.findByRole('alert')).toHaveTextContent('Estrela já reservada.');fireEvent.click(screen.getByRole('button',{name:'Reservar estrela'}));await waitFor(()=>expect(mock.api).toHaveBeenCalledTimes(2));const first=JSON.parse(mock.api.mock.calls[0][1].body),second=JSON.parse(mock.api.mock.calls[1][1].body);expect(first.planet_id).toBe('home');expect(first.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);expect(second.idempotency_key).toBe(first.idempotency_key);expect(mock.api.mock.calls[0][0]).toBe('/api/universe/stellar/reserve');});
it('manufactures a real selected module at the selected planet',async()=>{mount('modules');fireEvent.change(screen.getByLabelText('Tipo de módulo'),{target:{value:'propulsion'}});fireEvent.click(screen.getByRole('button',{name:'Fabricar módulo'}));await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(JSON.parse(mock.api.mock.calls[0][1].body)).toMatchObject({planet_id:'home',kind:'propulsion'});});
it('requires a fresh server preview when unit order input changes',async()=>{mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:20});mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'home'}});expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));await waitFor(()=>expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeEnabled());expect(JSON.parse(mock.api.mock.calls[0][1].body)).toMatchObject({unit_id:'unit',target_planet_id:'home',action:'move',preview:true});fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'attack'}});expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeDisabled();});
it('does not turn a historical ownership role or terminal relic into operational rights',()=>{const sealed={...mock.stellar.units[0],state:'sealed_wreck',roles:{operational_owner:false,historical_owner:true,custodian:false,controller:false}};expect(custodyAttempts(sealed,[],'self')).toEqual([]);expect(custodyAttempts({...sealed,state:'sealed_relic',roles:{...sealed.roles,custodian:true}},[],'self')).toEqual([]);expect(custodyAttempts({...sealed,roles:{...sealed.roles,custodian:true}},[],'self')).toEqual(['offer','rebuild','repatriate','withdraw','decommission']);});
it('offers only received active transfers for acceptance',()=>{const op={operation_id:'offer',unit_id:'unit',kind:'offer',status:'offered',complete_at:null,actor_id:'other',recipient_id:'self'};expect(custodyAttempts(mock.stellar.units[0],[op],'self')).toContain('accept');expect(custodyAttempts(mock.stellar.units[0],[{...op,status:'cancelled'}],'self')).not.toContain('accept');});
it('preserves all new mission fields in planet-specific drafts',()=>{saveMissionDraft('home',{ids:['ship'],mission:'ATTACK',target:'home',x:0,y:0,index:0,resource:'components',amount:0,doctrine:'rupture',weapon_profile:'anti_shield',target_stellar_id:'enemy',target_subsystem:'control',stellar_project_id:'project',module_ids:['module']});expect(readMissionDraft('home')).toMatchObject({doctrine:'rupture',weapon_profile:'anti_shield',target_stellar_id:'enemy',target_subsystem:'control',stellar_project_id:'project',module_ids:['module']});expect(readMissionDraft('other')).toEqual({});});
const unknown={status:'UNKNOWN' as const,value:null};
function intelligence():IntelligenceReportData{return {id:'intel',planet_id:'home',planet_name:'Órbita própria',coordinates:[0,0,0],scope:'stellar',at:100,expires_at:200,status:'CURRENT',quality:3,detected:false,stellar_units:{status:'CONFIRMED',value:{enemy:{state:'damaged',hp:20,shield:0,subsystems:{control:10}}}},ships:unknown,defenses:unknown,stocks:{status:'CONFIRMED',value:{components:999999}},ammunition:unknown,infrastructure:unknown,technology:unknown};}
it('requires current confirmed quality-three intelligence for subsystem aim',()=>{const report=intelligence();expect(confirmedSubsystems([report],'enemy','home',150)).toEqual(['control']);for(const changed of [{...report,status:'OUTDATED' as const},{...report,quality:2},{...report,expires_at:150},{...report,planet_id:'elsewhere'}])expect(confirmedSubsystems([changed],'enemy','home',150)).toEqual([]);});
it('hides unrelated inventories in a stellar-scoped intelligence report',()=>{render(<IntelligenceReport report={intelligence()} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));expect(screen.getByText(/Unidade enemy/)).toBeTruthy();expect(screen.queryByText('Estoques')).toBeNull();expect(screen.queryByText(/999/)).toBeNull();});

it('opens project detail after roster selection and keeps the main workspace tabs reachable',()=>{
 mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{},star_present:true,phase_records:[]}];
 const view=mount();
 fireEvent.click(screen.getByRole('button',{name:'Mostrar seleção de engenharia estelar'}));
 expect(view.container.querySelector('.stellar-command')).toHaveAttribute('data-stellar-panel','selection');
 fireEvent.click(screen.getByRole('button',{name:'Novo projeto estelar'}));
 expect(view.container.querySelector('.stellar-command')).toHaveAttribute('data-stellar-panel','detail');
 expect(screen.getByRole('button',{name:'Reservar estrela'})).toBeTruthy();
 fireEvent.click(within(screen.getByRole('tablist',{name:'Engenharia estelar'})).getByRole('tab',{name:'Módulos'}));
 expect(screen.getByRole('button',{name:'Fabricar módulo'})).toBeTruthy();
 expect(view.container.querySelector('.stellar-command')).toHaveAttribute('data-stellar-panel','detail');
});

it('retains physical module and fleet selections across custody preparation and review',async()=>{
 const unit=mock.stellar.units[0];unit.state='sealed_wreck';unit.roles={operational_owner:false,historical_owner:true,custodian:true,controller:true};
 mock.stellar.modules=[{id:'propulsion-module',kind:'propulsion',status:'ready',origin_planet_id:'home',current_planet_id:'home',project_id:null,fleet_id:null,consumed_phase:null}];
 mount('custody',30);
 fireEvent.change(screen.getByLabelText('Ação de custódia'),{target:{value:'withdraw'}});
 fireEvent.click(screen.getByRole('tab',{name:'Módulos (0)'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/Propulsão/}));
 fireEvent.click(screen.getByRole('tab',{name:'Frota (0)'}));
 expect(screen.getAllByRole('checkbox')).toHaveLength(30);
 fireEvent.click(screen.getAllByRole('checkbox')[0]);
 fireEvent.click(screen.getByRole('tab',{name:'Módulos (1)'}));
 expect(screen.getByRole('checkbox',{name:/Propulsão/})).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'Revisar custódia'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirmar retirar para órbita'}));
 await waitFor(()=>expect(mock.api).toHaveBeenCalled());
 expect(mock.api.mock.calls[0][0]).toBe('/api/universe/stellar/custody');
 expect(JSON.parse(mock.api.mock.calls[0][1].body)).toMatchObject({planet_id:'home',unit_id:'unit',action:'withdraw',module_ids:['propulsion-module'],ship_ids:['ship-0']});
});

it('shows only real fabrication and phase deadlines and blocks an already active phase',()=>{
 const complete=(planetSnapshot().observed_at??0)+60;
 mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'building',completed_phases:1,x:2,y:1,stocks:{},star_present:false,phase_records:[],active_phase:{phase:2,complete_at:complete,completed:false}}];
 mock.stellar.modules=[{id:'manufacturing',kind:'control',status:'manufacturing',origin_planet_id:'home',current_planet_id:'home',project_id:null,fleet_id:null,consumed_phase:null,complete_at:complete},{id:'undated',kind:'shielding',status:'manufacturing',origin_planet_id:'home',current_planet_id:'home',project_id:null,fleet_id:null,consumed_phase:null,complete_at:null}];
 mount();expect(screen.getByRole('button',{name:'Iniciar próxima fase'})).toBeDisabled();
 expect(screen.getByText(/Fase 2 em andamento/)).toBeTruthy();
 fireEvent.click(within(screen.getByRole('tablist',{name:'Engenharia estelar'})).getByRole('tab',{name:'Módulos'}));
 expect(screen.getAllByText(/Fabricação ·/)).toHaveLength(1);
});

it('says why a system with several stars cannot be captured before the player tries',()=>{
 mock.stellar.multiple_star_systems=[{x:4,y:-2,stars:3}];mount();
 const reserve=screen.getByRole('button',{name:'Reservar estrela'});expect(reserve).toBeEnabled();
 fireEvent.change(screen.getByLabelText('Coordenada X'),{target:{value:'4'}});expect(reserve).toBeEnabled();
 fireEvent.change(screen.getByLabelText('Coordenada Y'),{target:{value:'-2'}});expect(reserve).toBeDisabled();
 expect(screen.getByRole('status')).toHaveTextContent('O sistema 4:-2 tem 3 estrelas e não pode ser capturado');
 fireEvent.click(reserve);expect(mock.api).not.toHaveBeenCalled();
});

it('offers the end of a project only while the server takes it, and else says why',()=>{
 const show=(change:object,modules:object[]=[])=>{cleanup();mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{},star_present:true,phase_records:[],...change}];mock.stellar.modules=modules as StellarSnapshot['modules'];mount();};
 const cancel=()=>screen.queryByRole('button',{name:'Cancelar projeto'}),module=(project_id:string|null)=>({id:'m',kind:'containment',status:'delivered',origin_planet_id:'home',current_planet_id:null,project_id,fleet_id:null,consumed_phase:null});
 show({},[module('another'),module(null)]);expect(cancel()).toBeEnabled();expect(screen.queryByText(/ser cancelado/)).toBeNull();
 const began='Não pode mais ser cancelado: uma fase já começou.',holds='Não pode ser cancelado: já tem carga ou módulos, entregues ou a caminho.';
 show({status:'building',active_phase:{phase:1,complete_at:null,completed:false}});expect(cancel()).toBeNull();expect(screen.getByText(began)).toBeTruthy();
 show({status:'building',completed_phases:1});expect(cancel()).toBeNull();expect(screen.getByText(began)).toBeTruthy();
 show({stocks:{components:5}});expect(cancel()).toBeNull();expect(screen.getByText(holds)).toBeTruthy();
 show({},[module('project')]);expect(cancel()).toBeNull();expect(screen.getByText(holds)).toBeTruthy();
 show({status:'commissioned',completed_phases:5});expect(cancel()).toBeDisabled();expect(screen.queryByText(/ser cancelado/)).toBeNull();
});
it('calls the stock of a project without cargo empty, not free of cost',()=>{
 const project={id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{} as Record<string,number>,star_present:true,phase_records:[]};
 mock.stellar.projects=[project];mount();expect(screen.getByText(/^Estoque físico/)).toHaveTextContent('Estoque físico no projeto: vazio.');cleanup();
 project.stocks={components:5};mount();expect(screen.getByText(/^Estoque físico/)).toHaveTextContent('Estoque físico no projeto: Componentes 5.');
});

describe('one order for a double click',()=>{
 const press=(name:string)=>fireEvent.click(screen.getByRole('button',{name})),project=()=>{mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{},star_present:true,phase_records:[]}];};
 const wait=(ms:number)=>act(async()=>void await vi.advanceTimersByTimeAsync(ms));
 let answers=0;
 /** The workspace with a clock of the test. `state` and `stellar` bring the next answer of each request. */
 function open(tab:string){
  vi.useFakeTimers();mock.answeredAt=++answers;
  const next=()=>{const state=planetSnapshot();state.fleets=[];state.empire_levels={stellar_extraction:1,megastructure_engineering:1,precision_manufacturing:1};return state;};
  let state=next();const setFeedback=vi.fn(),tree=()=><MemoryRouter initialEntries={[`/stellar?tab=${tab}`]}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'home',setFeedback}}/>}><Route path='/stellar' element={<StellarView/>}/></Route></Routes></MemoryRouter>,shown=render(tree());
  return {state:()=>{state=next();shown.rerender(tree());},stellar:()=>{mock.answeredAt=++answers;shown.rerender(tree());},custody:()=>{mock.custodyAt=++answers;shown.rerender(tree());}};
 }
 const operation=()=>fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));
 /** Each order: its screen, what comes before it, its button, and the path and the body that it sends. */
 const orders:[string,string,()=>void,()=>void|Promise<void>,string,string,object][]=[
  ['the star of a project','projects',()=>{},()=>{},'Reservar estrela','stellar/reserve',{}],
  ['a phase','projects',project,()=>{},'Iniciar próxima fase','stellar/phase',{project_id:'project'}],
  ['the end of a project','projects',project,()=>{},'Cancelar projeto','stellar/cancel',{project_id:'project'}],
  ['a module','modules',()=>{},()=>{},'Fabricar módulo','stellar/module',{kind:'containment'}],
  ['the custody','custody',()=>{const unit=mock.stellar.units[0];unit.state='sealed_wreck';unit.roles={operational_owner:false,historical_owner:true,custodian:false,controller:true};},()=>press('Revisar custódia'),'Confirmar reivindicar custódia','stellar/custody',{action:'claim'}],
  ['a unit','units',()=>{},async()=>{operation();fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'home'}});press('Calcular operação estelar');await wait(0);},'Confirmar operação estelar','stargrave',{action:'move',preview:false}],
  ['the end of a bombardment','units',()=>{const unit=mock.stellar.units[0];unit.cancellable={order_id:'order',target_planet_id:'target',until:4e9};unit.payload={...unit.payload!,active_order_id:'order'};},async()=>{operation();press('Cancelar bombardeio');await wait(700);},'Confirmar','stargrave',{action:'cancel'}],
 ];
 const sent=(path:string,body:object)=>mock.api.mock.calls.filter(([url,init])=>url==='/api/universe/'+path&&Object.entries(body).every(([key,value])=>JSON.parse(init.body)[key]===value)).map(([,init])=>JSON.parse(init.body).idempotency_key);
 const button=(name:string)=>screen.getByRole('button',{name});
 /** The button of the order; the one that leads to it where the order closed its own, as an accepted order of a unit does with its quote. */
 const first=(name:string)=>{
  if(name==='Confirmar')return screen.queryByRole('button',{name})??button('Cancelar bombardeio');
  return name==='Confirmar operação estelar'&&!screen.queryByText(/^Energia 20/)?button('Calcular operação estelar'):button(name);
 };
 beforeEach(()=>{mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:20});});
 afterEach(()=>{vi.useRealTimers();});
 it.each(orders)('%s, also when both answers come between the clicks; the next one goes after the rest',async(_,tab,prepare,before,name,path,body)=>{
  for(const gap of [50,200,500,650]){
   mock.api.mockClear();prepare();const view=open(tab);await before();fireEvent.click(button(name));await wait(20);view.state();view.stellar();await wait(gap-20);
   expect(first(name),`${gap} ms`).toBeDisabled();fireEvent.click(first(name));await wait(0);expect(sent(path,body),`${gap} ms`).toHaveLength(1);
   await wait(700-gap);expect(first(name)).toBeEnabled();if(!screen.queryByRole('button',{name})||name==='Confirmar operação estelar')await before();
   fireEvent.click(button(name));await wait(0);const keys=sent(path,body);expect(keys,`the next after ${gap} ms`).toHaveLength(2);if(name!=='Confirmar')expect(keys[1]).not.toBe(keys[0]);cleanup();vi.useRealTimers();
  }
 });
 it.each(orders)('%s rests until the state and the stellar answer both count it',async(_,tab,prepare,before,name)=>{
  for(const [one,other] of [['state','stellar'],['stellar','state']] as const){
   prepare();const view=open(tab);await before();fireEvent.click(button(name));await wait(3000);expect(first(name)).toBeDisabled();
   view[one]();expect(first(name),`after ${one}`).toBeDisabled();view[other]();expect(first(name)).toBeEnabled();cleanup();vi.useRealTimers();
  }
 });
 it.each(orders.slice(0,4))('%s does not wait for the custody, whose request may fail alone',async(_,tab,prepare,before,name)=>{
  prepare();mock.custodyAt=++answers;const view=open(tab);await before();fireEvent.click(button(name));await wait(3000);view.state();expect(first(name)).toBeDisabled();view.stellar();expect(first(name)).toBeEnabled();
 });
 it('an order of the custody waits for the answer about the custody too',async()=>{
  const [,tab,prepare,before,name]=orders[4];prepare();mock.custodyAt=++answers;const view=open(tab);await before();fireEvent.click(button(name));await wait(3000);view.state();view.stellar();expect(first(name)).toBeDisabled();view.custody();expect(first(name)).toBeEnabled();
 });
 it.each([orders[0],orders[5],orders[6]])('%s goes with a key also on a page without HTTPS, where crypto.randomUUID does not exist',async(_,tab,prepare,before,name,path,body)=>{
  const real=crypto;vi.stubGlobal('crypto',{getRandomValues:(bytes:Uint8Array<ArrayBuffer>)=>real.getRandomValues(bytes)});
  try{prepare();open(tab);await before();fireEvent.click(button(name));await wait(0);expect(sent(path,body)).toEqual([expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)]);}finally{vi.unstubAllGlobals();}
 });
 it.each(orders)('%s is free at once after a refusal, which is shown',async(_,tab,prepare,before,name)=>{
  prepare();open(tab);await before();mock.api.mockRejectedValueOnce(new ApiError('Recusada.',400));fireEvent.click(button(name));await wait(0);
  expect(first(name)).toBeEnabled();expect(screen.getByRole('alert')).toHaveTextContent('Recusada.');
 });
 it.each([50,200,500,650])('does not confirm the end of a bombardment with the second click, %i ms after the one that asks',async gap=>{
  orders[6][2]();open('units');operation();press('Cancelar bombardeio');await wait(gap);press('Confirmar');await wait(0);expect(mock.api).not.toHaveBeenCalled();
  await wait(700-gap);press('Confirmar');await wait(0);expect(mock.api).toHaveBeenCalledTimes(1);
 });
 it('gives no other order with the second click after a refusal, whose text moves the buttons',async()=>{
  project();open('projects');mock.api.mockRejectedValueOnce(new ApiError('Recusada.',400));press('Cancelar projeto');await wait(650);press('Iniciar próxima fase');await wait(0);
  expect(sent('stellar/phase',{})).toHaveLength(0);await wait(50);press('Iniciar próxima fase');await wait(0);expect(sent('stellar/phase',{})).toHaveLength(1);
 });
});
describe('a bombardment under preparation',()=>{
 const NOW=1800000000,UNTIL=NOW+7200;
 function preparing(left=UNTIL-NOW){const unit=mock.stellar.units[0];unit.cancellable={order_id:'order',target_planet_id:'target',until:NOW+left};unit.payload={...unit.payload!,energy_at:NOW,active_order_id:'order',active_action:'bombard'};}
 const open=(notice=vi.fn())=>{const view=mount('units',0,undefined,notice);fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));return view;};
 const cancel=()=>screen.getByRole('button',{name:'Cancelar bombardeio'}),confirm=()=>{vi.spyOn(performance,'now').mockReturnValue(clock+=1000);return screen.getByRole('button',{name:'Confirmar'});};
 let clock=1e6;
 const sent=()=>mock.api.mock.calls.map(([path,init])=>({path,...JSON.parse(init.body)}));
 beforeEach(()=>{vi.spyOn(Date,'now').mockReturnValue(NOW*1000);});
 afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
 it('names the planet and the limit, and tells of the energy before the order goes',async()=>{
  preparing();open();
  expect(screen.getByRole('heading',{name:'Bombardeio em preparação: Outro império · 1:0:0'})).toBeTruthy();
  expect(screen.getByText(/Pode ser cancelado até/)).toHaveTextContent(`${new Date(UNTIL*1000).toLocaleString('pt-BR')} · faltam 2h 0min`);
  expect(screen.queryByText(/energia não voltam/)).toBeNull();fireEvent.click(cancel());
  expect(screen.getByText(/Os 2\.000 de energia não voltam/)).toBeTruthy();expect(mock.api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Voltar'}));expect(mock.api).not.toHaveBeenCalled();fireEvent.click(cancel());
  fireEvent.click(confirm());await waitFor(()=>expect(mock.invalidate).toHaveBeenCalled());
  expect(sent()).toEqual([{path:'/api/universe/stargrave',planet_id:'home',action:'cancel',unit_id:'unit',order_id:'order',idempotency_key:expect.stringMatching(/^[0-9a-f-]{36}$/)}]);
 });
 it('shows a refusal, and a repeated click carries the same key',async()=>{
  preparing();mock.api.mockRejectedValueOnce(new Error('Este bombardeio não está mais em preparação: não há o que cancelar.'));const notice=vi.fn();open(notice);
  fireEvent.click(cancel());fireEvent.click(confirm());
  expect(await screen.findByRole('alert')).toHaveTextContent('Este bombardeio não está mais em preparação');
  expect(notice).toHaveBeenCalledWith({kind:'error',message:'Este bombardeio não está mais em preparação: não há o que cancelar.'});
  await waitFor(()=>expect(cancel()).toBeEnabled());fireEvent.click(cancel());fireEvent.click(confirm());
  await waitFor(()=>expect(mock.api).toHaveBeenCalledTimes(2));const [first,second]=sent();expect(second.idempotency_key).toBe(first.idempotency_key);
 });
 it('sends one request for two quick clicks on the confirmation',async()=>{
  let answer=(_:unknown)=>{};mock.api.mockReturnValue(new Promise(resolve=>{answer=resolve;}));preparing();open();fireEvent.click(cancel());
  const button=confirm();fireEvent.click(button);fireEvent.click(button);
  expect(mock.api).toHaveBeenCalledTimes(1);expect(button).toBeDisabled();
  await act(async()=>{answer({});});expect(mock.api).toHaveBeenCalledTimes(1);expect(cancel()).toBeDisabled();
 });
 // The answer came 10 s before the screen opened, and the limit is 3 s after that.
 it.each([['420 s fast',420],['right',0],['420 s slow',-420]])('takes the button away at the limit, by the clock of the server, with a clock of the browser that is %s',(_,skew)=>{
  vi.useFakeTimers();vi.setSystemTime((NOW+skew+10)*1000);mock.answeredAt=(NOW+skew)*1000;preparing(13);open();
  expect(screen.getByText(/Pode ser cancelado até/)).toHaveTextContent('faltam 3s');fireEvent.click(cancel());
  act(()=>{vi.advanceTimersByTime(2000);});expect(confirm()).toBeEnabled();expect(screen.getByText(/Pode ser cancelado até/)).toHaveTextContent('faltam 1s');
  act(()=>{vi.advanceTimersByTime(1000);});
  expect(screen.queryByRole('button',{name:'Cancelar bombardeio'})).toBeNull();expect(screen.queryByRole('button',{name:'Confirmar'})).toBeNull();
  expect(screen.getByText(/A preparação terminou/)).toBeTruthy();
 });
 it('has no button without a bombardment, and the quote says that it can be cancelled',async()=>{
  mock.stellar.units[0].cancellable=null;mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:2000});open();
  expect(screen.queryByRole('button',{name:'Cancelar bombardeio'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'bombard'}});fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'target'}});
  fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));
  expect(await screen.findByText(/Você pode cancelar a preparação até a conclusão, e a paz a encerra/)).toBeTruthy();expect(screen.queryByText(/interrompível/)).toBeNull();
 });
});
it.each([[undefined,'3d'],[600,'8min'],[7,'10h 18min']])('says how long a phase takes at the speed %s of the universe',(speed,text)=>{
 mock.stellar.phase_seconds=259200;mock.stellar.phases=[{phase:1,module_kind:'containment',research:[]}];
 mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{},star_present:true,phase_records:[]}];
 mount('projects',0,speed);expect(screen.getByText(/Manifesto:/)).toHaveTextContent(`0 módulos entregues · ${text} por fase.`);
});
it.each([[undefined,'6d 22h 40min'],[1,'6d 22h 40min'],[60,'2h 47min'],[600,'17min']])('says how long a module takes at the speed %s, and no raw work',(speed,text)=>{
 mock.stellar.module_work=6000000;mock.industry={industrial_capacity:20,energy_coverage:.5,workforce_coverage:.9920634920634921};
 mount('modules',0,speed);expect(screen.getByText(/^Custo local:/)).toHaveTextContent(`Fabricação: ${text} com a indústria deste planeta.`);expect(screen.queryByText(/trabalho/)).toBeNull();
});
it('says that a planet without working industry makes no module',()=>{
 mock.industry={industrial_capacity:20,energy_coverage:0,workforce_coverage:1};mount('modules');expect(screen.getByText(/^Custo local:/)).toHaveTextContent('ele não pode fabricar.');cleanup();
 // `manufacture` asks for one whole unit of industry.
 mock.industry={industrial_capacity:2,energy_coverage:.25,workforce_coverage:1};mount('modules');expect(screen.getByText(/^Custo local:/)).toHaveTextContent('ele não pode fabricar.');cleanup();
 mock.industry={industrial_capacity:2,energy_coverage:.5,workforce_coverage:1};mount('modules');expect(screen.getByText(/^Custo local:/)).toHaveTextContent('Fabricação:');
});
it('says what each phase does while one runs',()=>{
 mock.stellar.phases=[1,2,3,4].map(phase=>({phase,module_kind:(['containment','shielding','control','propulsion'] as const)[phase-1],research:[]}));
 const part=(kind:'containment'|'shielding'|'control',status:string)=>({id:kind,kind,status,origin_planet_id:'home',current_planet_id:null,project_id:'project',fleet_id:null,consumed_phase:null});
 mock.stellar.modules=[part('containment','consumed'),part('shielding','committed'),part('control','delivered'),{...part('control','delivered'),id:'elsewhere',project_id:'other'},{...part('control','transit'),id:'travelling'}];
 mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'building',completed_phases:1,active_phase:{phase:2,complete_at:null,completed:false},x:2,y:1,stocks:{},star_present:true,phase_records:[]}];
 mount();const text=(phase:number)=>screen.getByRole('heading',{name:new RegExp(`^Fase ${phase} `)}).closest('section')!.textContent;
 expect(text(1)).toMatch(/Concluída.*Módulo integrado/);expect(text(2)).toMatch(/Em andamento.*Módulo entregue, em integração/);expect(text(2)).not.toMatch(/Próxima etapa|Manifesto/);
 expect(text(3)).toMatch(/Etapa posterior.*Manifesto: 1 módulo entregue ·/);expect(text(4)).toMatch(/Manifesto: 0 módulos entregues/);
});
it('writes days, hours and minutes, and no hour of 60 minutes',()=>{
 expect([30,90,3599,3600,5400,86399,86400,93780,259200].map(duration)).toEqual(['30s','2min','1h 0min','1h 0min','1h 30min','1d','1d','1d 2h 3min','3d']);
});

describe('no raw word of the server on the screen of the units',()=>{
 const listed=(file:string,pattern:RegExp)=>[...readFileSync(file,'utf8').match(pattern)![1].matchAll(/'(\w+)'/g)].map(match=>match[1]);
 const operations=listed('starz/persistent/stargrave.py',/require\(action in \(([^)]*)\), 'Operação estelar desconhecida/);
 const states=listed('starz/db/models.py',/CheckConstraint\("state IN \(([^)]*)\)", name='stellar_unit_state'/);
 const names:Record<string,string>={move:'Movimento',attack:'Ataque orbital',bombard:'Bombardeio'};
 it('reads every operation from the server',()=>expect([...operations].sort()).toEqual(Object.keys(names).sort()));
 it.each(operations)('names the operation %s',operation=>{
  mock.stellar.units[0].payload={...mock.stellar.units[0].payload!,active_order_id:'order',active_action:operation};mount('units');
  const line=screen.getByText(/^Operação em andamento/);expect(line.textContent).toBe(`Operação em andamento · ${names[operation]}.`);
 });
 it('names the state of every unit that can be a target, and shows no name of a profile',()=>{
  expect(states).toContain('operational');mock.stellar.contacts=states.map(state=>({id:`contact-${state}`,planet_id:'target',system_id:'system',owner_id:'other',state}));
  const view=mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'attack'}});fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'target'}});
  const options=within(screen.getByLabelText('Unidade alvo')).getAllByRole('option').slice(1).map(option=>option.textContent);
  expect(Object.keys(stellarStateLabels)).toEqual(expect.arrayContaining(states));expect(options).toEqual(states.map(state=>`contact- · ${stellarStateLabels[state]}`));
  expect(view.container.querySelector('.stellar-profile')?.outerHTML).not.toContain(mock.stellar.profile);
 });
});
