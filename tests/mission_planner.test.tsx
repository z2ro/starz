import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {Activities,CostBlock,Costs} from '../frontend/src/universe/ExperienceUI';
import {fuelAfter,fuelTo,leaveTogether,staysBehind} from '../frontend/src/views/serverRules';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';

const NOW=1_800_000_000,FAILED='A última ordem não pôde ser concluída. Tente chamar a frota de volta; se o servidor recusar, avise o administrador.';
const mock=vi.hoisted(()=>({api:vi.fn(),missions:[] as object[],operations:[] as object[],contacts:[] as object[],asked:[] as {queryKey:unknown[];enabled?:boolean}[],/** The first answer about the universe is still on its way. */waiting:false}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn().mockResolvedValue(undefined)}),useQuery:(query:{queryKey:unknown[];enabled?:boolean})=>{
 mock.asked.push(query);if(query.enabled===false)return {};const [key]=query.queryKey;if(mock.waiting&&key==='universe')return {};
 return {data:key==='stellar'?{projects:[],modules:[],contacts:mock.contacts,module_cargo:50}:key==='stellar-custody'?{operations:mock.operations}:{fleet_limit:2,missions:mock.missions,intelligence:[],players:[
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
const view=(state:State)=><MemoryRouter initialEntries={['/fleets?plan=1']}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'casa',setFeedback:vi.fn()}}/>}><Route path="/fleets" element={<OperationsView/>}/></Route></Routes></MemoryRouter>;
const open=(state:State,draft:object={})=>{sessionStorage.setItem('starz.mission.casa',JSON.stringify({ids:['a'],mission:'MOVE',target:'',x:6,y:0,...draft}));return render(view(state));};
const answer=(more:object={})=>mock.api.mockResolvedValue({eta_seconds:60,launch_fuel:20,fuel_id:'ion_fuel',cargo_capacity:1200,origin:[0,0],destination:[6,0],departure_at:NOW,arrival_at:NOW+60,return_at:null,threat:{status:'UNKNOWN',message:'Sem alvo planetário.'},...more});
const step=(name:RegExp)=>fireEvent.click(screen.getByRole('tab',{name}));
const calculate=async()=>{step(/Lançamento/);fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));await screen.findByText(/^Tempo de viagem/);return screen.getByLabelText('Revisão da missão');};
const send=()=>screen.getByRole('button',{name:/^Confirmar envio/});
beforeEach(()=>{answer();});
afterEach(()=>{cleanup();sessionStorage.clear();Object.assign(mock,{missions:[],operations:[],contacts:[],asked:[],waiting:false});mock.api.mockReset();});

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
  expect(names()).toEqual(['Alvo planetário','0:0:1 · Operacional','6:0:2 · Danificado']);expect(screen.queryByText(/^Unidade de /)).toBeNull();
  fireEvent.change(screen.getByLabelText('Unidade estelar alvo'),{target:{value:'bbbbbbbb1'}});expect(screen.getByText(/^Unidade de Outro\./)).toBeInTheDocument();
 });
 it('numbers the units that would read the same',()=>{
  mock.contacts=[unit('1','rival','casa','operational'),unit('2','rival','casa','damaged'),unit('3','rival','casa','operational')];open(empire(),{mission:'RECON'});
  expect(names().slice(1)).toEqual(['0:0:1 · Operacional · 1','0:0:1 · Danificado','0:0:1 · Operacional · 2']);
 });
 it('says where a chosen unit is that is not in the list, without its id',()=>{open(empire(),{mission:'ATTACK',target:'deles',target_stellar_id:'cccccccc1'});expect(names()[1]).toBe('Alvo selecionado · 9:9:0');});
 it('is said beside the mission, before the coordinates',()=>{
  open(empire(),{x:-1,y:1});step(/Destino/);const line=()=>screen.getByText(/^Destino:/);expect(line()).toHaveTextContent(/^Destino: sistema -1:1\.$/);
  // Right after the first field, so that it stands on the first page.
  expect([...document.querySelectorAll('.px-mission-destination [data-content-block]')].findIndex(block=>block.contains(line()))).toBe(1);
  fireEvent.change(screen.getByLabelText('Coordenada X'),{target:{value:'4'}});expect(line()).toHaveTextContent('Destino: sistema 4:1.');
  fireEvent.change(screen.getByLabelText(/^Missão/),{target:{value:'COLONIZE'}});expect(line()).toHaveTextContent('Destino: sistema 4:1, planeta 0.');
  fireEvent.change(screen.getByLabelText('Planeta de destino'),{target:{value:'deles'}});expect(line()).toHaveTextContent('Destino: Rival · 9:9:0.');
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
  open(far(20+need));await calculate();expect(screen.queryByText(/Falta combustível/)).toBeNull();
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
