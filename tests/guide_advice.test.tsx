import {describe,expect,it} from 'vitest';
import {GUIDE_STEPS,guideAdvice,guideProgress,type Advice} from '../frontend/src/universe/experience';
import type {Catalog,State} from '../frontend/src/types/game';
import rows from './fixtures/guide-advice.json';
// tests/test_start_from_nothing.py writes the states and the orders that the server takes in each.
const catalog=rows.catalog as unknown as Catalog,cases=rows.cases.map((c,seed)=>({seed,takes:c.takes,state:{...c.state,economic_districts:[],storage:{},planets:[{}],active_planet:{home:true}} as unknown as State}));
type Takes=typeof rows.cases[number]['takes'];
/** What the server says of the order that the advice leads to. Undefined when the advice is to wait or to gather resources. */
function taken({path,text,until}:Advice,takes:Takes){
 if(until!==undefined&&!text.includes('Enquanto isso')||path==='/economy'||path==='/galaxy')return undefined;
 const ask=new URL(path,'http://x').searchParams;
 return path.startsWith('/research')?takes.research.includes(ask.get('tech')!):path==='/shipyard'?takes.ship:ask.get('section')==='population'?takes.recruit:takes.build.includes(ask.get('building')!);
}
describe('the advice of the guide',()=>{
 it('is never an order that the server refuses, whatever was done before',()=>{
  const refused:unknown[]=[],given=new Set<string>();let orders=0;
  for(const {seed,state,takes} of cases)for(const step of GUIDE_STEPS){
   const advice=guideAdvice(catalog,state,step,state.observed_at!),answer=taken(advice,takes);
   // A step that was done is not shown: its order may be one that runs already.
   if(step.id==='mission'||step.id==='return'||guideProgress(state,{},true).done.has(step.id))continue;
   // Nobody is told to gather resources for a work that the server takes now.
   const next=step.builds?.find(id=>!state.first_session!.includes(id));if(next&&advice.path==='/economy'&&takes.build.includes(next))refused.push([seed,step.id,advice.text]);
   if(answer===undefined)continue;
   orders++;given.add(advice.path);if(!answer)refused.push([seed,step.id,advice.text,advice.path]);
  }
  expect(refused).toEqual([]);expect(orders).toBeGreaterThan(60);
  // The states ask for different things: installations, people, researches and the ship.
  for(const path of ['/development?building=solar_field','/development?building=processor','/development?section=population','/research?tech=energy_engineering','/shipyard'])expect([...given]).toContain(path);
 });
 const step=(id:string)=>GUIDE_STEPS.find(s=>s.id===id)!,INDUSTRY=step('industry'),SHIP=step('ship'),FREE={cost:{},level:0,next_level:1,duration:32};
 /** The base up to the laboratory, with what the next work needs, and then what the case takes away. */
 const ready=(change:Partial<State>={},capacities:object={})=>({...cases[0].state,first_session:['solar_field','ore_extractor','civil_district','research_lab','research'],districts:{solar_field:2,ore_extractor:1,civil_district:1,research_lab:1},construction:[],ships:[],stocks:{refined_alloy:4000,components:1800,volatiles:3000,ion_fuel:400},population:{total:100,available:80,capacity:180},
  building_quotes:{orbital_shipyard:FREE,processor:{...FREE,asks_free_capacity:false},fuel_refinery:FREE,solar_field:{...FREE,cost:{refined_alloy:840},level:1}},...change,capacities:{...cases[0].state.capacities,energy_generation:18,energy_consumption:7,energy_coverage:1,construction_slots_available:1,shipyard_slots_available:1,...capacities}} as unknown as State);
 const says=(state:State,step=SHIP)=>guideAdvice(catalog,state,step,0);
 it('leads to what the order needs: people, energy, a free team',()=>{
  expect(says(ready()).path).toBe('/development?building=orbital_shipyard');
  expect(says(ready({population:{total:100,available:4,capacity:180}}))).toEqual({path:'/development?section=population',cta:'Ver a população',text:'Estaleiro orbital precisa de 10 trabalhadores livres. Acolha habitantes.'});
  expect(says(ready({},{energy_consumption:15}))).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'Estaleiro orbital usa 6 de energia e há 3 livre. Amplie o Campo solar primeiro.'});
  expect(says(ready({construction:[{id:'solar_field',complete_at:90}] as never},{construction_slots_available:0})).text).toMatch(/^A equipe de construção termina Campo solar em 2min\. Depois vem: Estaleiro orbital\./);
 });
 it('builds the first processor without free energy when the next field cannot be paid',()=>{
  const poor=(stocks:number)=>says(ready({first_session:['solar_field','ore_extractor','civil_district','research_lab','research','orbital_shipyard'],stocks:{refined_alloy:stocks}},{energy_consumption:16}),INDUSTRY).path;
  expect(poor(752)).toBe('/development?building=processor');expect(poor(840)).toBe('/development?building=solar_field');
 });
 it('leads to the Refinaria when there is no fuel for the ship',()=>{
  const ship=(change:Partial<State>)=>says(ready({districts:{orbital_shipyard:1,solar_field:3},first_session:[...ready().first_session!,'orbital_shipyard','processor'],...change}),SHIP).path;
  expect(ship({})).toBe('/shipyard');expect(ship({stocks:{refined_alloy:4000,components:1800}})).toBe('/development?building=fuel_refinery');expect(ship({stocks:{refined_alloy:4000,components:1800},districts:{orbital_shipyard:1,fuel_refinery:1}})).toBe('/economy');
 });
 /** The ship was ordered and the base stands up to the extractor: what is to come uses 7 of energy. */
 const flying=(change:Partial<State>={},capacities:object={})=>ready({first_session:['solar_field','orbital_shipyard','civil_district','ore_extractor','ship'],districts:{solar_field:2,orbital_shipyard:1,civil_district:1,ore_extractor:1},ships:[{id:'h',hull_id:'scout_hull',ready_at:300}] as never,fleets:[],stocks:{refined_alloy:11600,components:3150,volatiles:3000},
  building_quotes:{volatile_well:FREE,fuel_refinery:FREE,civil_district:{...FREE,cost:{refined_alloy:1120},level:1},solar_field:{...FREE,cost:{refined_alloy:1344},level:2}} as never,...change},{energy_consumption:10,energy_generation:18.4,...capacities});
 const whole={first_session:['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor','ship','research','mission'],ships:[{id:'h',hull_id:'scout_hull',ready_at:0}],fleets:[{ship_ids:['h'],status:'TRANSIT',mission:'SURVEY',x:0,y:0,destination_x:1,destination_y:0,departure_at:0,arrival_at:180}],population:{total:120,available:60,capacity:180}} as unknown as Partial<State>;
 it('keeps the energy and the team for the base that is still to come while the ship is assembled',()=>{
  // The Poço is free, but after it the Processador has no energy; a second level holds the only team for 20 minutes.
  expect(says(flying(),step('mission')).text).toBe('Sua Horizon fica pronta em 5min. Enquanto isso, acolha 10 habitantes: há casa para eles.');
  expect(says(flying({},{energy_consumption:9}),step('mission')).path).toBe('/development?building=volatile_well');
 });
 it('uses the flight of the ship for the next work, also with the stocks of the start',()=>{
  const flight=(change:Partial<State>,energy:number)=>says(flying({...whole,...change},{energy_consumption:energy}),step('return'));
  expect(flight({},17)).toMatchObject({path:'/development?building=solar_field',until:360,text:'A Horizon chega em casa em 6min. Ela volta sozinha. Quando ela chega ao destino, a estrela acende no mapa. Enquanto isso, amplie o Campo solar: o Poço de voláteis e a Refinaria precisam de energia.'});
  const all={districts:{solar_field:3,orbital_shipyard:1,civil_district:1,ore_extractor:1,research_lab:1,processor:1,volatile_well:1,fuel_refinery:1}};
  expect(flight(all,10)).toMatchObject({path:'/development?building=civil_district'});expect(flight(all,10).text).toContain('Enquanto isso, amplie o Distrito civil: o nível 2 dá mais uma equipe de construção.');
  expect(flight({...all,districts:{...all.districts,civil_district:2}},10).path).not.toBe('/development?building=civil_district');
 });
 it('begins with the energy, and says that it is free',()=>{
  const {state}=cases.find(c=>!Object.keys(c.state.districts).length&&!c.state.construction.length&&c.state.capacities.construction_slots_available>0)!;
  expect(guideAdvice(catalog,state,GUIDE_STEPS[0],state.observed_at!)).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'O planeta ainda não tem nada. O Campo solar dá a energia que as outras instalações usam. As peças vieram com a nave que pousou: não custa nada.'});
 });
 it('sends who looks at a colony to the home planet, where the first levels are free',()=>{
  const {state}=cases[0];expect(guideAdvice(catalog,{...state,active_planet:{home:false}} as unknown as State,GUIDE_STEPS[0],0).text).toContain('Selecione o planeta natal');
 });
});
