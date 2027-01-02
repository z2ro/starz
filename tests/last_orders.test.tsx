import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {useState} from 'react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {GalaxyView} from '../frontend/src/views/GalaxyView';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';

const NOW=1_800_000_000,LIMIT='Astrofísica insuficiente: limite de colônias.';
const mock=vi.hoisted(()=>({api:vi.fn(),again:vi.fn(async()=>undefined),modules:[] as object[],contacts:[] as object[],intelligence:[] as object[],sky:[] as object[],/** The first answer about the universe is still on its way. */waiting:false}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('../frontend/src/galaxy/OrbitalSystemScene',()=>({OrbitalSystemScene:()=>null}));
vi.mock('../frontend/src/galaxy/SpatialGalaxyMap',()=>({SpatialGalaxyMap:()=>null}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:mock.again}),useQueries:({queries}:{queries:unknown[]})=>queries.map(()=>({})),useQuery:({queryKey:[key],enabled}:{queryKey:unknown[];enabled?:boolean})=>{
 if(enabled===false||mock.waiting&&key==='universe')return {};
 return {data:key==='galaxy'?{systems:mock.sky,home:[0,0],center:[0,0],radius:2}:key==='stellar'?{projects:[],modules:mock.modules,units:[],contacts:mock.contacts,module_cargo:50}:key==='stellar-custody'?{operations:[]}:{fleet_limit:2,missions:[],intelligence:mock.intelligence,players:[{id:'eu',name:'Eu',self:true,planets:[]},{id:'rival',name:'Rival',self:false,planets:[{id:'deles',x:9,y:9,index:0}]}]}};
}}));
const catalog={...apiCatalog,technologies:rules.catalog.technologies.map(t=>({...t,unlocks:[]}))} as unknown as Catalog;
const world=(id:string,name:string,x:number,planet_index:number)=>({id,name,x,y:0,planet_index,population_total:10,home:id==='casa'});
/** The home planet, a colony beside it in the same system, and one colony at 6:0. */
function empire(worlds=[world('casa','Casa',0,0),world('irma','W567-0 2',0,1),world('colonia','Colônia',6,1)]):State{
 const s=planetSnapshot();Object.assign(s,{observed_at:NOW,empire_levels:{containment_warfare:1},stocks:{ion_fuel:5000,raw_ore:5000},active_planet:{id:'casa',planet_index:0,home:true},planets:worlds});s.system={...s.system,x:0,y:0};s.population={...s.population,available:50};
 s.ships=[{id:'a',hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:10,ready_at:0,origin_planet_id:'casa'} as State['ships'][number]];s.fleets=[];return s;
}
type Notice={kind:'success'|'error';message:string};
/** As the shell does it: the last notice stands until another one, or nothing, takes its place. */
function Shell({state}:{state:State}){const [feedback,setFeedback]=useState<Notice>();return <>{feedback&&<div role={feedback.kind==='error'?'alert':'status'}>{feedback.message}</div>}<Outlet context={{state,catalog,activePlanetId:'casa',feedback,setFeedback,setActivePlanetId:vi.fn()}}/></>;}
const view=(state:State,screen=<OperationsView/>,path='/fleets?plan=1')=><MemoryRouter initialEntries={[path]}><Routes><Route element={<Shell state={state}/>}><Route path="/fleets" element={screen}/></Route></Routes></MemoryRouter>;
const open=(draft:object,state=empire(),path?:string)=>{sessionStorage.setItem('starz.mission.casa',JSON.stringify({ids:['a'],mission:'MOVE',target:'',x:3,y:0,...draft}));return render(view(state,undefined,path));};
const saved=()=>JSON.parse(sessionStorage.getItem('starz.mission.casa')!),step=(name:RegExp)=>fireEvent.click(screen.getByRole('tab',{name}));
const type=(field:string|RegExp,value:string)=>{step(/Destino/);fireEvent.change(screen.getByLabelText(field),{target:{value}});},value=(field:string)=>(screen.getByLabelText(field) as HTMLSelectElement).value;
const calc=()=>{step(/Lançamento/);return screen.getByRole('button',{name:'Calcular missão'});},review=()=>{step(/Lançamento/);return within(screen.getByLabelText('Revisão da missão'));};
const body=()=>JSON.parse(mock.api.mock.calls.at(-1)![1].body),calculate=async()=>{fireEvent.click(calc());await screen.findByText(/^Tempo de viagem/);};
beforeEach(()=>{mock.api.mockResolvedValue({eta_seconds:60,launch_fuel:20,fuel_id:'ion_fuel',cargo_capacity:1200,origin:[0,0],destination:[6,0],departure_at:NOW,arrival_at:NOW+60,return_at:null,threat:{status:'UNKNOWN',message:'Sem alvo planetário.'}});});
afterEach(()=>{cleanup();sessionStorage.clear();Object.assign(mock,{modules:[],contacts:[],intelligence:[],sky:[],waiting:false});mock.api.mockReset();mock.again.mockClear();});

it.each(['TRANSPORT','REINFORCE'])('typed coordinates with one own planet send %s to it',async mission=>{
 mock.modules=[{id:'m1',kind:'control',status:'ready',current_planet_id:'casa'}];open({mission,module_ids:['m1']});type('Coordenada X','6');expect(value('Planeta de destino')).toBe('colonia');
 await calculate();expect(body()).toMatchObject({target_planet_id:'colonia',x:6,y:0,...(mission==='TRANSPORT'?{module_ids:['m1']}:{})});
});
it('typed coordinates of the own system mean the other planet there, not the one that sends the transport',async()=>{open({mission:'TRANSPORT'});type('Coordenada X','0');expect(value('Planeta de destino')).toBe('irma');await calculate();expect(body().target_planet_id).toBe('irma');});
it('typed coordinates win over an older target',()=>{open({mission:'TRANSPORT',target:'irma'});type('Coordenada X','6');expect(value('Planeta de destino')).toBe('colonia');type('Coordenada X','5');expect(value('Planeta de destino')).toBe('');expect(saved()).toMatchObject({target:'',x:5,y:0});});
it.each([['TRANSPORT','Transporte exige destino colonizado.'],['REINFORCE','Reforço exige um planeta do próprio império.']])('the refusal of %s to several own planets, or to none, asks for the planet in the list',async(mission,refusal)=>{
 open({mission},empire([world('casa','Casa',0,0),world('b','B',6,1),world('c','C',6,2)]));mock.api.mockRejectedValue(new Error(refusal));
 type('Coordenada X','6');fireEvent.click(calc());await waitFor(()=>expect(screen.getAllByText('Você tem 2 planetas em 6:0. Escolha o planeta na lista Planeta de destino.')).toHaveLength(2));
 type('Coordenada X','4');fireEvent.click(calc());await waitFor(()=>expect(screen.getAllByText('Nenhum planeta seu em 4:0 recebe esta missão. Escolha o planeta na lista Planeta de destino.')).toHaveLength(2));expect(screen.queryByText(refusal)).toBeNull();
 // Another refusal keeps its words.
 mock.api.mockRejectedValue(new Error('Frota retida.'));fireEvent.click(calc());await waitFor(()=>expect(screen.getAllByText('Frota retida.')).toHaveLength(2));
});
it('typed coordinates choose no planet for a mission to a system',async()=>{open({mission:'MOVE'});type('Coordenada X','6');expect(value('Planeta de destino')).toBe('');await calculate();expect(body().target_planet_id).toBeNull();});
it('typed coordinates never choose the planet of a rival',async()=>{open({mission:'TRANSPORT',y:9});type('Coordenada X','9');expect(value('Planeta de destino')).toBe('');await calculate();expect(body().target_planet_id).toBeNull();});
it.each([['REINFORCE',true,'casa'],['REINFORCE',false,''],['TRANSPORT',true,'']] as const)('typed coordinates of the selected planet: %s with ships elsewhere (%s) goes to "%s"',(mission,elsewhere,target)=>{
 const state=empire([world('casa','Casa',0,0)]);if(elsewhere){state.ships[0].origin_planet_id=undefined;state.fleets=[{id:'f',ship_ids:['a'],x:4,y:0,status:'ARRIVED',mission:'MOVE',fuel_reserve:50} as unknown as Fleet];}
 open({mission},state);type('Coordenada X','0');expect(saved().ids).toEqual(['a']);expect(value('Planeta de destino')).toBe(target);
});
it('the refusal of a reinforcement to the planet of a rival, chosen in the list, keeps its words',async()=>{
 const refusal='Reforço exige um planeta do próprio império.';open({mission:'REINFORCE',target:'deles'});mock.api.mockRejectedValue(new Error(refusal));fireEvent.click(calc());await waitFor(()=>expect(screen.getAllByText(refusal)).toHaveLength(2));
});
it('a transport takes the own colony in the system of the home planet from the list',async()=>{
 open({mission:'TRANSPORT'});expect(within(screen.getByLabelText('Planeta de destino')).getByRole('option',{name:'W567-0 2 · 0:0 · P2',hidden:true})).toBeInTheDocument();
 type('Planeta de destino','irma');expect(review().getByText(/Vão:/)).toHaveTextContent('para W567-0 2 (0:0).');await calculate();expect(body()).toMatchObject({mission:'TRANSPORT',target_planet_id:'irma',x:0,y:0});
});

it('an old refusal goes away when a later calculation is accepted',async()=>{
 open({});mock.api.mockRejectedValueOnce(new Error('Recusada.'));fireEvent.click(calc());await waitFor(()=>expect(screen.getAllByText('Recusada.')).toHaveLength(2));
 await calculate();expect(screen.queryByText('Recusada.')).toBeNull();expect(screen.queryByRole('alert')).toBeNull();
});
it('a calculation leaves the good news of the last order',async()=>{open({});await calculate();fireEvent.click(screen.getByRole('button',{name:/^Confirmar envio/}));await screen.findByText(/^Missão enviada/);step(/Naves/);fireEvent.change(screen.getByLabelText('Quantidade Horizon'),{target:{value:'1'}});await calculate();expect(screen.getByText(/^Missão enviada/)).toBeInTheDocument();});

const free=(reason:string|null,more={})=>[{x:1,y:1,home:true,name:'Q673-1',knowledge_level:'SURVEYED',planets:[{planet_index:0,name:'Q673-1 1',viability:'VIABLE',ownership:'UNCLAIMED',colonization:{eligible:!reason,reason,population:20,cost:{raw_ore:120}},...more}]}];
it('a colony over the limit has no calculation, one reason and the way to the research',()=>{
 mock.sky=free(LIMIT);open({mission:'COLONIZE',x:1,y:1,index:0});expect(calc()).toBeDisabled();expect(review().getAllByText(/limite de colônias/)).toHaveLength(1);expect(review().getByRole('link',{name:'Pesquisar Astrofísica colonial →'})).toHaveAttribute('href','/research?tech=astrophysics');
 cleanup();mock.sky=free(null);open({mission:'COLONIZE',x:1,y:1,index:0});expect(calc()).toBeEnabled();
});
const poor={people:(s:State)=>{s.population={...s.population,available:12};},resources:(s:State)=>{s.stocks={...s.stocks,raw_ore:20};}};
it.each([['people',/^Faltam 8 de 20 habitantes livres/],['resources',/^Recursos insuficientes: Ferrita bruta \(100 faltando\)/]] as const)('a colony without the %s has no calculation and one reason, and both come back by themselves',(what,reason)=>{
 mock.sky=free(null);const state=empire();poor[what](state);const shown=open({mission:'COLONIZE',x:1,y:1,index:0},state);expect(calc()).toBeDisabled();expect(review().getAllByText(reason)).toHaveLength(1);
 shown.rerender(view(empire()));expect(calc()).toBeEnabled();expect(screen.queryByText(reason)).toBeNull();
});
it.each(['limit','owner','people','resources'] as const)('a calculated colony is not sent once the %s refuses it',async what=>{
 mock.sky=free(null);const shown=open({mission:'COLONIZE',x:1,y:1,index:0}),confirm=()=>screen.getByRole('button',{name:/^Confirmar envio/});await calculate();expect(confirm()).toBeEnabled();
 const state=empire();if(what==='limit')mock.sky=free(LIMIT);else if(what==='owner')mock.sky=free(null,{ownership:'OCCUPIED'});else poor[what](state);
 shown.rerender(view(state));expect(screen.getByText(/^Tempo de viagem/)).toBeInTheDocument();expect(confirm()).toBeDisabled();
});
it('a colony on a planet with an owner has no calculation, and another mission there has one',()=>{open({mission:'COLONIZE',target:'deles'});expect(calc()).toBeDisabled();expect(review().getAllByText(/já tem dono/)).toHaveLength(1);expect(screen.queryByRole('link',{name:/Astrofísica/,hidden:true})).toBeNull();type(/^Missão/,'MOVE');expect(calc()).toBeEnabled();});
it('a refused colony asks the map again, so that the order comes back when the limit was raised',()=>{
 vi.useFakeTimers();try{mock.sky=free(LIMIT);const state=empire(),shown=open({mission:'COLONIZE',x:1,y:1,index:0},state);act(()=>{vi.advanceTimersByTime(10_000);});expect(mock.again).toHaveBeenCalledWith({queryKey:['galaxy']});
 mock.sky=free(null);shown.rerender(view({...state}));expect(calc()).toBeEnabled();mock.again.mockClear();act(()=>{vi.advanceTimersByTime(30_000);});expect(mock.again).not.toHaveBeenCalled();}finally{vi.useRealTimers();}
});
it('the requirements of a colony on the map lead to the research of the limit',()=>{
 mock.sky=free(LIMIT);render(view(empire(),<GalaxyView/>));fireEvent.click(screen.getByRole('button',{name:/^P1 · Q673-1 1|P1 · Q673-1 1/}));fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));
 const dialog=within(screen.getByRole('dialog'));expect(dialog.getAllByText(new RegExp(LIMIT))).toHaveLength(1);expect(dialog.getByRole('link',{name:'Pesquisar Astrofísica colonial →'})).toHaveAttribute('href','/research?tech=astrophysics');
});

const report=(subsystems:object)=>({id:'r',planet_id:'deles',planet_name:'P',coordinates:[9,9,0],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9,subsystems}}}}),aimed={mission:'ATTACK',target:'deles',target_stellar_id:'u1',target_subsystem:'weapons'};
it('an aim stays chosen while the reports load after a reload',async()=>{
 mock.waiting=true;mock.intelligence=[report({weapons:5})];const state=empire(),shown=open(aimed,state);expect(saved().target_subsystem).toBe('weapons');expect(calc()).toBeDisabled();
 mock.waiting=false;shown.rerender(view({...state}));expect(value('Subsistema')).toBe('weapons');expect(screen.queryByText(/^A mira em/)).toBeNull();await calculate();expect(body().target_subsystem).toBe('weapons');
});
it('an aim that is no longer allowed is told in the review, until the player chooses again',async()=>{
 mock.intelligence=[report({control:5})];open(aimed);await waitFor(()=>expect(saved().target_subsystem).toBe(''));expect(review().getByText('A mira em Armamentos saiu da missão: nenhum relatório atual confirma essa parte do alvo. O ataque agora é convencional.')).toBeInTheDocument();
 type('Subsistema','control');expect(screen.queryByText(/^A mira em/)).toBeNull();cleanup();
 const state=empire();state.empire_levels={};mock.intelligence=[report({weapons:5})];open(aimed,state);await waitFor(()=>expect(review().getByText(/falta a pesquisa Guerra de Contenção/)).toBeInTheDocument());
});
it('the empty aim names the research only to a player who lacks it',()=>{
 const empty=()=>within(screen.getByLabelText('Subsistema')).getAllByRole('option',{hidden:true})[0].textContent;
 open({mission:'ATTACK'});expect(empty()).toBe('Ataque convencional · sem mira');cleanup();const state=empire();state.empire_levels={};open({mission:'ATTACK'},state);expect(empty()).toBe('Ataque convencional · sem pesquisa de mira');
});
const notice=()=>screen.queryAllByText(/^A mira em|^A unidade estelar escolhida/);
it('an aim at a unit in the own orbit waits for the reports',()=>{
 mock.waiting=true;mock.contacts=[{id:'u1',planet_id:'irma',state:'damaged'}];mock.intelligence=[{...report({weapons:5}),planet_id:'irma',coordinates:[0,0,1]}];const state=empire(),shown=open({...aimed,target:'irma'},state);
 expect(value('Unidade estelar alvo')).toBe('u1');expect(calc()).toBeDisabled();mock.waiting=false;shown.rerender(view({...state}));expect(calc()).toBeEnabled();expect(saved().target_subsystem).toBe('weapons');
});
it.each([['the place','Coordenada X','7'],['the target','Planeta de destino','colonia'],['the unit','Unidade estelar alvo',''],['the mission',/^Missão/,'RECON']] as const)('another choice of %s leaves no aim and no notice',(_,field,to)=>{
 mock.intelligence=[report({weapons:5})];open(aimed);expect(value('Subsistema')).toBe('weapons');type(field,to);expect(saved().target_subsystem).toBe('');expect(notice()).toHaveLength(0);if(to==='RECON'){type(/^Missão/,'ATTACK');expect(notice()).toHaveLength(0);}
});
it.each([['aim',[report({control:5})]],['unit',[]]] as const)('the notice of a lost %s ends with another place, target or mission, and with an order that was sent',async(_,reports)=>{
 mock.intelligence=[...reports];open(aimed);await waitFor(()=>expect(notice()).toHaveLength(2));type(/^Missão/,'RECON');type(/^Missão/,'ATTACK');expect(notice()).toHaveLength(0);cleanup();
 for(const [field,to] of [['Coordenada X','7'],['Planeta de destino','colonia']]){open(aimed);await waitFor(()=>expect(notice()).toHaveLength(2));type(field,to);expect(notice()).toHaveLength(0);cleanup();}
 open(aimed);await waitFor(()=>expect(notice()).toHaveLength(2));await calculate();fireEvent.click(screen.getByRole('button',{name:/^Confirmar envio/}));await screen.findByText(/^Missão enviada/);expect(notice()).toHaveLength(0);
});
it('an order that was sent leaves no aim, and one that was refused keeps it',async()=>{
 mock.intelligence=[report({weapons:5})];open(aimed);await calculate();mock.api.mockRejectedValueOnce(new Error('Recusada.'));const send=()=>fireEvent.click(screen.getByRole('button',{name:/^Confirmar envio/}));send();await waitFor(()=>expect(screen.getAllByText('Recusada.')).toHaveLength(2));expect(saved().target_subsystem).toBe('weapons');
 send();await screen.findByText(/^Missão enviada/);expect(saved().target_subsystem).toBe('');expect(notice()).toHaveLength(0);
});
it.each(['x=7','y=7','target=colonia','mission=ATTACK','target_stellar_id=u1'])('a link with %s leaves the aim of the draft behind without a notice',link=>{mock.intelligence=[report({weapons:5})];open(aimed,empire(),`/fleets?plan=1&${link}`);expect(saved().target_subsystem).toBe('');expect(screen.queryAllByText(/^A mira em/)).toHaveLength(0);});
it('a lost unit is told without the aim that went with it',async()=>{mock.intelligence=[];open(aimed);await waitFor(()=>expect(saved()).toMatchObject({target_stellar_id:'',target_subsystem:''}));expect(review().getByText(/^A unidade estelar escolhida saiu da lista/)).toBeInTheDocument();expect(screen.queryByText(/^A mira em/)).toBeNull();});
it('a mission that does not aim says nothing about an aim',async()=>{mock.intelligence=[report({control:5})];open({...aimed,mission:'RECON'});await waitFor(()=>expect(saved().target_subsystem).toBe(''));expect(notice()).toHaveLength(0);});
