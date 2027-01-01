import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {Activities,CostBlock,Costs} from '../frontend/src/universe/ExperienceUI';
import {FleetsView} from '../frontend/src/views/FleetsView';
import {freeToGo,fuelAfter,fuelTo,knownUnits,leaveTogether,staysBehind} from '../frontend/src/views/serverRules';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';

const NOW=1_800_000_000,FAILED='A última ordem não pôde ser concluída. Tente chamar a frota de volta; se o servidor recusar, avise o administrador.';
const mock=vi.hoisted(()=>({api:vi.fn(),again:vi.fn(async()=>undefined),missions:[] as object[],operations:[] as object[],contacts:[] as object[],modules:[] as object[],projects:[] as object[],intelligence:[] as object[],sky:[] as object[],/** The stellar answer is still on its way. */stellarWaits:false,/** The stellar answer is a refusal. */stellarFails:false,/** The same, and the last good answer is still there. */stellarOld:false,asked:[] as {queryKey:unknown[];enabled?:boolean}[],/** The first answer about the universe is still on its way. */waiting:false,/** The answer about the universe is a refusal. */universeFails:false}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:mock.again}),useQueries:({queries}:{queries:unknown[]})=>queries.map(()=>({})),useQuery:(query:{queryKey:unknown[];enabled?:boolean})=>{
 mock.asked.push(query);if(query.enabled===false)return {};const [key]=query.queryKey;if(mock.waiting&&key==='universe')return {};if(mock.universeFails&&key==='universe')return {error:new Error('Sem resposta do universo')};if(mock.stellarFails&&key==='stellar')return {error:new Error('Sem resposta estelar')};
 return {error:mock.stellarOld&&key==='stellar'?new Error('Sem resposta estelar'):undefined,data:key==='galaxy'?{systems:mock.sky}:key==='stellar'?mock.stellarWaits?undefined:{projects:mock.projects,modules:mock.modules,units:[],contacts:mock.contacts,module_cargo:50}:key==='stellar-custody'?{operations:mock.operations}:{fleet_limit:2,missions:mock.missions,intelligence:mock.intelligence,players:[
  {id:'eu',name:'Eu',self:true,planets:[{id:'casa',x:0,y:0,index:1},{id:'colonia',x:6,y:0,index:2}]},{id:'rival',name:'Rival',self:false,planets:[{id:'deles',x:9,y:9,index:0}]},{id:'outro',name:'Outro',self:false,planets:[]}]}};
}}));
const catalog={...apiCatalog,technologies:rules.catalog.technologies.map(t=>({...t,unlocks:[]}))} as unknown as Catalog;
const planet=(id:string,name:string,x:number)=>({id,name,x,y:0,planet_index:1,population_total:10,home:id==='casa'});
type Parked=Partial<Fleet>&{id:string;ship_ids:string[];origin_planet_id?:string};
function empire(fleets:Parked[]=[],ships=['a','b']):State{
 const s=planetSnapshot();Object.assign(s,{observed_at:NOW,empire_levels:{},stocks:{ion_fuel:5000,raw_ore:5000},active_planet:{id:'casa',planet_index:1,home:true},planets:[planet('casa','Casa',0),planet('colonia','Colônia',6)]});s.system={...s.system,x:0,y:0};
 s.ships=ships.map(id=>({id,hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:10,ready_at:0,origin_planet_id:'casa'}));
 s.fleets=fleets.map(f=>({name:'',status:'ARRIVED',mission:'MOVE',operation:'MOVE',x:3,y:0,destination_x:3,destination_y:0,eta:0,propulsion:'chemical_drive',mode:'NORMAL',fuel_cost:0,fuel_reserve:0,departure_at:0,arrival_at:1,origin_planet_id:'casa',...f}) as Fleet);return s;
}
const view=(state:State,at='/fleets?plan=1',screen=<OperationsView/>)=><MemoryRouter initialEntries={[at]}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'casa',setFeedback:vi.fn()}}/>}><Route path="/fleets" element={screen}/></Route></Routes></MemoryRouter>;
const open=(state:State,draft:object={},link='')=>{sessionStorage.setItem('starz.mission.casa',JSON.stringify({ids:['a'],mission:'MOVE',target:'',x:6,y:0,...draft}));return render(view(state,`/fleets?plan=1&${link}`));};
const answer=(more:object={})=>mock.api.mockResolvedValue({eta_seconds:60,launch_fuel:20,fuel_id:'ion_fuel',cargo_capacity:1200,origin:[0,0],destination:[6,0],departure_at:NOW,arrival_at:NOW+60,return_at:null,threat:{status:'UNKNOWN',message:'Sem alvo planetário.'},...more});
const step=(name:RegExp)=>fireEvent.click(screen.getByRole('tab',{name}));
const calculate=async()=>{step(/Lançamento/);fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));await screen.findByText(/^Tempo de viagem/);return screen.getByLabelText('Revisão da missão');};
const send=()=>screen.getByRole('button',{name:/^Confirmar envio/});
beforeEach(()=>{answer();});
afterEach(()=>{cleanup();sessionStorage.clear();Object.assign(mock,{missions:[],operations:[],contacts:[],modules:[],projects:[],intelligence:[],sky:[],stellarWaits:false,stellarFails:false,stellarOld:false,asked:[],waiting:false,universeFails:false});mock.api.mockReset();mock.again.mockReset().mockImplementation(async()=>undefined);});

it('says no limit of fleets before the server has answered',()=>{
 mock.waiting=true;const state=empire(),shown=open(state);expect(document.body).not.toHaveTextContent(/undefined/);expect(screen.getByText('…')).toBeInTheDocument();expect(screen.queryByText(/frotas em trânsito/)).toBeNull();
 mock.waiting=false;shown.rerender(view({...state}));expect(screen.getByText('0/2 frotas em trânsito.')).toBeInTheDocument();
});
it('names the class or the fleet that a button opens in the full screen',async()=>{
 // No line fits in its page.
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(40),box=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:100,width:300,top:0,left:0,right:300,bottom:100,x:0,y:0,toJSON:()=>({})});
 try{
  open(empire([{id:'longe',ship_ids:['b'],fuel_reserve:20}]),{ids:[]});
  const list=within(screen.getByLabelText('Quantidade por classe'));await list.findByRole('button',{name:'Abrir Horizon em tela cheia →'});
  fireEvent.click(list.getByRole('button',{name:'Próxima página · Quantidade por classe'}));expect(list.getByRole('button',{name:'Abrir frota em 3:0 em tela cheia →'})).toBeVisible();
 }finally{height.mockRestore();box.mockRestore();}
});
it('names the ship that a button of "Por ID" opens in the full screen',async()=>{
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(40),box=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:100,width:300,top:0,left:0,right:300,bottom:100,x:0,y:0,toJSON:()=>({})});
 try{
  open(empire([],['10000000-aaaa','20000000-bbbb']),{ids:[]});step(/^Por ID/);
  const list=within(screen.getByLabelText('Naves individuais'));await list.findByRole('button',{name:'Abrir Horizon · 10000000 em tela cheia →'});
  fireEvent.click(list.getByRole('button',{name:'Próxima página · Naves individuais'}));expect(list.getByRole('button',{name:'Abrir Horizon · 20000000 em tela cheia →'})).toBeVisible();
 }finally{height.mockRestore();box.mockRestore();}
});

describe('the target of a mission',()=>{
 const unit=(id:string,owner_id:string,planet_id:string,state:string)=>({id,owner_id,planet_id,system_id:'s',state}),names=()=>within(screen.getByLabelText('Unidade estelar alvo')).getAllByRole('option',{hidden:true}).map(o=>o.textContent);
 it('names each stellar unit by its place and its state, and the chosen one by its owner too',()=>{
  mock.contacts=[unit('aaaaaaaa1','rival','casa','operational'),unit('bbbbbbbb1','outro','colonia','damaged')];open(empire(),{mission:'ATTACK'});
  expect(names()).toEqual(['Alvo planetário','0:0 · P2 · Operacional','6:0 · P3 · Danificado']);expect(screen.queryByText(/^Unidade de /)).toBeNull();
  fireEvent.change(screen.getByLabelText('Unidade estelar alvo'),{target:{value:'bbbbbbbb1'}});expect(screen.getByText(/^Unidade de Outro\./)).toBeInTheDocument();
 });
 it('numbers the units that would read the same',()=>{
  mock.contacts=[unit('1','rival','casa','operational'),unit('2','rival','casa','damaged'),unit('3','rival','casa','operational')];open(empire(),{mission:'RECON'});
  expect(names().slice(1)).toEqual(['0:0 · P2 · Operacional · 1','0:0 · P2 · Danificado','0:0 · P2 · Operacional · 2']);
 });
 it('is said beside the mission, before the coordinates',()=>{
  open(empire(),{x:-1,y:1});step(/Destino/);const line=()=>screen.getByText(/^Destino:/);expect(line()).toHaveTextContent(/^Destino: sistema -1:1\.$/);
  // Right after the first field, so that it stands on the first page.
  expect([...document.querySelectorAll('.px-mission-destination [data-content-block]')].findIndex(block=>block.contains(line()))).toBe(1);
  fireEvent.change(screen.getByLabelText('Coordenada X'),{target:{value:'4'}});expect(line()).toHaveTextContent('Destino: sistema 4:1.');
  fireEvent.change(screen.getByLabelText(/^Missão/),{target:{value:'COLONIZE'}});expect(line()).toHaveTextContent('Destino: sistema 4:1, planeta 1.');
  fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'deles'}});expect(line()).toHaveTextContent('Destino: Rival · 9:9 · P1.');
 });
 it('without a planet is explained, and a planet keeps the words of the server',async()=>{
  open(empire());expect(await calculate()).toHaveTextContent('Esta missão não vai ao planeta de um império, por isso não há informação sobre defesas e naves inimigas.');expect(screen.queryByText(/Sem alvo planetário/)).toBeNull();cleanup();
  answer({threat:{status:'UNKNOWN',message:'Sem reconhecimento.'}});open(empire(),{target:'deles'});expect(await calculate()).toHaveTextContent('Sem reconhecimento.');expect(screen.queryByText(/Esta missão não vai/)).toBeNull();
 });
});

describe('the numbers of a calculated mission',()=>{
 const local=(at:number,date:boolean)=>new Date(at*1000).toLocaleString('pt-BR',date?{dateStyle:'short',timeStyle:'short'}:{timeStyle:'medium'});
 // Noon of the player, so that a minute later is the same day wherever the test runs.
 const noon=new Date(2027,0,10,12).getTime()/1000;
 it('have the date of each time that is not today',async()=>{
  answer({departure_at:noon,arrival_at:noon+60,return_at:noon+86400*2});const s=empire();s.observed_at=noon;open(s,{mission:'SURVEY'});
  const text=(await calculate()).textContent!;expect(text).toContain(`partida ${local(noon,false)} · chegada ${local(noon+60,false)} · retorno ${local(noon+86400*2,true)}.`);expect(text).toContain('12/01/2027');expect(text).not.toContain('10/01/2027');
 });
 it('take today from the clock of the server',async()=>{
  vi.useFakeTimers({toFake:['Date'],now:(noon+86400)*1000});
  try{answer({departure_at:noon,arrival_at:noon+60});const s=empire();s.observed_at=noon;open(s);expect((await calculate()).textContent).not.toContain('/2027');}finally{vi.useRealTimers();}
 });
 it('are written as in the rest of the game',async()=>{
  answer({launch_fuel:5001});const s=empire();s.stocks.ion_fuel=1200.3;open(s);const text=await calculate();
  expect(text).toHaveTextContent('capacidade: 1.200');expect(text).not.toHaveTextContent('1200.0');expect(text).toHaveTextContent('lançamento: 5.001 ');expect(text).toHaveTextContent('faltam 3.800,7 ');expect(send()).toBeDisabled();
 });
});

describe('a fleet that stands still and takes no order',()=>{
 const order=(fleet_id:string,due_at=NOW-9)=>({id:'o-'+fleet_id,fleet_id,due_at,mission:'SURVEY'}),amount=()=>screen.getByLabelText('Quantidade Horizon');
 it('offers none of its ships and says why with the words of Frotas',async()=>{
  mock.missions=[order('f')];open(empire([{id:'f',ship_ids:['a']}],['a']));
  expect(screen.getAllByText(FAILED)).toHaveLength(2);expect(amount()).toHaveAttribute('max','0');expect(screen.getByRole('checkbox')).toBeDisabled();
  // The choice from before does not stay.
  await waitFor(()=>expect(screen.getByRole('tab',{name:'1 · Naves (0)'})).toBeInTheDocument());expect(screen.getByText('Explorar sistema · não pôde ser concluída')).toBeInTheDocument();
 });
 it('says the same of a fleet that a core holds',()=>{mock.operations=[{status:'returning',held_reason:'x',fleet_id:'f'}];open(empire([{id:'f',ship_ids:['a']}],['a']));expect(screen.getAllByText('Retida no transporte do núcleo.')).toHaveLength(2);expect(screen.getByRole('checkbox')).toBeDisabled();});
 it('leaves the other ships free, and a fleet whose order is not due',()=>{
  mock.missions=[order('f'),order('g',NOW+60)];open(empire([{id:'f',ship_ids:['a']},{id:'g',ship_ids:['b'],x:0}]),{ids:['a','b']});
  expect(screen.getByText('Horizon · 1 prontas')).toBeInTheDocument();expect(amount()).toHaveValue(1);expect(screen.getAllByText(FAILED)).toHaveLength(1);
 });
 it.each([['CORE_RETURN','Retorno do núcleo'],['NEW_THING','Missão']])('names the order %s on the way without an id',(mission,text)=>{mock.missions=[{...order('f',NOW+60),mission}];open(empire([{id:'f',ship_ids:['a']}],['a']));expect(screen.getByText(new RegExp(`^${text} · .+ restantes$`))).toBeInTheDocument();expect(document.body).not.toHaveTextContent(mission);});
 it('comes after a ship that will be ready',()=>{mock.missions=[order('f')];const s=empire([{id:'f',ship_ids:['a']}]);s.ships[1].ready_at=NOW+50;open(s);expect(amount().closest('label')).toHaveTextContent('Em montagem: pronta em 50s');});
 it('is asked for only while a fleet stands',()=>{open(empire());expect(mock.asked.filter(q=>q.queryKey[1]==='orders'||q.queryKey[0]==='stellar-custody').every(q=>q.enabled===false)).toBe(true);cleanup();open(empire([{id:'f',ship_ids:['a']}]));expect(mock.asked.at(-1)).toBeDefined();expect(mock.asked.some(q=>q.queryKey[1]==='orders'&&q.enabled)).toBe(true);});
});

describe('where a ship stands',()=>{
 /** Ships by name: `a` and `b` on the selected planet, the others as they are given. */
 const at=(fleets:Parked[],places:Record<string,string|null>,twin=false)=>{const s=empire(fleets,['a','b',...Object.keys(places)]);s.ships.forEach(ship=>Object.assign(ship,{planet_id:ship.id in places?places[ship.id]:'casa',system_x:places[ship.id]==='colonia'&&!twin?6:0,system_y:0}));if(twin)s.planets![1].x=0;return s;};
 const box=(id:string)=>screen.getByText((_,el)=>el?.tagName==='LABEL'&&!!el.textContent?.includes(`Horizon · ${id}`)),check=(id:string)=>within(box(id)).getByRole('checkbox');
 const count=(n:number)=>expect(screen.getByRole('tab',{name:`1 · Naves (${n})`})).toBeInTheDocument(),amount=()=>screen.getByLabelText('Quantidade Horizon'),whole=()=>screen.getByLabelText('Quantidade da frota em 3:0');
 const colony='Está em Colônia. Escolha esse planeta para usá-la.',outside='Está fora dos seus planetas. Veja em Frotas o que fazer.';
 it.each([['of another system',false],['of the same system',true]])('offers no ship that never left another planet %s, and names the planet',async(_,twin)=>{
  open(at([],{c:'colonia'},twin),{ids:['a','c']});expect(check('c')).toBeDisabled();expect(box('c')).toHaveTextContent(colony);expect(check('a')).toBeEnabled();expect(screen.getByText('Horizon · 2 prontas')).toBeInTheDocument();expect(amount()).toHaveAttribute('max','2');
  await waitFor(()=>count(1));
 });
 it('says it also beside a class that has no other ship, before a wait',()=>{const s=at([],{c:'colonia'});s.ships=s.ships.filter(ship=>ship.id!=='b');s.ships[0].ready_at=NOW+50;open(s);expect(amount().closest('label')).toHaveTextContent(`0 prontas${colony}`);});
 it('offers no fleet on another planet of the system, nor one on no planet of it',()=>{
  open(at([{id:'f',ship_ids:['c'],x:0,fuel_reserve:900},{id:'g',ship_ids:['d'],x:0,fuel_reserve:900}],{c:'colonia',d:null},true));expect(box('c')).toHaveTextContent(colony);expect(box('d')).toHaveTextContent(outside);expect(check('c')).toBeDisabled();expect(check('d')).toBeDisabled();expect(screen.queryByLabelText(/^Quantidade da frota/)).toBeNull();
 });
 it('divides a fleet on the selected planet',()=>{open(at([{id:'f',ship_ids:['a','b'],x:0}],{}),{ids:[]});fireEvent.click(check('a'));count(1);expect(check('b')).not.toBeChecked();});
 const pair=(reserve=40,more:Parked[]=[],places:Record<string,string|null>={})=>at([{id:'f',ship_ids:['c','d'],fuel_reserve:reserve},...more],{c:null,d:null,...places});
 it('does not divide a fleet in another system: one ship brings all, and takes all away',()=>{
  open(pair(),{ids:[]});expect(box('c')).toHaveTextContent('3:0 · vai com a frota inteira: 2 naves');fireEvent.click(check('c'));count(2);expect(check('d')).toBeChecked();expect(whole()).toHaveValue(2);fireEvent.click(check('d'));count(0);
 });
 it('offers that fleet as one line of its own in the list of classes',()=>{
  open(pair(),{ids:[]});expect(whole().closest('label')).toHaveTextContent('Frota em 3:0 · 2 naves2 Horizon: só vão juntas. Reserva: 40');fireEvent.change(whole(),{target:{value:'1'}});count(2);fireEvent.change(whole(),{target:{value:'0'}});count(0);
 });
 it('completes a fleet that was chosen in part before',async()=>{open(pair(),{ids:['c']});await waitFor(()=>count(2));});
 it('takes one place for a mission, that of the last choice, and says it when it is not the selected planet',()=>{
  open(pair(),{ids:['a']});expect(screen.queryByText(/^Partem de/)).toBeNull();fireEvent.click(check('c'));count(2);expect(check('a')).not.toBeChecked();expect(screen.getByText('Partem de 3:0.')).toBeInTheDocument();
  fireEvent.change(amount(),{target:{value:'1'}});count(1);expect(check('a')).toBeChecked();expect(check('c')).not.toBeChecked();
 });
 it('offers a fleet without fuel only beside one that has some',()=>{
  open(pair(0),{ids:[]});expect(check('c')).toBeDisabled();expect(box('c')).toHaveTextContent(outside);cleanup();
  open(pair(0,[{id:'g',ship_ids:['e'],fuel_reserve:30}],{e:null}),{ids:[]});expect(check('c')).toBeDisabled();expect(box('c')).toHaveTextContent('Está sem combustível. Escolha antes uma frota de mesmo motor com combustível em 3:0.');
  fireEvent.click(check('e'));fireEvent.click(check('c'));count(3);fireEvent.click(check('e'));count(0);cleanup();
  const s=at([{id:'g',ship_ids:['e'],x:6,fuel_reserve:30}],{c:'colonia',e:'colonia'});open(s,{ids:[]});expect(box('c')).toHaveTextContent('Está em Colônia. Escolha esse planeta, ou antes uma frota de mesmo motor com combustível em 6:0.');
 });
 it('names no fleet with another engine, or with another fuel, and does not go with it',()=>{
  const dry='Está sem combustível. Escolha antes uma frota de mesmo motor com combustível em 3:0.',two=(change:object,colony=false)=>{const s=pair(0,[{id:'g',ship_ids:['e'],fuel_reserve:30}],{e:null});Object.assign(s.ships.find(ship=>ship.id==='e')!,change);if(colony)s.ships.forEach(ship=>{if(ship.id==='c')ship.planet_id='colonia';});return s;};
  for(const change of [{propulsion_id:'nuclear_drive',fuel_id:'fusion_fuel'},{propulsion_id:'nuclear_drive'},{fuel_id:'fusion_fuel'}]){
   open(two(change),{ids:[]});expect(box('c')).toHaveTextContent(outside);fireEvent.click(check('e'));count(1);expect(check('c')).toBeDisabled();expect(box('c')).toHaveTextContent(outside);cleanup();
   open(two(change,true),{ids:[]});expect(box('c')).toHaveTextContent(colony);cleanup();
  }
  open(two({}),{ids:[]});expect(box('c')).toHaveTextContent(dry);
 });
 it('names no fleet of another system',()=>{open(pair(0,[{id:'g',ship_ids:['e'],x:4,fuel_reserve:30}],{e:null}),{ids:['e']});count(1);expect(check('c')).toBeDisabled();expect(box('c')).toHaveTextContent(outside);});
 it('names no fleet that does not fit in one mission with it',()=>{
  const crowd=(n:number)=>{const more=Array.from({length:n},(_,i)=>'m'+i),s=pair(0,[{id:'g',ship_ids:more,fuel_reserve:900}],Object.fromEntries(more.map(id=>[id,null])));return staysBehind(s,s.ships.find(ship=>ship.id==='c')!,[],()=>true);};
  expect(crowd(98)).toContain('Escolha antes');expect(crowd(99)).toBe(outside);
 });
 it('asks for ships of the selected planet where the mission takes something from it',()=>{
  open(pair(),{ids:['c'],mission:'TRANSPORT'});step(/Lançamento/);const why=()=>screen.queryByText('Transportar recursos: só com naves do planeta selecionado. As escolhidas estão em 3:0.');
  expect(why()).toBeInTheDocument();expect(screen.getByRole('button',{name:'Calcular missão'})).toBeDisabled();expect(send()).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^Missão/),{target:{value:'SURVEY'}});expect(why()).toBeNull();expect(screen.getByRole('button',{name:'Calcular missão'})).toBeEnabled();cleanup();
  open(pair(),{ids:['a'],mission:'TRANSPORT'});expect(why()).toBeNull();
 });
 it('leaves the choice alone while the state is still that of another planet',async()=>{
  const s=at([],{c:'colonia'});s.active_planet!.id='colonia';open(s,{ids:['a']});await waitFor(()=>count(1));
 });
 it('lets no ship go beside a fleet that is not free',()=>{
  const s=pair(0,[{id:'g',ship_ids:['e'],fuel_reserve:30}],{e:null}),c=s.ships.find(ship=>ship.id==='c')!,free=(ship:{id:string})=>ship.id!=='e';
  expect(leaveTogether(s,['e','c'],free)).toEqual([]);expect(staysBehind(s,c,['e'],free)).toBe(outside);expect(leaveTogether(s,['e','c'],()=>true)).toEqual(['e','c','d']);
 });
});

describe('what is under way',()=>{
 it('has the date of an end that is not today, by the clock of the server',()=>{
  const noon=new Date(2027,0,10,12).getTime()/1000,s=empire([{id:'f',ship_ids:['a'],status:'TRANSIT',arrival_at:noon+60},{id:'g',ship_ids:['b'],status:'TRANSIT',arrival_at:noon+86400*2}]);s.observed_at=noon;s.construction=[];s.research_domains={} as State['research_domains'];
  render(<MemoryRouter><Activities catalog={catalog} state={s}/></MemoryRouter>);const times=[...document.querySelectorAll('time')].map(el=>el.textContent);
  expect(times).toEqual([new Date((noon+60)*1000).toLocaleTimeString('pt-BR'),new Date((noon+86400*2)*1000).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})]);expect(times[1]).toContain('12/01/2027');
 });
});

describe('the way back is known before the order',()=>{
 const far=(reserve:number,more:object={})=>empire([{id:'f',ship_ids:['a'],fuel_reserve:reserve,...more}]),away=(more:object={})=>answer({origin:[3,0],...more});
 const need=fuelTo(catalog,empire([{id:'f',ship_ids:['a']}]),{...empire([{id:'f',ship_ids:['a']}]).fleets[0],x:6},{x:0,y:0});
 it('says that the fleet stays, and says a time when it returns',async()=>{
  open(empire());expect(await calculate()).toHaveTextContent('Só ida: a frota fica no destino e não volta sozinha.');expect(screen.queryByText(/Falta combustível/)).toBeNull();cleanup();
  answer({return_at:NOW+120});open(empire(),{mission:'SURVEY'});expect(await calculate()).not.toHaveTextContent('Só ida');
 });
 it('says what the return takes and what the fleet will have, and lets it go',async()=>{
  away();open(far(20+need-1));expect(await calculate()).toHaveTextContent(`Falta combustível para voltar a Casa. Depois da missão, em 6:0, a volta gasta ${need} de combustível e a frota terá ${need-1}.`);expect(send()).toBeEnabled();cleanup();
  open(far(20+need));await calculate();expect(screen.queryByText(/Falta combustível/)).toBeNull();cleanup();
  // A mission that leads to the origin itself needs no way back to it.
  answer({origin:[3,0],destination:[0,0]});open(far(20),{target:'casa'});await calculate();expect(screen.queryByText(/Falta combustível/)).toBeNull();
 });
 it('counts from where a mission that returns ends',()=>{const s=far(20),quote={origin:[3,0],destination:[9,0],launch_fuel:20,return_at:NOW+9};expect(fuelAfter(catalog,s,['a'],quote).stuck).toMatchObject({at:[3,0],reserve:0});});
 it('stops a mission that the reserves do not pay',async()=>{away();open(far(19));expect(await calculate()).toHaveTextContent('Combustível insuficiente: a missão gasta 20 e a frota tem 19.');expect(send()).toBeDisabled();});
 it('adds up the fleets that leave together',()=>{
  const s=empire([{id:'f',ship_ids:['a'],fuel_reserve:12},{id:'g',ship_ids:['b'],fuel_reserve:9}]),quote={origin:[3,0],destination:[6,0],launch_fuel:20,return_at:null};
  expect(fuelAfter(catalog,s,['a','b'],quote)).toMatchObject({stuck:{reserve:1}});expect(fuelAfter(catalog,s,['a'],quote)).toEqual({short:{need:20,reserve:12}});
 });
 it('counts the way back of fleets that leave together to the origin of the oldest ship that has one',()=>{
  const s=empire([{id:'f',ship_ids:['b'],fuel_reserve:20,origin_planet_id:'casa'},{id:'g',ship_ids:['a'],fuel_reserve:0,origin_planet_id:'colonia'}]),quote={origin:[3,0],destination:[9,0],launch_fuel:20,return_at:null},name=(ids=['b','a'])=>fuelAfter(catalog,s,ids,quote).stuck?.origin.name;
  s.ships[0].origin_planet_id='colonia';expect(name()).toBe('Colônia');expect(name(['b'])).toBe('Casa');s.ships[0].origin_planet_id=null;expect(name()).toBe('Casa');
 });
 it('says nothing of a return to a fleet that goes home, or that leaves the selected planet',()=>{
  const quote={origin:[3,0],destination:[0,0],launch_fuel:20,return_at:null};expect(fuelAfter(catalog,far(20),['a'],quote,'casa')).toEqual({});expect(fuelAfter(catalog,far(20),['a'],quote)).toHaveProperty('stuck');
  expect(fuelAfter(catalog,far(0,{x:0}),['a'],{...quote,origin:[0,0],destination:[6,0]})).toEqual({});
 });
});

describe('what is missing is never 0',()=>{
 const costs=(stock:number,price:number,limit=5000)=>{const s=empire();Object.assign(s,{stocks:{raw_ore:stock},storage:{raw_ore:limit}});render(<MemoryRouter><Costs catalog={catalog} state={s} values={{raw_ore:price}}/><CostBlock catalog={catalog} state={s} values={{raw_ore:price}}/></MemoryRouter>);return [screen.getByRole('listitem').textContent,document.querySelector('.ux-warning')?.textContent];};
 it.each([[119.98,'0,1'],[119.96,'0,1'],[119.9,'0,1'],[119.8,'0,2']])('with a stock of %s for a price of 120',(stock,text)=>{const [item,block]=costs(stock,120);expect(item).toMatch(new RegExp(`Faltam ${text}(?!\\d)`));expect(block).toContain(`(${text} faltando)`);});
 it('does not ask for a larger store when the store holds the price',()=>expect(costs(119.98,120,120)[0]).not.toContain('armazém guarda'));
});

const sent=(path='mission')=>mock.api.mock.calls.filter(([url])=>url==='/api/universe/'+path).map(([,init])=>JSON.parse(init.body));
const type=(label:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}}),value=(label:string)=>(screen.getByLabelText(label) as HTMLInputElement).value;
const deliver=async()=>{await calculate();await waitFor(()=>expect(send()).toBeEnabled());fireEvent.click(send());await waitFor(()=>expect(saved().ids).toEqual([]));},saved=()=>JSON.parse(sessionStorage.getItem('starz.mission.casa')!);
const where=()=>screen.getByText(/^Destino:/).textContent;

describe('the modules of a draft',()=>{
 const module=(id:string,kind='containment',more={})=>({id,kind,status:'ready',current_planet_id:'casa',...more}),manifest=()=>screen.getByText(/^Manifesto:/).textContent;
 const project={id:'obra',x:1,y:-1,status:'building',completed_phases:1};
 beforeEach(()=>{mock.modules=[module('m1'),module('m2','shielding'),module('m3','control')];mock.projects=[project];});
 it('leave it with the order that took them, as the ships and the cargo do',async()=>{
  const state=empire(),shown=open(state,{mission:'STELLAR_DELIVERY',stellar_project_id:'obra',module_ids:['m1','m2'],amount:50});await deliver();
  expect(sent()[0]).toMatchObject({module_ids:['m1','m2'],cargo:{raw_ore:50}});expect(manifest()).toContain('Manifesto: 0 módulos.');expect(screen.getByLabelText('Quantidade')).toHaveAttribute('min','1');expect(saved()).toMatchObject({ids:[],module_ids:[],amount:20,stellar_project_id:'obra'});
  // The list of the server still has them: they are free to be chosen, and not chosen.
  mock.modules=[module('m3','control')];shown.rerender(view({...state}));type('Quantidade Horizon','1');fireEvent.click(screen.getByRole('checkbox',{name:/Controle/,hidden:true}));await deliver();expect(sent()[1].module_ids).toEqual(['m3']);
 });
 it('and the ships that an order took cannot be chosen again before the next answer comes',async()=>{
  const come:(()=>void)[]=[];open(empire([],['a']),{mission:'TRANSPORT',target:'colonia',module_ids:['m1']});await calculate();mock.again.mockImplementation(()=>new Promise(done=>{come.push(()=>done(undefined));}));fireEvent.click(send());
  await waitFor(()=>expect(screen.getByLabelText('Quantidade Horizon')).toHaveAttribute('max','0'));expect(screen.getByText('Acabou de partir.')).toBeInTheDocument();expect(screen.queryByRole('checkbox',{name:/Contenção/,hidden:true})).toBeNull();
  mock.again.mockImplementation(async()=>undefined);come.forEach(answer=>answer());
  // That answer came and still has the ship and the module: both are free again.
  await waitFor(()=>expect(screen.getByLabelText('Quantidade Horizon')).toHaveAttribute('max','1'));expect(screen.getByRole('checkbox',{name:/Contenção/,hidden:true})).toBeInTheDocument();
 });
 it('and the amount of the cargo stay in it with an order that took none',async()=>{open(empire(),{mission:'MOVE',amount:50});await deliver();expect(sent()[0].cargo).toEqual({});expect(saved().amount).toBe(50);});
 it('that are not ready on this planet leave the choice, and the count is that of the list',async()=>{
  mock.modules=[module('m1'),module('m2','shielding',{status:'transit'}),module('m3','control',{current_planet_id:'colonia'})];open(empire(),{mission:'TRANSPORT',target:'colonia',module_ids:['m1','m2','m3','gone']});
  expect(manifest()).toContain('Manifesto: 1 módulo.');expect(screen.getByLabelText('Quantidade')).toHaveAttribute('min','0');await waitFor(()=>expect(saved().module_ids).toEqual(['m1']));await calculate();expect(sent('mission-preview')[0].module_ids).toEqual(['m1']);
 });
 it('stay in it, and no order goes, until the list has come',()=>{
  mock.stellarWaits=true;const state=empire(),shown=open(state,{mission:'TRANSPORT',target:'colonia',module_ids:['m1']});step(/Lançamento/);const calc=()=>screen.getByRole('button',{name:'Calcular missão'});
  expect(calc()).toBeDisabled();expect(saved().module_ids).toEqual(['m1']);mock.stellarWaits=false;shown.rerender(view({...state}));expect(calc()).toBeEnabled();
 });
 it('keep no transport back that has none of them, while their list has not come',()=>{mock.stellarWaits=true;open(empire(),{mission:'TRANSPORT',target:'colonia'});step(/Lançamento/);expect(screen.getByRole('button',{name:'Calcular missão'})).toBeEnabled();});
 it('and the resources must fit in the ships together, and no amount is below 0',async()=>{
  open(empire(),{mission:'TRANSPORT',target:'colonia',module_ids:['m1','m2']});const text=/^A carga precisa caber/;
  type('Quantidade','1100');await calculate();expect(send()).toBeEnabled();expect(screen.queryByText(text)).toBeNull();
  type('Quantidade','1101');await calculate();expect(send()).toBeDisabled();expect(screen.getByText(text)).toBeInTheDocument();
  type('Quantidade','-5');await calculate();expect(send()).toBeDisabled();expect(screen.getByText(text)).toBeInTheDocument();
  type('Quantidade','0');await calculate();expect(send()).toBeEnabled();expect(sent('mission-preview').slice(-1)[0].cargo).toEqual({});
 });
 it('or some resource must be there, and no more of it than the planet has',async()=>{
  const state=empire();state.stocks.raw_ore=100;open(state,{mission:'TRANSPORT',target:'colonia',amount:100});await calculate();expect(send()).toBeEnabled();for(const amount of ['101','0']){type('Quantidade',amount);await calculate();expect(send()).toBeDisabled();expect(screen.getByText(/^A carga precisa caber/)).toBeInTheDocument();}
 });
 it('stay when a later answer about them fails',()=>{mock.stellarOld=true;open(empire(),{mission:'TRANSPORT',target:'colonia',module_ids:['m1']});expect(manifest()).toContain('Manifesto: 1 módulo.');expect(saved().module_ids).toEqual(['m1']);});
 it('are not sent by a mission that carries none',async()=>{open(empire(),{mission:'MOVE',module_ids:['m1']});await calculate();expect(sent('mission-preview')[0]).not.toHaveProperty('module_ids');});
 it('are asked for again when the server refuses an order',async()=>{
  open(empire(),{mission:'TRANSPORT',target:'colonia',module_ids:['m1']});await calculate();mock.api.mockRejectedValueOnce(new Error('Módulo não está pronto'));mock.again.mockClear();fireEvent.click(send());await screen.findByText('Módulo não está pronto');
  expect(mock.again).toHaveBeenCalledWith({queryKey:['stellar']});
 });
});

describe('what the player chose last is where the order goes',()=>{
 const goes=async()=>{const text=where();await calculate();const [last]=sent('mission-preview').slice(-1);step(/Destino/);return {text,x:last.x,y:last.y,planet:last.target_planet_id};};
 it('typed coordinates take the place of a planet',async()=>{
  open(empire(),{mission:'SURVEY',target:'deles',x:0,y:1});expect([value('Coordenada X'),value('Coordenada Y')]).toEqual(['9','9']);type('Coordenada X','0');type('Coordenada Y','1');
  expect(value('Planeta de destino')).toBe('');expect(await goes()).toEqual({text:'Destino: sistema 0:1.',x:0,y:1,planet:null});
 });
 it('a planet of the list takes the place of typed coordinates, and the fields show its place',async()=>{
  open(empire(),{mission:'RECON',x:3,y:3});type('Planeta de destino','deles');expect(value('Planeta de destino')).toBe('deles');expect([value('Coordenada X'),value('Coordenada Y')]).toEqual(['9','9']);expect(await goes()).toEqual({text:'Destino: Rival · 9:9 · P1.',x:9,y:9,planet:'deles'});
  type('Planeta de destino','');expect(screen.getByLabelText('Planeta de destino')).toHaveDisplayValue('Coordenadas livres');expect(await goes()).toEqual({text:'Destino: sistema 9:9.',x:9,y:9,planet:null});
 });
 it.each([['a link with coordinates','x=4&y=5&mission=SURVEY',{text:'Destino: sistema 4:5.',x:4,y:5,planet:null}],['a link with a planet','target=colonia&mission=REINFORCE',{text:'Destino: Colônia · 6:0 · P3.',x:6,y:0,planet:'colonia'}]])('%s takes the place of the draft',async(_,link,expected)=>{
  open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u',x:1,y:1},link);expect(await goes()).toEqual(expected);expect(saved().target_stellar_id).toBe('');
 });
 it('an old draft whose planet and coordinates differ goes to the planet and says so',async()=>{open(empire(),{mission:'MOVE',target:'colonia',x:0,y:1});expect(await goes()).toEqual({text:'Destino: Colônia · 6:0 · P3.',x:6,y:0,planet:'colonia'});});
 it('a planet of a draft that no empire has any more is no target',async()=>{open(empire(),{mission:'SURVEY',target:'sumiu',x:2,y:2});expect(await goes()).toEqual({text:'Destino: sistema 2:2.',x:2,y:2,planet:null});});
 it('a delivery goes to its project, whatever was chosen before, and the next mission starts from there',async()=>{
  mock.projects=[{id:'obra',x:1,y:-1,status:'building',completed_phases:1}];mock.modules=[{id:'m1',kind:'control',status:'ready',current_planet_id:'casa'}];
  open(empire(),{mission:'ATTACK',target:'deles',module_ids:['m1']});type(/^Missão/,'STELLAR_DELIVERY');expect(where()).toBe('Destino: escolha o projeto.');type('Projeto de destino','obra');
  for(const field of ['Coordenada X','Coordenada Y','Planeta de destino'])expect(screen.getByLabelText(field)).toBeDisabled();expect(screen.getByLabelText('Planeta de destino')).toHaveDisplayValue('O do projeto');expect(await goes()).toEqual({text:'Destino: projeto estelar em 1:-1.',x:1,y:-1,planet:null});type(/^Missão/,'SURVEY');expect(await goes()).toEqual({text:'Destino: sistema 1:-1.',x:1,y:-1,planet:null});
 });
 it('a delivery goes to the project that was chosen among several',async()=>{
  mock.projects=[['obra',1],['outra',3]].map(([id,x])=>({id,x,y:-1,status:'building',completed_phases:1}));mock.modules=[{id:'m1',kind:'control',status:'ready',current_planet_id:'casa'}];open(empire(),{mission:'STELLAR_DELIVERY',module_ids:['m1']});
  type('Projeto de destino','outra');expect(value('Projeto de destino')).toBe('outra');expect(where()).toBe('Destino: projeto estelar em 3:-1.');await calculate();expect(sent('mission-preview')[0]).toMatchObject({stellar_project_id:'outra',x:3,y:-1});type(/^Missão/,'SURVEY');expect(where()).toBe('Destino: sistema 3:-1.');
 });
 it.each([['MOVE',[]],['SURVEY',[]],['COLONIZE',['Índice']],['TRANSPORT',['Recurso','Quantidade','Módulos']],['STELLAR_DELIVERY',['Recurso','Quantidade','Módulos','Projeto de destino']],['RECON',['Unidade estelar alvo']],['ESPIONAGE',['Unidade estelar alvo']],['ATTACK',['Unidade estelar alvo','Subsistema']]])('%s asks only for what it uses',(mission,fields)=>{
  open(empire(),{mission});expect(['Índice','Recurso','Quantidade','Módulos','Projeto de destino','Unidade estelar alvo','Subsistema'].filter(name=>(name==='Módulos'?screen.queryAllByText(/^Módulos físicos/):screen.queryAllByLabelText(name)).length)).toEqual(fields);
 });
 it('only a colony minds that a planet has an owner',()=>{open(empire(),{mission:'MOVE',target:'deles'});expect(screen.queryByText(/^Este planeta já tem dono/)).toBeNull();});
 it('the project of a draft is no part of another mission',async()=>{mock.projects=[{id:'obra',x:1,y:-1,status:'building',completed_phases:1}];open(empire(),{mission:'RECON',stellar_project_id:'obra',x:4,y:5});expect(await goes()).toEqual({text:'Destino: sistema 4:5.',x:4,y:5,planet:null});expect(sent('mission-preview')[0]).not.toHaveProperty('stellar_project_id');});
 it('a planet stays chosen while the player only looks at a delivery',()=>{open(empire(),{mission:'RECON',target:'deles'});type(/^Missão/,'STELLAR_DELIVERY');type(/^Missão/,'RECON');expect(where()).toBe('Destino: Rival · 9:9 · P1.');});
 it('an own planet is known before the list of the empires comes, and stands in the list once',()=>{
  mock.waiting=true;const state=empire(),shown=open(state,{mission:'MOVE',target:'colonia',x:3,y:3});expect(where()).toBe('Destino: Colônia · 6:0 · P2.');step(/Lançamento/);expect(screen.getByRole('button',{name:'Calcular missão'})).toBeEnabled();
  mock.waiting=false;shown.rerender(view({...state}));expect(within(screen.getByLabelText('Planeta de destino')).getAllByRole('option',{hidden:true})).toHaveLength(4);
 });
 it('the number of a chosen planet stays in its field when the place is typed or the planet is given up',()=>{for(const field of ['Coordenada X','Planeta de destino']){open(empire(),{mission:'COLONIZE',target:'colonia',index:0});expect(value('Índice')).toBe('3');type(field,field==='Coordenada X'?'1':'');expect(value('Índice')).toBe('3');cleanup();}});
 it.each<[string,object,object[]]>([['of another empire, by the list of the empires',{x:9,y:9,index:0},[]],['of the player',{x:6,y:0,index:2},[]],['by the map alone',{x:1,y:1,index:0},[{x:1,y:1,knowledge_level:'SURVEYED',planets:[{planet_index:0,name:'Q',viability:'VIABLE',ownership:'OCCUPIED',colonization:{eligible:false,reason:null,population:20,cost:{}}}]}]]])('a colony at typed coordinates on a planet %s is said to be impossible',(_,draft,sky)=>{
  mock.sky=sky;open(empire(),{mission:'COLONIZE',...draft});expect(screen.getAllByText(/^Este planeta já tem dono/)).toHaveLength(2);
 });
 it('a colony is not said to be impossible beside an owned planet, nor where only a report knows a planet',()=>{
  mock.intelligence=[{id:'r',planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9}}}}];
  for(const draft of [{x:9,y:9,index:1},{x:9,y:8,index:0},{x:8,y:9,index:0},{x:4,y:5,index:2}]){open(empire(),{mission:'COLONIZE',...draft});expect(screen.queryByText(/^Este planeta já tem dono/)).toBeNull();cleanup();}
 });
 it('a colony on a chosen planet that only a report knows is said to be impossible',()=>{
  mock.intelligence=[{id:'r',planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9}}}}];open(empire(),{mission:'COLONIZE',target:'ermo'});expect(screen.getAllByText(/^Este planeta já tem dono/)).toHaveLength(2);
 });
 it('a name of the map is given to no planet of another system',()=>{
  mock.sky=[{x:1,y:1,knowledge_level:'SURVEYED',planets:[{planet_index:2,name:'Q673-1 3',viability:'VIABLE',ownership:'UNCLAIMED'}]}];const state=empire();state.planets=state.planets!.filter(p=>p.id==='casa');open(state,{mission:'COLONIZE',x:1,y:1,index:2});
  expect(within(screen.getByLabelText('Planeta de destino')).getByRole('option',{name:/6:0 · P3$/,hidden:true})).toHaveTextContent('Seu planeta · 6:0 · P3');
 });
 it('a colony on a planet with an owner is said to be impossible',()=>{open(empire(),{mission:'COLONIZE',target:'deles'});expect(screen.getAllByText(/^Este planeta já tem dono/)).toHaveLength(2);type('Índice','3');expect(where()).toBe('Destino: sistema 9:9, planeta 3.');expect(screen.queryByText(/^Este planeta já tem dono/)).toBeNull();});
});

describe('a stellar unit that a report knows',()=>{
 const report=(more={},unit={})=>({id:'r',planet_id:'deles',planet_name:'P296-1 1',coordinates:[9,9,0],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9,subsystems:{weapons:5},...unit}}},...more});
 const list=()=>within(screen.getByLabelText('Unidade estelar alvo')).getAllByRole('option',{hidden:true}).slice(1).map(o=>o.textContent),armed=()=>{const s=empire();s.empire_levels={containment_warfare:1};return s;};
 it('is offered with its place and state, and is aimed at there',async()=>{
  mock.intelligence=[report()];open(armed(),{mission:'ATTACK',x:0,y:1});expect(list()).toEqual(['9:9 · P1 · Danificado · vista há 1min']);type('Unidade estelar alvo','u1');expect(where()).toContain('Rival · 9:9 · P1, na unidade estelar em órbita');expect(screen.getByText(/^Vista pelo seu relatório de/)).toBeInTheDocument();
  type('Subsistema','weapons');expect(await calculate()).toHaveTextContent('Atacar a unidade estelar (Danificado) em órbita de P296-1 1 (9:9), de Rival, com mira em Armamentos. Vão: 1 Horizon.');
  expect(sent('mission-preview')[0]).toMatchObject({target_planet_id:'deles',x:9,y:9,target_stellar_id:'u1',target_subsystem:'weapons'});
 });
 it.each([['no report',undefined],['a report that ran out',{expires_at:NOW-1}],['a report that the server calls old',{status:'OUTDATED'}],['a weaker report',{quality:2}],['a report from a time that has not come',{at:NOW+60}],['a report that only supposes the unit',{stellar_units:{status:'ESTIMATED',value:{u1:{state:'damaged',hp:9}}}}],['a report that confirms no unit',{stellar_units:{status:'UNKNOWN',value:null}}]])('is not shown with %s',(_,more)=>{mock.intelligence=more?[report(more)]:[];open(empire(),{mission:'ATTACK'});expect(list()).toEqual([]);});
 it('leaves the choice when its report runs out, and the screen says what is the target now',async()=>{
  mock.intelligence=[report()];const state=empire(),shown=open(state,{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});expect(value('Unidade estelar alvo')).toBe('u1');
  mock.intelligence=[report({status:'OUTDATED'})];shown.rerender(view({...state}));await waitFor(()=>expect(screen.getAllByText(/saiu da lista: o relatório venceu ou ela saiu dali\. O alvo agora é o planeta\./)).toHaveLength(2));expect(saved().target_stellar_id).toBe('');await calculate();expect(sent('mission-preview')[0]).not.toHaveProperty('target_stellar_id');
 });
 it('stays in the choice when a newer report shows none, with the age of the report that saw it',()=>{
  mock.intelligence=[report({id:'new',at:NOW-5,stellar_units:{status:'CONFIRMED',value:{}}}),report({at:NOW-7200,expires_at:NOW+600})];open(empire(),{mission:'ATTACK'});expect(list()).toEqual(['9:9 · P1 · Danificado · vista há 2h 0min']);
 });
 it('leaves the choice by itself at the second at which its report runs out',()=>{
  vi.useFakeTimers();try{mock.intelligence=[report({expires_at:NOW+30})];open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});act(()=>{vi.advanceTimersByTime(20_000);});expect(list()).toHaveLength(1);act(()=>{vi.advanceTimersByTime(11_000);});expect(list()).toEqual([]);expect(saved().target_stellar_id).toBe('');}finally{vi.useRealTimers();}
 });
 it.each([['ran out before',{expires_at:NOW-1}],['speaks of no unit',{stellar_units:undefined}]])('leaves it at that second also when the first report of the list %s',(_,first)=>{
  vi.useFakeTimers();try{mock.intelligence=[report({id:'r0',planet_id:'colonia',...first}),report({expires_at:NOW+5})];open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});act(()=>{vi.advanceTimersByTime(4_000);});expect(list()).toHaveLength(1);expect(saved().target_stellar_id).toBe('u1');act(()=>{vi.advanceTimersByTime(2_000);});expect(list()).toEqual([]);expect(saved().target_stellar_id).toBe('');}finally{vi.useRealTimers();}
 });
 it('leaves the choice with another planet, and with typed coordinates',()=>{for(const [field,next] of [['Planeta de destino','colonia'],['Coordenada X','2']]){mock.intelligence=[report()];open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});type(field,next);expect(value('Unidade estelar alvo')).toBe('');expect(saved().target_stellar_id).toBe('');expect(screen.queryByText(/saiu da lista/)).toBeNull();cleanup();}});
 it('that left the list is told only until the player chooses again',async()=>{for(const [field,next] of [['Planeta de destino','colonia'],['Coordenada X','2']]){open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});await waitFor(()=>expect(screen.getAllByText(/saiu da lista/)).toHaveLength(2));type(field,next);expect(screen.queryByText(/saiu da lista/)).toBeNull();cleanup();}});
 it('that left the list is told only for a mission that aims, and names the planet as the target only while there is one',async()=>{
  open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});await waitFor(()=>expect(screen.getAllByText(/saiu da lista/)).toHaveLength(2));type(/^Missão/,'MOVE');expect(screen.queryByText(/saiu da lista/)).toBeNull();cleanup();
  const seen=(more={})=>report({planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2],...more}),state=empire();mock.intelligence=[seen()];const shown=open(state,{mission:'ATTACK',target:'ermo',target_stellar_id:'u1'});expect(value('Unidade estelar alvo')).toBe('u1');
  mock.intelligence=[seen({status:'OUTDATED'})];shown.rerender(view({...state}));await waitFor(()=>expect(screen.getAllByText(/saiu da lista/)).toHaveLength(2));expect(screen.queryByText(/O alvo agora é o planeta/)).toBeNull();
 });
 it('leaves the choice when it stands at another planet than the chosen one',async()=>{mock.intelligence=[report()];open(empire(),{mission:'ATTACK',target:'colonia',target_stellar_id:'u1'});await waitFor(()=>expect(saved()).toMatchObject({target:'colonia',target_stellar_id:''}));});
 it('is no part of a mission that aims at none, and is still chosen after it',async()=>{
  mock.intelligence=[report()];open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});type(/^Missão/,'MOVE');expect(where()).toBe('Destino: Rival · 9:9 · P1.');await calculate();expect(sent('mission-preview')[0]).not.toHaveProperty('target_stellar_id');type(/^Missão/,'ATTACK');expect(value('Unidade estelar alvo')).toBe('u1');
  // Without the unit the planet is the target.
  type('Unidade estelar alvo','');expect(where()).toBe('Destino: Rival · 9:9 · P1.');
 });
 it('is named by the report of its own planet',()=>{
  mock.intelligence=[report({planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2]}),report({planet_id:'longe',planet_name:'Longe',coordinates:[7,5,2],stellar_units:{status:'CONFIRMED',value:{u2:{state:'damaged',hp:9}}}})];open(empire(),{mission:'ATTACK'});type('Unidade estelar alvo','u2');expect(where()).toBe('Destino: Longe · 7:5 · P3, na unidade estelar em órbita.');
 });
 it('has parts to aim at only in an attack',()=>{mock.intelligence=[report()];open(armed(),{mission:'RECON',target:'deles',target_stellar_id:'u1'});expect(value('Unidade estelar alvo')).toBe('u1');expect(screen.queryByLabelText('Subsistema')).toBeNull();type(/^Missão/,'ATTACK');expect(screen.getByLabelText('Subsistema')).toBeInTheDocument();});
 it('is the target of a link that names it',async()=>{mock.intelligence=[report()];open(empire(),{},'mission=ATTACK&target=deles&target_stellar_id=u1');await calculate();expect(sent('mission-preview')[0]).toMatchObject({target_planet_id:'deles',target_stellar_id:'u1'});});
 it('loses the aim with the research for it, and with the report that confirmed the part',async()=>{
  const draft={mission:'ATTACK',target:'deles',target_stellar_id:'u1',target_subsystem:'weapons'};mock.intelligence=[report()];open(armed(),draft);expect(value('Subsistema')).toBe('weapons');cleanup();
  open(empire(),draft);await waitFor(()=>expect(saved().target_subsystem).toBe(''));cleanup();
  mock.intelligence=[report({},{subsystems:{control:5}})];open(armed(),draft);await waitFor(()=>expect(saved().target_subsystem).toBe(''));expect(saved().target_stellar_id).toBe('u1');
 });
 it('has the word of the server where the screen has none for its state, and no place where none is known',()=>{
  mock.contacts=[{id:'u1',owner_id:'rival',planet_id:'casa',state:'novo'},{id:'u2',owner_id:'rival',planet_id:'nenhum',state:'damaged'}];open(empire(),{mission:'ATTACK',target:'casa',target_stellar_id:'u1'});expect(list()).toEqual(['0:0 · P2 · novo','Danificado']);step(/Lançamento/);expect(screen.getByText(/^Atacar a unidade/)).toHaveTextContent('Atacar a unidade estelar (novo) em órbita de Casa (0:0)');
 });
 it('is looked for only in reports that speak of units, from the second of the report on',()=>{
  const {stellar_units:_,...silent}=report();mock.intelligence=[silent];open(empire(),{mission:'ATTACK'});expect(list()).toEqual([]);
  const ids=(more:object)=>knownUnits(undefined,[report(more)] as never,NOW).map(({id})=>id);expect(ids({at:NOW})).toEqual(['u1']);expect(ids({at:NOW+1})).toEqual([]);expect(ids({stellar_units:{status:'CONFIRMED',value:null}})).toEqual([]);
 });
 it('takes no aim over from the unit before it',()=>{
  mock.intelligence=[report({stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9,subsystems:{weapons:5}},u2:{state:'operational',hp:9,subsystems:{weapons:5}}}}})];open(armed(),{mission:'ATTACK',target:'deles',target_stellar_id:'u1'});
  type('Subsistema','weapons');expect(value('Subsistema')).toBe('weapons');type('Unidade estelar alvo','u2');expect(value('Unidade estelar alvo')).toBe('u2');expect(value('Subsistema')).toBe('');
 });
 it('is aimed at also at a planet that no list of an empire has',async()=>{
  mock.intelligence=[report({planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2]})];open(empire(),{mission:'ATTACK'});type('Unidade estelar alvo','u1');expect(where()).toBe('Destino: Ermo · 4:5 · P3, na unidade estelar em órbita.');await calculate();expect(sent('mission-preview')[0]).toMatchObject({target_planet_id:'ermo',x:4,y:5,target_stellar_id:'u1'});
 });
 it('stands where the newest report saw it, and in an own orbit where the server lists it',()=>{
  const units=(...args:Parameters<typeof knownUnits>)=>knownUnits(...args).map(({id,planet_id,state})=>[id,planet_id,state]),old=report({at:NOW-300,planet_id:'antes'});
  expect(units(undefined,[old,report()],NOW)).toEqual([['u1','deles','damaged']]);expect(units({contacts:[{id:'u1',planet_id:'casa',state:'operational'}]},[report()],NOW)).toEqual([['u1','casa','operational']]);expect(units({units:[{id:'u1'}]},[report()],NOW)).toEqual([]);expect(units(undefined,[report()],NOW+600)).toEqual([]);
 });
});

describe('the sentence before the order',()=>{
 const system=(planets:object[])=>[{x:1,y:1,knowledge_level:'SURVEYED',planets}],free=(more={})=>({planet_index:0,name:'Q673-1 1',viability:'VIABLE',ownership:'UNCLAIMED',colonization:{eligible:false,reason:'População disponível insuficiente.',population:20,cost:{raw_ore:120},...more}});
 const sentence=()=>{step(/Lançamento/);return within(screen.getByLabelText('Revisão da missão')).getByText(/Vão:/).textContent;};
 it('says the cargo and the modules by name, and the name of the planet',()=>{
  mock.modules=['containment','control','control'].map((kind,i)=>({id:'m'+i,kind,status:'ready',current_planet_id:'casa'}));open(empire(),{mission:'TRANSPORT',target:'colonia',amount:3000});expect(sentence()).toBe('Transportar 3.000 de Ferrita bruta para Colônia (6:0). Vão: 1 Horizon.');cleanup();
  open(empire(),{mission:'TRANSPORT',target:'colonia',amount:0,module_ids:['m0','m1','m2'],ids:['a','b']});expect(sentence()).toBe('Transportar 3 módulos (Contenção, Controle × 2) para Colônia (6:0). Vão: 2 Horizon.');
 });
 it.each([['MOVE','Reposicionar a frota para o planeta 1 (9:9), de Rival.'],['ESPIONAGE','Espionar o planeta 1 (9:9), de Rival.'],['RECON','Reconhecer o planeta 1 (9:9), de Rival.'],['ATTACK','Atacar o planeta 1 (9:9), de Rival.'],['SURVEY','Explorar o sistema 9:9.'],['EXPEDITION','Expedição científica ao sistema 9:9.']])('says the kind of mission for %s',(mission,text)=>{open(empire(),{mission,target:'deles'});expect(sentence()).toBe(`${text} Vão: 1 Horizon.`);});
 it.each([['MOVE',{x:4,y:5},'Reposicionar a frota para o sistema 4:5.'],['COLONIZE',{target:'colonia'},'Fundar colônia em Colônia (6:0).']])('says the place of %s as the language asks',(mission,draft,text)=>{open(empire(),{mission,...draft});expect(sentence()).toBe(`${text} Vão: 1 Horizon.`);});
 it('names each class that goes',()=>{const state=empire([],['a','b','c']);state.ships[2].hull_id='wayfarer_hull';open(state,{mission:'SURVEY',x:1,y:1,ids:['a','b','c']});expect(sentence()).toBe('Explorar o sistema 1:1. Vão: 2 Horizon e 1 Wayfarer.');});
 it('names no ships while none is chosen',()=>{open(empire(),{mission:'SURVEY',x:1,y:1,ids:[]});step(/Lançamento/);expect(screen.getByText('Explorar o sistema 1:1.').closest('p')).toHaveTextContent(/^Explorar o sistema 1:1\.$/);expect(screen.getByRole('button',{name:'Calcular missão'})).toBeDisabled();});
 it('says that nothing is carried while no cargo and no module is chosen',()=>{open(empire(),{mission:'TRANSPORT',target:'colonia',amount:0});expect(sentence()).toContain('Transportar nada para Colônia (6:0).');});
 it('says the name that the map has for the planet of an empire, and gives it to no planet with another number',()=>{
  mock.sky=[{x:9,y:9,knowledge_level:'SURVEYED',planets:[{...free(),name:'Q9'}]}];mock.intelligence=[{id:'r',planet_id:'ermo',planet_name:'Ermo',coordinates:[4,5,2],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9}}}}];
  open(empire([{id:'posto',ship_ids:['b'],x:9,y:9}]),{mission:'MOVE',target:'deles'});expect(sentence()).toBe('Reposicionar a frota para Q9 (9:9), de Rival. Vão: 1 Horizon.');expect(screen.getByRole('option',{name:/4:5 · P3$/,hidden:true})).toHaveTextContent('Ermo · 4:5 · P3');
 });
 it('has a title for an own planet that only the list of the empires has yet',()=>{const state=empire();state.planets=state.planets!.filter(p=>p.id==='casa');open(state);expect(within(screen.getByLabelText('Planeta de destino')).getByRole('option',{name:/6:0 · P3$/,hidden:true})).not.toHaveTextContent(/undefined|^ ·/);});
 it('says what a colony takes, and what is missing for it with the way to more people',()=>{
  mock.sky=system([free()]);const state=empire();state.population={...state.population,available:12};state.stocks.raw_ore=20;open(state,{mission:'COLONIZE',x:1,y:1,index:0});
  expect(sentence()).toBe('Fundar colônia em Q673-1 1 (1:1), com 20 habitantes e 120 de Ferrita bruta. Vão: 1 Horizon.');for(const line of screen.getAllByText(/^Faltam 8 de 20 habitantes livres\./))expect(within(line).getByRole('link',{name:'Aumentar população →',hidden:true})).toHaveAttribute('href','/development?section=population');
  expect(screen.getAllByText(/^Recursos insuficientes: Ferrita bruta \(100 faltando\)/)).toHaveLength(2);expect(screen.queryByText(/^Ainda não dá para fundar/)).toBeNull();cleanup();
  mock.sky=system([free({reason:'Astrofísica insuficiente: limite de colônias.'})]);const rich=empire();rich.population={...rich.population,available:20};open(rich,{mission:'COLONIZE',x:1,y:1,index:0});expect(screen.getAllByText('Ainda não dá para fundar aqui: Astrofísica insuficiente: limite de colônias.')).toHaveLength(2);expect(screen.queryByText(/^Faltam .+ habitantes/)).toBeNull();
 });
 it('says at the limit of colonies first that a hostile planet takes no colony',()=>{
  mock.sky=system([free({reason:'Astrofísica insuficiente: limite de colônias.',viability:undefined})].map(p=>({...p,viability:'HOSTILE',colonization:{...p.colonization,viability:'HOSTILE'}})));open(empire(),{mission:'COLONIZE',x:1,y:1,index:0});
  expect(screen.getAllByText('Ainda não dá para fundar aqui: Ambiente não suporta colonização atual. Astrofísica insuficiente: limite de colônias.')).toHaveLength(2);
 });
 it('says nothing about a colony where the planet has an owner, by the list or by the map',()=>{
  const price=/^Recursos insuficientes|^Ainda não dá para fundar/;for(const [draft,sky] of [[{target:'deles'},[{...system([free({reason:'Astrofísica insuficiente.'})])[0],x:9,y:9}]],[{x:1,y:1,index:0},system([{...free({reason:'Astrofísica insuficiente.'}),ownership:'OCCUPIED'}])]] as const){mock.sky=sky as object[];const state=empire([{id:'posto',ship_ids:['b'],x:9,y:9}]);state.stocks.raw_ore=20;open(state,{mission:'COLONIZE',...draft});expect(screen.queryByText(price)).toBeNull();cleanup();}
 });
 it('asks for no people where there are more than a colony takes',()=>{mock.sky=system([free({reason:null})]);const state=empire();state.population={...state.population,available:50};open(state,{mission:'COLONIZE',x:1,y:1,index:0});expect(sentence()).toContain('com 20 habitantes');expect(screen.queryByText(/habitantes livres/)).toBeNull();});
 it('takes the name of a planet from its own system',()=>{mock.sky=[{x:1,y:2,knowledge_level:'SURVEYED',planets:[{...free(),name:'Outro'}]},{x:2,y:1,knowledge_level:'SURVEYED',planets:[{...free(),name:'Terceiro'}]},...system([free()])];open(empire(),{mission:'COLONIZE',x:1,y:1,index:0});expect(sentence()).toContain('em Q673-1 1 (1:1)');});
 it('takes the name of a planet by its number, and only its number where the map has no planets of the system',()=>{
  mock.sky=system([free(),{...free(),planet_index:2,name:'Q673-1 3'}]);open(empire(),{mission:'COLONIZE',x:1,y:1,index:2});expect(sentence()).toContain('em Q673-1 3 (1:1)');cleanup();
  mock.sky=[{x:1,y:1,knowledge_level:'UNKNOWN'}];open(empire(),{mission:'COLONIZE',x:1,y:1,index:2});expect(sentence()).toBe('Fundar colônia no planeta 3 (1:1). Vão: 1 Horizon.');
 });
 it('is there also without a list of the own planets',()=>{const state=empire();state.planets=undefined;open(state,{mission:'MOVE',target:'deles'});expect(sentence()).toBe('Reposicionar a frota para o planeta 1 (9:9), de Rival. Vão: 1 Horizon.');});
 it('comes with the refusal of the server to tell about the universe',()=>{mock.universeFails=true;open(empire());expect(screen.getByRole('alert')).toHaveTextContent('Sem resposta do universo');});
 it('gives the way to more people beside a refusal of the server',async()=>{open(empire());step(/Lançamento/);mock.api.mockRejectedValueOnce(new Error('População disponível insuficiente.'));fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));expect(within(await screen.findByRole('alert')).getByRole('link',{name:'Aumentar população →'})).toHaveAttribute('href','/development?section=population');});
});

describe('no order goes before the screen knows its target',()=>{
 const calc=()=>screen.getByRole('button',{name:'Calcular missão'}),last=()=>sent('mission-preview').slice(-1)[0];
 it('a planet of a link waits for the list of the empires, and the order goes there and not to the old coordinates',async()=>{
  mock.waiting=true;const state=empire(),shown=open(state,{mission:'SURVEY',x:3,y:3},'target=deles&mission=RECON');step(/Lançamento/);expect(calc()).toBeDisabled();expect(send()).toBeDisabled();expect(saved().target).toBe('deles');expect(screen.queryByText(/^Destino:/)).toBeNull();
  mock.waiting=false;shown.rerender(view({...state}));await waitFor(()=>expect(calc()).toBeEnabled());await calculate();expect(last()).toMatchObject({target_planet_id:'deles',x:9,y:9});
 });
 it('a stellar unit waits for the list of the units, and the attack goes to it and not to the planet',async()=>{
  mock.contacts=[{id:'u1',owner_id:'rival',planet_id:'casa',state:'operational'}];mock.stellarWaits=true;const state=empire(),shown=open(state,{mission:'ATTACK',target:'casa',target_stellar_id:'u1'});step(/Lançamento/);expect(calc()).toBeDisabled();expect(send()).toBeDisabled();expect(saved().target_stellar_id).toBe('u1');
  mock.stellarWaits=false;shown.rerender(view({...state}));await waitFor(()=>expect(calc()).toBeEnabled());await calculate();expect(last()).toMatchObject({target_planet_id:'casa',target_stellar_id:'u1'});
 });
 it('a stellar unit that only a report knows waits for the reports',async()=>{
  mock.intelligence=[{id:'r',planet_id:'casa',planet_name:'Casa',coordinates:[0,0,1],at:NOW-60,expires_at:NOW+600,status:'CURRENT',quality:3,stellar_units:{status:'CONFIRMED',value:{u1:{state:'damaged',hp:9}}}}];
  mock.waiting=true;const state=empire(),shown=open(state,{mission:'ATTACK',target:'casa',target_stellar_id:'u1'});step(/Lançamento/);expect(calc()).toBeDisabled();expect(saved().target_stellar_id).toBe('u1');
  mock.waiting=false;shown.rerender(view({...state}));await waitFor(()=>expect(calc()).toBeEnabled());await calculate();expect(last()).toMatchObject({target_stellar_id:'u1'});
 });
 it('a stellar answer that fails does not keep the order back: what it would say leaves the choice',async()=>{
  mock.stellarFails=true;open(empire(),{mission:'ATTACK',target:'casa',target_stellar_id:'u1'});await waitFor(()=>expect(saved().target_stellar_id).toBe(''));expect(screen.getAllByText(/saiu da lista/)).toHaveLength(2);step(/Lançamento/);expect(calc()).toBeEnabled();cleanup();
  open(empire(),{mission:'TRANSPORT',target:'colonia',module_ids:['m1']});await waitFor(()=>expect(saved().module_ids).toEqual([]));step(/Lançamento/);expect(calc()).toBeEnabled();
 });
 it('a colony needs the number of a planet',async()=>{open(empire(),{mission:'COLONIZE',x:1,y:1,index:0});step(/Lançamento/);expect(calc()).toBeEnabled();await calculate();expect(last().planet_index).toBe(0);type('Índice','0');step(/Lançamento/);expect(calc()).toBeDisabled();type('Índice','2');expect(calc()).toBeEnabled();await calculate();expect(last().planet_index).toBe(1);});
 it('what the chosen mission does not use stops nothing',async()=>{
  mock.stellarWaits=true;open(empire(),{mission:'SURVEY',x:1,y:1,index:-1,target_stellar_id:'u1',module_ids:['m1']});step(/Lançamento/);expect(calc()).toBeEnabled();await calculate();expect(last()).toMatchObject({x:1,y:1,planet_index:null});expect(saved().target_stellar_id).toBe('u1');
 });
});

describe('an answer that comes late',()=>{
 const quote={eta_seconds:60,launch_fuel:20,fuel_id:'ion_fuel',cargo_capacity:1200,origin:[0,0],destination:[6,0],departure_at:NOW,arrival_at:NOW+60,return_at:null,threat:{status:'UNKNOWN',message:'Sem reconhecimento.'}};
 const calc=()=>screen.getByRole('button',{name:'Calcular missão'}),shown=()=>screen.queryByText(/^Tempo de viagem/);
 /** The next answer of the server waits until it is let go. */
 const late=()=>{let go=(_:unknown)=>{};mock.api.mockImplementationOnce(()=>new Promise(done=>{go=done;}));return (value:unknown=quote)=>act(async()=>{go(value);});};
 it('is not the calculation of an attack, which would leave without the stellar unit that is not read yet',async()=>{
  mock.contacts=[{id:'u1',owner_id:'rival',planet_id:'casa',state:'operational'}];mock.stellarWaits=true;const state=empire(),page=open(state,{mission:'MOVE',target:'casa',target_stellar_id:'u1'}),come=late();
  step(/Lançamento/);fireEvent.click(calc());expect(sent('mission-preview')[0]).toMatchObject({mission:'MOVE',target_planet_id:'casa'});type(/^Missão/,'ATTACK');await come();
  expect(shown()).toBeNull();expect(send()).toBeDisabled();fireEvent.click(send());expect(sent()).toEqual([]);expect(calc()).toBeDisabled();
  mock.stellarWaits=false;page.rerender(view({...state}));await waitFor(()=>expect(calc()).toBeEnabled());await calculate();fireEvent.click(send());await waitFor(()=>expect(sent()).toHaveLength(1));expect(sent()[0]).toMatchObject({mission:'ATTACK',target_planet_id:'casa',target_stellar_id:'u1'});
 });
 it('is not the calculation of the coordinates that were typed since',async()=>{
  open(empire(),{x:6,y:0});const come=late();step(/Lançamento/);fireEvent.click(calc());type('Coordenada X','2');await come();
  expect(shown()).toBeNull();expect(send()).toBeDisabled();expect(calc()).toBeEnabled();await calculate();expect(sent('mission-preview').map(({x})=>x)).toEqual([6,2]);
 });
 it('takes no second click on either button: one calculation and one order',async()=>{
  open(empire(),{});let come=late();step(/Lançamento/);fireEvent.click(calc());fireEvent.click(calc());expect(calc()).toBeDisabled();await come();expect(sent('mission-preview')).toHaveLength(1);
  come=late();expect(send()).toBeEnabled();fireEvent.click(send());fireEvent.click(send());expect(send()).toBeDisabled();expect(sent()).toHaveLength(1);await come({});await waitFor(()=>expect(saved().ids).toEqual([]));expect(sent()).toHaveLength(1);
 });
});

describe('a delivery of a draft',()=>{
 const project={id:'obra',x:1,y:-1,status:'building',completed_phases:1};
 beforeEach(()=>{mock.modules=[{id:'m1',kind:'control',status:'ready',current_planet_id:'casa'}];});
 it('goes to the place of its project, whatever the coordinates of the draft say',async()=>{
  mock.projects=[project];open(empire(),{mission:'STELLAR_DELIVERY',stellar_project_id:'obra',module_ids:['m1'],target:'deles',x:6,y:0});expect([value('Coordenada X'),value('Coordenada Y')]).toEqual(['1','-1']);await calculate();
  expect(screen.getByText(/^Entregar 20 de/)).toHaveTextContent('Entregar 20 de Ferrita bruta e 1 módulo (Controle) ao projeto estelar em 1:-1.');expect(sent('mission-preview')[0]).toMatchObject({stellar_project_id:'obra',target_planet_id:null,x:1,y:-1});expect(saved()).toMatchObject({x:1,y:-1});expect(screen.getByText(/^Esta missão não vai ao planeta de um império/)).toBeInTheDocument();
 });
 it('loses a project that has ended, once the list has come, and no order goes without one',async()=>{
  mock.projects=[{...project,status:'completed'}];mock.stellarWaits=true;const state=empire(),shown=open(state,{mission:'STELLAR_DELIVERY',stellar_project_id:'obra',module_ids:['m1']});expect(saved().stellar_project_id).toBe('obra');
  mock.stellarWaits=false;shown.rerender(view({...state}));await waitFor(()=>expect(saved().stellar_project_id).toBe(''));expect(within(screen.getByLabelText('Projeto de destino')).getAllByRole('option',{hidden:true})).toHaveLength(1);
  await calculate();expect(send()).toBeDisabled();expect(screen.getByLabelText('Revisão da missão')).toHaveTextContent('ao projeto que falta escolher');
 });
});

describe('the map is asked around a place from which it is known',()=>{
 const asked=()=>mock.asked.filter(query=>query.queryKey[0]==='galaxy').slice(-1)[0],centre=()=>{const query=asked();return query.enabled===false?undefined:query.queryKey.slice(1,3);};
 const at=(x:number,fleets:Parked[]=[],draft:object={})=>{cleanup();open(empire(fleets,['a','b','c']),{mission:'COLONIZE',x,y:0,index:3,...draft});return centre();};
 const far={id:'longe',ship_ids:['b'],x:20,fuel_reserve:9},post={id:'posto',ship_ids:['c'],x:11,fuel_reserve:9};
 it('for a colony: the home planet, else a fleet that stands near, else nobody',()=>{
  expect(at(2,[post])).toEqual([0,0]);expect(at(10,[far,post])).toEqual([11,0]);expect(at(10,[far])).toBeUndefined();expect(at(10,[{...post,status:'TRANSIT'}])).toBeUndefined();
 });
 it('two systems away in each direction, and no further',()=>{expect(at(2,[],{y:2})).toEqual([0,0]);expect(at(-2,[],{y:-2})).toEqual([0,0]);expect(at(2,[],{y:3})).toBeUndefined();expect(at(3,[],{y:2})).toBeUndefined();});
 it('the home planet is known by its mark, not by its place in the list, and without one the server chooses',()=>{
  const ask=(change:(s:State)=>void,x=2)=>{cleanup();const s=empire();change(s);open(s,{mission:'COLONIZE',x,y:0,index:3});return centre();};
  expect(ask(s=>s.planets!.reverse())).toEqual([0,0]);expect(ask(s=>{s.planets=s.planets!.filter(p=>!p.home);})).toEqual(ask(s=>{s.planets=undefined;}));expect(asked().enabled).not.toBe(false);
 });
 it('for other missions only when the sentence needs it, and never for a delivery',()=>{
  expect(at(2,[],{mission:'MOVE'})).toBeUndefined();step(/Lançamento/);expect(centre()).toEqual([0,0]);
  mock.projects=[{id:'obra',x:1,y:0,status:'building',completed_phases:1}];at(2,[],{mission:'STELLAR_DELIVERY',stellar_project_id:'obra'});step(/Lançamento/);expect(centre()).toBeUndefined();
 });
});

describe('the ships that are ready',()=>{
 it('are the same number in the planner and in Frotas when one is built between two answers of the server',()=>{
  vi.useFakeTimers();try{
   const state=empire([],['a','b']);state.ships.forEach(s=>{s.planet_id='casa';});state.ships[1].ready_at=NOW+5;
   const both=()=>[screen.getByText(/^01 · Composição da frota/).textContent!.match(/(\d+) prontas? neste planeta/)![1],screen.getByText(/^Prontas em /).textContent!.match(/: (\d+)/)![1]];
   render(view(state,'/fleets',<><OperationsView/><FleetsView/></>));fireEvent.click(screen.getByRole('button',{name:/^Naves sem frota/}));expect(both()).toEqual(['1','1']);
   act(()=>{vi.advanceTimersByTime(6_000);});expect(both()).toEqual(['2','2']);
  }finally{vi.useRealTimers();}
 });
 it('are counted alike in the planner and in Frotas: alone or in a parked fleet, and none that stands elsewhere',()=>{
  const state=empire([{id:'f',ship_ids:['b'],x:0},{id:'g',ship_ids:['c'],x:3,fuel_reserve:9},{id:'h',ship_ids:['d'],x:0,status:'TRANSIT'}],['a','b','c','d','e']);state.ships.forEach(s=>{s.planet_id=s.id==='e'?'colonia':['a','b'].includes(s.id)?'casa':null;if(s.id==='e')s.system_x=6;});
  open(state);expect(screen.getByText(/^01 · Composição da frota/)).toHaveTextContent('2 prontas neste planeta');expect(screen.getByText('Horizon · 2 prontas')).toBeInTheDocument();cleanup();
  render(view(state,'/fleets',<FleetsView/>));expect(screen.queryByText('Naves disponíveis')).toBeNull();fireEvent.click(screen.getByRole('button',{name:/^Naves sem frota, 2 naves/}));expect(screen.getByText(`Prontas em ${state.system.planet.name}: 2, com 1 de frotas paradas aqui.`)).toBeInTheDocument();
 });
 it.each<[string,number,number,()=>State]>([
  ['with all ships in a parked fleet',2,2,()=>empire([{id:'f',ship_ids:['a','b'],x:0,fuel_reserve:9}])],
  ['with one ship in no fleet',2,1,()=>empire([{id:'f',ship_ids:['b'],x:0,fuel_reserve:9}])],
  ['with none ready, all on their way',0,0,()=>empire([{id:'f',ship_ids:['a','b'],x:0,status:'TRANSIT',fuel_reserve:9}])],
  ['with none ready, all in assembly',0,0,()=>{const s=empire();s.ships.forEach(ship=>{ship.ready_at=NOW+60;});return s;}],
  ['with a fleet that only stands elsewhere',0,0,()=>empire([{id:'f',ship_ids:['a','b'],x:3,fuel_reserve:9}])],
  ['with no ship at all',0,0,()=>empire([],[])],
 ])('are the same number in the planner and in Frotas %s',(_,count,parked,make)=>{
  const state=make();state.ships.forEach(ship=>{ship.planet_id=state.fleets.some(f=>f.x||f.status==='TRANSIT')?null:'casa';});
  open(state,{ids:[]});expect(screen.getByText(/^01 · Composição da frota/)).toHaveTextContent(`· ${count} ${count===1?'pronta':'prontas'} neste planeta`);cleanup();
  render(view(state,'/fleets',<FleetsView/>));expect(screen.getByText(/^Prontas em /)).toHaveTextContent(new RegExp(`: ${count}${parked?`, com ${parked} de frotas paradas aqui`:''}\\.$`));
 });
 it('leave out a fleet that takes no order, in Frotas as in the planner',()=>{
  const state=empire([{id:'f',ship_ids:['b'],x:0,fuel_reserve:9}]);state.ships.forEach(ship=>{ship.planet_id='casa';});mock.missions=[{id:'m',fleet_id:'f',mission:'MOVE',due_at:NOW-60}];
  open(state);expect(screen.getByText(/^01 · Composição da frota/)).toHaveTextContent('· 1 pronta neste planeta');cleanup();render(view(state,'/fleets',<FleetsView/>));expect(screen.getByText(/^Prontas em /)).toHaveTextContent(/: 1\.$/);
 });
 it('are counted for each class alone',()=>{
  const state=empire([],['a','b','c']);state.ships[2].hull_id='wayfarer_hull';open(state,{ids:[]});expect(screen.getByText('Horizon · 2 prontas')).toBeInTheDocument();expect(screen.getByText('Wayfarer · 1 prontas')).toBeInTheDocument();
  type('Quantidade Wayfarer','1');step(/Lançamento/);expect(screen.getByText(/Vão:/)).toHaveTextContent(/Vão: 1 Wayfarer\.$/);
 });
 it('are free from the second at which they are built',()=>{const state=empire();state.ships[0].ready_at=NOW;expect(state.ships.filter(freeToGo(state,[],NOW))).toHaveLength(2);});
 it('are free only when built, not on their way and not held',()=>{
  const state=empire([{id:'f',ship_ids:['b'],status:'TRANSIT',fuel_reserve:9},{id:'g',ship_ids:['c'],fuel_reserve:9},{id:'h',ship_ids:['d'],fuel_reserve:9}],['a','b','c','d','e']);state.ships[4].ready_at=NOW+1;expect(state.ships.filter(freeToGo(state,['g'],NOW)).map(ship=>ship.id)).toEqual(['a','d']);
 });
});
