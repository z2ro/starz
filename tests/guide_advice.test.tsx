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
  // Nor when the field has no next level: then it has no price.
  expect(says(ready({first_session:[...ready().first_session!,'orbital_shipyard'],building_quotes:{processor:{...FREE,asks_free_capacity:false}} as never},{energy_consumption:16}),INDUSTRY).path).toBe('/development?building=processor');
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
 /** All of the base stands and the ship explores: only what a case adds or takes away is left to advise. */
 const resting=(change:Partial<State>={},capacities:object={},technologies:object[]=[],at='return')=>guideAdvice({...catalog,technologies} as unknown as Catalog,flying({...whole,districts:{solar_field:3,orbital_shipyard:1,civil_district:2,ore_extractor:1,research_lab:1,processor:1,volatile_well:1,fuel_refinery:1},population:{total:120,available:60,capacity:180},...change},capacities),step(at),0);
 const quiet=(advice:Advice)=>expect([advice.path,advice.text]).toEqual(['/fleets',expect.stringMatching(/Pode fechar o jogo: tudo continua\.$/)]);
 it('asks for the crew of the Horizon, and for a house where there is none for more people',()=>{
  const yard=(population:object,districts={})=>says(ready({first_session:[...ready().first_session!,'orbital_shipyard'],districts:{orbital_shipyard:1,solar_field:3,...districts},population:population as State['population']}));
  expect(yard({total:100,available:3,capacity:180}).path).toBe('/shipyard');
  expect(yard({total:100,available:2,capacity:180})).toEqual({path:'/development?section=population',cta:'Ver a população',text:'A Horizon leva 3 tripulantes, e falta gente livre. Acolha habitantes.'});
  const house={path:'/development?building=civil_district',cta:'Ver o Distrito civil'};
  expect(yard({total:100,available:2,capacity:100})).toEqual({...house,text:'A Horizon leva 3 tripulantes, e falta gente livre, e não há casa para mais gente. Construa o Distrito civil.'});
  expect(yard({total:180,available:2,capacity:180},{civil_district:1}).text).toMatch(/Amplie o Distrito civil\.$/);
  expect(says(ready({population:{total:180,available:4,capacity:180}}))).toEqual({...house,text:'Estaleiro orbital precisa de 10 trabalhadores livres, e não há casa para mais gente. Amplie o Distrito civil.'});
 });
 it('gives a laboratory its energy and its price before the research, and builds it again when it is gone',()=>{
  const research=(change:Partial<State>={},capacities:object={})=>says(ready(change,capacities),step('research'));
  expect(research().path).toBe('/research?tech=energy_engineering');expect(research({districts:{research_lab:1}},{energy_generation:0,energy_consumption:3,energy_coverage:0}).path).toBe('/development?building=solar_field');
  expect(research({stocks:{refined_alloy:699,components:280}})).toMatchObject({path:'/economy',text:expect.stringMatching(/^Faltam recursos para a pesquisa\. .*faltam? 1/i)});expect(research({districts:{solar_field:2},building_quotes:{research_lab:FREE} as never}).path).toBe('/development?building=research_lab');
 });
 it('waits for a yard that is busy, until its first ship is ready, and asks for the price of the Horizon',()=>{
  const yard=(change:Partial<State>,slots=0)=>says(ready({first_session:[...ready().first_session!,'orbital_shipyard'],districts:{orbital_shipyard:1,solar_field:3},...change},{shipyard_slots_available:slots})),ships=[{id:'a',hull_id:'wayfarer_hull',ready_at:90},{id:'b',hull_id:'wayfarer_hull',ready_at:50}] as never;
  expect(yard({ships})).toMatchObject({until:50,text:expect.stringMatching(/^O Estaleiro está ocupado por mais 50s\. Depois, peça a Horizon\./)});expect(yard({ships},1).until).toBeUndefined();
  // The ship is ready on the clock of the screen, and the answer that frees the yard has not come.
  const late=yard({ships:[{id:'a',hull_id:'wayfarer_hull',ready_at:-1}] as never});expect([late.path,late.until]).toEqual(['/shipyard',undefined]);
  expect(yard({stocks:{refined_alloy:559,components:1800,ion_fuel:400}},1)).toMatchObject({path:'/economy',text:expect.stringMatching(/^Faltam recursos para a Horizon\./)});expect(yard({},1).path).toBe('/shipyard');
 });
 it('names the work that ends first, those of the defenses too, and what is at its end',()=>{
  const team=(construction:object[],queue:object[]=[])=>says(ready({construction,defenses:{units:[],ammunition:{},queue}} as unknown as Partial<State>,{construction_slots_available:0}));
  expect(team([{id:'solar_field',complete_at:90},{id:'processor',complete_at:30}])).toMatchObject({until:30,text:expect.stringMatching(/^A equipe de construção termina Processador de materiais em 30s\./)});
  expect(team([{id:'solar_field',complete_at:90}],[{type:'research_lab',complete_at:40}])).toMatchObject({until:40});expect(team([{id:'solar_field',complete_at:0}]).text).toMatch(/^A equipe de construção está terminando Campo solar\./);
  // Another team is free: nothing to wait for.
  const two=says(ready({construction:[{id:'solar_field',complete_at:90}] as never}));expect([two.path,two.until]).toEqual(['/development?building=orbital_shipyard',undefined]);
  expect(team([{id:'orbital_shipyard',complete_at:45}]).text).toMatch(/^Estaleiro orbital em obra: pronto em 45s\./);expect(team([{id:'orbital_shipyard',complete_at:0}]).text).toMatch(/^Estaleiro orbital: a obra está terminando\./);
 });
 it('says what the price of an installation lacks, and calls a planet empty only when it is',()=>{
  const dear={cost:{refined_alloy:900}};expect(says(ready({building_quotes:{orbital_shipyard:dear,solar_field:FREE} as never,stocks:{refined_alloy:899}}))).toMatchObject({path:'/economy',text:expect.stringMatching(/A primeira demora: por isso ele vem cedo\. Faltam recursos\. .*faltam? 1/i)});
  expect(says(ready({building_quotes:undefined}))).toEqual({path:'/development?building=orbital_shipyard',cta:'Ver o Estaleiro orbital',text:'O Estaleiro monta naves na órbita do planeta. A primeira demora: por isso ele vem cedo.'});
  expect(says(ready({building_quotes:{orbital_shipyard:dear} as never})).text).not.toContain('não custa nada');
  expect(says(ready({building_quotes:{orbital_shipyard:FREE,solar_field:{cost:{refined_alloy:840}}} as never,stocks:{refined_alloy:839}},{energy_consumption:15}))).toMatchObject({path:'/economy',text:expect.stringContaining('O próximo Campo solar espera por recursos.')});
  expect(says(ready({building_quotes:undefined},{energy_consumption:15})).path).toBe('/development?building=solar_field');
  expect(says(ready({districts:{processor:1},first_session:['processor']},{energy_generation:0}),step('energy')).text).toMatch(/^O Campo solar dá a energia/);
  expect(says(ready({districts:{processor:1}},{energy_generation:0,energy_consumption:4})).text).toBe('Estaleiro orbital usa 6 de energia e há 0 livre. Construa o Campo solar primeiro.');
 });
 const FIRST={...rows.catalog.technologies.find(t=>t.id==='extraction')!,id:'first',name:'Primeira'},SECOND=rows.catalog.technologies.find(t=>t.id==='computing')!;
 it.each([
  ['is of a later tier',{tier:2},{}],['is a breakthrough',{kind:'breakthrough'},{}],['asks for a technology',{requires:['naval_doctrine']},{}],['asks for a level',{level_requires:{orbital_engineering:2}},{}],['asks for a building',{infrastructure:{civil_lab:1}},{}],
  ['is too dear at its level',{},{empire_levels:{first:5}}],['is too dear, and the catalog names no growth of the price',{level_cost_growth:undefined},{empire_levels:{first:5}}],['is in a domain that is busy',{},{research_domains:{civil:{active:'x'}}}],
 ] as [string,object,object][])('advises the next research when the first one %s',(_,tech,change)=>{
  expect(resting({},{},[FIRST,SECOND]).path).toBe('/research?tech=first');expect(resting(change as Partial<State>,{},[{...FIRST,...tech},SECOND])).toMatchObject({path:'/research?tech=computing',text:expect.stringContaining('Enquanto isso, pesquise Computação de frotas, em outro domínio.')});
 });
 it('advises no research without a laboratory or without energy for it',()=>{
  const without=flying().districts;quiet(resting({districts:{...without,civil_district:2,volatile_well:1,fuel_refinery:1}},{},[FIRST]));quiet(resting({},{energy_coverage:0},[FIRST]));
 });
 it('keeps the price of the Horizon until it is ordered, before a research, people and a work',()=>{
  const waits=(stocks:Record<string,number>,change:Partial<State>={},technologies:object[]=[])=>resting({first_session:whole.first_session!.filter(s=>s!=='ship'),ships:[{id:'a',hull_id:'wayfarer_hull',ready_at:90}] as never,fleets:[],stocks:{ion_fuel:9,volatiles:3000,...stocks},...change},{shipyard_slots_available:0},technologies,'ship').path;
  expect(waits({refined_alloy:1434,components:665},{},[FIRST])).toBe('/shipyard');expect(waits({refined_alloy:1435,components:665},{},[FIRST])).toBe('/research?tech=first');
  const few={population:{total:110,available:60,capacity:180}};expect(waits({refined_alloy:560,components:319},few)).toBe('/shipyard');expect(waits({refined_alloy:560,components:320},few)).toBe('/development?section=population');
  const one={districts:{solar_field:3,civil_district:1,research_lab:1,orbital_shipyard:1,ore_extractor:1,processor:1,volatile_well:1,fuel_refinery:1}};expect(waits({refined_alloy:1679,components:665},one)).toBe('/shipyard');expect(waits({refined_alloy:1680,components:665},one)).toBe('/development?building=civil_district');
  // After the order nothing is kept.
  expect(resting({stocks:{refined_alloy:875,components:385}},{},[FIRST]).path).toBe('/research?tech=first');
 });
 it('welcomes people only up to 120, with houses and volatiles for them',()=>{
  const people=(total:number,capacity=180,volatiles=3000)=>resting({population:{total,available:60,capacity},stocks:{refined_alloy:0,components:3150,volatiles}});
  expect(people(119).path).toBe('/development?section=population');quiet(people(120));quiet(people(110,119));expect(people(110,120).path).toBe('/development?section=population');quiet(people(110,180,300));
 });
 it('asks for free workers only where the server does',()=>{
  const nobody={total:100,available:0,capacity:180};
  expect(says(ready({population:nobody,first_session:[...ready().first_session!,'orbital_shipyard']}),INDUSTRY).path).toBe('/development?building=processor');
  // The Poço is built without them, also where its first level is not one of those that came with the ship.
  expect(resting({population:nobody,districts:{...flying().districts,civil_district:2,research_lab:1,processor:1}}).path).toBe('/development?building=volatile_well');
 });
 it('goes from the Poço to the Refinaria, to the second team, and to energy only for these two',()=>{
  const base={solar_field:3,orbital_shipyard:1,civil_district:1,ore_extractor:1,research_lab:1,processor:1},after=(districts:object,energy=10,change:Partial<State>={})=>resting({districts:{...base,...districts},...change},{energy_consumption:energy});
  expect(after({}).path).toBe('/development?building=volatile_well');expect(after({},10,{construction:[{id:'volatile_well',complete_at:30}] as never}).path).toBe('/development?building=fuel_refinery');
  expect(after({volatile_well:1})).toMatchObject({path:'/development?building=fuel_refinery',text:expect.stringContaining('Enquanto isso, monte a Refinaria: ela faz o combustível das naves.')});
  expect(after({volatile_well:1},10,{construction:[{id:'fuel_refinery',complete_at:30}] as never}).path).toBe('/development?building=civil_district');
  // No energy for the Refinaria, and enough for a second district: the energy comes first.
  expect(after({volatile_well:1},16).path).toBe('/development?building=solar_field');quiet(after({volatile_well:1,fuel_refinery:1,civil_district:2},18));
  expect(after({fuel_refinery:1},17).path).toBe('/development?building=solar_field');
  // The Poço cannot be built, and the Refinaria lives from it.
  expect(after({},10,{building_quotes:{fuel_refinery:FREE} as never}).path).not.toBe('/development?building=fuel_refinery');
 });
 it('begins with the energy, and says that it is free',()=>{
  const {state}=cases.find(c=>!Object.keys(c.state.districts).length&&!c.state.construction.length&&c.state.capacities.construction_slots_available>0)!;
  expect(guideAdvice(catalog,state,GUIDE_STEPS[0],state.observed_at!)).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'O planeta ainda não tem nada. O Campo solar dá a energia que as outras instalações usam. As peças vieram com a nave que pousou: não custa nada.'});
 });
 it('sends who looks at a colony to the home planet, where the first levels are free',()=>{
  const {state}=cases[0];expect(guideAdvice(catalog,{...state,active_planet:{home:false}} as unknown as State,GUIDE_STEPS[0],0).text).toContain('Selecione o planeta natal');
  expect(guideAdvice(catalog,{...state,active_planet:undefined} as unknown as State,GUIDE_STEPS[0],0).text).not.toContain('Selecione');
 });
});
