import {describe,expect,it} from 'vitest';
import {GUIDE_STEPS,advisor,guideAdvice,guideProgress,nextOfBase,recommendation,type Advice} from '../frontend/src/universe/experience';
import type {Catalog,State} from '../frontend/src/types/game';
import rows from './fixtures/guide-advice.json';
// tests/test_start_from_nothing.py writes the states, from players at random, and the orders that the server takes in each.
const catalog=rows.catalog as unknown as Catalog,cases=rows.cases.map((c,seed)=>({seed,takes:c.takes as Takes,state:{...c.state,economic_districts:[],storage:{},planets:[{}]} as unknown as State}));
type Takes={build:string[];demolish:string[];research:string[];recruit:boolean;ship:boolean;explore:boolean};
/** What the server says of the order that the advice leads to. Undefined when the advice is to wait, to gather resources or to look at something. */
function taken({path,text}:Pick<Advice,'path'|'text'>,takes:Takes){
 const at=new URL(path,'http://x'),id=at.searchParams.get('building');
 if(/Pode fechar o jogo|está chegando|volta em/.test(text)&&!text.includes('Enquanto isso'))return undefined;
 if(id)return takes[text.includes('Demola')?'demolish':'build'].includes(id);
 if(at.searchParams.get('section')==='population')return takes.recruit;
 if(at.pathname==='/research')return takes.research.includes(at.searchParams.get('tech')!);
 return at.pathname==='/shipyard'?takes.ship:at.pathname==='/galaxy'?takes.explore:undefined;
}
describe('the advice of the guide',()=>{
 it('is never an order that the server refuses, in each step that is not done: so also after each choice of skipped steps',()=>{
  const refused:unknown[]=[],given=new Map<string,Set<string>>();
  for(const {seed,state,takes} of cases){
   const now=state.observed_at!,{done}=guideProgress(state,{},true),something=Object.values(state.districts).some(n=>n>0),after=nextOfBase(catalog,state,now);
   const judge=(where:string,advice:Pick<Advice,'path'|'text'>,own?:boolean)=>{
    const answer=taken(advice,takes);given.set(where,(given.get(where)??new Set()).add(answer===undefined?'no order':advice.path));
    if(answer===false)refused.push([seed,where,advice.text,advice.path]);
    // Nobody waits or gathers resources for an order that the server takes now.
    if(answer===undefined&&own&&!advice.text.startsWith('Nenhuma Horizon está'))refused.push([seed,where,advice.text,'waits for nothing']);
   };
   for(const step of GUIDE_STEPS.filter(s=>!done.has(s.id))){
    const next=step.builds?.find(id=>!state.first_session!.includes(id)),own=next?takes.build.includes(next):step.id==='ship'?takes.ship:step.id==='mission'?takes.explore:step.id==='research'&&takes.research.includes('energy_engineering');
    judge(step.id,guideAdvice(catalog,state,step,now),own);
   }
   judge('Visão geral',recommendation(catalog,state,now));if(after)judge('the end',after);
   if(something&&!state.districts.research_lab)judge('Colônias',advisor(catalog,state,now).build('research_lab'),takes.build.includes('research_lab'));
  }
  expect(refused).toEqual([]);expect([...given.keys()].sort()).toEqual([...GUIDE_STEPS.map(s=>s.id),'Visão geral','Colônias','the end'].sort());
  // The states ask each step for different things.
  const SHIP=['/shipyard','/economy','/development?section=population',...['orbital_shipyard','solar_field','civil_district','processor','ore_extractor','volatile_well','fuel_refinery'].map(id=>`/development?building=${id}`)];
  for(const path of SHIP.map(p=>p==='/economy'?'no order':p))expect([...given.get('mission')!],path).toContain(path);expect([...given.get('return')!]).toContain('/galaxy');
  expect([...given.get('research')!]).toContain('/development?building=civil_district');expect(cases.some(c=>GUIDE_STEPS.some(s=>/Demola/.test(guideAdvice(catalog,c.state,s,c.state.observed_at!).text)))).toBe(true);
 });
 const bare=cases.find(c=>!Object.keys(c.state.districts).length&&!c.state.construction.length)!.state;
 const step=(id:string)=>GUIDE_STEPS.find(s=>s.id===id)!,INDUSTRY=step('industry'),SHIP=step('ship'),FREE={cost:{},level:0,next_level:1,duration:32};
 /** The base up to the laboratory, with what the next work needs, and then what the case takes away. */
 const ready=(change:Partial<State>={},capacities:object={})=>({...bare,first_session:['solar_field','ore_extractor','civil_district','research_lab','research'],districts:{solar_field:2,ore_extractor:1,civil_district:1,research_lab:1},construction:[],ships:[],stocks:{refined_alloy:4000,components:1800,volatiles:3000,ion_fuel:400},population:{total:100,available:80,capacity:180},
  building_quotes:{orbital_shipyard:FREE,processor:{...FREE,asks_free_capacity:false},fuel_refinery:FREE,solar_field:{...FREE,cost:{refined_alloy:840},level:1}},...change,capacities:{...bare.capacities,energy_generation:18,energy_consumption:7,energy_coverage:1,construction_slots_available:1,shipyard_slots_available:1,...capacities}} as unknown as State);
 const MAKERS={solar_field:3,ore_extractor:1,volatile_well:1,processor:1},POOR=(refined_alloy:number)=>({districts:{...MAKERS,research_lab:1},stocks:{refined_alloy,volatiles:9,raw_ore:9}});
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
  expect(ship({})).toBe('/shipyard');expect(ship({stocks:{refined_alloy:4000,components:1800}})).toBe('/development?building=fuel_refinery');expect(ship({stocks:{refined_alloy:4000,components:1800},districts:{orbital_shipyard:1,fuel_refinery:1,volatile_well:1}})).toBe('/economy');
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
  expect(yard({total:100,available:2,capacity:180})).toEqual({path:'/development?section=population',cta:'Ver a população',text:'A Horizon precisa de 3 tripulantes livres. Acolha habitantes.'});
  const house={path:'/development?building=civil_district',cta:'Ver o Distrito civil'};
  expect(yard({total:100,available:2,capacity:100})).toEqual({...house,text:'A Horizon precisa de 3 tripulantes livres, e não há casa para mais gente. Construa o Distrito civil primeiro.'});
  expect(yard({total:180,available:2,capacity:180},{civil_district:1}).text).toMatch(/Amplie o Distrito civil primeiro\.$/);
  expect(says(ready({population:{total:180,available:4,capacity:180}}))).toEqual({...house,text:'Estaleiro orbital precisa de 10 trabalhadores livres, e não há casa para mais gente. Amplie o Distrito civil primeiro.'});
 });
 it('gives a laboratory its energy and its price before the research, and builds it again when it is gone',()=>{
  const research=(change:Partial<State>={},capacities:object={})=>says(ready(change,capacities),step('research'));
  expect(research().path).toBe('/research?tech=energy_engineering');expect(research({districts:{research_lab:1}},{energy_generation:0,energy_consumption:3,energy_coverage:0}).path).toBe('/development?building=solar_field');
  expect(research({districts:{...MAKERS,research_lab:1},stocks:{refined_alloy:699,components:280,raw_ore:9,volatiles:9}})).toMatchObject({path:'/economy',text:expect.stringMatching(/^Faltam recursos para a pesquisa\. .*faltam? 1/i)});expect(research({districts:{solar_field:2},building_quotes:{research_lab:FREE} as never}).path).toBe('/development?building=research_lab');
 });
 it('waits for a yard that is busy, until its first ship is ready, and asks for the price of the Horizon',()=>{
  const yard=(change:Partial<State>,slots=0)=>says(ready({first_session:[...ready().first_session!,'orbital_shipyard'],districts:{orbital_shipyard:1,solar_field:3},...change},{shipyard_slots_available:slots})),ships=[{id:'a',hull_id:'wayfarer_hull',ready_at:90},{id:'b',hull_id:'wayfarer_hull',ready_at:50}] as never;
  expect(yard({ships})).toMatchObject({until:50,text:expect.stringMatching(/^O Estaleiro está ocupado por mais 50s\. Depois, peça a Horizon\./)});expect(yard({ships},1).until).toBeUndefined();
  // The ship is ready on the clock of the screen, and the answer that frees the yard has not come.
  const late=yard({ships:[{id:'a',hull_id:'wayfarer_hull',ready_at:-1}] as never});expect([late.path,late.until]).toEqual(['/shipyard',undefined]);
  expect(yard({districts:{...MAKERS,orbital_shipyard:1},stocks:{refined_alloy:559,components:1800,ion_fuel:400,volatiles:9,raw_ore:9}},1)).toMatchObject({path:'/economy',text:expect.stringMatching(/^Faltam recursos para a Horizon\./)});expect(yard({},1).path).toBe('/shipyard');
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
  const dear={cost:{refined_alloy:900}};expect(says(ready({building_quotes:{orbital_shipyard:dear,solar_field:FREE} as never,...POOR(899)}))).toMatchObject({path:'/economy',text:expect.stringMatching(/A primeira demora: por isso ele vem cedo\. Faltam recursos\. .*faltam? 1/i)});
  expect(says(ready({building_quotes:undefined}))).toEqual({path:'/development?building=orbital_shipyard',cta:'Ver o Estaleiro orbital',text:'O Estaleiro monta naves na órbita do planeta. A primeira demora: por isso ele vem cedo.'});
  expect(says(ready({building_quotes:{orbital_shipyard:dear} as never})).text).not.toContain('não custa nada');
  expect(says(ready({building_quotes:{orbital_shipyard:FREE,solar_field:{cost:{refined_alloy:840}}} as never,...POOR(839)},{energy_consumption:15}))).toMatchObject({path:'/economy',text:expect.stringMatching(/^Estaleiro orbital usa 6 de energia e há 3 livre\. Campo solar espera por recursos\. .*: faltam? 1/)});
  expect(says(ready({building_quotes:undefined},{energy_consumption:15})).path).toBe('/development?building=solar_field');
  expect(says(ready({districts:{processor:1},first_session:['processor']},{energy_generation:0}),step('energy')).text).toMatch(/^O Campo solar dá a energia/);
  expect(says(ready({districts:{processor:1}},{energy_generation:0,energy_consumption:4})).text).toBe('Estaleiro orbital usa 6 de energia e há 0 livre. Construa o Campo solar primeiro.');
 });
 const FIRST={...rows.catalog.technologies.find(t=>t.id==='extraction')!,id:'first',name:'Primeira'},SECOND=rows.catalog.technologies.find(t=>t.id==='computing')!;
 it.each([
  ['is of a later tier',{tier:2},{}],['is a breakthrough',{kind:'breakthrough'},{}],['asks for a technology',{requires:['naval_doctrine']},{}],['asks for a level',{level_requires:{orbital_engineering:2}},{}],['asks for a building',{infrastructure:{civil_lab:1}},{}],
  ['is too dear at its level',{},{empire_levels:{first:5}}],['is too dear, and the catalog names no growth of the price',{level_cost_growth:undefined},{empire_levels:{first:5}}],['is in a domain that is busy',{},{research_domains:{civil:{active:'x'}}}],
 ] as [string,object,object][])('advises the next research when the first one %s',(_,tech,change)=>{
  expect(resting({},{},[FIRST,SECOND]).path).toBe('/research?tech=first');expect(resting(change as Partial<State>,{},[{...FIRST,...tech},SECOND])).toMatchObject({path:'/research?tech=computing',text:expect.stringContaining(`Enquanto isso, pesquise Computação de frotas${'research_domains' in change?', em outro domínio':''}.`)});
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
  expect(guideAdvice(catalog,bare,GUIDE_STEPS[0],0)).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'O planeta ainda não tem nada. O Campo solar dá a energia que as outras instalações usam. As peças vieram com a nave que pousou: não custa nada.'});
 });
 it('sends who looks at a colony to the home planet, where the first levels are free',()=>{
  const {state}=cases[0];expect(guideAdvice(catalog,{...state,active_planet:{home:false}} as unknown as State,GUIDE_STEPS[0],0).text).toContain('Selecione o planeta natal');
  expect(guideAdvice(catalog,{...state,active_planet:undefined} as unknown as State,GUIDE_STEPS[0],0).text).not.toContain('Selecione');
 });
 /** The base stands and a Horizon is at home, unless a case says something else. */
 const HOME={id:'h',hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',mass:10,ready_at:-1},AWAY={id:'f',ship_ids:['h'],status:'TRANSIT',operation:'MOVE',x:0,y:0,destination_x:1,destination_y:0,departure_at:-60,arrival_at:120};
 const stands=(change:object={},capacities:object={})=>ready({first_session:['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor','ship','research'],system:{x:0,y:0} as never,planets:[{id:'home',x:0,y:0}] as never,ships:[HOME] as never,fleets:[],districts:{...MAKERS,orbital_shipyard:1,civil_district:1,research_lab:1,fuel_refinery:1},stocks:{refined_alloy:4000,components:1800,raw_ore:900,volatiles:3000,ion_fuel:400},population:{total:120,available:60,capacity:180},...change},capacities);
 const without=(id:string)=>{const {[id]:_,...districts}=stands().districts;return districts;},mission=(change:object={},capacities:object={})=>says(stands(change,capacities),step('mission'));
 it('builds the Estaleiro before the Horizon that a skipped step left out, and asks for all that the ship needs',()=>{
  const none=(change:object={},capacities:object={})=>mission({ships:[],...change},capacities);
  expect(none()).toEqual({path:'/shipyard',cta:'Ir ao Estaleiro',text:'Falta a Horizon. Construa uma no Estaleiro.'});
  expect(none({districts:without('orbital_shipyard')})).toEqual({path:'/development?building=orbital_shipyard',cta:'Ver o Estaleiro orbital',text:'A Horizon é montada no Estaleiro. Construa o Estaleiro orbital primeiro.'});
  expect(none({population:{total:100,available:2,capacity:180}}).path).toBe('/development?section=population');expect(none({stocks:{refined_alloy:0,components:900,raw_ore:9,volatiles:9,ion_fuel:9}}).path).toBe('/economy');
  expect(none({ships:[{...HOME,hull_id:'wayfarer_hull',ready_at:40}]},{shipyard_slots_available:0})).toMatchObject({until:40,text:expect.stringMatching(/^O Estaleiro está ocupado por mais 40s/)});
  // The last step says the same when no ship is on its way.
  expect(says(stands({ships:[],districts:without('orbital_shipyard')}),step('return')).path).toBe('/development?building=orbital_shipyard');
 });
 it('sends the Horizon only from here, with fuel for both ways and a place among the fleets',()=>{
  expect(mission().path).toBe('/galaxy');
  // 10 there and 10 back.
  expect(mission({stocks:{...stands().stocks,ion_fuel:20}}).path).toBe('/galaxy');expect(mission({stocks:{...stands().stocks,ion_fuel:19}})).toMatchObject({path:'/economy',text:expect.stringMatching(/^A viagem gasta 20 de combustível, ida e volta\. .*faltam? 1/)});
  expect(mission({stocks:{...stands().stocks,ion_fuel:0},districts:without('fuel_refinery')})).toMatchObject({path:'/development?building=fuel_refinery',text:'A viagem gasta 20 de combustível, ida e volta. Falta: Combustível iônico. Construa a Refinaria primeiro.'});
  const others=[1,2].map(i=>({...AWAY,id:`o${i}`,ship_ids:[`o${i}`],arrival_at:60*i}));
  expect(mission({fleets:others})).toMatchObject({until:60,text:expect.stringMatching(/^Já há 2 frotas em viagem, e este é o limite\. A próxima chega em 1min\./)});expect(mission({fleets:others.slice(1)}).path).toBe('/galaxy');expect(mission({fleets:others,empire_levels:{computing:1}}).path).toBe('/galaxy');
  expect(mission({fleets:[AWAY]})).toEqual({path:'/fleets',cta:'Ver a viagem',until:120,text:'Sua Horizon está em viagem por mais 2min.'});
  const parked=(change:object={},rest:object={})=>mission({fleets:[{...AWAY,status:'ARRIVED',x:1,...change}],...rest});
  // 10 back: with less the one outside cannot return alone, and the yard takes the order for another one.
  expect(parked({fuel_reserve:9})).toEqual({path:'/shipyard',cta:'Ir ao Estaleiro',text:'Nenhuma Horizon está neste planeta, e a que está fora não tem combustível para voltar. Construa outra no Estaleiro.'});
  for(const answer of [parked({fuel_reserve:10}),parked({fuel_reserve:9},{stocks:{...stands().stocks,refined_alloy:0}}),parked({fuel_reserve:9},{districts:without('orbital_shipyard')})])expect(answer.path).toBe('/fleets');
  expect(parked()).toEqual({path:'/fleets',cta:'Ver frotas',text:'Nenhuma Horizon está neste planeta. Veja em Frotas como trazer uma de volta.'});
 });
 it('asks for another Horizon only when each one outside is parked without the fuel to reach an own planet',()=>{
  const planets=[{id:'home',x:0,y:0},{id:'colony',x:5,y:0}],built={...HOME,id:'b',planet_id:'colony',system_x:5,system_y:0},out={...HOME,planet_id:null},fleet=(fuel_reserve:number,change:object={})=>({...AWAY,status:'ARRIVED',x:2,fuel_reserve,...change});
  const path=(ships:object[],fleets:object[])=>{const state={planets,ships,fleets} as never,answer=mission(state);expect(recommendation(catalog,stands(state),0)).toMatchObject({text:answer.text,path:answer.path});return answer.path;};
  // Built at another own colony, it has no fleet, and that colony pays its flight.
  for(const ship of [built,{...built,planet_id:null}])expect(path([ship],[])).toBe('/fleets');
  // From 2:0 it is 20 to the home planet and 30 to the colony.
  expect(path([out],[fleet(20)])).toBe('/fleets');expect(path([out],[fleet(19)])).toBe('/shipyard');
  expect(path([out],[fleet(10,{x:4})])).toBe('/fleets');expect(path([out],[fleet(9,{x:4})])).toBe('/shipyard');
  for(const ships of [[built,out],[out,built]])expect(path(ships,[fleet(19)])).toBe('/fleets');
  const second={...out,id:'s'};expect(path([out,second],[fleet(19),fleet(20,{id:'g',ship_ids:['s']})])).toBe('/fleets');expect(path([out,second],[fleet(19),fleet(19,{id:'g',ship_ids:['s']})])).toBe('/shipyard');
  // A fleet that is parked on the colony leaves with the fuel of the colony.
  expect(path([{...out,planet_id:'colony'}],[fleet(0,{x:5})])).toBe('/fleets');
 });
 it('welcomes people only with the volatiles for it, and says when they are there or what makes them',()=>{
  const few=(change:object)=>says(ready({first_session:['solar_field'],population:{total:100,available:4,capacity:180},...change}),SHIP);
  expect(few({stocks:{volatiles:400,components:40}}).path).toBe('/development?section=population');
  expect(few({stocks:{volatiles:399,components:40},districts:{solar_field:2,volatile_well:1}})).toMatchObject({path:'/economy',text:expect.stringMatching(/^Estaleiro orbital precisa de 10 trabalhadores livres\. Acolher habitantes gasta recursos\. Voláteis: faltam? 1/)});
  expect(few({stocks:{volatiles:399,components:40}})).toMatchObject({path:'/development?building=volatile_well',text:expect.stringMatching(/Falta: Voláteis\. Construa o Poço de voláteis primeiro\.$/)});
 });
 it('gives a house its energy and its price before it is asked for',()=>{
  const full=(change:object={},capacities:object={})=>says(ready({first_session:['solar_field'],population:{total:100,available:4,capacity:100},districts:{...MAKERS},...change},capacities),SHIP),quotes=ready().building_quotes!;
  expect(full({},{energy_consumption:17})).toEqual({path:'/development?building=solar_field',cta:'Ver o Campo solar',text:'Estaleiro orbital precisa de 10 trabalhadores livres, e não há casa para mais gente. Distrito civil usa 2 de energia e há 1 livre. Amplie o Campo solar primeiro.'});
  expect(full({building_quotes:{...quotes,civil_district:{...FREE,cost:{refined_alloy:5000}}},stocks:{refined_alloy:4999,raw_ore:9,volatiles:9}})).toMatchObject({path:'/economy',text:expect.stringMatching(/Distrito civil espera por recursos\. .*faltam? 1/)});
  expect(full({construction:[{id:'civil_district',complete_at:50}]})).toMatchObject({until:50,text:expect.stringMatching(/Distrito civil em obra: pronto em 50s\./)});
 });
 it('gives a level back when people, houses and energy wait for each other, and only one that the server takes',()=>{
  const stuck=(districts:object,change:object={},capacities:object={})=>says(stands({first_session:['solar_field'],population:{total:100,available:1,capacity:100},districts:{solar_field:2,civil_district:1,...districts},...change},{energy_consumption:18,...capacities}),step('research'));
  expect(stuck({ore_extractor:1,processor:2})).toEqual({path:'/development?building=processor',cta:'Ver o Processador',text:'Falta gente e energia livre, e não há casa para mais gente. Demola um nível de Processador de materiais: isso libera as duas.'});
  // A second level goes before a first one, and the last Poço stays.
  expect(stuck({processor:1,ore_extractor:2}).path).toBe('/development?building=ore_extractor');expect(stuck({volatile_well:1,ore_extractor:1}).path).toBe('/development?building=ore_extractor');expect(stuck({volatile_well:2,ore_extractor:1}).path).toBe('/development?building=volatile_well');
  // Neither one with a work under way nor a yard that is busy.
  expect(stuck({ore_extractor:1,processor:2},{construction:[{id:'processor',complete_at:50}]}).path).toBe('/development?building=ore_extractor');
  expect(stuck({orbital_shipyard:1,ore_extractor:1},{},{shipyard_slots_available:0}).path).toBe('/development?building=ore_extractor');expect(stuck({orbital_shipyard:1,ore_extractor:1}).path).toBe('/development?building=orbital_shipyard');
  for(const nothing of [{storage_depot:1},{volatile_well:1}])expect(stuck(nothing)).toMatchObject({path:'/economy',text:expect.stringMatching(/Nenhuma obra cabe agora\.$/)});
 });
 it('builds what makes a resource, or what that one works on, before it waits for it',()=>{
  const poor=(districts:object,stocks:object,capacities:object={})=>mission({ships:[],districts:{orbital_shipyard:1,...districts},stocks:{ion_fuel:9,...stocks},building_quotes:{...ready().building_quotes,ore_extractor:FREE,solar_field:FREE}},capacities);
  expect(poor({solar_field:3},{})).toMatchObject({path:'/development?building=processor',text:'Faltam recursos para a Horizon. Falta: Liga refinada. Construa o Processador primeiro.'});
  expect(poor({solar_field:3,processor:1,volatile_well:1},{volatiles:9})).toMatchObject({path:'/development?building=ore_extractor',text:'Faltam recursos para a Horizon. Falta: Liga refinada, e para isso Ferrita bruta. Construa o Extrator primeiro.'});
  expect(poor({solar_field:3,processor:1},{volatiles:9,raw_ore:9}).path).toBe('/economy');
  expect(poor({processor:1},{volatiles:9,raw_ore:9},{energy_generation:0,energy_coverage:0})).toMatchObject({path:'/development?building=solar_field',text:expect.stringContaining('As instalações estão sem energia. Construa o Campo solar primeiro.')});
  // On a colony the first levels have a price: what makes alloy may itself wait for alloy, and the first field too.
  const dear={cost:{refined_alloy:770}},colony=(districts:object,capacities:object={})=>mission({ships:[],districts:{orbital_shipyard:1,...districts},stocks:{ion_fuel:9,volatiles:9,raw_ore:9},building_quotes:{processor:dear,solar_field:dear}},capacities);
  expect(colony({solar_field:3}).path).toBe('/economy');expect(colony({processor:1},{energy_generation:0,energy_coverage:0}).path).toBe('/economy');
 });
 it('builds what needs no free energy also when the next field lacks people',()=>{
  expect(says(ready({first_session:['solar_field'],population:{total:100,available:1,capacity:100}},{energy_consumption:17}),INDUSTRY).path).toBe('/development?building=processor');
 });
 it('asks for people where nobody works in the laboratory, and advises no research there',()=>{
  const nobody={workforce_coverage:0,energy_coverage:1};expect(says(stands({first_session:['research_lab']},nobody),step('research'))).toMatchObject({path:'/development?section=population',text:'Ninguém trabalha no Centro de Pesquisa. Acolha habitantes.'});
  quiet(resting({},nobody,[FIRST]));
 });
 it('sends who looks at a colony home also for a ship and a mission, but not away from the news of a voyage',()=>{
  const away={active_planet:{home:false}};expect(mission(away).path).toBe('/overview');expect(says(stands({...away,ships:[]}),SHIP).path).toBe('/overview');expect(says(stands({...away,fleets:[{...AWAY,operation:'SURVEY'}]}),step('return')).path).not.toBe('/overview');
 });
 it('says after the guide what the server takes for the base, and nothing when it stands',()=>{
  const after=(districts:object,capacities:object={})=>nextOfBase(catalog,stands({districts,building_quotes:{...ready().building_quotes,volatile_well:{...FREE,asks_free_capacity:false},civil_district:FREE}},capacities),0);
  expect(after(without('volatile_well'),{energy_consumption:17})).toMatchObject({path:'/development?building=solar_field',text:'Falta da base: Poço de voláteis. Poço de voláteis usa 2 de energia e há 1 livre. Amplie o Campo solar primeiro.'});
  expect(after(stands().districts,{energy_consumption:17})!.path).toBe('/development?building=solar_field');expect(after(stands().districts)!.path).toBe('/development?building=civil_district');expect(after({...stands().districts,civil_district:2})).toBeUndefined();
 });
 it('recommends on Visão geral only what the server takes: a laboratory, a research, a ship and a mission',()=>{
  const says=(change:object,capacities:object={},research?:object[])=>recommendation(catalog,stands({planets:[{}],...change},{workforce_coverage:1,...capacities}),0,research as never),quote={requirements:[],cost:{refined_alloy:4000}};
  expect(says({districts:without('research_lab')},{energy_consumption:16})).toMatchObject({title:'Falta o Centro de Pesquisa',path:'/development?building=solar_field'});
  expect(says({},{},[quote])).toMatchObject({title:'Laboratório disponível',path:'/research'});
  for(const none of [undefined,[],[{...quote,cost:{refined_alloy:4001}}],[{...quote,requirements:['x']}]])expect(says({},{},none).title).toBe('Novos destinos à vista');
  expect(says({ships:[],districts:without('orbital_shipyard')},{energy_consumption:13})).toMatchObject({title:'Falta o Estaleiro',path:'/development?building=solar_field'});
  expect(says({ships:[],population:{total:100,available:2,capacity:180}})).toMatchObject({title:'Prepare a primeira exploradora',path:'/development?section=population'});
  expect(says({stocks:{...stands().stocks,ion_fuel:19}})).toMatchObject({title:'Novos destinos à vista',path:'/economy'});
 });
});
