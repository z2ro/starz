import { useEffect, useRef, useState } from 'react';
import { duration, fmt, label, nominalRate } from '../app/format';
import type { Catalog, District, Fleet, State } from '../types/game';
export const missionNames: Record<string,string> = { STELLAR_DELIVERY:'Entregar módulos estelares', RECON:'Reconhecimento', REINFORCE:'Reforçar planeta', MOVE:'Reposicionar', SURVEY:'Explorar sistema', COLONIZE:'Fundar colônia', TRANSPORT:'Transportar recursos', ESPIONAGE:'Espionar', ATTACK:'Atacar', EXPEDITION:'Expedição científica', RETURN:'Retornar à origem', STATIONED:'Estacionada' };
export const categoryNames: Record<string,string> = {all:'Todas',energy:'Energia',industry:'Indústria',expansion:'Expansão',science:'Ciência',military:'Defesa e combate'};
export const effectNames: Record<string,string> = {energy:'Geração de energia',mining:'Extração',processing:'Rendimento industrial',components:'Componentes',fleet_slots:'Frotas simultâneas',sensors:'Sensores',espionage:'Espionagem',counter_intelligence:'Proteção contra espionagem',speed:'Velocidade de viagem',weapons:'Poder militar',shields:'Escudos',armor:'Blindagem',cargo:'Carga',fuel:'Eficiência de combustível',colonies:'Mundos adicionais',workforce:'Eficiência dos trabalhadores',research:'Velocidade de pesquisa',ship_speed:'Velocidade de montagem',defense:'Defesa planetária',carrier:'Alas embarcadas',transport:'Eficiência de transporte',build_speed:'Velocidade de construção',alloy:'Produção de ligas',population:'Capacidade habitacional',expedition:'Coleta científica',storage:'Armazenamento',recruitment:'Acolhimento populacional'};
import {shortage} from './shortage';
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
  const active=economic.filter(d=>(levels[d.id]??0)>0).sort((a,b)=>Number(Object.keys(a.processing).length>0)-Number(Object.keys(b.processing).length>0)||(a.id<b.id?-1:1));
  const consumed=new Set(active.flatMap(d=>Object.keys(d.processing))),full=(r:string)=>r in limits&&stock(r)>=limits[r],rates:Record<string,number>={},rate=(r:string)=>rates[r]??0;
  for(const d of active){
   const inputs=Object.entries(d.processing),outputs=Object.entries(d.production);let batches=levels[d.id]*Math.min(energy,workers);
   if(inputs.length&&outputs.every(([r])=>full(r)&&!consumed.has(r)))batches=0;
   for(const [r,n]of inputs)if(stock(r)<=0)batches=Math.min(batches,Math.max(0,rate(r))/n);
   for(const [r,n]of inputs)rates[r]=rate(r)-n*batches;
   for(const [r,n]of outputs)rates[r]=rate(r)+n*batches;
  }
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

export const GUIDE_STEPS = [
 {id:'resources',title:'Veja o que você produz',text:'Ligas e componentes pagam obras, pesquisas e naves. O Processador de materiais faz os dois.',path:'/economy',cta:'Ver produção'},
 {id:'ship',title:'Construa a Horizon',text:'A Horizon é a nave que explora. A montagem demora: peça agora e siga o guia enquanto espera.',path:'/shipyard',cta:'Ir ao Estaleiro'},
 {id:'processor',title:'Amplie o Processador',text:'O nível 2 faz mais que o dobro de ligas e componentes. Você paga agora e ganha quando a obra terminar.',path:'/development?building=processor',cta:'Ver o Processador'},
 {id:'research',title:'Inicie uma pesquisa',text:'Ela continua com o jogo fechado. Engenharia energética dá energia para as próximas obras.',path:'/research?tech=energy_engineering',cta:'Ver a pesquisa'},
 {id:'mission',title:'Explore um sistema vizinho',text:'Toque em um sistema apagado perto do seu, planeje a missão com 1 Horizon, calcule e confirme. O combustível da ida e da volta é pago no envio.',path:'/galaxy',cta:'Abrir o mapa'},
 {id:'return',title:'Receba a nave de volta',text:'Depois de explorar, a Horizon volta sozinha, e o sistema visitado mostra seus planetas no mapa.',path:'/fleets',cta:'Ver a viagem'},
] as const;
export type GuideStep = typeof GUIDE_STEPS[number];
/** What the player chose in this browser. What is done comes from the server, but for the first step, which only looks at a screen. */
export type GuideChoice = {seen?:boolean;resources?:boolean;closed?:boolean;skipped?:string[]};
const operation=(f:Fleet)=>f.operation??f.mission;
const horizons=(state:State)=>state.ships.filter(s=>s.hull_id==='scout_hull');
const withHorizon=(state:State)=>{const ids=new Set(horizons(state).map(s=>s.id));return state.fleets.filter(f=>f.ship_ids.some(id=>ids.has(id)));};
/** The guide lives while the empire has a record of its first session and is still protected as a new one. `finished` says that every step is done or skipped. */
export function guideProgress(state:State,choice:GuideChoice,isProtected:boolean){
 const record=state.first_session??[],skipped=Array.isArray(choice.skipped)?choice.skipped:[];
 // Who is further in another browser does not go back to the first step.
 const done=new Set<string>([...(choice.resources||record.length?['resources']:[]),...record,...skipped]),next=GUIDE_STEPS.find(s=>!done.has(s.id));
 const over=!state.first_session||!isProtected||!!choice.closed;
 return {done,skipped,over,finished:!next,current:over?undefined:next,count:GUIDE_STEPS.filter(s=>done.has(s.id)).length};
}
/** What a step says now and where it leads. `until` is the end of a wait, on the clock of the server. */
export function guideAdvice(state:State,step:GuideStep,now:number):{text:string;path:string;cta:string;until?:number}{
 const fleets=withHorizon(state).filter(f=>f.status==='TRANSIT'),back=fleets.filter(f=>operation(f)==='RETURN'),soonest=(stamps:number[])=>Math.min(...stamps),left=(until:number)=>duration(until-now);
 if(step.id==='mission'){
  if(!horizons(state).length)return {text:'Falta a Horizon. Construa uma no Estaleiro.',path:'/shipyard',cta:'Ir ao Estaleiro'};
  const flying=new Set(fleets.flatMap(f=>f.ship_ids)),home=horizons(state).filter(s=>!flying.has(s.id));
  if(home.length&&home.every(s=>s.ready_at>now)){
   const until=soonest(home.map(s=>s.ready_at)),price=state.building_quotes?.ore_extractor?.cost;
   const extractor=(state.districts.ore_extractor??0)===1&&((state.districts.processor??0)>1||state.construction.some(j=>j.id==='processor'))&&!state.construction.some(j=>j.id==='ore_extractor')&&state.capacities.construction_slots_available>0&&!!price&&!shortage(state.stocks,price).length;
   return extractor?{until,text:`Sua Horizon fica pronta em ${left(until)}. Enquanto isso, amplie o Extrator: o Processador vai gastar mais ferrita.`,path:'/development?building=ore_extractor',cta:'Ver o Extrator'}
    :{...step,until,text:`Sua Horizon fica pronta em ${left(until)}. Pode fechar o jogo: tudo continua.`};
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
   const save='Enquanto espera, guarde ligas para o Processador.';
   return explored.length?{until,text:`A Horizon chega em casa em ${left(until)}. No mapa, toque na estrela que acendeu para ver os planetas. ${save}`,path:'/galaxy',cta:'Abrir o mapa'}
    :{...step,until,text:`A Horizon chega em casa em ${left(until)}. Ela volta sozinha. Quando ela chega ao destino, a estrela acende no mapa. ${save}`};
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
