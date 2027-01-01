import { useEffect, useState } from 'react';
import { duration, fmt, label } from '../app/format';
import type { Catalog, Fleet, State } from '../types/game';
export const missionNames: Record<string,string> = { STELLAR_DELIVERY:'Entregar módulos estelares', RECON:'Reconhecimento', REINFORCE:'Reforçar planeta', MOVE:'Reposicionar', SURVEY:'Explorar sistema', COLONIZE:'Fundar colônia', TRANSPORT:'Transportar recursos', ESPIONAGE:'Espionar', ATTACK:'Atacar', EXPEDITION:'Expedição científica', RETURN:'Retornar à origem', STATIONED:'Estacionada' };
export const categoryNames: Record<string,string> = {all:'Todas',energy:'Energia',industry:'Indústria',expansion:'Expansão',science:'Ciência',military:'Defesa e combate'};
export const effectNames: Record<string,string> = {energy:'Geração de energia',mining:'Extração',processing:'Rendimento industrial',components:'Componentes',fleet_slots:'Frotas simultâneas',sensors:'Sensores',espionage:'Espionagem',counter_intelligence:'Proteção contra espionagem',speed:'Velocidade de viagem',weapons:'Poder militar',shields:'Escudos',armor:'Blindagem',cargo:'Carga',fuel:'Eficiência de combustível',colonies:'Mundos adicionais',workforce:'Eficiência dos trabalhadores',research:'Velocidade de pesquisa',ship_speed:'Velocidade de montagem',defense:'Defesa planetária',carrier:'Alas embarcadas',transport:'Eficiência de transporte',build_speed:'Velocidade de construção',alloy:'Produção de ligas',population:'Capacidade habitacional',expedition:'Coleta científica',storage:'Armazenamento',recruitment:'Acolhimento populacional'};
/** The state brings each stock rounded to 0,01, and a price may have more decimals. A stock is short only when no amount that rounds to it pays the price; inside that last cent the server decides. */
export const lacks=(stock:number|undefined,price:number)=>(stock??0)+.005+1e-9<price;
export function shortage(stocks:Record<string,number>,cost:Record<string,number>){return Object.entries(cost).filter(([r,n])=>lacks(stocks[r],n)).map(([id,n])=>({id,missing:n-(stocks[id]??0)}));}
/**
 * Seconds until production alone brings a stock to `price`, or the reason why it never does; undefined when the production is not known.
 * It follows `produce` in starz/economy.py, at the speed of the universe: a stock that ends or fills changes the rates.
 */
export function timeToPay(state:State,resource:string,price:number):number|string|undefined{
 const {energy_coverage,workforce_coverage}=state.capacities,coverage=Math.min(energy_coverage,workforce_coverage),limits=state.storage??{},stocks={...state.stocks},stock=(r:string)=>stocks[r]??0;
 const districts=[...state.economic_districts??[]].filter(d=>(state.districts[d.id]??0)>0).sort((a,b)=>Number(Object.keys(a.processing).length>0)-Number(Object.keys(b.processing).length>0)||(a.id<b.id?-1:1));
 if(!Number.isFinite(coverage)||!districts.length)return undefined;
 if(limits[resource]<price)return `o armazém guarda só ${fmt(limits[resource])}`;
 const consumed=new Set(districts.flatMap(d=>Object.keys(d.processing))),full=(r:string)=>r in limits&&stock(r)>=limits[r];
 let minutes=0,first:number|undefined;
 for(let event=0;event<100;event++){
  const rates:Record<string,number>={},rate=(r:string)=>rates[r]??0;
  for(const d of districts){
   const inputs=Object.entries(d.processing),outputs=Object.entries(d.production);let batches=state.districts[d.id]*coverage;
   if(inputs.length&&outputs.every(([r])=>full(r)&&!consumed.has(r)))batches=0;
   for(const [r,n]of inputs)if(stock(r)<=0)batches=Math.min(batches,Math.max(0,rate(r))/n);
   for(const [r,n]of inputs)rates[r]=rate(r)-n*batches;
   for(const [r,n]of outputs)rates[r]=rate(r)+n*batches;
  }
  first??=rate(resource);
  // When each stock ends or fills.
  const ends=Object.entries(rates).flatMap(([r,n])=>n<0&&stock(r)>0?[[r,stock(r)/-n,0]as const]:n>0&&stock(r)<limits[r]?[[r,(limits[r]-stock(r))/n,limits[r]]as const]:[]);
  const interval=Math.min(...ends.map(end=>end[1])),needed=rate(resource)>0?(price-stock(resource))/rate(resource):Infinity;
  if(needed<Infinity&&needed<=interval)return Math.max(0,minutes+needed)*60/(state.speed??1);
  if(interval===Infinity)break;
  minutes+=interval;
  for(const [r,n]of Object.entries(rates))stocks[r]=r in limits&&stock(r)<limits[r]?Math.min(limits[r],stock(r)+n*interval):stock(r)+Math.min(0,n*interval);
  for(const [r,at,value]of ends)if(at<=interval)stocks[r]=value;
 }
 return !first?'sem produção':first<0?'o consumo é maior que a produção':'a matéria-prima acaba antes';
}
/** "Faltam 392, em cerca de 1h 6min", or why waiting does not help. */
export function missingText(state:State,resource:string,price:number){
 const wait=timeToPay(state,resource,price),missing=`Faltam ${fmt(price-(state.stocks[resource]??0),1)}`;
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

export const GUIDE_STEPS = [
 {id:'resources',title:'Veja o que você produz',text:'Ligas e componentes pagam obras, pesquisas e naves. O Processador de materiais faz os dois.',path:'/economy',cta:'Ver produção'},
 {id:'ship',title:'Construa a Horizon',text:'A Horizon é a nave que explora. A montagem demora: peça agora e siga o guia enquanto espera.',path:'/shipyard',cta:'Ir ao Estaleiro'},
 {id:'processor',title:'Amplie o Processador',text:'O nível 2 faz mais que o dobro de ligas e componentes. Você paga agora e ganha quando a obra terminar.',path:'/development?building=processor',cta:'Ver o Processador'},
 {id:'research',title:'Inicie uma pesquisa',text:'Ela continua com o jogo fechado. Engenharia energética dá energia para as próximas obras.',path:'/research?tech=energy_engineering',cta:'Ver a pesquisa'},
 {id:'mission',title:'Explore um sistema vizinho',text:'Toque em um sistema apagado perto do seu, planeje a missão com 1 Horizon, calcule e confirme. O combustível da ida e da volta é pago no envio.',path:'/galaxy',cta:'Abrir o mapa'},
 {id:'return',title:'Receba a nave de volta',text:'A Horizon volta sozinha. O sistema visitado já mostra seus planetas no mapa.',path:'/fleets',cta:'Ver a viagem'},
] as const;
export type GuideStep = typeof GUIDE_STEPS[number];
/** What the player chose in this browser. What is done comes from the server alone. */
export type GuideChoice = {seen?:boolean;understood?:boolean;closed?:boolean;skipped?:string[]};
const operation=(f:Fleet)=>f.operation??f.mission;
const horizons=(state:State)=>state.ships.filter(s=>s.hull_id==='scout_hull');
const withHorizon=(state:State)=>{const ids=new Set(horizons(state).map(s=>s.id));return state.fleets.filter(f=>f.ship_ids.some(id=>ids.has(id)));};
/** An empire starts with one system known, one planet and one level of research: see `Engine.new` in starz/simulation.py. */
export function doneByServer(state:State):string[]{
 const known=state.surveyed_systems??1,explored=known>1,fleets=withHorizon(state);
 // A survey that arrived has its way home ahead. Who explored twice has received a ship before, and other fleets do not count.
 const away=known<3&&fleets.some(f=>operation(f)==='RETURN'||operation(f)==='SURVEY'&&f.status==='ARRIVED');
 const done:Record<GuideStep['id'],boolean>={
  resources:explored,
  ship:explored||horizons(state).length>0,
  processor:(state.districts.processor??0)>1||state.construction.some(j=>j.id==='processor'),
  research:Object.values(state.research_domains??{}).some(j=>j.active)||Object.values(state.empire_levels??{}).reduce((a,b)=>a+b,0)>1,
  mission:explored||fleets.some(f=>operation(f)==='SURVEY'),
  return:explored&&!away,
 };
 return GUIDE_STEPS.filter(s=>done[s.id]).map(s=>s.id);
}
export function guideProgress(state:State,choice:GuideChoice){
 const skipped=Array.isArray(choice.skipped)?choice.skipped:[],done=new Set<string>([...doneByServer(state),...(choice.understood?['resources']:[]),...skipped]);
 const current=GUIDE_STEPS.find(s=>!done.has(s.id));
 // An account with a second planet is not new. A server that does not count the systems says nothing about it.
 const finished=!current||!!choice.closed||(state.planets?.length??1)>1||state.surveyed_systems===undefined;
 return {done,skipped,current:finished?undefined:current,finished,count:GUIDE_STEPS.filter(s=>done.has(s.id)).length};
}
/** When a wait of the guide ends, on the clock of the server. */
export function guideWait(state:State,step:GuideStep|undefined,now:number):{until:number;text:(left:string)=>string}|undefined{
 const fleets=withHorizon(state).filter(f=>f.status==='TRANSIT'),back=fleets.filter(f=>operation(f)==='RETURN').map(f=>f.arrival_at),first=(stamps:number[])=>stamps.sort((a,b)=>a-b)[0];
 if(step?.id==='mission'){
  const flying=new Set(fleets.flatMap(f=>f.ship_ids)),home=horizons(state).filter(s=>!flying.has(s.id)),until=home.some(s=>s.ready_at<=now)?undefined:first(home.map(s=>s.ready_at));
  if(until!==undefined)return {until,text:left=>`Sua Horizon fica pronta em ${left}. Pode fechar o jogo: tudo continua.`};
  if(!home.length&&back.length)return {until:first(back),text:left=>`Sua Horizon volta em ${left}. Depois, explore com ela.`};
 }
 if(step?.id==='return'){
  // The way home takes as long as the way out.
  const until=first([...back,...fleets.filter(f=>operation(f)==='SURVEY').map(f=>2*f.arrival_at-f.departure_at)]);
  if(until!==undefined)return {until,text:left=>`A Horizon chega em casa em ${left}. Ela volta sozinha.`};
 }
}
// What a browser without storage keeps until the page is closed.
const unsaved=new Map<string,string>();
export function readLocal<T>(key:string,fallback:T):T {try{return JSON.parse(unsaved.get(key)??localStorage.getItem(key)??'null')??fallback;}catch{return fallback;}}
export function writeLocal(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));unsaved.delete(key);}catch{unsaved.set(key,JSON.stringify(value));}}
export type Visit = {at:number;planet:string;stocks:Record<string,number>;levels:Record<string,number>;districts:Record<string,number>;fleets:Record<string,string>;unlocks:string[]; ships?:Record<string,number>; notices?:string[]};
export function visitSnapshot(state:State):Visit{return {at:Date.now()/1000,planet:state.active_planet?.id??'',stocks:{...state.stocks},levels:{...state.empire_levels},districts:{...state.districts},fleets:Object.fromEntries(state.fleets.map(f=>[f.id,f.status])),ships:Object.fromEntries(state.ships.map(s=>[s.id,s.ready_at])),notices:[...state.notices],unlocks:[...state.unlocked_content]};}
export function changesSince(before:Visit,state:State,catalog:Catalog):string[]{
 const name=(id:string)=>label(catalog,id);
 const changes:string[]=[];
 for(const [id,n] of Object.entries(state.empire_levels??{}))if(n>(before.levels?.[id]??0))changes.push(`Pesquisa concluída: ${name(id)} · nível ${n}.`);
 if(before.planet===state.active_planet?.id)for(const [id,n] of Object.entries(state.districts))if(n>(before.districts?.[id]??0))changes.push(`Instalação concluída: ${name(id)} · nível ${n}.`);
 for(const f of state.fleets)if(before.fleets?.[f.id]==='TRANSIT'&&f.status==='ARRIVED')changes.push(state.planets?.some(p=>p.x===f.x&&p.y===f.y)?`Frota em casa, no sistema ${f.x}:${f.y}.`:`Frota chegou ao sistema ${f.x}:${f.y}.`);
 for(const id of state.unlocked_content)if(!(before.unlocks??[]).includes(id))changes.push(`Novo desbloqueio: ${name(id)}.`);
 for(const ship of state.ships)if((before.ships?.[ship.id]??0)>before.at&&ship.ready_at<=(state.observed_at??Date.now()/1000))changes.push(`Nave pronta: ${name(ship.hull_id)}.`);
 for(const notice of state.notices)if(!(before.notices??[]).includes(notice)&&!notice.startsWith('Pesquisa concluída:')&&!notice.startsWith('Construção concluída:'))changes.push(notice);
 return changes;
}
