import { useEffect, useRef, useState } from 'react';
import { duration, fmt, label, nominalRate } from '../app/format';
import type { Catalog, District, Fleet, State } from '../types/game';
export const missionNames: Record<string,string> = { STELLAR_DELIVERY:'Entregar módulos estelares', RECON:'Reconhecimento', REINFORCE:'Reforçar planeta', MOVE:'Reposicionar', SURVEY:'Explorar sistema', COLONIZE:'Fundar colônia', TRANSPORT:'Transportar recursos', ESPIONAGE:'Espionar', ATTACK:'Atacar', EXPEDITION:'Expedição científica', RETURN:'Retornar à origem', STATIONED:'Estacionada' };
export const categoryNames: Record<string,string> = {all:'Todas',energy:'Energia',industry:'Indústria',expansion:'Expansão',science:'Ciência',military:'Defesa e combate'};
export const effectNames: Record<string,string> = {energy:'Geração de energia',mining:'Extração',processing:'Rendimento industrial',components:'Componentes',fleet_slots:'Frotas simultâneas',sensors:'Sensores',espionage:'Espionagem',counter_intelligence:'Proteção contra espionagem',speed:'Velocidade de viagem',weapons:'Poder militar',shields:'Escudos',armor:'Blindagem',cargo:'Carga',fuel:'Eficiência de combustível',colonies:'Mundos adicionais',workforce:'Eficiência dos trabalhadores',research:'Velocidade de pesquisa',ship_speed:'Velocidade de montagem',defense:'Defesa planetária',carrier:'Alas embarcadas',transport:'Eficiência de transporte',build_speed:'Velocidade de construção',alloy:'Produção de ligas',population:'Capacidade habitacional',expedition:'Coleta científica',storage:'Armazenamento',recruitment:'Acolhimento populacional'};
import {pacesOf} from '../views/serverRules';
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
 * With `freeOnRefusal` the refusal frees the button at once. Without an answer the order may count: then it rests the time of a double click.
 */
export function useSingleOrder(state:State,{also=[],freeOnRefusal=false}:{also?:readonly unknown[];freeOnRefusal?:boolean}={}){
 const answers=[state,...also],latest=useRef(answers),[resting,rest]=useState<readonly unknown[]|boolean>(false);latest.current=answers;
 const give=async(order:()=>Promise<unknown>)=>{
  rest(true);const pause=new Promise(done=>setTimeout(done,700));let old:readonly unknown[]|false=false;
  try{await order();old=latest.current;}
  // The message of the shell says why.
  catch(e){if(freeOnRefusal&&((e as {status?:number}|undefined)?.status??500)<500){rest(false);return;}}
  await pause;rest(old);
 };
 return {resting:typeof resting==='boolean'?resting:resting.some((old,i)=>old===answers[i]),give};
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
 fuel_refinery:'A Refinaria faz de voláteis o combustível das naves, e ele acabou.',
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
const building=(id:string,cta:string)=>({path:`/development?building=${id}`,cta}),SOLAR=building('solar_field','Ver o Campo solar'),PEOPLE={path:'/development?section=population',cta:'Ver a população'},STOCKS={path:'/economy',cta:'Ver produção'};
/** What a price lacks, in words. */
const lacking=(catalog:Catalog,state:State,cost:Record<string,number>)=>shortage(state.stocks,cost).map(({id})=>`${label(catalog,id)}: ${missingText(catalog,state,id,cost[id]).replace(/^F/,'f')}`).join('. ');
/** A research that the server takes now and that leaves `keep`, in a domain that rests. The same test as `research` in starz/simulation.py, for the first tier: there `energy_engineering` asks for nothing but its price. */
const studies=(catalog:Catalog,state:State,keep:Record<string,number>)=>(state.districts.research_lab??0)>0&&state.capacities.energy_coverage>0?catalog.technologies.find(t=>{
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
 if(level('processor')>1&&level('ore_extractor')===1&&takes('ore_extractor'))return {text:'Enquanto isso, amplie o Extrator: o Processador vai gastar mais ferrita.',...building('ore_extractor','Ver o Extrator')};
 if(!level('volatile_well')&&takes('volatile_well'))return {text:'Enquanto isso, abra o Poço de voláteis: o Processador e quem chega gastam voláteis.',...building('volatile_well','Ver o Poço')};
 if(level('volatile_well')&&!level('fuel_refinery')&&takes('fuel_refinery'))return {text:'Enquanto isso, monte a Refinaria: ela faz o combustível das naves.',...building('fuel_refinery','Ver a Refinaria')};
 if(level('fuel_refinery')&&level('civil_district')===1&&takes('civil_district'))return {text:'Enquanto isso, amplie o Distrito civil: o nível 2 dá mais uma equipe de construção.',...building('civil_district','Ver o Distrito civil')};
 const tech=studies(catalog,state,keep);if(tech)return {text:`Enquanto isso, pesquise ${tech.name}, em outro domínio.`,path:`/research?tech=${tech.id}`,cta:'Ver a pesquisa'};
 if((!level('volatile_well')||!level('fuel_refinery'))&&takes('solar_field'))return {text:'Enquanto isso, amplie o Campo solar: o Poço de voláteis e a Refinaria precisam de energia.',...SOLAR};
 const people=recruitPrice(catalog,state);
 if(state.population.total<120&&state.population.total+RECRUIT_PEOPLE<=state.population.capacity&&!shortage(state.stocks,Object.fromEntries(Object.entries(people).map(([r,n])=>[r,n+(keep[r]??0)]))).length)return {text:`Enquanto isso, acolha ${RECRUIT_PEOPLE} habitantes: há casa para eles.`,...PEOPLE};
}
const waiting=(catalog:Catalog,state:State,words:string,until:number,home:Pick<Advice,'path'|'cta'>):Advice=>{const more=meanwhile(catalog,state);return more?{...more,until,text:`${words} ${more.text}`}:{...home,until,text:`${words} Pode fechar o jogo: tudo continua.`};};
/** More people, or first a house for them: without it the server welcomes nobody. */
const welcome=(state:State,need:string):Advice=>state.population.total+RECRUIT_PEOPLE<=state.population.capacity?{text:`${need}. Acolha habitantes.`,...PEOPLE}:{text:`${need}, e não há casa para mais gente. ${state.districts.civil_district?'Amplie':'Construa'} o Distrito civil.`,...building('civil_district','Ver o Distrito civil')};
/** How to get an installation built, by an order that the server takes now. */
function construct(catalog:Catalog,state:State,id:string,now:number):Advice{
 const d=catalog.districts.find(item=>item.id===id),path=building(id,`Ver ${id==='fuel_refinery'?'a':'o'} ${({solar_field:'Campo solar',ore_extractor:'Extrator',civil_district:'Distrito civil',research_lab:'Centro de Pesquisa',orbital_shipyard:'Estaleiro orbital',processor:'Processador',fuel_refinery:'Refinaria'} as Record<string,string>)[id]}`),why=WHY[id],left=(until:number)=>duration(until-now);
 if(!d)return {text:why,...path};
 if(state.active_planet&&!state.active_planet.home)return {text:`${why} Selecione o planeta natal: lá o primeiro nível não custa nada.`,path:'/overview',cta:'Ver os planetas'};
 const own=state.construction.find(j=>j.id===id),works=[...state.construction.map(j=>({name:label(catalog,j.id),end:j.complete_at})),...(state.defenses?.queue??[]).map(j=>({name:label(catalog,j.type),end:j.complete_at}))].sort((a,b)=>a.end-b.end);
 if(own)return waiting(catalog,state,own.complete_at>now?`${d.name} em obra: pronto em ${left(own.complete_at)}.`:`${d.name}: a obra está terminando.`,own.complete_at,path);
 if(state.capacities.construction_slots_available<1&&works.length){
  // The guide wants the order as soon as the team is free.
  const {name,end}=works[0];return waiting(catalog,state,`${end>now?`A equipe de construção termina ${name} em ${left(end)}.`:`A equipe de construção está terminando ${name}.`} Depois vem: ${d.name}.`,end,path);
 }
 const refused=refusedWork(state,d),solar=catalog.districts.find(item=>item.id==='solar_field'),cost=state.building_quotes?.[id]?.cost;
 // A planet that cannot pay for the next field is better off with a slow installation than with none, where the server takes it.
 if(refused==='energy'&&solar&&!(state.building_quotes?.[id]?.asks_free_capacity===false&&refusedWork(state,solar)==='cost')){
  const price=state.building_quotes?.solar_field?.cost,need=`${d.name} usa ${fmt(d.energy_consumption)} de energia e há ${fmt(Math.max(0,freeEnergy(state)),1)} livre.`;
  return refusedWork(state,solar)==='cost'&&price?{text:`${need} O próximo Campo solar espera por recursos. ${lacking(catalog,state,price)}.`,...STOCKS}:{text:`${need} ${state.districts.solar_field?'Amplie':'Construa'} o Campo solar primeiro.`,...SOLAR};
 }
 if(refused==='workers')return welcome(state,`${d.name} precisa de ${fmt(d.workforce)} trabalhadores livres`);
 if(refused==='cost'&&cost)return {text:`${why} Faltam recursos. ${lacking(catalog,state,cost)}.`,...STOCKS};
 return {text:`${id==='solar_field'&&!Object.values(state.districts).some(n=>n>0)?'O planeta ainda não tem nada. ':''}${why}${cost&&!Object.keys(cost).length?' As peças vieram com a nave que pousou: não custa nada.':''}`,...path};
}
/** What a step says now and where it leads. `until` is the end of a wait, on the clock of the server. */
export function guideAdvice(catalog:Catalog,state:State,step:GuideStep,now:number):Advice{
 const record=state.first_session??[],missing=step.builds?.find(id=>!record.includes(id));
 if(missing)return construct(catalog,state,missing,now);
 // It was ordered once, and it is not there: still being built, demolished or destroyed.
 if(step.needs&&(state.districts[step.needs]??0)<1)return construct(catalog,state,step.needs,now);
 const fleets=withHorizon(state).filter(f=>f.status==='TRANSIT'),back=fleets.filter(f=>operation(f)==='RETURN'),soonest=(stamps:number[])=>Math.min(...stamps),left=(until:number)=>duration(until-now);
 if(step.id==='research'){
  // A laboratory without energy does not research: the fields were demolished.
  if(state.capacities.energy_coverage<=0)return construct(catalog,state,'solar_field',now);
  const cost=catalog.technologies.find(t=>t.id==='energy_engineering')?.cost;
  if(cost&&shortage(state.stocks,cost).length)return {text:`Faltam recursos para a pesquisa. ${lacking(catalog,state,cost)}.`,...STOCKS};
 }
 if(step.id==='ship'){
  const hull=catalog.ships.find(h=>h.id==='scout_hull'),busy=state.ships.filter(s=>s.ready_at>now).map(s=>s.ready_at);
  if(hull&&shortage(state.stocks,hull.cost).length)return {text:`Faltam recursos para a Horizon. ${lacking(catalog,state,hull.cost)}.`,...STOCKS};
  if(hull&&state.population.available<hull.crew)return welcome(state,`A Horizon leva ${fmt(hull.crew)} tripulantes, e falta gente livre`);
  // A ship leaves the yard with fuel.
  if((state.stocks.ion_fuel??0)<1)return state.districts.fuel_refinery?{text:'Falta combustível iônico para a Horizon. A Refinaria faz mais.',...STOCKS}:construct(catalog,state,'fuel_refinery',now);
  if(state.capacities.shipyard_slots_available<1&&busy.length)return waiting(catalog,state,`O Estaleiro está ocupado por mais ${left(soonest(busy))}. Depois, peça a Horizon.`,soonest(busy),{path:step.path,cta:step.cta});
 }
 if(step.id==='mission'){
  if(!horizons(state).length)return {text:'Falta a Horizon. Construa uma no Estaleiro.',path:'/shipyard',cta:'Ir ao Estaleiro'};
  const flying=new Set(fleets.flatMap(f=>f.ship_ids)),home=horizons(state).filter(s=>!flying.has(s.id));
  if(home.length&&home.every(s=>s.ready_at>now)){
   const until=soonest(home.map(s=>s.ready_at));
   return waiting(catalog,state,`Sua Horizon fica pronta em ${left(until)}.`,until,{path:step.path,cta:step.cta});
  }
  if(!home.length&&back.length){const until=soonest(back.map(f=>f.arrival_at));return {...step,until,text:until>now?`Sua Horizon volta em ${left(until)}. Depois, explore com ela.`:'A Horizon está chegando em casa.'};}
 }
 if(step.id==='return'){
  // A fleet that was called back on its way still has the place where it started, which is where it goes.
  const explored=back.filter(f=>f.x!==f.destination_x||f.y!==f.destination_y).map(f=>f.arrival_at),out=fleets.filter(f=>operation(f)==='SURVEY').map(f=>2*f.arrival_at-f.departure_at);
  // The way home takes as long as the way out.
  if(explored.length||out.length){
   const until=soonest([...explored,...out]);
   if(until<=now)return {...step,until,text:'A Horizon está chegando em casa.'};
   return explored.length?waiting(catalog,state,`A Horizon chega em casa em ${left(until)}. No mapa, toque na estrela que acendeu para ver os planetas.`,until,{path:'/galaxy',cta:'Abrir o mapa'})
    :waiting(catalog,state,`A Horizon chega em casa em ${left(until)}. Ela volta sozinha. Quando ela chega ao destino, a estrela acende no mapa.`,until,{path:step.path,cta:step.cta});
  }
  // No ship is on its way: there is no voyage to look at.
  return {text:step.text,path:'/galaxy',cta:'Abrir o mapa'};
 }
 return step;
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
export function changesSince(before:Visit,state:State,catalog:Catalog):string[]{
 const name=(id:string)=>label(catalog,id);
 const changes:string[]=[],planet=state.active_planet?.id??'',built=before.worlds?before.worlds[planet]:before.planet===planet?before.districts??{}:undefined;
 for(const [id,n] of Object.entries(state.empire_levels??{}))if(n>(before.levels?.[id]??0))changes.push(`Pesquisa concluída: ${name(id)} · nível ${n}.`);
 if(built)for(const [id,n] of Object.entries(state.districts))if(n>(built[id]??0))changes.push(`Instalação concluída: ${name(id)} · nível ${n}.`);
 for(const f of state.fleets)if(before.fleets?.[f.id]==='TRANSIT'&&f.status==='ARRIVED')changes.push(state.planets?.some(p=>p.x===f.x&&p.y===f.y)?`Frota em casa, no sistema ${f.x}:${f.y}.`:`Frota chegou ao sistema ${f.x}:${f.y}.`);
 for(const id of state.unlocked_content)if(!(before.unlocks??[]).includes(id))changes.push(`Novo desbloqueio: ${name(id)}.`);
 for(const ship of state.ships)if(ship.ready_at>before.at&&ship.ready_at<=(state.observed_at??Date.now()/1000))changes.push(`Nave pronta: ${name(ship.hull_id)}.`);
 for(const notice of state.notices)if(!(before.notices??[]).includes(notice)&&!notice.startsWith('Pesquisa concluída:')&&!notice.startsWith('Construção concluída:'))changes.push(notice);
 return changes;
}
