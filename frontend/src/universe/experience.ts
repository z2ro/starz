import { useEffect, useRef, useState } from 'react';
import { coverage, duration, fmt, label, nominalRate } from '../app/format';
import type { Catalog, District, Fleet, Ship, State } from '../types/game';
export const missionNames: Record<string,string> = { STELLAR_DELIVERY:'Entregar módulos estelares', RECON:'Reconhecimento', REINFORCE:'Reforçar planeta', MOVE:'Reposicionar', SURVEY:'Explorar sistema', COLONIZE:'Fundar colônia', TRANSPORT:'Transportar recursos', ESPIONAGE:'Espionar', ATTACK:'Atacar', EXPEDITION:'Expedição científica', RETURN:'Retornar à origem', STATIONED:'Estacionada' };
export const categoryNames: Record<string,string> = {all:'Todas',energy:'Energia',industry:'Indústria',expansion:'Expansão',science:'Ciência',military:'Defesa e combate'};
export const effectNames: Record<string,string> = {energy:'Geração de energia',mining:'Extração',processing:'Rendimento industrial',components:'Componentes',fleet_slots:'Frotas simultâneas',sensors:'Sensores',espionage:'Espionagem',counter_intelligence:'Proteção contra espionagem',speed:'Velocidade de viagem',weapons:'Poder militar',shields:'Escudos',armor:'Blindagem',cargo:'Carga',fuel:'Eficiência de combustível',colonies:'Mundos adicionais',workforce:'Eficiência dos trabalhadores',research:'Velocidade de pesquisa',ship_speed:'Velocidade de montagem',defense:'Defesa planetária',carrier:'Alas embarcadas',transport:'Eficiência de transporte',build_speed:'Velocidade de construção',alloy:'Produção de ligas',population:'Capacidade habitacional',expedition:'Coleta científica',storage:'Armazenamento',recruitment:'Acolhimento populacional'};
import {effect,freeToGo,fuelTo,pacesOf,readyHere} from '../views/serverRules';
import {shortage} from './shortage';
import {RECRUIT_PEOPLE,recruitPrice} from './recruitment';
export {lacks,shortage} from './shortage';
// What the level of an installation adds: `economic_catalog` and `ENERGY_GROWTH` in starz/simulation.py, `GROWTH` in starz/storage.py.
const OUTPUT_GROWTH=1.08,ENERGY_GROWTH=1.15,DEPOT_GROWTH=1.6;
// What a research may change in the production of a planet. Energy and workers count only where they are short.
const RESEARCH={output:['mining','processing','components','alloy','storage'],energy:['energy','energy_efficiency'],workers:['workforce']};
// Missions that bring nothing to a planet of the player.
const EMPTY_HANDED=['SURVEY','MOVE','REINFORCE','COLONIZE','RECON','ESPIONAGE'];
/**
 * Seconds until production brings a stock to `price`, with the works under way, or the reason why it never does.
 * It follows `produce` in starz/economy.py and the works of `Engine.advance`, at the speed of the universe.
 * Undefined when the production is not known, or when something that the screen cannot foresee ends first: a research that changes the
 * production, a defense, a fleet that may bring cargo.
 */
export function timeToPay(catalog:Catalog,state:State,resource:string,price:number):number|string|undefined{
 const c=state.capacities,levels={...state.districts},limits={...state.storage},stocks={...state.stocks},stock=(r:string)=>stocks[r]??0,speed=state.speed??1;
 const economic=(state.economic_districts??[]).map(d=>({...d,production:{...d.production},processing:{...d.processing}}));
 let energy=c.energy_coverage,workers=c.workforce_coverage,generation=c.energy_generation,consumption=c.energy_consumption,demand=c.workforce_demand;
 if(!Number.isFinite(Math.min(energy,workers))||!economic.some(d=>(levels[d.id]??0)>0))return undefined;
 const start=state.observed_at??0,at=(stamp:number)=>Math.max(0,stamp-start)*speed/60,works=[...state.construction??[]].sort((a,b)=>a.complete_at-b.complete_at),slowed=Math.min(energy,workers)<1;
 let energyShort=energy<1,workersShort=workers<1;
 /** Does nothing that the screen cannot foresee end before this minute? */
 const sure=(until:number)=>{
  const ends=(stamp:number|null|undefined)=>typeof stamp==='number'&&at(stamp)<=until;
  const sooner=slowed||(state.planets?.length??1)>1||works.some(w=>w.id.endsWith('_lab'));
  const changes=Object.values(state.research_domains??{}).some(job=>{
   if(!job.active||!sooner&&job.complete_at!==null&&!ends(job.complete_at))return false;
   const tech=catalog.technologies.find(t=>t.id===job.active),effects=[tech?.effects??{},...Object.values(tech?.milestones??{})].flatMap(Object.keys),has=(keys:string[])=>effects.some(e=>keys.includes(e));
   return !tech||has(RESEARCH.output)||energyShort&&has(RESEARCH.energy)||workersShort&&has(RESEARCH.workers);
  });
  const carries=(id:string)=>{const ship=state.ships?.find(s=>s.id===id);return (catalog.ships.find(h=>h.id===ship?.hull_id)?.cargo_capacity??1)>0;};
  return !changes&&!works.some(w=>w.id==='orbital_battery'&&ends(w.complete_at))&&!(state.defenses?.queue??[]).some(j=>!j.repair&&ends(j.complete_at))
   &&!(state.fleets??[]).some(f=>f.status==='TRANSIT'&&!EMPTY_HANDED.includes(f.operation??f.mission)&&ends(f.arrival_at)&&f.ship_ids.some(carries));
 };
 let minutes=0,first:number|undefined;
 for(let event=0;event<200;event++){
  const active=economic.filter(d=>(levels[d.id]??0)>0),full=(r:string)=>r in limits&&stock(r)>=limits[r],empty=(r:string)=>stock(r)<=0,made:Record<string,number>={},used:Record<string,number>={},rates:Record<string,number>={},rate=(r:string)=>rates[r]??0;
  const paces=pacesOf(active.map(d=>({id:d.id,most:levels[d.id]*Math.min(energy,workers),processing:d.processing,production:d.production})),empty,full);
  for(const d of active)for(const [flow,sum]of [[d.production,made],[d.processing,used]]as const)for(const [r,n]of Object.entries(flow))sum[r]=(sum[r]??0)+n*paces[d.id];
  for(const r of Object.keys({...made,...used})){const net=(made[r]??0)-(used[r]??0);rates[r]=(empty(r)||full(r))&&Math.abs(net)<=1e-9*(used[r]??0)?0:net;}
  first??=rate(resource);
  // When each stock ends or fills, and when the next work is done.
  const ends=Object.entries(rates).flatMap(([r,n])=>n<0&&stock(r)>0?[[r,stock(r)/-n,0]as const]:n>0&&stock(r)<limits[r]?[[r,(limits[r]-stock(r))/n,limits[r]]as const]:[]);
  const next=works[0]?at(works[0].complete_at)-minutes:Infinity,interval=Math.min(next,...ends.map(end=>end[1])),needed=rate(resource)>0&&!(limits[resource]<price)?(price-stock(resource))/rate(resource):Infinity;
  if(needed<Infinity&&needed<=interval)return sure(minutes+needed)?Math.max(0,minutes+needed)*60/speed:undefined;
  if(interval===Infinity)return !sure(Infinity)?undefined:limits[resource]<price?`o armazém guarda só ${fmt(limits[resource])}`:!first?'sem produção':first<0?'o consumo é maior que a produção':'a matéria-prima acaba antes';
  minutes+=interval;
  for(const [r,n]of Object.entries(rates))stocks[r]=r in limits&&stock(r)<limits[r]?Math.min(limits[r],stock(r)+n*interval):stock(r)+Math.min(0,n*interval);
  for(const [r,after,value]of ends)if(after<=interval)stocks[r]=value;
  if(next<=interval){
   const d=economic.find(item=>item.id===works[0].id),n=levels[works[0].id]??0,grow=(growth:number)=>n>0?growth:1;
   if(!d)return undefined;
   // The next level, with the levels below it made better too.
   generation+=d.energy_generation*((n+1)*grow(ENERGY_GROWTH)-n);d.energy_generation*=grow(ENERGY_GROWTH);consumption+=d.energy_consumption;demand+=d.workforce;
   for(const flow of [d.production,d.processing])for(const r of Object.keys(flow))flow[r]*=grow(OUTPUT_GROWTH);
   if(d.id==='storage_depot')for(const r of Object.keys(limits))limits[r]*=DEPOT_GROWTH;
   levels[d.id]=n+1;works.shift();first=undefined;
   energy=consumption<=0?1:Math.min(1,generation/consumption);workers=demand<=0?1:Math.min(1,c.workforce_supply/demand);
   if(!Number.isFinite(Math.min(energy,workers)))return undefined;
   energyShort||=energy<1;workersShort||=workers<1;
  }
 }
}
/**
 * What level `next` of an installation adds, at the speed of this server. An order needs free energy and workers, so nothing slows the
 * new level: amounts a minute and work a second are what the server gives while there is raw material and room in the stores.
 * The effects of research are in `economic_districts`, whose numbers belong to the level that stands.
 */
export function levelGains(catalog:Catalog,state:State,district:District,next:number){
 const real=state.economic_districts?.find(d=>d.id===district.id)??district,stands=Math.max(1,state.districts[district.id]??0),speed=state.speed??1;
 /** A whole installation at this level, for one of a flow that is 1 at level 1. */
 const whole=(level:number,growth:number)=>level>0?level*growth**(level-stands):0,added=(growth:number)=>whole(next,growth)-whole(next-1,growth);
 const perMinute=(flow:Record<string,number>)=>Object.keys(flow).map(id=>[id,added(OUTPUT_GROWTH)*nominalRate(catalog,{...state,districts:{[district.id]:1},economic_districts:[{...real,production:flow}]},id)] as const);
 return {production:perMinute(real.production),processing:perMinute(real.processing),energy:real.energy_generation*added(ENERGY_GROWTH),research:real.research_rate*speed};
}
/** "Faltam 392, em cerca de 1h 6min", or why waiting does not help. */
export function missingText(catalog:Catalog,state:State,resource:string,price:number){
 const wait=timeToPay(catalog,state,resource,price),missing=`Faltam ${fmt(price-(state.stocks[resource]??0),1)}`;
 return wait===undefined?missing:typeof wait==='string'?`${missing}: ${wait}`:`${missing}, em cerca de ${duration(wait)}`;
}

const received=new WeakMap<State,number>();
/** The clock of the server: its last answer and the time since then. A wrong clock of the browser changes nothing. */
export function serverNow(state:State){
 if(state.observed_at===undefined)return Date.now()/1000;
 if(!received.has(state))received.set(state,performance.now());
 return state.observed_at+(performance.now()-received.get(state)!)/1000;
}
/** The same clock for a screen that shows a wait: it goes on every second while there is one. */
export function useServerNow(state:State,waiting:boolean){
 const [,tick]=useState(0);
 useEffect(()=>{if(!waiting)return;const timer=setInterval(()=>tick(n=>n+1),1000);return()=>clearInterval(timer);},[waiting]);
 return serverNow(state);
}

/**
 * One order for one click. Its button rests from the click until the first answer of the server that counts the order: what it says before
 * is old. A refused order is free again after the time of a double click. A refresh in the background stops nothing.
 * `also` has a mark of each other answer that the button reads: it rests until all of them are new. `order` must not wait for those answers.
 * `reads` says how many of `also` the button on the screen reads now: the others are kept for when it is another one.
 * With `freeOnRefusal` the refusal frees the button at once. Without an answer the order may count: then it rests the time of a double click.
 */
export function useSingleOrder(state:State,{also=[],reads=also.length,freeOnRefusal=false}:{also?:readonly unknown[];reads?:number;freeOnRefusal?:boolean}={}){
 const answers=[state,...also],latest=useRef(answers),[resting,rest]=useState<readonly unknown[]|boolean>(false);latest.current=answers;
 const give=async(order:()=>Promise<unknown>)=>{
  rest(true);const pause=new Promise(done=>setTimeout(done,700));let old:readonly unknown[]|false=false;
  try{await order();old=latest.current;}
  // The message of the shell says why.
  catch(e){if(freeOnRefusal&&((e as {status?:number}|undefined)?.status??500)<500){rest(false);return;}}
  await pause;rest(old);
 };
 return {resting:typeof resting==='boolean'?resting:resting.some((old,i)=>i<=reads&&old===answers[i]),give};
}

/** `builds` are the installations of a step, in the order to build them: `FIRST_BUILDINGS` in starz/simulation.py. `needs` is the one that its order needs. */
export type GuideStep = {id:string;title:string;text:string;path:string;cta:string;builds?:readonly string[];order?:string;needs?:string};
// The ship comes first: its assembly and the second solar field are the two long waits, and in this order they pass at the same time.
// One field feeds the shipyard and the district, and the rest of the base is built when the second field is there.
export const GUIDE_STEPS:readonly GuideStep[] = [
 {id:'energy',title:'Ligue a energia',text:'',path:'/development?building=solar_field',cta:'Ver o Campo solar',builds:['solar_field']},
 {id:'ship',title:'Construa a Horizon',text:'A Horizon é a nave que explora. A montagem demora: peça agora e siga o guia enquanto espera.',path:'/shipyard',cta:'Ir ao Estaleiro',builds:['orbital_shipyard'],order:'ship',needs:'orbital_shipyard'},
 {id:'base',title:'Abrigue gente e tire ferrita',text:'',path:'/development?building=civil_district',cta:'Ver o Distrito civil',builds:['civil_district','ore_extractor']},
 {id:'mission',title:'Explore um sistema vizinho',text:'Toque em um sistema apagado perto do seu, planeje a missão com 1 Horizon, calcule e confirme. O combustível da ida e da volta é pago no envio.',path:'/galaxy',cta:'Abrir o mapa',order:'mission'},
 {id:'research',title:'Comece a pesquisar',text:'A pesquisa continua com o jogo fechado. Engenharia energética dá energia para as próximas obras.',path:'/research?tech=energy_engineering',cta:'Ver a pesquisa',builds:['research_lab'],order:'research',needs:'research_lab'},
 {id:'industry',title:'Faça liga',text:'',path:'/development?building=processor',cta:'Ver o Processador',builds:['processor']},
 {id:'return',title:'Receba a nave de volta',text:'Depois de explorar, a Horizon volta sozinha, e o sistema visitado mostra seus planetas no mapa.',path:'/fleets',cta:'Ver a viagem',order:'return'},
];
/** Why each installation of the base is built. */
const WHY:Record<string,string>={
 solar_field:'O Campo solar dá a energia que as outras instalações usam.',
 ore_extractor:'O Extrator tira ferrita do chão. Da ferrita se faz a liga.',
 civil_district:'O Distrito civil dá casa a mais 80 pessoas. São elas que trabalham nas instalações e nas naves.',
 research_lab:'O Centro de Pesquisa trabalha em três domínios ao mesmo tempo.',
 orbital_shipyard:'O Estaleiro monta naves na órbita do planeta. A primeira demora: por isso ele vem cedo.',
 processor:'O Processador faz liga e componentes, que pagam obras, pesquisas e naves.',
};
/** What the player chose in this browser. What is done comes from the server. */
export type GuideChoice = {seen?:boolean;closed?:boolean;skipped?:string[]};
const operation=(f:Fleet)=>f.operation??f.mission;
const horizons=(state:State)=>state.ships.filter(s=>s.hull_id==='scout_hull');
const withHorizon=(state:State)=>{const ids=new Set(horizons(state).map(s=>s.id));return state.fleets.filter(f=>f.ship_ids.some(id=>ids.has(id)));};
/** The guide lives while the empire has a record of its first session and is still protected as a new one. `finished` says that every step is done or skipped. */
export function guideProgress(state:State,choice:GuideChoice,isProtected:boolean){
 const record=new Set(state.first_session??[]),skipped=Array.isArray(choice.skipped)?choice.skipped:[];
 const done=new Set(GUIDE_STEPS.filter(s=>skipped.includes(s.id)||[...(s.builds??[]),...(s.order?[s.order]:[])].every(part=>record.has(part))).map(s=>s.id)),next=GUIDE_STEPS.find(s=>!done.has(s.id));
 const over=!state.first_session||!isProtected||!!choice.closed;
 return {done,skipped,over,finished:!next,current:over?undefined:next,count:done.size};
}
/** The energy that no installation uses. */
export const freeEnergy=(state:State)=>state.capacities.energy_generation-state.capacities.energy_consumption;
/**
 * What `build` in starz/simulation.py refuses for this planet, in its order: no workers, no energy, no team, no resources. Undefined when it takes the order.
 * Free energy is asked for also where the server does not (`asks_free_capacity`): short of it, all installations slow down.
 */
export function refusedWork(state:State,d:District):'workers'|'energy'|'team'|'cost'|undefined{
 const quote=state.building_quotes?.[d.id],asks=quote?.asks_free_capacity!==false;
 if(asks&&!d.builds_without_free_workers&&state.population.available<d.workforce)return 'workers';
 if(d.energy_consumption>0&&freeEnergy(state)<d.energy_consumption)return 'energy';
 if(state.capacities.construction_slots_available<1)return 'team';
 return quote&&!shortage(state.stocks,quote.cost).length?undefined:'cost';
}
export type Advice={text:string;path:string;cta:string;until?:number};
/** The installations that the guide names, with their article. */
const NAMES:Record<string,string>={solar_field:'o Campo solar',ore_extractor:'o Extrator',civil_district:'o Distrito civil',research_lab:'o Centro de Pesquisa',orbital_shipyard:'o Estaleiro orbital',processor:'o Processador',volatile_well:'o Poço de voláteis',fuel_refinery:'a Refinaria'};
/** What makes each resource that a price of the guide asks for, or that one of these installations works on. */
const MAKERS:Record<string,string>={raw_ore:'ore_extractor',volatiles:'volatile_well',refined_alloy:'processor',components:'processor',ion_fuel:'fuel_refinery'};
const building=(id:string)=>({path:`/development?building=${id}`,cta:NAMES[id]?`Ver ${NAMES[id]}`:'Ver a instalação'}),PEOPLE={path:'/development?section=population',cta:'Ver a população'},STOCKS={path:'/economy',cta:'Ver produção'},YARD={path:'/shipyard',cta:'Ir ao Estaleiro'},MAP={path:'/galaxy',cta:'Abrir o mapa'};
/** What a price lacks, in words. */
const lacking=(catalog:Catalog,state:State,cost:Record<string,number>)=>shortage(state.stocks,cost).map(({id})=>`${label(catalog,id)}: ${missingText(catalog,state,id,cost[id]).replace(/^F/,'f')}`).join('. ');
/** A research that the server takes now and that leaves `keep`, in a domain that rests. The same test as `research` in starz/simulation.py, for the first tier: there `energy_engineering` asks for nothing but its price. */
const studies=(catalog:Catalog,state:State,keep:Record<string,number>)=>(state.districts.research_lab??0)>0&&coverage(state)>0?catalog.technologies.find(t=>{
 const level=state.empire_levels?.[t.id]??0,price=Object.fromEntries(Object.entries(t.cost).map(([r,n])=>[r,Math.ceil(n*(t.level_cost_growth??1.7)**level)+(keep[r]??0)]));
 return (t.tier??1)===1&&t.kind!=='breakthrough'&&!state.research_domains?.[t.domain!]?.active&&t.requires.every(id=>state.research.completed.includes(id))&&Object.entries(t.level_requires??{}).every(([id,n])=>(state.empire_levels?.[id]??0)>=n)&&Object.entries(t.infrastructure??{}).every(([id,n])=>(state.districts[id]??0)>=n)&&!shortage(state.stocks,price).length;
}):undefined;
/**
 * What else the server takes while the player waits. What the Horizon costs is kept until it is ordered, and the energy and the team are
 * kept for the installations of the base that are still to come: until then no long work is advised.
 */
function meanwhile(catalog:Catalog,state:State):Omit<Advice,'until'>|undefined{
 const keep=state.first_session?.includes('ship')?{}:catalog.ships.find(h=>h.id==='scout_hull')?.cost??{},level=(id:string)=>(state.districts[id]??0)+state.construction.filter(j=>j.id===id).length;
 const later=GUIDE_STEPS.flatMap(s=>s.builds??[]).filter(id=>!state.first_session?.includes(id)),kept=later.reduce((sum,id)=>sum+(catalog.districts.find(d=>d.id===id)?.energy_consumption??0),0);
 const takes=(id:string)=>{const d=catalog.districts.find(item=>item.id===id),price=state.building_quotes?.[id]?.cost;return !!d&&!!price&&!(later.length&&Object.keys(price).length)&&!refusedWork(state,d)&&freeEnergy(state)-d.energy_consumption>=kept&&!shortage(state.stocks,Object.fromEntries(Object.entries(price).map(([r,n])=>[r,n+(keep[r]??0)]))).length;};
 if(level('processor')>1&&level('ore_extractor')===1&&takes('ore_extractor'))return {text:'Enquanto isso, amplie o Extrator: o Processador vai gastar mais ferrita.',...building('ore_extractor')};
 if(!level('volatile_well')&&takes('volatile_well'))return {text:'Enquanto isso, abra o Poço de voláteis: o Processador e quem chega gastam voláteis.',...building('volatile_well')};
 if(level('volatile_well')&&!level('fuel_refinery')&&takes('fuel_refinery'))return {text:'Enquanto isso, monte a Refinaria: ela faz o combustível das naves.',...building('fuel_refinery')};
 if(level('fuel_refinery')&&level('civil_district')===1&&takes('civil_district'))return {text:'Enquanto isso, amplie o Distrito civil: o nível 2 dá mais uma equipe de construção.',...building('civil_district')};
 const tech=studies(catalog,state,keep);if(tech)return {text:`Enquanto isso, pesquise ${tech.name}${Object.values(state.research_domains??{}).some(job=>job.active)?', em outro domínio':''}.`,path:`/research?tech=${tech.id}`,cta:'Ver a pesquisa'};
 if((!level('volatile_well')||!level('fuel_refinery'))&&takes('solar_field'))return {text:'Enquanto isso, amplie o Campo solar: o Poço de voláteis e a Refinaria precisam de energia.',...building('solar_field')};
 const people=recruitPrice(catalog,state);
 if(state.population.total<120&&state.population.total+RECRUIT_PEOPLE<=state.population.capacity&&!shortage(state.stocks,Object.fromEntries(Object.entries(people).map(([r,n])=>[r,n+(keep[r]??0)]))).length)return {text:`Enquanto isso, acolha ${RECRUIT_PEOPLE} habitantes: há casa para eles.`,...PEOPLE};
}
/**
 * How to get an installation, a Horizon or a mission from this state: each answer is an order that the server takes now, or a wait with its
 * reason. What an order lacks leads to the next question: energy to the Campo solar, people to the Distrito civil, a resource to what makes it.
 */
export function advisor(catalog:Catalog,state:State,now:number){
 const level=(id:string)=>state.districts[id]??0,design=(id:string)=>catalog.districts.find(d=>d.id===id),left=(until:number)=>duration(until-now),soonest=(stamps:number[])=>Math.min(...stamps),say=(...parts:string[])=>parts.filter(Boolean).join(' ');
 const waiting=(words:string,until:number,home:Pick<Advice,'path'|'cta'>):Advice=>{const more=meanwhile(catalog,state);return more?{...more,until,text:say(words,more.text)}:{...home,until,text:say(words,'Pode fechar o jogo: tudo continua.')};};
 /** The resource without a maker on this planet: this one, or one that its maker works on and that is used up. */
 const unmade=(resource:string):string|undefined=>{const maker=MAKERS[resource],d=design(maker);return !d?undefined:!level(maker)?resource:Object.keys(d.processing??{}).filter(id=>(state.stocks[id]??0)<1).map(unmade).find(Boolean);};
 const gather=(need:string,cost:Record<string,number>,asked:string[]=[]):Advice=>{
  for(const {id} of shortage(state.stocks,cost)){const first=unmade(id);if(first&&!asked.includes(MAKERS[first]))return build(MAKERS[first],say(need,`Falta: ${label(catalog,id)}${first===id?'':`, e para isso ${label(catalog,first)}`}.`),asked);}
  if(state.capacities.energy_coverage<=0&&!asked.includes('solar_field'))return build('solar_field',say(need,'As instalações estão sem energia.'),asked);
  return {text:say(need,`${lacking(catalog,state,cost)}.`),...STOCKS};
 };
 /** People, energy and houses wait for each other. A level less of something that uses both sets them free: what `demolish` in starz/simulation.py takes. */
 const release=():Advice=>{
  const spare=catalog.districts.filter(d=>d.id!=='civil_district'&&d.energy_consumption>0&&level(d.id)>(d.last_level_stays?1:0)&&!state.construction.some(j=>j.id===d.id)&&(d.id!=='orbital_shipyard'||state.capacities.shipyard_slots_available>0)).sort((a,b)=>Number(level(b.id)>1)-Number(level(a.id)>1)||b.workforce-a.workforce)[0];
  const stuck='Falta gente e energia livre, e não há casa para mais gente.';
  return spare?{text:`${stuck} Demola um nível de ${spare.name}: isso libera as duas.`,...building(spare.id)}:{text:`${stuck} Nenhuma obra cabe agora.`,...STOCKS};
 };
 /** More people, or first a house for them: without it the server welcomes nobody. */
 const people=(need:string,asked:string[]=[]):Advice=>{
  if(state.population.total+RECRUIT_PEOPLE>state.population.capacity)return asked.includes('civil_district')?release():build('civil_district',`${need}, e não há casa para mais gente.`,asked);
  const price=recruitPrice(catalog,state);return shortage(state.stocks,price).length?gather(`${need}. Acolher habitantes gasta recursos.`,price,asked):{text:`${need}. Acolha habitantes.`,...PEOPLE};
 };
 /** `need` says what the installation is for, in place of its own reason. `asked` are the installations that wait for it. */
 const build=(id:string,need='',asked:string[]=[]):Advice=>{
  const d=design(id),at=building(id),why=need||(WHY[id]??''),chain=[...asked,id];
  if(!d)return {text:why,...at};
  const own=state.construction.find(j=>j.id===id),works=[...state.construction.map(j=>({name:label(catalog,j.id),end:j.complete_at})),...(state.defenses?.queue??[]).map(j=>({name:label(catalog,j.type),end:j.complete_at}))].sort((a,b)=>a.end-b.end);
  if(own)return waiting(say(need,own.complete_at>now?`${d.name} em obra: pronto em ${left(own.complete_at)}.`:`${d.name}: a obra está terminando.`),own.complete_at,at);
  if(state.capacities.construction_slots_available<1&&works.length){
   // The guide wants the order as soon as the team is free.
   const {name,end}=works[0];return waiting(say(need,end>now?`A equipe de construção termina ${name} em ${left(end)}.`:`A equipe de construção está terminando ${name}.`,`Depois vem: ${d.name}.`),end,at);
  }
  const refused=refusedWork(state,d),solar=design('solar_field'),quote=state.building_quotes?.[id];
  // A planet that cannot build the next field now is better off with a slow installation than with none, where the server takes it.
  if(refused==='energy'&&solar&&!(quote?.asks_free_capacity===false&&refusedWork(state,solar)))
   return build('solar_field',say(need,`${d.name} usa ${fmt(d.energy_consumption)} de energia e há ${fmt(Math.max(0,freeEnergy(state)),1)} livre.`),chain);
  if(refused==='workers')return people(say(need,`${d.name} precisa de ${fmt(d.workforce)} trabalhadores livres`),chain);
  if(refused==='cost'&&quote)return gather(need?`${need} ${d.name} espera por recursos.`:say(why,'Faltam recursos.'),quote.cost,chain);
  if(need)return {text:say(need,`${level(id)?'Amplie':'Construa'} ${NAMES[id]} primeiro.`),...at};
  return {text:say(id==='solar_field'&&!Object.values(state.districts).some(n=>n>0)?'O planeta ainda não tem nada.':'',why,quote&&!Object.keys(quote.cost).length?'As peças vieram com a nave que pousou: não custa nada.':''),...at};
 };
 /** A Horizon from the yard of this planet: `build_ship` in starz/simulation.py. `text` is what to say when the server takes the order. */
 const ship=(text:string):Advice=>{
  if(!level('orbital_shipyard'))return build('orbital_shipyard','A Horizon é montada no Estaleiro.');
  const hull=catalog.ships.find(h=>h.id==='scout_hull'),busy=state.ships.filter(s=>s.ready_at>now).map(s=>s.ready_at);
  if(hull&&shortage(state.stocks,hull.cost).length)return gather('Faltam recursos para a Horizon.',hull.cost);
  if(hull&&state.population.available<hull.crew)return people(`A Horizon precisa de ${fmt(hull.crew)} tripulantes livres`);
  if((state.stocks.ion_fuel??0)<1)return gather('A Horizon sai do Estaleiro com combustível.',{ion_fuel:1});
  if(state.capacities.shipyard_slots_available<1&&busy.length)return waiting(`O Estaleiro está ocupado por mais ${left(soonest(busy))}. Depois, peça a Horizon.`,soonest(busy),YARD);
  return {text,...YARD};
 };
 /** A mission to a neighbour with one of these ships: `dispatch` in starz/persistent/service.py. */
 const explore=(text:string,ships:Ship[]=horizons(state)):Advice=>{
  if(!ships.length)return ship('Falta a Horizon. Construa uma no Estaleiro.');
  const ids=new Set(ships.map(s=>s.id)),[ready]=readyHere(state,freeToGo(state,[],now)).filter(s=>ids.has(s.id)),moving=state.fleets.filter(f=>f.status==='TRANSIT'),trips=moving.filter(f=>f.ship_ids.some(id=>ids.has(id))),back=trips.filter(f=>operation(f)==='RETURN');
  if(!ready){
   const assembly=ships.filter(s=>s.ready_at>now).map(s=>s.ready_at);
   if(assembly.length)return waiting(`Sua Horizon fica pronta em ${left(soonest(assembly))}.`,soonest(assembly),MAP);
   if(!trips.length){
    // A ship on an own planet leaves with the fuel of that planet, also when it has no fleet. A parked fleet needs its own to reach one.
    const worlds=state.planets??[state.system],stuck=ships.every(s=>{const f=state.fleets.find(f=>f.ship_ids.includes(s.id));return !s.planet_id&&!!f&&!worlds.some(to=>(f.fuel_reserve??Infinity)>=fuelTo(catalog,state,f,to));});
    const another='Nenhuma Horizon está neste planeta, e a que está fora não tem combustível para voltar. Construa outra no Estaleiro.',built=ship(another);
    return stuck&&built.text===another?built:{text:'Nenhuma Horizon está neste planeta. Veja em Frotas como trazer uma de volta.',path:'/fleets',cta:'Ver frotas'};
   }
   const until=soonest((back.length?back:trips).map(f=>f.arrival_at));
   return {...(back.length?MAP:{path:'/fleets',cta:'Ver a viagem'}),until,text:!back.length?`Sua Horizon está em viagem por mais ${left(until)}.`:until>now?`Sua Horizon volta em ${left(until)}. Depois, explore com ela.`:'A Horizon está chegando em casa.'};
  }
  if(moving.length>=2+Math.trunc(effect(catalog,state,'fleet_slots'))){const until=soonest(moving.map(f=>f.arrival_at));return waiting(`Já há ${moving.length} frotas em viagem, e este é o limite. A próxima chega em ${left(until)}.`,until,{path:'/fleets',cta:'Ver frotas'});}
  const {x,y}=state.system,fuel=2*fuelTo(catalog,state,{x,y,ship_ids:[ready.id]} as Fleet,{x:x+1,y});
  return shortage(state.stocks,{[ready.fuel_id]:fuel}).length?gather(`A viagem gasta ${fmt(fuel)} de combustível, ida e volta.`,{[ready.fuel_id]:fuel}):{text,...MAP};
 };
 return {build,people,gather,ship,explore,waiting};
}
/** What a step says now and where it leads. `until` is the end of a wait, on the clock of the server. */
export function guideAdvice(catalog:Catalog,state:State,step:GuideStep,now:number):Advice{
 const {build,people,gather,ship,explore,waiting}=advisor(catalog,state,now),record=state.first_session??[],missing=step.builds?.find(id=>!record.includes(id));
 if(step.id==='return'){
  const fleets=withHorizon(state).filter(f=>f.status==='TRANSIT'),back=fleets.filter(f=>operation(f)==='RETURN');
  // A fleet that was called back on its way still has the place where it started, which is where it goes.
  const explored=back.filter(f=>f.x!==f.destination_x||f.y!==f.destination_y).map(f=>f.arrival_at),out=fleets.filter(f=>operation(f)==='SURVEY').map(f=>2*f.arrival_at-f.departure_at);
  // The way home takes as long as the way out.
  if(explored.length||out.length){
   const until=Math.min(...explored,...out);
   if(until<=now)return {...step,until,text:'A Horizon está chegando em casa.'};
   return explored.length?waiting(`A Horizon chega em casa em ${duration(until-now)}. No mapa, toque na estrela que acendeu para ver os planetas.`,until,MAP)
    :waiting(`A Horizon chega em casa em ${duration(until-now)}. Ela volta sozinha. Quando ela chega ao destino, a estrela acende no mapa.`,until,{path:step.path,cta:step.cta});
  }
 }
 if(state.active_planet&&!state.active_planet.home)return {text:'Selecione o planeta natal: o guia continua lá.',path:'/overview',cta:'Ver os planetas'};
 if(missing)return build(missing);
 // It was ordered once, and it is not there: still being built, demolished or destroyed.
 if(step.needs&&(state.districts[step.needs]??0)<1)return build(step.needs);
 if(step.id==='ship')return ship(step.text);
 // Without a ship on its way there is no voyage to look at: one has to leave first.
 if(step.id==='mission'||step.id==='return')return explore(step.text);
 if(step.id==='research'){
  // A laboratory without energy or without people does not research.
  if(state.capacities.energy_coverage<=0)return build('solar_field','O Centro de Pesquisa está sem energia.');
  if(state.capacities.workforce_coverage<=0)return people('Ninguém trabalha no Centro de Pesquisa');
  const cost=catalog.technologies.find(t=>t.id==='energy_engineering')?.cost;
  if(cost&&shortage(state.stocks,cost).length)return gather('Faltam recursos para a pesquisa.',cost);
 }
 return step;
}
/** What comes after the guide: what the base still lacks, and then a second team. Undefined when all of that stands. */
export function nextOfBase(catalog:Catalog,state:State,now:number):Advice|undefined{
 const lacks=(['volatile_well','fuel_refinery'] as const).filter(id=>!(state.districts[id]??0)),{build}=advisor(catalog,state,now);
 if(lacks.length)return build(lacks[0],`Falta da base: ${lacks.map(id=>label(catalog,id)).join(' e ')}.`);
 if((state.districts.civil_district??0)<2)return build('civil_district','O nível 2 do Distrito civil dá mais uma equipe de construção.');
}
type Recommendation=Omit<Advice,'until'>&{title:string};
/** The recommendation of Visão geral. `research` are the quotes of the server, where they are known. */
export function recommendation(catalog:Catalog,state:State,now:number,research?:{requirements:string[];cost:Record<string,number>}[]):Recommendation{
 const {build,ship,explore}=advisor(catalog,state,now),level=(id:string)=>state.districts[id]??0,empty=!Object.values(state.districts).some(n=>n>0),alone=(state.planets?.length??1)<2,c=state.capacities;
 const away=new Set(state.fleets.filter(f=>f.status==='TRANSIT').flatMap(f=>f.ship_ids)),explorers=state.ships.filter(s=>['exploration','science'].includes(catalog.ships.find(h=>h.id===s.hull_id)?.role??''));
 if(empty)return state.construction.length?{title:'Primeira obra em andamento',text:'O planeta ainda não tem nada. Veja quanto falta e escolha o que vem depois.',path:'/development',cta:'Ver instalações'}:{title:'Comece pelo Campo solar',text:'O planeta ainda não tem nada. A energia vem primeiro.',...building('solar_field')};
 if(c.energy_coverage<1||c.workforce_coverage<1)return {title:'Restabeleça a produção',text:'Verifique energia e trabalhadores antes de expandir.',path:'/development',cta:'Desenvolver planeta'};
 if(alone&&!level('research_lab'))return {title:'Falta o Centro de Pesquisa',...build('research_lab')};
 if(!state.research.active&&research?.some(quote=>!quote.requirements.length&&!shortage(state.stocks,quote.cost).length))return {title:'Laboratório disponível',text:'O próximo nível de pesquisa pode melhorar a produção, as viagens ou a expansão.',path:'/research',cta:'Escolher pesquisa'};
 if(alone&&!explorers.length&&!level('orbital_shipyard'))return {title:'Falta o Estaleiro',...build('orbital_shipyard')};
 if(!explorers.length)return {title:'Prepare a primeira exploradora',...ship('Uma Horizon permite explorar os sistemas vizinhos.')};
 if(!explorers.some(s=>s.ready_at<=now&&!away.has(s.id)))return {title:'Nenhuma exploradora livre agora',text:'Ela está em montagem ou em viagem. O botão Operações mostra quanto falta.',path:'/fleets',cta:'Ver frotas'};
 return {title:'Novos destinos à vista',...explore('Compare os sistemas conhecidos e planeje sua próxima missão.',explorers)};
}
// What a browser without storage keeps until the page is closed.
const unsaved=new Map<string,string>();
export function readLocal<T>(key:string,fallback:T):T {try{return JSON.parse(unsaved.get(key)??localStorage.getItem(key)??'null')??fallback;}catch{return fallback;}}
export function writeLocal(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));unsaved.delete(key);}catch{unsaved.set(key,JSON.stringify(value));}}
/** `at` is the moment of the last answer, on the clock of the server: one for the whole empire. `worlds` has the installations of each planet as they were last seen; a visit that an older version saved has only the `districts` of its planet. */
export type Visit = {at:number;planet:string;stocks:Record<string,number>;levels:Record<string,number>;worlds?:Record<string,Record<string,number>>;districts?:Record<string,number>;fleets:Record<string,string>;unlocks:string[]; ships?:Record<string,number>; notices?:string[]};
export function visitSnapshot(state:State,before?:Visit|null):Visit{const planet=state.active_planet?.id??'';return {at:state.observed_at??Date.now()/1000,planet,stocks:{...state.stocks},levels:{...state.empire_levels},worlds:{...before?.worlds,[planet]:{...state.districts}},fleets:Object.fromEntries(state.fleets.map(f=>[f.id,f.status])),ships:Object.fromEntries(state.ships.map(s=>[s.id,s.ready_at])),notices:[...state.notices],unlocks:[...state.unlocked_content]};}
/** Is this answer older than the last one that the news saw? The kept answer of another planet is, until the server answers again. */
export function isPast(before:Visit,state:State){return !!before.worlds&&state.observed_at!==undefined&&state.observed_at<before.at;}
export type News = {text:string;at:number};
/** In place, and the same second keeps the order that it has. */
export const newestFirst=<T extends {at:number}>(news:T[])=>news.sort((a,b)=>Math.floor(b.at)-Math.floor(a.at));
/** In no order: who shows the news sorts them together with those that it has. */
export function changesSince(before:Visit,state:State,catalog:Catalog):News[]{
 const name=(id:string)=>label(catalog,id),now=state.observed_at??Date.now()/1000,times=state.notice_times??[];
 // What the notices no longer show is older than each of them.
 const noticed=(text:string)=>times[state.notices.indexOf(text)]??times.at(-1)??now;
 const learned=(id:string)=>noticed(`Pesquisa concluída: ${name(id)}.`);
 const changes:News[]=[],planet=state.active_planet?.id??'',built=before.worlds?before.worlds[planet]:before.planet===planet?before.districts??{}:undefined;
 for(const [id,n] of Object.entries(state.empire_levels??{}))if(n>(before.levels?.[id]??0))changes.push({text:`Pesquisa concluída: ${name(id)} · nível ${n}.`,at:learned(id)});
 if(built)for(const [id,n] of Object.entries(state.districts))if(n>(built[id]??0))changes.push({text:`Instalação concluída: ${name(id)} · nível ${n}.`,at:noticed(`Construção concluída: ${name(id)}.`)});
 for(const f of state.fleets)if(before.fleets?.[f.id]==='TRANSIT'&&f.status==='ARRIVED')changes.push({text:state.planets?.some(p=>p.x===f.x&&p.y===f.y)?`Frota em casa, no sistema ${f.x}:${f.y}.`:`Frota chegou ao sistema ${f.x}:${f.y}.`,at:f.arrival_at});
 for(const id of state.unlocked_content)if(!(before.unlocks??[]).includes(id)){const by=catalog.technologies.find(t=>t.unlocks.includes(id)&&(state.empire_levels?.[t.id]??0)>(before.levels?.[t.id]??0));changes.push({text:`Novo desbloqueio: ${name(id)}.`,at:by?learned(by.id):now});}
 for(const ship of state.ships)if(ship.ready_at>before.at&&ship.ready_at<=now)changes.push({text:`Nave pronta: ${name(ship.hull_id)}.`,at:ship.ready_at});
 state.notices.forEach((notice,i)=>{if(!(before.notices??[]).includes(notice)&&!notice.startsWith('Pesquisa concluída:')&&!notice.startsWith('Construção concluída:'))changes.push({text:notice,at:times[i]??now});});
 return changes;
}
