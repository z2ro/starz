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
const mock=vi.hoisted(()=>({api:vi.fn(),answeredAt:undefined as number|undefined,custodyError:undefined as Error|undefined,/** The custody answers at its own time, when a test sets it. */custodyAt:undefined as number|undefined,industry:{},stellar:{} as StellarSnapshot,custody:{units:[] as StellarUnit[],operations:[]},invalidate:vi.fn().mockResolvedValue(undefined)}));
vi.mock('../frontend/src/universe/stellar',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({data:mock.stellar,dataUpdatedAt:mock.answeredAt}),useCustody:()=>({data:mock.custody,error:mock.custodyError,dataUpdatedAt:mock.custodyAt??mock.answeredAt})}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:{empire_id:'self',players:[{id:'self',name:'Meu império',self:true,planets:[{id:'home',x:0,y:0,index:0},{id:'colony',x:2,y:0,index:0}]},{id:'other',name:'Outro império',self:false,planets:[{id:'target',x:1,y:0,index:0}]}],intelligence:[]}})}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:mock.invalidate})}));
vi.mock('../frontend/src/api/client',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/api/client')>(),apiRequest:mock.api}));
vi.mock('../frontend/src/components/ships/ShipPreviewScene',()=>({default:()=> <p>Modelo aprovado</p>}));
beforeEach(()=>{mock.answeredAt=mock.custodyAt=mock.custodyError=undefined;mock.industry={};mock.api.mockReset().mockResolvedValue({});const unit:StellarUnit={id:'unit',source_id:'source',system_id:'system',planet_id:'home',state:'operational',roles:{operational_owner:true,historical_owner:true,custodian:false,controller:true},payload:{hp:100,shield:50,energy:1000,subsystems:{containment:100,shielding:100,control:100,propulsion:100,weapons:100}}};mock.stellar={projects:[],modules:[],units:[unit],contacts:[],profile:'experimental-stellar-v1',experimental:true,module_cargo:50,module_cost:{components:100},module_work:600,phase_seconds:600,phases:[]};mock.custody={units:[unit],operations:[]};});
afterEach(()=>{cleanup();sessionStorage.clear();vi.clearAllMocks();});
function mount(tab='projects',shipCount=0,speed?:number,setFeedback=vi.fn()){const state=planetSnapshot();state.speed=speed;state.planets=[...state.planets!,{...state.planets![0],id:'home',name:'Planeta natal'}];Object.assign(state.capacities,mock.industry);if(shipCount)state.ships=Array.from({length:shipCount},(_,i)=>({id:`ship-${i}`,hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:1,mass:1,ready_at:0}));state.fleets=[];state.empire_levels={stellar_extraction:1,megastructure_engineering:1,precision_manufacturing:1};return render(<MemoryRouter initialEntries={[`/stellar?tab=${tab}`]}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'home',setFeedback}}/>}><Route path='/stellar' element={<StellarView/>}/></Route></Routes></MemoryRouter>);}
it('keeps the UUID idempotency key on retry and surfaces the exact server blocker',async()=>{mock.api.mockRejectedValueOnce(new ApiError('Estrela já reservada.',400));mount();fireEvent.click(screen.getByRole('button',{name:'Reservar estrela'}));expect(await screen.findByRole('alert')).toHaveTextContent('Estrela já reservada.');fireEvent.click(screen.getByRole('button',{name:'Reservar estrela'}));await waitFor(()=>expect(mock.api).toHaveBeenCalledTimes(2));const first=JSON.parse(mock.api.mock.calls[0][1].body),second=JSON.parse(mock.api.mock.calls[1][1].body);expect(first.planet_id).toBe('home');expect(first.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);expect(second.idempotency_key).toBe(first.idempotency_key);expect(mock.api.mock.calls[0][0]).toBe('/api/universe/stellar/reserve');});
it('manufactures a real selected module at the selected planet',async()=>{mount('modules');fireEvent.change(screen.getByLabelText('Tipo de módulo'),{target:{value:'propulsion'}});fireEvent.click(screen.getByRole('button',{name:'Fabricar módulo'}));await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(JSON.parse(mock.api.mock.calls[0][1].body)).toMatchObject({planet_id:'home',kind:'propulsion'});});
it('requires a fresh server preview when unit order input changes',async()=>{mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:20});mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'colony'}});expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));await waitFor(()=>expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeEnabled());expect(JSON.parse(mock.api.mock.calls[0][1].body)).toMatchObject({unit_id:'unit',target_planet_id:'colony',action:'move',preview:true});fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'attack'}});expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeDisabled();});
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

const FULL={hp:160000,shield:40000,subsystem:12000},OFFER={full:FULL,cost:{refined_alloy:29167,components:18334},seconds:17280,reason:null};
/** A Stargrave above the own planet with its weapons at zero, and what its repair would cost. */
function offer(change:object={},unit:Partial<StellarUnit>={}){Object.assign(mock.stellar.units[0],{state:'damaged',planet_id:'home',cancellable:null,...unit});mock.stellar.units[0].payload={hp:160000,shield:40000,energy:5000,subsystems:{containment:12000,shielding:12000,control:12000,propulsion:12000,weapons:0}};mock.stellar.units[0].repair={...OFFER,...change};}
/** The same one under repair, by default until far in the future. */
function repairing(from=3.9e9,until=4e9,now?:number){offer();const unit=mock.stellar.units[0];unit.payload={...unit.payload!,energy_at:now,active_order_id:'repair-order',active_action:'repair'};unit.repair={full:FULL,cost:OFFER.cost,order_id:'repair-order',planet_id:'home',started_at:from,until};}
describe('one order for a double click',()=>{
 const press=(name:string)=>fireEvent.click(screen.getByRole('button',{name})),project=()=>{mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'reserved',completed_phases:0,x:2,y:1,stocks:{},star_present:true,phase_records:[]}];};
 const wait=(ms:number)=>act(async()=>void await vi.advanceTimersByTimeAsync(ms));
 let answers=0;
 /** The workspace with a clock of the test. `state` and `stellar` bring the next answer of each request. */
 function open(tab:string){
  vi.useFakeTimers();mock.answeredAt=++answers;
  const next=()=>{const state=planetSnapshot();state.planets=[{...state.planets![0],id:'home'}];state.fleets=[];state.empire_levels={stellar_extraction:1,megastructure_engineering:1,precision_manufacturing:1};return state;};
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
  ['a unit','units',()=>{},async()=>{operation();fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'colony'}});press('Calcular operação estelar');await wait(0);},'Confirmar operação estelar','stargrave',{action:'move',preview:false}],
  ['a repair','units',()=>{offer();},()=>operation(),'Consertar','stargrave',{action:'repair'}],
  ['the end of a repair','units',()=>{repairing();},async()=>{operation();press('Cancelar conserto');await wait(700);},'Confirmar','stargrave',{action:'cancel'}],
  ['the end of a bombardment','units',()=>{const unit=mock.stellar.units[0];unit.cancellable={order_id:'order',target_planet_id:'target',until:4e9};unit.payload={...unit.payload!,active_order_id:'order'};},async()=>{operation();press('Cancelar bombardeio');await wait(700);},'Confirmar','stargrave',{action:'cancel'}],
 ];
 const sent=(path:string,body:object)=>mock.api.mock.calls.filter(([url,init])=>url==='/api/universe/'+path&&Object.entries(body).every(([key,value])=>JSON.parse(init.body)[key]===value)).map(([,init])=>JSON.parse(init.body).idempotency_key);
 const button=(name:string)=>screen.getByRole('button',{name});
 /** The button of the order; the one that leads to it where the order closed its own, as an accepted order of a unit does with its quote. */
 const first=(name:string)=>{
  if(name==='Confirmar')return screen.queryByRole('button',{name})??button(screen.queryByRole('button',{name:'Cancelar conserto'})?'Cancelar conserto':'Cancelar bombardeio');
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
 it('an order of the custody waits for that answer also when the player left the tab and came back',async()=>{
  const [,tab,prepare,before,name]=orders[4],go=(to:string)=>fireEvent.click(within(screen.getByRole('tablist',{name:'Engenharia estelar'})).getByRole('tab',{name:to}));
  prepare();mock.custodyAt=++answers;const view=open(tab);await before();fireEvent.click(button(name));go('Módulos');expect(button('Fabricar módulo')).toBeDisabled();await wait(3000);view.state();view.stellar();
  expect(button('Fabricar módulo')).toBeEnabled();go('Custódia');await before();expect(button(name)).toBeDisabled();view.custody();expect(button(name)).toBeEnabled();
 });
 it.each([orders[0],...orders.slice(5)])('%s goes with a key also on a page without HTTPS, where crypto.randomUUID does not exist',async(_,tab,prepare,before,name,path,body)=>{
  const real=crypto;vi.stubGlobal('crypto',{getRandomValues:(bytes:Uint8Array<ArrayBuffer>)=>real.getRandomValues(bytes)});
  try{prepare();open(tab);await before();fireEvent.click(button(name));await wait(0);expect(sent(path,body)).toEqual([expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)]);}finally{vi.unstubAllGlobals();}
 });
 it.each(orders)('%s is free at once after a refusal, which is shown',async(_,tab,prepare,before,name)=>{
  prepare();open(tab);await before();mock.api.mockRejectedValueOnce(new ApiError('Recusada.',400));fireEvent.click(button(name));await wait(0);
  expect(first(name)).toBeEnabled();expect(screen.getByRole('alert')).toHaveTextContent('Recusada.');
 });
 it('gives a repair a new key when the one whose answer was lost began, and was cancelled',async()=>{
  offer();const view=open('units');operation();mock.api.mockRejectedValueOnce(new Error('Sem rede.'));press('Consertar');await wait(700);
  repairing();view.state();view.stellar();press('Cancelar conserto');await wait(700);press('Confirmar');await wait(700);
  offer();view.state();view.stellar();press('Consertar');await wait(0);
  const keys=sent('stargrave',{action:'repair'});expect(keys).toHaveLength(2);expect(keys[1]).not.toBe(keys[0]);
 });
 it('gives a repair a new key also when the one whose answer was lost ended before the next answer about the unit',async()=>{
  offer();const view=open('units');operation();mock.api.mockRejectedValueOnce(new Error('Sem rede.'));press('Consertar');await wait(700);view.state();view.stellar();press('Consertar');await wait(0);
  const keys=sent('stargrave',{action:'repair'});expect(keys).toHaveLength(2);expect(keys[1]).not.toBe(keys[0]);
 });
 it('gives a bombardment a new key when the one whose answer was lost began, and was cancelled',async()=>{
  const unit=mock.stellar.units[0],free=()=>{unit.cancellable=null;unit.payload={...unit.payload!,active_order_id:undefined,active_action:undefined};},choose=()=>{fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'bombard'}});fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'target'}});};
  const calculate=async()=>{press('Calcular operação estelar');await wait(0);};
  free();const view=open('units');operation();choose();await calculate();mock.api.mockRejectedValueOnce(new Error('Sem rede.'));press('Confirmar operação estelar');await wait(700);
  // Until the next answer a repeat is the same order.
  press('Confirmar operação estelar');await wait(0);let keys=sent('stargrave',{action:'bombard',preview:false});expect(keys).toHaveLength(2);expect(keys[1]).toBe(keys[0]);
  mock.api.mockClear();await wait(700);view.state();view.stellar();await calculate();mock.api.mockRejectedValueOnce(new Error('Sem rede.'));press('Confirmar operação estelar');await wait(700);
  unit.cancellable={order_id:'order',target_planet_id:'target',until:4e9};unit.payload={...unit.payload!,active_order_id:'order',active_action:'bombard'};view.state();view.stellar();
  press('Cancelar bombardeio');await wait(700);press('Confirmar');await wait(700);free();view.state();view.stellar();
  choose();await calculate();press('Confirmar operação estelar');await wait(0);
  keys=sent('stargrave',{action:'bombard',preview:false});expect(keys).toHaveLength(2);expect(keys[1]).not.toBe(keys[0]);
 });
 it.each([50,200,500,650])('does not confirm the end of a bombardment with the second click, %i ms after the one that asks',async gap=>{
  orders[8][2]();open('units');operation();press('Cancelar bombardeio');await wait(gap);press('Confirmar');await wait(0);expect(mock.api).not.toHaveBeenCalled();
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
  expect(screen.getByRole('heading',{name:'Bombardeio em preparação: Outro império · 1:0 · P1'})).toBeTruthy();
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
 it('offers the cancellation of a bombardment that an error set aside',async()=>{
  // The server answered after the end, and the order is still there.
  preparing(-60);open();expect(screen.getByText(/^A preparação terminou, mas um erro impediu o bombardeio/)).toBeTruthy();
  fireEvent.click(cancel());fireEvent.click(confirm());await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(sent()).toEqual([expect.objectContaining({action:'cancel',order_id:'order'})]);
 });
 it('has no button without a bombardment, and the quote says that it can be cancelled',async()=>{
  mock.stellar.units[0].cancellable=null;mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:2000});open();
  expect(screen.queryByRole('button',{name:'Cancelar bombardeio'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'bombard'}});fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'target'}});
  fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));
  expect(await screen.findByText(/Você pode cancelar a preparação até a conclusão, e a paz a encerra/)).toBeTruthy();expect(screen.queryByText(/interrompível/)).toBeNull();
 });
});
describe('the repair of a Stargrave',()=>{
 const NOW=1800000000,open=(notice=vi.fn())=>{const view=mount('units',0,undefined,notice);fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));return view;},sent=()=>mock.api.mock.calls.map(([path,init])=>({path,...JSON.parse(init.body)}));
 let clock=1e6;const later=()=>{vi.spyOn(performance,'now').mockReturnValue(clock+=1000);};
 afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
 it('opens on the repair, with the price, who pays, the time and what comes back, and orders it',async()=>{
  offer();open();
  expect(screen.getByText(/^Preço:/)).toHaveTextContent(`Preço: Liga refinada 29.167 · Componentes 18.334, do estoque de Planeta natal. Tempo: 4h 48min.`);
  expect(screen.getByText(/^Restaura no fim:/)).toHaveTextContent('Restaura no fim: Armamentos 0 → 12.000.');
  expect(screen.getByText(/não ataca nem bombardeia/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Consertar'}));await waitFor(()=>expect(mock.invalidate).toHaveBeenCalled());
  expect(sent()).toEqual([{path:'/api/universe/stargrave',planet_id:'home',action:'repair',unit_id:'unit',idempotency_key:expect.stringMatching(/^[0-9a-f-]{36}$/)}]);
 });
 it('keeps the key of a repair whose answer was lost',async()=>{
  offer();mock.api.mockRejectedValueOnce(new Error('Sem rede.'));open();const button=screen.getByRole('button',{name:'Consertar'});
  fireEvent.click(button);expect(await screen.findByRole('alert')).toHaveTextContent('Sem rede.');await waitFor(()=>expect(button).toBeEnabled(),{timeout:3000});
  fireEvent.click(button);await waitFor(()=>expect(mock.api).toHaveBeenCalledTimes(2));const [first,second]=sent();expect(second.idempotency_key).toBe(first.idempotency_key);
 });
 it('says why there is no repair, and gives no button for it',()=>{
  offer({reason:'Estoque insuficiente no planeta em órbita: faltam Liga refinada 9.167.'});open();
  expect(screen.getByText(/^Estoque insuficiente no planeta em órbita/)).toBeTruthy();expect(screen.getByText(/^Preço:/)).toBeTruthy();expect(screen.getByRole('button',{name:'Consertar'})).toBeDisabled();
 });
 it('opens an incapacitated unit on the repair also when it is not possible, and a whole one on the journey',()=>{
  offer({reason:'O conserto exige que a Stargrave esteja na órbita de um planeta seu.'},{state:'incapacitated',planet_id:'target'});open();expect(screen.getByLabelText('Operação')).toHaveValue('repair');cleanup();
  offer({reason:'O conserto exige que a Stargrave esteja na órbita de um planeta seu.'},{planet_id:'target'});open();expect(screen.getByLabelText('Operação')).toHaveValue('move');
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'repair'}});expect(screen.getByText(/^Preço:/)).not.toHaveTextContent('estoque');cleanup();
  offer({cost:{refined_alloy:0,components:0},reason:'A Stargrave está inteira: não há o que consertar.'},{state:'operational'});mock.stellar.units[0].payload!.subsystems.weapons=12000;open();expect(screen.getByLabelText('Operação')).toHaveValue('move');
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'repair'}});expect(screen.getByText(/está inteira/)).toBeTruthy();expect(screen.queryByText(/^Preço:/)).toBeNull();
 });
 it('shows the end of a running repair and what its cancellation gives back',async()=>{
  vi.spyOn(Date,'now').mockReturnValue(NOW*1000);repairing(NOW-300,NOW+100,NOW);open();
  expect(screen.getByText(/^Conserto em .+ termina/)).toHaveTextContent(`Conserto em Planeta natal termina em ${new Date((NOW+100)*1000).toLocaleString('pt-BR')} · faltam 2min.`);
  expect(screen.getByText(/^Volta no fim:/)).toHaveTextContent('Armamentos 0 → 12.000');expect(screen.queryByRole('button',{name:'Consertar'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Cancelar conserto'}));
  expect(screen.getByRole('group',{name:'Confirmar cancelamento do conserto'})).toHaveTextContent('Cancelar agora? Nada é restaurado. Volta: Liga refinada 7.292 · Componentes 4.584.');
  later();fireEvent.click(screen.getByRole('button',{name:'Confirmar'}));await waitFor(()=>expect(mock.invalidate).toHaveBeenCalled());
  expect(sent()).toEqual([expect.objectContaining({action:'cancel',unit_id:'unit',order_id:'repair-order'})]);
 });
 it('takes the cancellation away at the end, by the clock of the server',()=>{
  vi.useFakeTimers();vi.setSystemTime((NOW+500)*1000);mock.answeredAt=(NOW+500)*1000;repairing(NOW-300,NOW+2,NOW);open();expect(screen.getByRole('button',{name:'Cancelar conserto'})).toBeTruthy();
  act(()=>{vi.advanceTimersByTime(2000);});expect(screen.queryByRole('button',{name:'Cancelar conserto'})).toBeNull();expect(screen.getByText('O conserto terminou. Aguarde o resultado.')).toBeTruthy();
 });
 it('offers the cancellation of a repair that an error set aside, and says that nothing comes back',async()=>{
  vi.spyOn(Date,'now').mockReturnValue((NOW+60)*1000);repairing(NOW-300,NOW,NOW+60);const notice=vi.fn();open(notice);
  expect(screen.getByText(/^O tempo do conserto terminou, mas um erro impediu a conclusão/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Cancelar conserto'}));expect(screen.getByRole('group',{name:'Confirmar cancelamento do conserto'})).toHaveTextContent('Volta: nada.');
  later();fireEvent.click(screen.getByRole('button',{name:'Confirmar'}));await waitFor(()=>expect(notice).toHaveBeenCalledWith({kind:'success',message:'Conserto cancelado. Nada voltou ao estoque.'}));
  expect(sent()).toEqual([expect.objectContaining({action:'cancel',order_id:'repair-order'})]);
 });
 it('lets a unit under repair leave, tells what that ends, and offers no attack',async()=>{
  repairing();mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:20});open();
  expect(within(screen.getByLabelText('Operação')).getAllByRole('option').filter(o=>(o as HTMLOptionElement).disabled).map(o=>o.textContent)).toEqual(['Ataque orbital','Preparar bombardeio']);
  fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'move'}});fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'colony'}});
  fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));
  expect(await screen.findByText(/^Energia 20/)).toHaveTextContent('A partida encerra o conserto');expect(screen.getByRole('button',{name:'Confirmar operação estelar'})).toBeEnabled();
 });
});
it('puts the result of a calculation before the fields, and both orders under the pages',async()=>{
 mock.api.mockResolvedValue({departure_at:100,arrival_at:200,energy_cost:20});const view=mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));
 fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'colony'}});fireEvent.click(screen.getByRole('button',{name:'Calcular operação estelar'}));
 const result=await screen.findByText(/^Energia 20/);expect(view.container.querySelector('.content-pages[aria-label="Operação da unidade"] .page-item')).toContainElement(result);
 for(const name of ['Calcular operação estelar','Confirmar operação estelar'])expect(screen.getByRole('button',{name}).closest('.content-pages')).toBeNull();
});
describe('where things are',()=>{
 const code=/\b[0-9a-f]{8}\b/;
 it('names the place of each module and no code of a planet',()=>{
  mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'building',completed_phases:1,x:2,y:1,stocks:{},star_present:false,phase_records:[]}];
  const part=(id:string,current_planet_id:string|null,project_id:string|null,fleet_id:string|null)=>({id,kind:'control' as const,status:'ready',origin_planet_id:'home',current_planet_id,project_id,fleet_id,consumed_phase:null});
  mock.stellar.modules=[part('one','home',null,null),part('two','target',null,null),part('three',null,'project',null),part('four',null,'project','fleet')];
  mount('modules');const text=(id:string)=>screen.getByText(new RegExp(`· ${id} ·`)).textContent!;
  expect(text('two')).toContain('Outro império · 1:0 · P1');expect(text('three')).toContain('No projeto 2:1');expect(text('four')).toContain('Em transporte');expect(screen.queryByText(/^Planeta/)).toBeNull();
 });
 it('uses the name of an own planet, and says where a unit without an orbit is',()=>{
  const own=planetSnapshot().planets![0],unit=mock.stellar.units[0];unit.planet_id=own.id;mount('units');expect(screen.getAllByText(new RegExp(`órbita de ${own.name}`)).length).toBe(2);cleanup();
  unit.planet_id=null;unit.project_id='project';mock.stellar.projects=[{id:'project',project_id:'project',source_id:'source',status:'commissioned',completed_phases:5,x:2,y:1,stocks:{},star_present:false,phase_records:[]}];
  mount('units');expect(screen.getAllByText(/sistema 2:1, longe dos planetas/).length).toBe(2);cleanup();
  unit.state='transit';mount('units');expect(screen.getAllByText(/em viagem/).length).toBe(2);
 });
});
it('says that the place of a core is not known, and no more, when the server does not tell it',()=>{
 const core:StellarUnit={id:'unit',source_id:'source',system_id:'system',planet_id:null,state:'sealed_wreck',location_status:'UNKNOWN',roles:{operational_owner:false,historical_owner:true,custodian:false,controller:false}};
 mock.stellar.units=mock.custody.units=[core];mount('units');expect(screen.getAllByText(/local não conhecido/)).toHaveLength(2);expect(screen.queryByText(/longe dos planetas|órbita/i)).toBeNull();cleanup();
 mount('custody');expect(screen.getByText(/^Local não conhecido · custódia/)).toBeTruthy();expect(screen.queryByText(/longe dos planetas|órbita/i)).toBeNull();cleanup();
 core.location_status='KNOWN';mount('units');expect(screen.getAllByText(/longe dos planetas/)).toHaveLength(2);cleanup();mount('custody');expect(screen.getByText(/^Sem órbita · custódia/)).toBeTruthy();
});
it('says until when a core is unstable, and lets nobody claim it before',()=>{
 const unit=mock.stellar.units[0],now=planetSnapshot().observed_at??Math.floor(Date.now()/1000);Object.assign(unit,{state:'sealed_wreck',planet_id:'target',roles:{operational_owner:false,historical_owner:false,custodian:false,controller:true},stable_at:now+3600});
 mount('custody');const text=`Núcleo em estabilização até ${new Date((now+3600)*1000).toLocaleString('pt-BR')}.`;
 expect(screen.getByRole('status')).toHaveTextContent(text);expect(screen.getByText(/^Órbita de Outro império · 1:0 · P1/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Revisar custódia'}));expect(screen.getByRole('status')).toHaveTextContent(text);expect(screen.getByRole('button',{name:'Confirmar reivindicar custódia'})).toBeDisabled();cleanup();
 unit.stable_at=now-1;mount('custody');expect(screen.queryByText(/em estabilização/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Revisar custódia'}));expect(screen.getByRole('button',{name:'Confirmar reivindicar custódia'})).toBeEnabled();
});
it('names the state of an observed unit, and says what confirms one that was not',()=>{
 const report=intelligence();render(<IntelligenceReport report={report} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));expect(screen.getByText(/Unidade enemy/)).toHaveTextContent('· Danificado ·');expect(screen.queryByText(/damaged/)).toBeNull();cleanup();
 render(<IntelligenceReport report={{...report,quality:2,stellar_units:{status:'UNKNOWN',value:null}}} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 expect(screen.getByText(/qualidade 3\/3 confirma/)).toHaveTextContent('Só uma observação de qualidade 3/3 confirma: repita com Espionagem, que vê mais que Reconhecimento, leve uma nave científica e pesquise sensores e inteligência.');
});
it('shows a word for a state of a unit that it does not know, and never the one of the program',()=>{
 const report=intelligence(),unit=Object.values(report.stellar_units!.value!)[0];unit.state='unheard_of';render(<IntelligenceReport report={report} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 expect(screen.getByText(/Unidade enemy/)).toHaveTextContent('· Estado não informado ·');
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
 operations.push(readFileSync('starz/persistent/stargrave.py','utf8').match(/'active_order_id': str\(order_id\), 'active_action': '(\w+)'/)![1]);
 const names:Record<string,string>={move:'Movimento',attack:'Ataque orbital',bombard:'Bombardeio',repair:'Conserto'};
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
  expect(view.container.innerHTML).not.toContain(mock.stellar.profile);
 });
});
it('shows an error of the custody only where its answer is read',()=>{
 mock.custodyError=new Error('Custódia sem resposta.');const shown=(tab:string)=>{mount(tab);const text=screen.queryByRole('alert')?.textContent;cleanup();return text;};
 expect(['projects','modules','units','custody'].map(shown)).toEqual([undefined,undefined,'Custódia sem resposta.','Custódia sem resposta.']);
 // Without an answer the units are those of the projects.
 (mock as {custody?:unknown}).custody=undefined;expect(['units','custody'].map(shown)).toEqual([undefined,'Custódia sem resposta.']);
});
it('leaves the refusal of an order on the tab where it was given',async()=>{
 mock.api.mockRejectedValueOnce(new ApiError('Estrela já reservada.',400));mount();fireEvent.click(screen.getByRole('button',{name:'Reservar estrela'}));expect(await screen.findByRole('alert')).toBeTruthy();
 fireEvent.click(within(screen.getByRole('tablist',{name:'Engenharia estelar'})).getByRole('tab',{name:'Módulos'}));expect(screen.queryByRole('alert')).toBeNull();
});
it('does not move a Stargrave to the planet where it is, and says so',()=>{
 mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));const target=(id:string)=>fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:id}}),calculate=()=>screen.getByRole('button',{name:'Calcular operação estelar'}),reason=()=>screen.queryByText('A Stargrave já está neste planeta. Escolha outro destino.');
 target('home');expect(reason()).toBeTruthy();expect(calculate()).toBeDisabled();target('colony');expect(reason()).toBeNull();expect(calculate()).toBeEnabled();
 // A bombardment is an order for the orbit where the unit is.
 mock.stellar.units[0].planet_id='target';cleanup();mount('units');fireEvent.click(screen.getByRole('tab',{name:'Operação',exact:true}));fireEvent.change(screen.getByLabelText('Operação'),{target:{value:'bombard'}});target('target');expect(reason()).toBeNull();expect(calculate()).toBeEnabled();
});
it('names the pages of the form that reserves a star, and leaves each field a part of its own',()=>{
 mount();const pages=document.querySelector('.content-pages[aria-label="Reserva de estrela"]')!;expect(pages).toBeTruthy();expect(document.querySelector('[aria-label="Fases do projeto"]')).toBeNull();
 expect(pages.querySelectorAll('.page-item').length).toBeGreaterThan(3);expect(screen.queryByText(/Perfil experimental/)).toBeNull();
});
