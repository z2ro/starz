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
 const INDUSTRY=GUIDE_STEPS.find(s=>s.id==='industry')!,SHIP=GUIDE_STEPS.find(s=>s.id==='ship')!,FREE={cost:{},level:0,next_level:1,duration:32};
 /** The base up to the laboratory, with what the next work needs, and then what the case takes away. */
 const ready=(change:Partial<State>={},capacities:object={})=>({...cases[0].state,first_session:['solar_field','ore_extractor','civil_district','research_lab','research'],districts:{solar_field:2,ore_extractor:1,civil_district:1,research_lab:1},construction:[],ships:[],stocks:{refined_alloy:4000,components:1800,volatiles:3000,ion_fuel:400},population:{total:100,available:80,capacity:180},
  building_quotes:{orbital_shipyard:FREE,processor:{...FREE,asks_free_capacity:false},fuel_refinery:FREE,solar_field:{...FREE,cost:{refined_alloy:840},level:1}},...change,capacities:{...cases[0].state.capacities,energy_generation:18,energy_consumption:7,energy_coverage:1,construction_slots_available:1,shipyard_slots_available:1,...capacities}} as unknown as State);
 const says=(state:State,step=INDUSTRY)=>guideAdvice(catalog,state,step,0);
 it('leads to what the order needs: people, energy, a free team',()=>{
  expect(says(ready()).path).toBe('/development?building=orbital_shipyard');
  expect(says(ready({population:{total:100,available:4,capacity:180}}))).toEqual({path:'/development?section=population',cta:'Ver a população',text:'Estaleiro orbital precisa de 10 trabalhadores livres. Acolha habitantes.'});
  expect(says(ready({},{energy_consumption:15}))).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'Estaleiro orbital usa 6 de energia e há 3 livre. Amplie o Campo solar primeiro.'});
  expect(says(ready({construction:[{id:'solar_field',complete_at:90}] as never},{construction_slots_available:0})).text).toMatch(/^A equipe de construção termina Campo solar em 2min\. Depois vem: Estaleiro orbital\./);
 });
 it('builds the first processor without free energy when the next field cannot be paid',()=>{
  const poor=(stocks:number)=>says(ready({first_session:['solar_field','ore_extractor','civil_district','research_lab','research','orbital_shipyard'],stocks:{refined_alloy:stocks}},{energy_consumption:16})).path;
  expect(poor(752)).toBe('/development?building=processor');expect(poor(840)).toBe('/development?building=solar_field');
 });
 it('leads to the Refinaria when there is no fuel for the ship',()=>{
  const ship=(change:Partial<State>)=>says(ready({districts:{orbital_shipyard:1,solar_field:3},first_session:[...ready().first_session!,'orbital_shipyard','processor'],...change}),SHIP).path;
  expect(ship({})).toBe('/shipyard');expect(ship({stocks:{refined_alloy:4000,components:1800}})).toBe('/development?building=fuel_refinery');expect(ship({stocks:{refined_alloy:4000,components:1800},districts:{orbital_shipyard:1,fuel_refinery:1}})).toBe('/economy');
 });
 it('begins with the energy, and says that it is free',()=>{
  const {state}=cases.find(c=>!Object.keys(c.state.districts).length&&!c.state.construction.length&&c.state.capacities.construction_slots_available>0)!;
  expect(guideAdvice(catalog,state,GUIDE_STEPS[0],state.observed_at!)).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'O planeta ainda não tem nada. O Campo solar dá a energia que as outras instalações usam. As peças vieram com a nave que pousou: não custa nada.'});
 });
 it('sends who looks at a colony to the home planet, where the first levels are free',()=>{
  const {state}=cases[0];expect(guideAdvice(catalog,{...state,active_planet:{home:false}} as unknown as State,GUIDE_STEPS[0],0).text).toContain('Selecione o planeta natal');
 });
});
