import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {CostBlock,Costs} from '../frontend/src/universe/ExperienceUI';
import {fuelAfter,fuelTo} from '../frontend/src/views/serverRules';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';

const NOW=1_800_000_000,FAILED='A última ordem não pôde ser concluída. Tente chamar a frota de volta; se o servidor recusar, avise o administrador.';
const mock=vi.hoisted(()=>({api:vi.fn(),missions:[] as object[],operations:[] as object[],contacts:[] as object[],asked:[] as {queryKey:unknown[];enabled?:boolean}[]}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn().mockResolvedValue(undefined)}),useQuery:(query:{queryKey:unknown[];enabled?:boolean})=>{
 mock.asked.push(query);if(query.enabled===false)return {};const [key]=query.queryKey;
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
afterEach(()=>{cleanup();sessionStorage.clear();Object.assign(mock,{missions:[],operations:[],contacts:[],asked:[]});mock.api.mockReset();});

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
  mock.missions=[order('f'),order('g',NOW+60)];open(empire([{id:'f',ship_ids:['a']},{id:'g',ship_ids:['b']}]),{ids:['a','b']});
  expect(screen.getByText('Horizon · 1 prontas')).toBeInTheDocument();expect(amount()).toHaveValue(1);expect(screen.getAllByText(FAILED)).toHaveLength(1);
 });
 it('comes after a ship that will be ready',()=>{mock.missions=[order('f')];const s=empire([{id:'f',ship_ids:['a']}]);s.ships[1].ready_at=NOW+50;open(s);expect(amount().closest('label')).toHaveTextContent('Em montagem: pronta em 50s');});
 it('is asked for only while a fleet stands',()=>{open(empire());expect(mock.asked.filter(q=>q.queryKey[1]==='orders'||q.queryKey[0]==='stellar-custody').every(q=>q.enabled===false)).toBe(true);cleanup();open(empire([{id:'f',ship_ids:['a']}]));expect(mock.asked.at(-1)).toBeDefined();expect(mock.asked.some(q=>q.queryKey[1]==='orders'&&q.enabled)).toBe(true);});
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
