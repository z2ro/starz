import {ContentPages} from '../pixel-command/ContentPages';
import { Icon } from '../components/ui/Icon';
import { resourceIcon } from '../visual/IconRegistry';
import { Link } from 'react-router-dom';
import { duration, fmt, label } from '../app/format';
import type { Catalog, State } from '../types/game';
import { Progress } from '../components/ui/Progress';
import { stamp } from './relations/relations';
import { lacks, missingText, shortage, missionNames } from './experience';
/** When something ends. A time of today needs no date. */
export const clock=(at:number,now:number)=>new Date(at*1000).toDateString()===new Date(now*1000).toDateString()?new Date(at*1000).toLocaleTimeString('pt-BR'):stamp(at);
/** The screen writes one decimal: what is missing is never written as 0. */
const LEAST=.1;
/** The text of what is missing, with at least that much missing. The stock is lowered, not the price raised: a store may hold the price and not a bit more. */
const missingOf=(catalog:Catalog,state:State,r:string,n:number)=>missingText(catalog,n-(state.stocks[r]??0)<LEAST?{...state,stocks:{...state.stocks,[r]:n-LEAST}}:state,r,n);
export function Costs({catalog,state,values}:{catalog:Catalog;state:State;values:Record<string,number>}){return <ul className="ux-costs" aria-label="Custo no planeta atual">{Object.entries(values).map(([r,n])=><li key={r} className={lacks(state.stocks[r],n)?'ux-missing':''}><Icon resourceId={r} name={resourceIcon(r)??'economy'}/><span>{label(catalog,r)}</span><strong>{fmt(n,1)}</strong><small>{lacks(state.stocks[r],n)?missingOf(catalog,state,r,n):`${fmt(state.stocks[r]??0,1)} disponíveis`}</small></li>)}</ul>;}
/** The price of a level. What came with the ship that landed costs nothing (`LANDED` in starz/progression.py). */
export const LevelCosts=(props:Parameters<typeof Costs>[0])=>Object.keys(props.values).length?<Costs {...props}/>:<p className="installation-free">Não custa nada: as peças vieram com a nave que pousou.</p>;
export function CostBlock({catalog,state,values}:{catalog:Catalog;state:State;values:Record<string,number>}){const missing=shortage(state.stocks,values);return missing.length?<p className="ux-warning">Recursos insuficientes: {missing.map(r=>`${label(catalog,r.id)} (${fmt(Math.max(LEAST,r.missing),1)} faltando)`).join(' · ')}. <Link to="/development">Ampliar produção</Link></p>:null;}
/** A refusal of the server. Where too few people are the reason, the way to more stands beside it, as for the crew of a ship. */
export function Refusal({reason}:{reason:string}){return <>{reason}{reason.includes('População disponível insuficiente')&&<> <Link to="/development?section=population">Aumentar população →</Link></>}</>;}
export function activityJobs(catalog:Catalog,state:State){
 const now=state.observed_at??Date.now()/1000;
 const jobs=[...(state.defenses?.queue??[]).map(j=>({key:j.id,name:`${label(catalog,j.type)} × ${j.count}`,kind:j.repair?'Reparo defensivo':'Construção defensiva',end:j.complete_at,progress:100*(now-j.started_at)/Math.max(1,j.complete_at-j.started_at),path:'/defenses'})),...state.construction.map(j=>({key:`build-${j.id}-${j.started_at}`,name:label(catalog,j.id),kind:'Construção',end:j.complete_at,progress:100*(now-j.started_at)/Math.max(1,j.complete_at-j.started_at),path:'/development'})),...Object.values(state.research_domains).filter(j=>j.active).map(j=>({key:`research-${j.active}`,name:label(catalog,j.active!),kind:'Pesquisa',end:j.complete_at,progress:100*(1-j.remaining_work/Math.max(1,('total_work' in j?j.total_work:undefined)??state.research_work??j.remaining_work)),path:`/research?tech=${encodeURIComponent(j.active!)}`})),...state.ships.filter(s=>s.ready_at>now).map(s=>({key:s.id,name:label(catalog,s.hull_id),kind:'Montagem naval',end:s.ready_at,progress:undefined,path:'/shipyard'})),...state.fleets.filter(f=>f.status==='TRANSIT').map(f=>({key:f.id,name:`${missionNames[f.operation??f.mission]??f.name} → ${f.destination_x}:${f.destination_y}`,kind:`${f.ship_ids.length} nave(s)`,end:f.arrival_at,progress:100*(now-f.departure_at)/Math.max(1,f.arrival_at-f.departure_at),path:'/fleets'}))];
 return jobs.sort((a,b)=>(a.end??Infinity)-(b.end??Infinity)||a.key.localeCompare(b.key));
}
export function Activities({catalog,state,compact=false}:{catalog:Catalog;state:State;compact?:boolean}){
 const now=state.observed_at??Date.now()/1000;const jobs=activityJobs(catalog,state);
 const row=(j:ReturnType<typeof activityJobs>[number])=><Link className="ux-activity" to={j.path} key={j.key}><span><small>{j.kind}</small><strong>{j.name}</strong></span><b>{j.end===null?'Aguardando capacidade':duration(Math.max(0,(j.end??now)-now))}{typeof j.end==='number'&&<small><time dateTime={new Date(j.end*1000).toISOString()}>{clock(j.end,now)}</time></small>}</b>{j.progress!==undefined&&<Progress value={j.progress} text={`Progresso de ${j.name}`} />}</Link>;
 return <section className={`ux-activities ${compact?'strategy-operations':''}`} aria-label="Atividades em andamento" data-active={jobs.length>0}>
 <div className="ux-section-title"><h2>{compact?'Operações':'Em andamento'}</h2><span>{jobs.length?`${jobs.length} em andamento`:'Nenhuma ordem em andamento'}</span>{!jobs.length&&<Link className="action-link" to="/development">Construir instalação →</Link>}</div>
 <ContentPages label="Operações" className="strategy-job-list">{jobs.map(row)}</ContentPages>
 </section>;
}
