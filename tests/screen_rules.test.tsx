import {readFileSync,existsSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {ShipyardView} from '../frontend/src/views/ShipyardView';
import {FleetsView} from '../frontend/src/views/FleetsView';
import {apiRequest} from '../frontend/src/api/client';
import {EconomyView,flowOf} from '../frontend/src/views/EconomyView';
import {assemblySeconds,berthsToAsk,fuelTo,pacesOf,repairRate,setAside,stranded} from '../frontend/src/views/serverRules';
import {ReportsBoard} from '../frontend/src/universe/relations/ReportsBoard';
import {BattleDetails} from '../frontend/src/universe/BattleDetails';
import {VISUAL_ASSETS} from '../frontend/src/visual/AssetRegistry';
import {coverage,duration,fmt,nominalRate,storeFull} from '../frontend/src/app/format';
import type {BattleReport} from '../frontend/src/universe/defenseTypes';
import type {Universe} from '../frontend/src/universe/types';
import type {Catalog,Fleet,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import apiCatalog from './fixtures/fleet-api-catalog.json';
import rules from './fixtures/screenRules.json';
const mock=vi.hoisted(()=>({berths:{} as Record<string,string[]>,waiting:[] as string[],held:[] as string[],custody:[] as object[],universe:{} as unknown,orders:{1:[]} as Record<number,{fleet_id:string;due_at:number}[]>}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:vi.fn()}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()}),useQuery:({queryKey}:{queryKey:string[]})=>queryKey[0]==='stellar-custody'?{data:{operations:mock.held.map(fleet_id=>({status:'returning',held_reason:'x',fleet_id})).concat(mock.custody as never[])}}:queryKey[1]==='orders'?{data:mock.orders[Number(queryKey[2])]&&{missions:mock.orders[Number(queryKey[2])]}}:{data:mock.universe},useQueries:({queries}:{queries:{queryKey:string[]}[]})=>queries.map(({queryKey})=>mock.waiting.includes(queryKey[1])?{}:{data:{defenses:{ships:(mock.berths[queryKey[1]]??[]).map(id=>({id}))}}})}));
vi.mock('../frontend/src/components/ships/ShipPreview',()=>({ShipPreview:({action}:{action?:React.ReactNode})=>action??null}));
afterEach(()=>{cleanup();Object.assign(mock,{berths:{},waiting:[],held:[],custody:[],universe:{},orders:{1:[]}});sessionStorage.clear();});
const serverCatalog=rules.catalog as unknown as Catalog,catalog={...apiCatalog,technologies:rules.catalog.technologies.map(t=>({...t,unlocks:[]}))} as unknown as Catalog;
const show=(view:React.ReactNode,state:State)=>render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:state.active_planet?.id,setFeedback:vi.fn(),execute:vi.fn()}}/>}><Route path="/" element={view}/></Route></Routes></MemoryRouter>);

describe('what a planet makes in a minute is what the server adds',()=>{
 const cases=rules.minute.map(c=>({...c,name:`${c.planet} at ${c.state.speed}`,state:c.state as unknown as State}));
 const planet=(name:string,speed=1)=>structuredClone(cases.find(c=>c.planet===name&&c.state.speed===speed)!);
 const flow=(state:State,id:string)=>flowOf({...catalog,districts:state.economic_districts},state,id);
 const open=(state:State)=>{const base=planetSnapshot();return show(<EconomyView/>,{...base,...state,capacities:{...base.capacities,...state.capacities},economic_districts:state.economic_districts.map(d=>({...catalog.districts.find(x=>x.id===d.id)!,...d}))});};
 /** The stock that does not last a minute, and with it what the screen cannot know. */
 const doubtful:Record<string,string[]>={'no volatiles':['volatiles'],'small plant, less than a minute':['refined_alloy'],'small plant, settled':['refined_alloy']};
 it.each(cases)('counts the balance of each stock: $name',({planet,state,gained})=>{
  for(const [id,real] of Object.entries(gained)){
   const {made,used,net,lacks}=flow(state,id),near=Math.max(.02,Math.abs(real)*1e-5);
   if(net!==undefined)expect(Math.abs(net-real),`${id}: ${net} ${real}`).toBeLessThan(near);
   // The screen does not say a balance that it cannot know, and its "até" holds.
   else{expect(lacks).toEqual(doubtful[planet]);expect(real).toBeLessThan(made+near);expect(real).toBeGreaterThan(-used-near);}
  }
 });
 it('works at the pace of the server in chains of recipes, with full and empty stocks',()=>{
  for(const [index,{plants,empty,full,paces}] of rules.paces.entries()){
   const made=pacesOf(plants as unknown as Parameters<typeof pacesOf>[0],id=>empty.includes(id as never),id=>full.includes(id as never));
   for(const [id,pace] of Object.entries(paces as Record<string,number>))expect(made[id],`${index}: ${id}`).toBeCloseTo(pace,6);
  }
 });
 it('does not say "Processando" on a plant that stands still because what it makes is full and nobody uses it',()=>{
  const {state}=planet('full, a plant that stands still');open(state);
  for(const name of [/infraestrutura Processador/,/infraestrutura Manufatura/])expect(screen.getByRole('button',{name})).toHaveTextContent('Armazém cheio');
  expect(screen.queryByText('Processando')).toBeNull();
  expect(screen.getByLabelText('Saldo de Ferrita bruta')).toHaveTextContent('armazém cheio');
  fireEvent.click(screen.getByRole('button',{name:/infraestrutura Processador/}));expect(screen.getByLabelText('Detalhe da infraestrutura')).toHaveTextContent('Parado: o armazém do que ele produz está cheio.');
 });
 it('says "Processando" while one product has room, although the other is full',()=>{
  const {state}=planet('alloy full, a plant that works');open(state);
  for(const name of [/infraestrutura Processador/,/infraestrutura Manufatura/])expect(screen.getByRole('button',{name})).toHaveTextContent('Processando');
 });
 it.each(cases)('counts the repair of the docked ships: $name',({state,repaired})=>expect(repairRate(state)).toBeCloseTo(repaired,5));
 it('takes a missing speed for the designed pace',()=>{
  const {state}=planet('enough'),{speed:_,...rest}=state,without=rest as State;
  for(const id of Object.keys(state.stocks)){expect(flow(without,id)).toEqual(flow(state,id));expect(nominalRate(catalog,without,id)).toBe(nominalRate(catalog,state,id));expect(nominalRate(catalog,{...state,speed:60},id)).toBeCloseTo(60*nominalRate(catalog,state,id),6);}
  expect(repairRate(without)).toBe(2);
 });
 it.each([[1,'1'],[60,'60'],[undefined,'1']])('writes the flow of a product and its parts at the speed %s',(speed,text)=>{
  const {state}=planet('enough');state.speed=speed;open(state);
  fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Combustível iônico'}));
  const detail=screen.getByLabelText('Detalhe do recurso');
  expect(within(detail).getByLabelText('Estoque e fluxo')).toHaveTextContent(`Saldo+${text}/minProdução+${text}/min`);
  expect(within(detail).getByText('Produtores').closest('section')).toHaveTextContent(`+${text}/min`);
  fireEvent.click(screen.getByRole('button',{name:/Selecionar infraestrutura .*ombustível/}));
  expect(screen.getByLabelText('Detalhe da infraestrutura')).toHaveTextContent(`+${text}/min`);
 });
 it('counts the time until a stock is empty at the real speed',()=>{
  const {state}=planet('enough');state.districts.ore_extractor=0;state.stocks.raw_ore=1000;
  for(const speed of [1,60]){state.speed=speed;const {net}=flow(state,'raw_ore');expect(net).toBeLessThan(0);open(state);
   fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Ferrita bruta'}));expect(screen.getByText('Esgota em').parentElement).toHaveTextContent(`~${duration(1000/-net!*60)}`);cleanup();}
 });
 it('says what slows the planet down, once in each detail',()=>{
  open(planet('no energy').state);expect(screen.getAllByText(/^Falta energia: tudo neste planeta trabalha a 14%/)).toHaveLength(1);cleanup();
  open(planet('no workers').state);expect(screen.getAllByText(/^Faltam trabalhadores: tudo neste planeta trabalha a \d+%/)).toHaveLength(1);cleanup();
  open(planet('enough').state);expect(screen.queryByText(/tudo neste planeta trabalha a/)).toBeNull();
 });
 it('counts a processor that gets only what is made of its raw material',()=>{
  const {state,gained}=planet('no ore');open(state);
  expect(screen.getByLabelText('Saldo de Liga refinada')).toHaveTextContent(`+${fmt(gained.refined_alloy,2)}/min`);expect(screen.getByLabelText('Saldo de Ferrita bruta')).toHaveTextContent('+0/min');expect(screen.queryByText(/até/)).toBeNull();
 });
 it('says "até" and no balance while several share the raw material that is missing',()=>{
  const {state}=planet('no volatiles');open(state);
  expect(screen.getByLabelText('Saldo de Liga refinada')).toHaveTextContent('pode faltar Voláteis');
  expect(screen.getByLabelText('Saldo de Voláteis')).toHaveTextContent('+0/min');
  fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Liga refinada'}));
  const detail=screen.getByLabelText('Detalhe do recurso');expect(detail).toHaveTextContent(/Saldo—Produçãoaté \+/);expect(detail).toHaveTextContent('O estoque de Voláteis pode não durar um minuto. Sem estoque, as instalações usam só o que o planeta produz na hora, por isso “até”.');
 });
 it('counts nothing for a processor that stands still',()=>{const {state}=planet('no ore, no extractor');expect(flow(state,'refined_alloy')).toMatchObject({made:0,used:0,net:0,madeMost:false,usedMost:false});});
 it.each([[1,'full'],[60,'full'],[1,'full, two depots'],[60,'full, two depots']])('adds nothing to a full store, and says it at each place: speed %s, %s',(speed,name)=>{
  const {state}=planet(name,speed);open(state);
  expect(document.querySelector('[data-tech-id="district:ore_extractor"]')).toHaveTextContent('Extraindo');const plant=document.querySelector('[data-tech-id="district:processor"]')!;expect(plant).toHaveTextContent('Armazém cheio');expect(plant).toHaveAttribute('data-starved','true');
  const stocks=[...document.querySelectorAll('.economy-resource')];expect(stocks).toHaveLength(6);for(const node of stocks){expect(node).toHaveAttribute('data-full','true');expect(node.querySelector('.economy-net')).toHaveTextContent('armazém cheio');expect(node).not.toHaveTextContent('/min');}
  fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Liga refinada'}));const detail=screen.getByLabelText('Detalhe do recurso');
  expect(detail).toHaveTextContent('Armazém cheio: o estoque não aumenta mais');expect(detail).toHaveTextContent('Saldo+0/minProdução—Consumo—');expect(within(detail).getByText('Produtores').closest('section')).toHaveTextContent(/Processador de materiaisarmazém cheio$/);
  fireEvent.click(document.querySelector('[data-tech-id="district:ore_extractor"]')!);expect(screen.getByText('Fluxo').closest('section')).toHaveTextContent(/armazém cheio$/);
 });
 it.each([1,60])('says "até" and no balance for a plant that a smaller plant feeds, at the speed %s',speed=>{
  const {state}=planet('small plant, settled',speed);open(state);
  for(const name of ['Liga refinada','Componentes'])expect(screen.getByLabelText(`Saldo de ${name}`)).toHaveTextContent(/^pode faltar Liga refinada$/);
  expect(screen.getByLabelText('Saldo de Ferrita bruta')).toHaveTextContent('/min');
  const alloy=screen.getByRole('button',{name:'Selecionar recurso Liga refinada'}),[made,used]=[...alloy.querySelectorAll('em')].map(e=>e.textContent);expect(made).toMatch(/^\+/);expect(used).toMatch(/^até −/);
  expect(screen.getByRole('button',{name:'Selecionar recurso Componentes'}).querySelector('em')!.textContent).toMatch(/^até \+/);
  fireEvent.click(alloy);const input=screen.getByLabelText('Detalhe do recurso');expect(input).toHaveTextContent(/Consumoaté −/);expect(within(input).getByText('Processadores').closest('section')).toHaveTextContent(/até −/);
  fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Componentes'}));const detail=screen.getByLabelText('Detalhe do recurso');
  expect(detail).toHaveTextContent(/Saldo—Produçãoaté \+/);expect(within(detail).getByText('Produtores').closest('section')).toHaveTextContent(/Manufatura.*até \+/);
  fireEvent.click(document.querySelector('[data-tech-id="district:manufacturing"]')!);const plant=screen.getByLabelText('Detalhe da infraestrutura');
  expect(plant).toHaveTextContent('O estoque de Liga refinada pode não durar um minuto.');expect(within(plant).getByText('Fluxo').closest('section')).toHaveTextContent(/até −.*até \+/);cleanup();
  open(planet('small plant, a minute of alloy',speed).state);expect(screen.queryByText(/até/)).toBeNull();
 });
 it('writes no decimals from a thousand a minute on',()=>{
  const {state,gained}=planet('small plant, a minute of alloy',60);open(state);
  expect(screen.getByLabelText('Saldo de Liga refinada').textContent).toBe(`−${fmt(-gained.refined_alloy)}/min`);expect(screen.getByLabelText('Saldo de Componentes').textContent).toBe(`+${fmt(gained.components)}/min`);cleanup();
  const slow=planet('small plant, a minute of alloy');open(slow.state);expect(screen.getByLabelText('Saldo de Componentes').textContent).toBe(`+${fmt(slow.gained.components,2)}/min`);
 });
 it.each([[1,'2'],[60,'120'],[undefined,'2']])('writes the repair at the speed %s',(speed,text)=>{
  const {state}=planet('enough'),base=planetSnapshot();state.speed=speed;
  show(<FleetsView/>,{...base,...state,capacities:{...base.capacities,...state.capacities},ships:[{id:'one',hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:1,ready_at:0}],fleets:[]} as State);
  expect(screen.getByText(/HP\/s/)).toHaveTextContent(`(nível 1) recupera ${text} HP/s no total`);
 });
 it('says why no hull is repaired',()=>{
  const base=planetSnapshot(),ships=[{id:'one',hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:1,ready_at:0}];
  show(<FleetsView/>,{...base,ships,fleets:[],districts:{}} as unknown as State);expect(screen.getByText(/Este planeta não tem Estaleiro orbital/)).toBeTruthy();cleanup();
  show(<FleetsView/>,{...base,ships,fleets:[],districts:{orbital_shipyard:1},capacities:{...base.capacities,energy_coverage:0}} as unknown as State);expect(screen.getByText(/está parado: sem energia ou trabalhadores/)).toBeTruthy();
 });
 it('has the worst share of energy and workers',()=>expect(coverage({capacities:{energy_coverage:.5,workforce_coverage:.25}} as State)).toBe(.25));
});
describe('a number without "até" holds for a minute',()=>{
 // Each level moves 10 a minute. `turn` and `back` feed each other.
 const recipes:Record<string,[Record<string,number>,Record<string,number>]>={mine:[{},{raw_ore:10}],smelter:[{raw_ore:10},{refined_alloy:10}],works:[{refined_alloy:10},{components:10}],kiln:[{raw_ore:10},{ion_fuel:10}],blend:[{raw_ore:10,volatiles:10},{ion_fuel:10}],twin:[{raw_ore:10},{refined_alloy:10,components:10}],turn:[{x:10},{y:10}],back:[{y:10},{x:10}],burner:[{raw_ore:10},{}],pit:[{},{raw_ore:7}],crusher:[{raw_ore:6},{refined_alloy:6}],vein:[{},{raw_ore:11}],mill:[{raw_ore:7},{refined_alloy:7}],forge:[{refined_alloy:10},{x:10}]};
 const ids=['raw_ore','volatiles','refined_alloy','components','ion_fuel','x','y'];
 const flow=(districts:Record<string,number>,stocks:Record<string,number>,id:string,speed=1)=>flowOf({...catalog,districts:Object.entries(recipes).map(([key,[processing,production]])=>({id:key,name:key,processing,production})) as unknown as Catalog['districts']},
  {districts,stocks:{...Object.fromEntries(ids.map(key=>[key,500])),...stocks},speed,storage:Object.fromEntries(ids.map(key=>[key,1000])),capacities:{energy_coverage:1,workforce_coverage:1}} as unknown as State,id);
 const sure=(made:number,used:number,net:number)=>({made,used,net,madeMost:false,usedMost:false,full:false,lacks:[],fills:[]});
 it('knows who gets an input without stock only while one takes it or there is enough',()=>{
  expect(flow({mine:1,smelter:2},{raw_ore:0},'refined_alloy')).toEqual(sure(10,0,10));
  expect(flow({mine:1,smelter:2,kiln:2},{raw_ore:0},'refined_alloy')).toMatchObject({madeMost:true,lacks:['raw_ore']});
  expect(flow({mine:1,smelter:2,kiln:2},{raw_ore:0},'raw_ore')).toEqual(sure(10,10,0));
  expect(flow({mine:5,smelter:2,kiln:2},{raw_ore:0},'raw_ore')).toEqual(sure(50,40,10));
  expect(flow({mine:1,smelter:2},{},'raw_ore')).toEqual(sure(10,20,-10));
  // The smelter stands still with a full store, so the kiln is alone.
  expect(flow({mine:1,smelter:2,kiln:2},{raw_ore:0,refined_alloy:1000},'ion_fuel')).toEqual(sure(10,0,10));
 });
 it('takes no rounding of the computer for a lack or a gain',()=>{
  // 0.9 × 7 / 6 × 6 is a little more than 0.9 × 7, and 5.3 × 11 / 7 × 7 a little less than 5.3 × 11.
  expect(flow({pit:1,crusher:2},{raw_ore:0},'refined_alloy',.9)).toMatchObject({madeMost:false,lacks:[]});
  expect(flow({vein:1,mill:2},{raw_ore:0},'raw_ore',5.3).net).toBe(0);
 });
 it('doubts the whole chain behind a stock that runs out',()=>{
  expect(flow({smelter:1,works:1},{raw_ore:5,refined_alloy:5},'components')).toMatchObject({made:10,madeMost:true,lacks:['refined_alloy']});
  expect(flow({smelter:1,works:1},{raw_ore:5,refined_alloy:0},'components')).toMatchObject({made:10,madeMost:true});
  expect(flow({smelter:1,works:2},{refined_alloy:0},'refined_alloy')).toMatchObject({made:10,used:20,madeMost:false,usedMost:true,lacks:['refined_alloy']});
  expect(flow({smelter:1,works:1},{refined_alloy:0},'components').madeMost).toBe(true);
  expect(flow({smelter:1,works:1},{refined_alloy:1},'components')).toEqual(sure(10,0,10));
  expect(flow({mine:1,blend:1},{raw_ore:0,volatiles:5},'raw_ore')).toMatchObject({made:10,usedMost:true,lacks:['volatiles']});
 });
 it('does not go round for ever in a loop of recipes',()=>{
  expect(flow({turn:1,back:1},{x:5,y:5},'x')).toMatchObject({made:10,used:10,madeMost:true,usedMost:true});expect(flow({turn:1,back:1},{},'x')).toEqual(sure(10,10,0));
 });
 it('says "até" for a store that may fill within the minute, and for the plant that stops then',()=>{
  expect(flow({mine:1},{raw_ore:995},'raw_ore')).toEqual({made:10,used:0,madeMost:true,usedMost:false,full:false,lacks:[],fills:['raw_ore']});
  expect(flow({mine:1},{raw_ore:985},'raw_ore')).toEqual(sure(10,0,10));
  expect(flow({smelter:1},{refined_alloy:995},'raw_ore')).toMatchObject({used:10,usedMost:true,fills:['refined_alloy']});
  expect(flow({smelter:1},{refined_alloy:985},'raw_ore')).toEqual(sure(0,10,-10));
  expect(flow({mine:1,smelter:2},{raw_ore:0,refined_alloy:995},'raw_ore')).toMatchObject({usedMost:true,fills:['refined_alloy']});
  // A plant goes on while one of its products has room or is used here.
  expect(flow({twin:1},{refined_alloy:995},'raw_ore')).toEqual(sure(0,10,-10));expect(flow({smelter:1,works:1},{refined_alloy:995},'raw_ore')).toEqual(sure(0,10,-10));expect(flow({smelter:1,works:1},{refined_alloy:1000},'raw_ore')).toEqual(sure(0,10,-10));
  expect(flow({twin:1},{refined_alloy:995,components:1000},'raw_ore')).toMatchObject({usedMost:true,fills:['refined_alloy']});
  // A plant without a product has no store to fill.
  expect(flow({burner:1},{},'raw_ore')).toEqual(sure(0,10,-10));
 });
 it('counts for a full store only what makes up for the use',()=>{
  expect(flow({mine:2,smelter:1},{raw_ore:1000},'raw_ore')).toEqual({...sure(10,10,0),full:true});
  expect(flow({mine:1,smelter:2},{raw_ore:1000},'raw_ore')).toEqual(sure(10,20,-10));
  expect(flow({mine:2,blend:1},{raw_ore:1000,volatiles:5},'raw_ore')).toEqual({made:10,used:10,madeMost:true,usedMost:true,full:true,lacks:['volatiles'],fills:[]});
  expect(flow({mine:2,blend:1},{raw_ore:990,volatiles:5},'raw_ore')).toEqual({made:20,used:10,madeMost:true,usedMost:true,full:false,lacks:['volatiles'],fills:['raw_ore']});
  expect(flow({mine:2,blend:1},{raw_ore:900,volatiles:5},'raw_ore')).toMatchObject({made:20,madeMost:false,usedMost:true,fills:[]});
 });
 it('has no doubt about a plant that stands still, although another one runs out of the same input',()=>{
  expect(flow({mine:1,smelter:2,kiln:2},{raw_ore:5,refined_alloy:1000},'refined_alloy')).toEqual({...sure(0,0,0),full:true});
  expect(flow({mine:1,smelter:2,kiln:2},{raw_ore:5,refined_alloy:1000},'ion_fuel')).toMatchObject({made:20,madeMost:true,lacks:['raw_ore']});
 });
 it('counts for a plant with full products only what the others use',()=>{
  const full={refined_alloy:1000};
  expect(flow({smelter:3,works:1},full,'raw_ore')).toEqual(sure(0,10,-10));expect(flow({smelter:3,works:1},full,'refined_alloy')).toEqual({...sure(10,10,0),full:true});
  expect(flow({smelter:1,works:3},full,'refined_alloy')).toEqual(sure(10,30,-20));
  // The works stand still too: nobody uses the alloy.
  expect(flow({smelter:3,works:1},{...full,components:1000},'raw_ore')).toEqual(sure(0,0,0));
  // The works may stop within the minute: then the smelter slows down too.
  expect(flow({smelter:3,works:1},{...full,components:995},'raw_ore')).toMatchObject({used:30,usedMost:true,fills:['components']});
  // Two makers: the crusher comes first and makes all that is used.
  expect(flow({smelter:3,crusher:3,works:1},full,'raw_ore')).toEqual(sure(0,10,-10));
 });
 it('says "até" for a plant that will only have to make what is used once the store is full',()=>{
  expect(flow({smelter:3,works:1},{refined_alloy:985},'raw_ore')).toMatchObject({used:30,usedMost:true,fills:['refined_alloy']});
  expect(flow({smelter:3,works:1},{refined_alloy:975},'raw_ore')).toEqual(sure(0,30,-30));
 });
 it('does not doubt a plant whose full product is used up while its other store fills',()=>{
  // When the components are full too, the twin goes on for the forge, at the same pace.
  expect(flow({twin:1,forge:1},{refined_alloy:1000,components:995},'raw_ore')).toEqual(sure(0,10,-10));
 });
 it('says on the screen that a plant with a full store follows the use',()=>{
  const {state}=structuredClone(rules.minute.find(c=>c.planet==='alloy full, a plant that works'&&c.state.speed===1)!) as unknown as {state:State},base=planetSnapshot();
  state.economic_districts=state.economic_districts.map(d=>d.id==='processor'?{...d,production:{refined_alloy:d.production.refined_alloy}}:d);state.districts.processor=5;
  show(<EconomyView/>,{...base,...state,capacities:{...base.capacities,...state.capacities},economic_districts:state.economic_districts.map(d=>({...catalog.districts.find(x=>x.id===d.id)!,...d}))});
  fireEvent.click(screen.getByRole('button',{name:/infraestrutura Processador/}));expect(screen.getByLabelText('Detalhe da infraestrutura')).toHaveTextContent('O armazém do que ele produz está cheio: faz só o que as outras instalações usam.');
 });
 it('takes a store for full within the rounding of the stock, and not a hundredth earlier',()=>{
  expect(storeFull(358400,358400.00000000006)).toBe(true);expect(storeFull(1234.56,1234.5649)).toBe(true);expect(storeFull(1234.55,1234.5649)).toBe(false);expect(storeFull(1300,1000)).toBe(true);expect(storeFull(5)).toBe(false);
  expect(flow({mine:1},{raw_ore:999.9},'raw_ore').full).toBe(false);
 });
 it('says which store may fill, and no full one',()=>{
  const state=structuredClone(rules.minute.find(c=>c.planet==='full'&&c.state.speed===60)!.state) as unknown as State,base=planetSnapshot();state.stocks.raw_ore-=1;
  show(<EconomyView/>,{...base,...state,capacities:{...base.capacities,...state.capacities},economic_districts:state.economic_districts.map(d=>({...catalog.districts.find(x=>x.id===d.id)!,...d}))});
  expect(screen.getByLabelText('Saldo de Ferrita bruta').textContent).toBe('quase cheio: Ferrita bruta');
  fireEvent.click(screen.getByRole('button',{name:'Selecionar recurso Ferrita bruta'}));const detail=screen.getByLabelText('Detalhe do recurso');
  expect(detail).toHaveTextContent('O armazém de Ferrita bruta pode encher em menos de um minuto');expect(detail).not.toHaveTextContent('Armazém cheio');expect(within(detail).getByText('Produtores').closest('section')).toHaveTextContent(/até \+/);
  fireEvent.click(document.querySelector('[data-tech-id="district:ore_extractor"]')!);expect(screen.getByText('Fluxo').closest('section')).toHaveTextContent(/até \+/);
 });
});
describe('numbers before an order are those of the server',()=>{
 it('gives the time of assembly at each speed and bonus',()=>{
  for(const c of rules.assembly)expect(assemblySeconds(serverCatalog,{speed:c.speed,empire_levels:c.levels} as unknown as State,serverCatalog.ships.find(h=>h.id===c.hull)!),`${c.hull} ${c.speed}`).toBeCloseTo(c.seconds,5);
 });
 it('gives the fuel of the way home',()=>{
  for(const c of rules.fuel)expect(fuelTo(serverCatalog,{ships:c.ships,empire_levels:c.levels} as unknown as State,{x:c.x,y:c.y,ship_ids:c.ships.map(s=>s.id)} as Fleet,{x:0,y:0})).toBe(c.fuel);
 });
 it('asks for as many ships as the orders of the server need, and names their price',()=>{
  for(const c of rules.rescue){
   const fleet={id:'f',status:'ARRIVED',mission:'MOVE',propulsion:c.ships[0].propulsion_id,origin_planet_id:c.planets[0].id,ship_ids:c.ships.map(s=>s.id),x:c.x,y:c.y,fuel_reserve:c.reserve} as unknown as Fleet;
   const state={ships:c.ships,fleets:[fleet],planets:c.planets.map(p=>({...p,name:p.id})),active_planet:{id:c.planets[0].id},empire_levels:c.levels,research:{completed:[]},districts:{},unlocked_content:[]} as unknown as State;
   const advice=stranded({...serverCatalog,resources:[],districts:[]} as Catalog,state,fleet,null,n=>fmt(n,1))!;
   expect(advice.second??null,`${c.x}:${c.y}`).toEqual(c.second);if(c.second)expect(advice.help!.join(' ')).toContain(`${c.second.count} `);else expect(advice.help![0]).toMatch(/^Nenhuma frota sua pode buscar esta agora/);
  }
 });
 it('shows the time of a fast universe in the Estaleiro and in the comparison',()=>{
  const state={...planetSnapshot(),speed:600,empire_levels:{orbital_engineering:3}};show(<ShipyardView/>,state);
  const hull=catalog.ships.find(h=>h.name===screen.getByRole('heading',{level:2,name:/./}).textContent)!,time=duration(hull.duration/1.15/600);
  expect(within(screen.getByLabelText('Montagem')).getByText('Montagem').nextSibling).toHaveTextContent(time);
  fireEvent.click(screen.getByRole('button',{name:/Comparar/}));expect(within(screen.getByRole('dialog')).getAllByText(time).length).toBeGreaterThan(0);
 });
});

describe('a fleet that cannot come home',()=>{
 const world=(id:string,x:number,y=0)=>({id,name:`Mundo ${id}`,x,y,planet_index:0,population_total:1,home:id==='casa',stocks:{ion_fuel:1e6} as Record<string,number>});
 function mount(reserve:number,at:[number,number],worlds:ReturnType<typeof world>[],active='casa',more:{id:string;reserve:number;status?:string;ships?:number}[]=[],free=0){
  const base=planetSnapshot(),ship={...base.ships[0],id:'nave',ready_at:0,hull_id:'scout_hull',mass:10,propulsion_id:catalog.propulsion[0].id,fuel_id:catalog.fuels[0].id};
  const state={...base,empire_levels:{},planets:worlds,active_planet:{id:active,planet_index:0,home:true},ships:[ship,...more.flatMap(f=>Array.from({length:f.ships??1},(_,i)=>({...ship,id:`${f.id}-${i}`}))),...Array.from({length:free},(_,i)=>({...ship,id:`livre-${i}`,origin_planet_id:active,system_x:0,system_y:0}))],system:{...base.system,x:0,y:0},fleets:[{id:'frota',name:'f',origin_planet_id:'casa',ship_ids:['nave'],status:'ARRIVED',mission:'MOVE',operation:'MOVE',x:at[0],y:at[1],destination_x:at[0],destination_y:at[1],eta:0,propulsion:ship.propulsion_id,mode:'NORMAL',fuel_cost:1,fuel_reserve:reserve,departure_at:0,arrival_at:1},...more.map(f=>({id:f.id,name:'f',origin_planet_id:'casa',ship_ids:Array.from({length:f.ships??1},(_,i)=>`${f.id}-${i}`),status:f.status??'ARRIVED',mission:'MOVE',operation:'MOVE',x:f.status?0:at[0],y:f.status?0:at[1],destination_x:at[0],destination_y:at[1],eta:90,propulsion:ship.propulsion_id,mode:'NORMAL',fuel_cost:1,fuel_reserve:f.reserve,departure_at:0,arrival_at:1}))]} as unknown as State;
  const need=(x:number,y=0)=>fuelTo(catalog,state,state.fleets[0],{x,y})!;return {state,need,open:(fuel=reserve)=>{state.fleets[0].fuel_reserve=fuel;show(<FleetsView/>,state);}};
 }
 const back=()=>screen.getByRole('button',{name:'Retornar à origem'}),next=()=>screen.getByRole('link',{name:/Nova missão/}).getAttribute('href');
 it('may return with exactly the fuel that the server asks for',()=>{const f=mount(0,[6,0],[world('casa',0)]);f.open(f.need(0));expect(back()).toBeEnabled();expect(screen.queryByText(/Falta combustível/)).toBeNull();});
 it('names an own planet that the fuel reaches, and plans the way there',()=>{
  const f=mount(0,[6,0],[world('casa',0),world('perto',5)]);f.open(f.need(0)-1);
  expect(back()).toBeDisabled();expect(screen.getByText('Falta combustível para voltar.')).toBeInTheDocument();expect(screen.getByText('O combustível dá para reforçar Mundo perto (5:0).')).toBeInTheDocument();expect(next()).toContain('&mission=REINFORCE&target=perto');
 });
 const help=()=>document.querySelector('[data-page-title="Volta"]')!.textContent;
 it('says how many ships bring the fuel for all, and prepares their mission',()=>{
  const worlds=[world('casa',0),world('perto',5)];mount(0,[6,0],worlds,'casa',[],2).open();
  expect(help()).toMatch(/^Reposicione 1 Horizon de Propulsor químico em 6:0\. Se faltarem naves em Mundo casa, reforce antes esse planeta\. A partida gasta 120 de Combustível iônico\. Depois reforce Mundo perto \(5:0\) com todas juntas\.$/);
  fireEvent.click(screen.getByRole('link',{name:'Reposicionar 1 Horizon'}));expect(JSON.parse(sessionStorage.getItem('starz.mission.casa')!)).toMatchObject({ids:['livre-0'],mission:'MOVE',target:'',x:6,y:0});cleanup();
  mount(0,[6,0],worlds,'perto').open();expect(help()).toMatch(/^Selecione Mundo casa em Planeta atual\. Reposicione 1 /);expect(screen.queryByRole('link',{name:/^Reposicionar/})).toBeNull();
 });
 it('offers no mission with fewer ships than the advice asks for',()=>{mount(0,[6,0],[world('casa',0),{...world('perto',0),y:1}],'perto',[],2).open();expect(help()).toMatch(/^Reposicione 60 Horizon/);expect(screen.getByRole('link',{name:'Nova missão com esta frota'})).toBeInTheDocument();expect(screen.queryByRole('link',{name:/^Reposicionar/})).toBeNull();});
 it('names the stock of a planet that cannot pay the second fleet',()=>{const poor={...world('casa',0),stocks:{ion_fuel:7}};mount(0,[6,0],[poor,world('perto',5)]).open();expect(help()).toContain('gasta 120 de Combustível iônico: faltam 113 em Mundo casa.');});
 it('never repeats the advice after it was followed: wait, then go together',()=>{
  const worlds=[world('casa',0),world('perto',5)];mount(0,[6,0],worlds,'casa',[{id:'outra',reserve:60,status:'TRANSIT'}]).open();expect(help()).toBe('Espere 2min: outra frota traz combustível. Depois reforce Mundo perto (5:0) com as 2 frotas juntas.');cleanup();
  mount(0,[6,0],worlds,'casa',[{id:'outra',reserve:60}]).open();expect(help()).toBe('Reforce Mundo perto (5:0) com as 2 frotas juntas: o combustível somado dá.');
  fireEvent.click(screen.getByRole('link',{name:'Nova missão com as 2 frotas'}));expect(JSON.parse(sessionStorage.getItem('starz.mission.casa')!)).toMatchObject({ids:['nave','outra-0'],mission:'REINFORCE',target:'perto'});
 });
 it('counts what a fleet on the spot already brings',()=>{const near=[world('casa',0),{...world('perto',0),y:1}];mount(0,[6,0],near,'casa',[{id:'outra',reserve:610,ships:10}]).open();expect(help()).toContain('Reposicione mais 50 Horizon');});
 it('does not count a fleet that a core holds',()=>{mock.held=['outra'];mount(0,[6,0],[world('casa',0),world('perto',5)],'casa',[{id:'outra',reserve:60}]).open();expect(help()).toMatch(/^Reposicione 1 Horizon/);});
 it('says that nothing helps now, and what may change it',()=>{
  const nothing='Nenhuma frota sua pode buscar esta agora. Uma colônia em outro sistema, perto dela, pode mudar isso.';
  mount(0,[6,0],[world('casa',0)]).open();expect(help()).toBe(nothing);expect(screen.getByText(/a frota tem 0\./)).toBeInTheDocument();cleanup();
  // All planets in the system of the fleet: no order from there is accepted, whatever another fleet on the spot brings.
  mount(0,[0,0],[world('casa',0)],'casa',[{id:'outra',reserve:60}]).open();expect(help()).toBe(nothing);
 });
 it('gives no advice while it is not known where the fleet stands',()=>{mock.waiting=['perto'];mount(0,[5,0],[world('casa',0),world('perto',5)]).open();expect(screen.getByText('Falta combustível para voltar.')).toBeInTheDocument();expect(screen.getByText(/a frota tem 0\./)).toBeInTheDocument();expect(document.querySelector('[data-page-title="Volta"]')).toBeNull();});
 it('gives advice as soon as every planet answered that the fleet is not there',()=>{mount(0,[5,0],[world('casa',0),world('perto',5)]).open();expect(help()).toMatch(/^Reposicione 1 Horizon .* Depois reforce Mundo perto/);});
 it('says what the way home costs when it stands on an own planet',()=>{
  mock.berths={perto:['nave']};const worlds=[world('casa',0),{...world('perto',5),stocks:{ion_fuel:30}}];
  mount(0,[5,0],worlds).open();expect(help()).toBe('Selecione Mundo perto em Planeta atual. Reforçar Mundo casa (0:0) gasta 100 de Combustível iônico: faltam 70 em Mundo perto.');cleanup();
  mount(0,[5,0],worlds,'perto').open();expect(help()).toMatch(/^Reforçar Mundo casa/);expect(next()).toContain('target=casa');cleanup();
  mock.berths={casa:['nave']};mount(0,[0,0],worlds).open();expect(screen.getByText('Já está na origem.')).toBeInTheDocument();expect(back()).toBeDisabled();
 });
 it('asks for another planet first when the fleet stands on none of the selected system',()=>{const f=mount(0,[5,0],[world('casa',0),world('perto',5)],'perto');f.open(f.need(5));expect(screen.getByText(/^Selecione um planeta de outro sistema\. O combustível dá para reforçar Mundo perto/)).toBeInTheDocument();});
 it('chooses only ships that the next order may take',()=>{
  const worlds=[world('casa',0),world('perto',5)];
  for(const other of [{origin_planet_id:'perto'},{propulsion_id:'nuclear_drive'},{hull_id:'wayfarer_hull'},{ready_at:1e12}]){
   const f=mount(0,[6,0],worlds,'casa',[],2);Object.assign(f.state.ships.find(s=>s.id==='livre-0')!,other);f.open();
   fireEvent.click(screen.getByRole('link',{name:'Reposicionar 1 Horizon'}));expect(JSON.parse(sessionStorage.getItem('starz.mission.casa')!).ids,JSON.stringify(other)).toEqual(['livre-1']);cleanup();
  }
  const f=mount(0,[6,0],worlds,'perto',[],2);for(const s of f.state.ships)if(s.id.startsWith('livre'))s.origin_planet_id='casa';f.open();expect(screen.queryByRole('link',{name:/^Reposicionar/})).toBeNull();
 });
 it('offers no order to a fleet that a core holds, and counts no transport that ended or still flies as holding it',()=>{
  const worlds=[world('casa',0),world('perto',5)];mock.held=['frota'];mount(0,[6,0],worlds).open();expect(screen.getByText('Retida no transporte do núcleo.')).toBeInTheDocument();expect(screen.queryByRole('link',{name:/Nova missão/})).toBeNull();cleanup();
  mock.held=[];mock.custody=[{status:'completed',held_reason:'x',fleet_id:'frota'},{status:'returning',fleet_id:'frota'}];mount(0,[6,0],worlds).open();expect(help()).toMatch(/^Reposicione 1/);
 });
 it('offers a fleet on its way no new mission',()=>{const f=mount(900,[6,0],[world('casa',0)]);f.state.fleets[0].status='TRANSIT';f.open();expect(screen.getByRole('button',{name:'Recolher frota'})).toBeEnabled();expect(screen.queryByRole('link',{name:/Nova missão/})).toBeNull();});
 describe('whose last order was set aside',()=>{
  // `missions` of GET /api/universe: the open order of a fleet that arrived at 1, after the server tried it.
  const failed='A última ordem não pôde ser concluída. Tente chamar a frota de volta; se o servidor recusar, avise o administrador.',order=(fleet_id:string,due_at=1)=>({fleet_id,due_at,mission:'SURVEY',fuel:20});
  const only=()=>{expect(help()).toBe(failed);expect(back()).toBeEnabled();expect(screen.queryByRole('link',{name:/Nova missão|Reposicionar/})).toBeNull();expect(screen.queryByText(/Falta combustível|A volta gasta/)).toBeNull();expect(document.querySelector('.fleet-actions p')).toBeNull();};
  it('may be called back, without the price of the way to its origin',()=>{
   // Built at home, sent from a colony: the open order asks for 20 and the way to the origin for 60.
   mock.orders[1]=[order('frota')];mount(20,[6,0],[world('casa',0),world('perto',4)]).open();only();
   fireEvent.click(back());expect(vi.mocked(apiRequest).mock.calls.at(-1)).toMatchObject(['/api/universe/recall',{method:'POST',body:JSON.stringify({planet_id:'casa',fleet_id:'frota'})}]);
  });
  it('gets no advice in open space, and no new mission with a full tank',()=>{
   const worlds=[world('casa',0),world('perto',5)];mock.orders[1]=[order('frota')];
   mount(0,[6,0],worlds,'casa',[],2).open();only();cleanup();mount(900,[6,0],worlds).open();only();
  });
  it('brings no fuel to another fleet',()=>{mock.orders[1]=[order('outra')];mount(0,[6,0],[world('casa',0),world('perto',5)],'casa',[{id:'outra',reserve:60}]).open();expect(help()).toMatch(/^Reposicione 1 Horizon/);expect(back()).toBeDisabled();});
  it('is not a fleet that only arrived, left again or still flies',()=>{
   const worlds=[world('casa',0),world('perto',5)],f=mount(0,[6,0],worlds,'casa',[{id:'outra',reserve:60,status:'TRANSIT'}]);
   // An order that is not due yet: of the fleet that still flies, and of this one when it left after the state was read.
   f.state.fleets[1].arrival_at=1e12;mock.orders[1]=[order('outra',1e12),order('frota',1e12)];f.open();expect(help()).toMatch(/^Espere/);cleanup();
   // The answer from before the last arrival still has the order of that fleet: a new one is asked for.
   mock.orders={1:[order('frota',2)]};f.state.fleets[0].arrival_at=2;f.open();expect(document.querySelector('[data-page-title="Volta"]')).toBeNull();expect(back()).toBeEnabled();cleanup();
   mock.orders[2]=[];f.open();expect(help()).toMatch(/^Espere/);cleanup();
   // The same when the last one to arrive is another fleet.
   const both=mount(0,[6,0],worlds,'casa',[{id:'outra',reserve:60}]);both.state.fleets[1].arrival_at=3;both.open();expect(document.querySelector('[data-page-title="Volta"]')).toBeNull();cleanup();
   mock.orders[3]=[];both.open();expect(help()).toMatch(/^Reforce/);
  });
  it.each([['behind',-3600],['ahead',3600]])('is told by the time of the server with the clock of the browser an hour %s',(_,wrong)=>{
   const now=1_700_000_000,worlds=[world('casa',0),world('perto',5)];vi.useFakeTimers({toFake:['Date'],now:(now+wrong)*1000});
   try{
    const f=mount(0,[6,0],worlds);f.state.observed_at=now;
    mock.orders[1]=[order('frota',now-60)];f.open();only();cleanup();
    mock.orders[1]=[order('frota',now+60)];f.open();expect(help()).toMatch(/^Reposicione 1 Horizon/);expect(back()).toBeDisabled();
   }finally{vi.useRealTimers();}
  });
  it('is found at the instant when its order is due',()=>expect(setAside([order('a',5),order('b',6)],5)).toEqual(['a']));
 });
 it('gives each step a part of its own on a phone',()=>{
  const media=window.matchMedia;window.matchMedia=(query=>({...media(query),matches:true})) as typeof media;
  try{mount(0,[6,0],[world('casa',0),world('perto',5)]).open();expect(help()).toBe('Reposicione 1 Horizon de Propulsor químico em 6:0.');}finally{window.matchMedia=media;}
 });
});

describe('the advice about a fleet without fuel',()=>{
 type Other={ships?:number;reserve?:number;engine?:string;x?:number;y?:number;operation?:string;to?:[number,number];eta?:number};
 const casa={id:'casa',x:0,y:0},perto={id:'perto',x:5,y:0},hulls=Object.fromEntries(catalog.ships.map(h=>[h.id,h.mass]));
 /** One Horizon at 6:0 with an empty tank; a Horizon burns 10 for each unit of distance. */
 function ask({at=[6,0],worlds=[casa,perto],active='casa',hull=['scout_hull'],done=[],districts={},others=[],fleet:more={},stocks={ion_fuel:1e6}}:{at?:[number,number];worlds?:{id:string;x:number;y:number}[];active?:string;hull?:string[];done?:string[];districts?:Record<string,number>;others?:Other[];fleet?:object;stocks?:Record<string,number>}={}){
  const engine='chemical_drive',built=(id:string,hull_id='scout_hull',propulsion_id=engine)=>({id,hull_id,propulsion_id,fuel_id:propulsion_id===engine?'ion_fuel':'fusion_fuel',mass:hulls[hull_id]});
  const fleet={id:'f',status:'ARRIVED',operation:'MOVE',mission:'MOVE',propulsion:engine,origin_planet_id:'casa',ship_ids:hull.map((_,i)=>`f${i}`),x:at[0],y:at[1],destination_x:at[0],destination_y:at[1],eta:0,fuel_reserve:0,...more} as unknown as Fleet;
  const rest=others.map((o,n)=>({...fleet,id:`o${n}`,status:o.operation?'TRANSIT':'ARRIVED',operation:o.operation??'MOVE',propulsion:o.engine??engine,ship_ids:Array.from({length:o.ships??1},(_,i)=>`o${n}-${i}`),x:o.x??(o.operation?0:at[0]),y:o.y??(o.operation?0:at[1]),destination_x:o.to?.[0]??at[0],destination_y:o.to?.[1]??at[1],eta:o.operation?o.eta??90:0,fuel_reserve:o.reserve??60}));
  const state={ships:[...hull.map((h,i)=>built(`f${i}`,h)),...rest.flatMap((o,n)=>o.ship_ids.map(id=>built(id,'scout_hull',others[n].engine)))],fleets:[fleet,...rest],planets:worlds.map(w=>({...w,name:w.id,stocks})),active_planet:{id:active},empire_levels:{},research:{completed:done},districts,unlocked_content:[]} as unknown as State;
  return {state,fleet,advice:stranded(catalog,state,fleet,null,n=>fmt(n,1))};
 }
 const first=(options:Parameters<typeof ask>[0])=>ask(options).advice?.help?.[0];
 it('is the same from a colony without a shipyard',()=>{
  const live={at:[20,8] as [number,number],worlds:[{id:'casa',x:0,y:2},{id:'colonia',x:0,y:3}],done:['orbital_engineering']};
  const home=ask({...live,districts:{orbital_shipyard:1}}).advice!,away=ask({...live,active:'colonia'}).advice!;
  expect(home.second).toMatchObject({count:30,hull:'wayfarer_hull',from:'casa'});expect(away.help).toEqual(['Selecione casa em Planeta atual.',...home.help!]);expect(away.second).toEqual(home.second);
  // Another class needs the research and the engine of the fleet; the same class comes first.
  expect(first({...live,done:[]})).toMatch(/^Nenhuma frota/);expect(first({...live,done:['nuclear_propulsion','military_tier_2']})).toMatch(/^Nenhuma frota/);
  const near={worlds:[casa,{id:'perto',x:0,y:1}],done:['orbital_engineering']};expect(ask(near).advice!.second).toMatchObject({count:60,hull:'scout_hull'});expect(ask({worlds:[casa,{id:'perto',x:1,y:0}],hull:['scout_hull','wayfarer_hull']}).advice!.second).toMatchObject({count:8,hull:'wayfarer_hull'});
 });
 it('counts only fleets that may leave together with this one',()=>{
  expect(first({others:[{}]})).toMatch(/^Reforce perto \(5:0\) com as 2 frotas juntas/);
  expect(ask({hull:['scout_hull','scout_hull','scout_hull'],others:[{reserve:15},{}]}).advice!.together).toEqual(['f','o1']);
  for(const other of [{engine:'nuclear_drive',reserve:900},{x:7},{y:1},{reserve:0},{ships:100,reserve:5000},{ships:99,reserve:991}])expect(first({others:[other]}),JSON.stringify(other)).toMatch(/^Reposicione 1 /);
 });
 it('waits only for a fleet that stays where this one stands',()=>{
  for(const operation of ['MOVE','REINFORCE'])expect(first({others:[{operation}]})).toBe('Espere 2min: outra frota traz combustível.');
  expect(first({others:[{operation:'MOVE',eta:0}]})).toMatch(/^Espere/);
  for(const other of [...['SURVEY','ATTACK','TRANSPORT','RETURN','CORE_RETURN','COLONIZE'].map(operation=>({operation})),{operation:'MOVE',to:[7,0] as [number,number]},{operation:'MOVE',to:[6,1] as [number,number]}])expect(first({others:[other]}),JSON.stringify(other)).toMatch(/^Reposicione 1 /);
  expect(first({others:[{operation:'MOVE',reserve:600},{}]})).toMatch(/^Reforce/);
 });
 it('counts the fuel of a fleet on its way from the place where it arrives',()=>{
  // From 6:0 to perto each fleet burns 10. From 0:0, where the other one left, it would burn 50, and from 5:0 only 3.
  expect(first({others:[{operation:'MOVE',reserve:20}]})).toMatch(/^Espere/);expect(first({others:[{operation:'MOVE',reserve:19}]})).toMatch(/^Reposicione/);
  expect(first({others:[{operation:'MOVE',x:5,reserve:13}]})).toMatch(/^Reposicione/);
  // The same for the other coordinate.
  const up={at:[0,6] as [number,number],worlds:[casa,{id:'perto',x:0,y:5}]};expect(first({...up,others:[{operation:'MOVE',reserve:20}]})).toMatch(/^Espere/);expect(first({...up,others:[{operation:'MOVE',y:5,reserve:13}]})).toMatch(/^Reposicione/);
 });
 it('prepares no order that the selected planet cannot give',()=>{
  const here={at:[5,0] as [number,number],others:[{}]},home=ask(here).advice!,same=ask({...here,active:'perto'}).advice!;
  expect(home.together).toEqual(['f','o0']);expect(same.help).toEqual(['Selecione um planeta de outro sistema.',...home.help!]);expect(same.together).toBeUndefined();
 });
 it('looks at both coordinates of a planet',()=>{
  const {state,fleet}=ask({at:[5,0],worlds:[casa,perto,{id:'acima',x:5,y:1},{id:'longe',x:6,y:0}]});expect(berthsToAsk(catalog,state,fleet).map(w=>w.id)).toEqual(['perto']);expect(berthsToAsk(catalog,state,{...fleet,fuel_reserve:50})).toEqual([]);
  for(const worlds of [[casa,{id:'outro',x:0,y:7}],[casa,{id:'outro',x:7,y:0}]])expect(first({at:[0,0],worlds,others:[{}]})).toMatch(/^Selecione um planeta de outro sistema/);
 });
 it('names all the fuel that a planet without any lacks',()=>expect(ask({stocks:{}}).advice!.help).toContain('A partida gasta 120 de Combustível iônico: faltam 120 em casa.'));
 it('says nothing when the origin, the reserve or a ship of the fleet is not known',()=>{for(const fleet of [{origin_planet_id:'perdido'},{fuel_reserve:undefined},{ship_ids:['f0','sumiu']}])expect(ask({fleet}).advice,JSON.stringify(fleet)).toBeUndefined();});
});

describe('the report of a bombardment',()=>{
 // Recorded from GET /api/universe after a real bombardment, by the version before the names: no names, no coordinates and no ammunition in it.
 const old={at:1798750469.578257,kind:'stellar_bombardment',loot:{},outcome:'resolved',attacker:'norte',defender:'sul',planet_id:'181c3510-1488-4643-add1-18c76248e802',technology:{attacker:{}},hull_damage:0,defenses_after:[],defenses_before:[],shield_absorbed:0,infrastructure_losses:{processor:1}} as unknown as BattleReport;
 const now={...old,attacker_name:'almirante_norte',defender_name:'almirante_sul',planet_name:'Z457-2 1',coordinates:[-1,-1,0]} as BattleReport;
 const open=(battle:BattleReport)=>{render(<MemoryRouter><ReportsBoard universe={{empire_id:'norte',battles:[battle],players:[]} as unknown as Universe} catalog={catalog} now={0}/></MemoryRouter>);fireEvent.click(screen.getByRole('tab',{name:/^Batalhas/}));const card=screen.getByRole('button',{name:/Bombardeio concluído/}).textContent;fireEvent.click(screen.getByRole('button',{name:'Abrir relatório'}));return {card,dialog:screen.getByRole('dialog').textContent};};
 it('names the planet, its place and both empires',()=>{const {card,dialog}=open(now);expect(card).toContain('Z457-2 1');expect(dialog).toContain('Planeta: Z457-2 1 · -1:-1:0');expect(dialog).toContain('almirante_norte → almirante_sul');expect(dialog).not.toContain('Munição restante');});
 it('shows no piece of an id in a report of the version before',()=>{const {card,dialog}=open(old);expect(card).toContain('Planeta não informado');expect(dialog).toContain('Planeta não informado · perdas');expect(card!+dialog).not.toContain('181c3510');});
 it('says the same where the report opens by itself, as in Registros and Defesas',()=>{
  for(const [battle,text] of [[now,'Planeta: Z457-2 1 · -1:-1:0'],[old,'Planeta não informado']] as const){render(<BattleDetails battle={battle} catalog={catalog}/>);expect(screen.getByRole('button')).toHaveTextContent('Bombardeio estelar');fireEvent.click(screen.getByRole('button'));expect(screen.getByRole('dialog')).toHaveTextContent(text);cleanup();}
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
