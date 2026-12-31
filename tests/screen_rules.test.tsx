import {readFileSync,existsSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {ShipyardView} from '../frontend/src/views/ShipyardView';
import {FleetsView} from '../frontend/src/views/FleetsView';
import {assemblySeconds,fuelTo} from '../frontend/src/views/serverRules';
import {ReportsBoard} from '../frontend/src/universe/relations/ReportsBoard';
import {BattleDetails} from '../frontend/src/universe/BattleDetails';
import {VISUAL_ASSETS} from '../frontend/src/visual/AssetRegistry';
import {duration} from '../frontend/src/app/format';
import type {BattleReport} from '../frontend/src/universe/defenseTypes';
import type {Universe} from '../frontend/src/universe/types';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';
const mock=vi.hoisted(()=>({berths:{} as Record<string,string[]>}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:vi.fn()}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()}),useQuery:()=>({}),useQueries:({queries}:{queries:{queryKey:string[]}[]})=>queries.map(({queryKey})=>({data:{defenses:{ships:(mock.berths[queryKey[1]]??[]).map(id=>({id}))}}}))}));
vi.mock('../frontend/src/components/ships/ShipPreview',()=>({ShipPreview:({action}:{action?:React.ReactNode})=>action??null}));
afterEach(()=>{cleanup();mock.berths={};});
const serverCatalog=rules.catalog as unknown as Catalog,catalog={...apiCatalog,technologies:rules.catalog.technologies.map(t=>({...t,unlocks:[]}))} as unknown as Catalog;
const show=(view:React.ReactNode,state:State)=>render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:state.active_planet?.id,setFeedback:vi.fn(),execute:vi.fn()}}/>}><Route path="/" element={view}/></Route></Routes></MemoryRouter>);

describe('numbers before an order are those of the server',()=>{
 it('gives the time of assembly at each speed and bonus',()=>{
  for(const c of rules.assembly)expect(assemblySeconds(serverCatalog,{speed:c.speed,empire_levels:c.levels} as unknown as State,serverCatalog.ships.find(h=>h.id===c.hull)!),`${c.hull} ${c.speed}`).toBeCloseTo(c.seconds,5);
 });
 it('gives the fuel of the way home',()=>{
  for(const c of rules.fuel)expect(fuelTo(serverCatalog,{ships:c.ships,empire_levels:c.levels} as unknown as State,{x:c.x,y:c.y,ship_ids:c.ships.map(s=>s.id)} as Fleet,{x:0,y:0})).toBe(c.fuel);
 });
 it('shows the time of a fast universe in the Estaleiro and in the comparison',()=>{
  const state={...planetSnapshot(),speed:600,empire_levels:{orbital_engineering:3}};show(<ShipyardView/>,state);
  const hull=catalog.ships.find(h=>h.name===screen.getByRole('heading',{level:2,name:/./}).textContent)!,time=duration(hull.duration/1.15/600);
  expect(within(screen.getByLabelText('Montagem')).getByText('Montagem').nextSibling).toHaveTextContent(time);
  fireEvent.click(screen.getByRole('button',{name:/Comparar/}));expect(within(screen.getByRole('dialog')).getAllByText(time).length).toBeGreaterThan(0);
 });
});

describe('a fleet that cannot come home',()=>{
 const world=(id:string,x:number,y=0)=>({id,name:`Mundo ${id}`,x,y,planet_index:0,population_total:1,home:id==='casa'});
 function mount(reserve:number,at:[number,number],worlds:ReturnType<typeof world>[],active='casa'){
  const base=planetSnapshot(),ship={...base.ships[0],id:'nave',ready_at:0,hull_id:'scout_hull',mass:10,propulsion_id:catalog.propulsion[0].id,fuel_id:catalog.fuels[0].id};
  const state={...base,empire_levels:{},planets:worlds,active_planet:{id:active,planet_index:0,home:true},ships:[ship],fleets:[{id:'frota',name:'f',origin_planet_id:'casa',ship_ids:['nave'],status:'ARRIVED',mission:'MOVE',operation:'MOVE',x:at[0],y:at[1],destination_x:at[0],destination_y:at[1],eta:0,propulsion:ship.propulsion_id,mode:'NORMAL',fuel_cost:1,fuel_reserve:reserve,departure_at:0,arrival_at:1}]} as unknown as State;
  const need=(x:number,y=0)=>fuelTo(catalog,state,state.fleets[0],{x,y})!;return {state,need,open:(fuel=reserve)=>{state.fleets[0].fuel_reserve=fuel;show(<FleetsView/>,state);}};
 }
 const back=()=>screen.getByRole('button',{name:'Retornar à origem'}),next=()=>screen.getByRole('link',{name:/Nova missão/}).getAttribute('href');
 it('may return with exactly the fuel that the server asks for',()=>{const f=mount(0,[6,0],[world('casa',0)]);f.open(f.need(0));expect(back()).toBeEnabled();expect(screen.queryByText(/Falta combustível/)).toBeNull();});
 it('names an own planet that the fuel reaches, and plans the way there',()=>{
  const f=mount(0,[6,0],[world('casa',0),world('perto',5)]);f.open(f.need(0)-1);
  expect(back()).toBeDisabled();expect(screen.getByText('Falta combustível para voltar.')).toBeInTheDocument();expect(screen.getByText('O combustível dá para reforçar Mundo perto (5:0).')).toBeInTheDocument();expect(next()).toContain('&mission=REINFORCE&target=perto');
 });
 it('asks for a second fleet only where that brings fuel',()=>{
  const two=mount(0,[6,0],[world('casa',0),world('perto',5)]);two.open();expect(screen.getByText(/Mande outra frota de Mundo casa.*leve as duas a Mundo perto/)).toBeInTheDocument();cleanup();
  mount(0,[6,0],[world('casa',0)]).open();expect(screen.getByText(/Pesquise Economia de combustível/)).toBeInTheDocument();expect(screen.getByText(/a frota tem 0\./)).toBeInTheDocument();
 });
 it('says where the fuel comes from when it stands on an own planet',()=>{
  mock.berths={perto:['nave']};const worlds=[world('casa',0),world('perto',5)];
  mount(0,[5,0],worlds).open();expect(screen.getByText('Selecione Mundo perto em Planeta atual: a nova missão usa o combustível de Mundo perto.')).toBeInTheDocument();cleanup();
  mount(0,[5,0],worlds,'perto').open();expect(screen.getByText('A nova missão usa o combustível de Mundo perto.')).toBeInTheDocument();expect(next()).toContain('target=casa');cleanup();
  mock.berths={casa:['nave']};mount(0,[0,0],worlds).open();expect(screen.getByText('Já está na origem.')).toBeInTheDocument();expect(back()).toBeDisabled();
 });
 it('asks for another planet first when the fleet stands on none of the selected system',()=>{const f=mount(0,[5,0],[world('casa',0),world('perto',5)],'perto');f.open(f.need(5));expect(screen.getByText(/^Selecione um planeta de outro sistema\. O combustível dá para reforçar Mundo perto/)).toBeInTheDocument();});
});

describe('the report of a bombardment',()=>{
 // Recorded from GET /api/universe after a real bombardment: no names, no coordinates and no ammunition in it.
 const recorded={at:1798750469.578257,kind:'stellar_bombardment',loot:{},outcome:'resolved',attacker:'norte',defender:'sul',planet_id:'181c3510-1488-4643-add1-18c76248e802',technology:{attacker:{}},hull_damage:0,defenses_after:[],defenses_before:[],shield_absorbed:0,infrastructure_losses:{processor:1}} as unknown as BattleReport;
 const universe=(battle:BattleReport,known=true)=>({empire_id:'norte',battles:[battle],players:known?[{id:'norte',name:'almirante_norte',planets:[]},{id:'sul',name:'almirante_sul',planets:[{id:recorded.planet_id,x:-1,y:-1,index:0}]}]:[]}) as unknown as Universe;
 const open=(battle:BattleReport,worlds?:{id:string;name:string}[],known=true)=>{render(<MemoryRouter><ReportsBoard universe={universe(battle,known)} worlds={worlds} catalog={catalog} now={0}/></MemoryRouter>);fireEvent.click(screen.getByRole('tab',{name:/^Batalhas/}));const card=screen.getByRole('button',{name:/Bombardeio concluído/}).textContent;fireEvent.click(screen.getByRole('button',{name:'Abrir relatório'}));return {card,dialog:screen.getByRole('dialog').textContent};};
 it('names the planet that the server names',()=>{const {card,dialog}=open({...recorded,planet_name:'Z457-2 1'});expect(card).toContain('Z457-2 1');expect(dialog).toContain('Planeta: Z457-2 1 · -1:-1:0');});
 it('opens as the server sends it: the name for the owner, the coordinates for the attacker',()=>{
  const own=open(recorded,[{id:recorded.planet_id,name:'Z457-2 1'}]);expect(own.card).toContain('Z457-2 1');expect(own.dialog).toContain('Planeta: Z457-2 1 · -1:-1:0');expect(own.dialog).toContain('almirante_norte → almirante_sul');expect(own.dialog).not.toContain('Munição restante');cleanup();
  const other=open(recorded);expect(other.card).toContain('Planeta -1:-1:0');expect(other.dialog).toContain('Planeta: -1:-1:0');
 });
 it('shows no piece of an id when nothing is known',()=>{
  const {card,dialog}=open(recorded,undefined,false);expect(card).toContain('Planeta não informado');expect(dialog).toContain('Planeta: não informado');expect(card!+dialog).not.toContain('181c3510');cleanup();
  render(<BattleDetails battle={recorded} catalog={catalog}/>);expect(screen.getByRole('button')).toHaveTextContent('Bombardeio estelar');
 });
});

describe('phones and files',()=>{
 const css=readFileSync('frontend/src/pixel-command/master/phone.css','utf8');
 it('breaks a long planet into two lines and keeps the room of a refusal',()=>{
  expect(css).toMatch(/\.px-mission-destination [^{]*label>select\{[^}]*white-space:normal/);expect(css).toMatch(/\.ux-warning\+\.px-mission-planner \.tabs\{min-height:0;margin-block:0/);
 });
 it('has rules for 640x360, walks both small sizes, and says why the doctrines are short',()=>{
  expect(css).toContain('@media(min-width:560px) and (max-height:380px)');expect(css).toContain('stand beside their label, to save height. */');
  const flow=readFileSync('scripts/visual-qa/phone-flow.cjs','utf8');expect(flow).toContain('[667,375],[640,360]');
 });
 it('keeps only models that are registered',()=>{
  expect(Object.keys(VISUAL_ASSETS)).toEqual(['scout_hull']);expect(existsSync('frontend/assets/models/orbital_shipyard.glb')).toBe(false);
  for(const asset of Object.values(VISUAL_ASSETS))expect(existsSync(asset.path.replace('/static/','frontend/assets/'))).toBe(true);
 });
});
