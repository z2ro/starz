import {ContentPages} from '../pixel-command/ContentPages';
import {WorkspaceDialog} from '../pixel-command/WorkspaceDialog';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fmt,label } from '../app/format';
import type { Catalog,State } from '../types/game';
import { changesSince,isPast,newestFirst,readLocal,serverNow,visitSnapshot,writeLocal,type News,type Visit } from './experience';
type Line = News&{n:number};
/** Equal news are one line with their number, at the place of the newest of them. */
function tally(old:Line[],found:News[]){const lines=new Map<string,Line>();for(const {text,at,n} of [...found.map(news=>({...news,n:1})),...old]){const same=lines.get(text);lines.set(text,{text,at:Math.max(at,same?.at??at),n:n+(same?.n??0)});}return newestFirst([...lines.values()]).slice(0,12);}
const line=(text:string,n:number)=>n<2?text:text.startsWith('Nave pronta:')?text.replace('Nave pronta:',`${n} naves prontas:`):`${text} (${n} vezes)`;
export function ReturnSummary({state,catalog,empireId}:{state:State;catalog:Catalog;empireId:string}){
 const key=`starz.last-visit.v1.${empireId}`;const previous=useRef<Visit|null>(readLocal(key,null));
 const [open,setOpen]=useState(false);const [news,setNews]=useState<Line[]>([]);const [returning,setReturning]=useState(false);
 // An answer is compared only with one that came before it, and is saved at once: what was told is not told again.
 useEffect(()=>{const before=previous.current;if(before&&isPast(before,state))return;if(before){const found=changesSince(before,state,catalog);if(found.length){setNews(old=>tally(old,found));setReturning(serverNow(state)-before.at>20);}}previous.current=visitSnapshot(state,before);if(!document.hidden)writeLocal(key,previous.current);},[state,key]);
 const before=useRef(readLocal<Visit|null>(key,null)).current;
 if(!news.length)return null;
 const gains=before?.planet===state.active_planet?.id?Object.entries(state.stocks).filter(([r,n])=>n>(before?.stocks[r]??n)+1).slice(0,3):[];
 return <><button className="return-open" onClick={()=>setOpen(true)}>{returning?"Enquanto você estava fora":"Novidades do império"} · {news.reduce((sum,{n})=>sum+n,0)}</button>{open&&<WorkspaceDialog title="Novidades do império" onClose={()=>setOpen(false)}><ContentPages label="Novidades"><section className="ux-return" role="status"><div className="ux-section-title"><h2>{returning?'Enquanto você estava fora':'Novidades do seu império'}</h2><button onClick={()=>{setNews([]);setOpen(false);}}>Marcar como lido</button></div></section>{news.map(({text,n})=><p key={text}>{line(text,n)}</p>)}{returning&&gains.length>0&&<p>Variação de estoque desde sua visita (inclui produção, gastos e entregas): {gains.map(([r,n])=>`${label(catalog,r)} +${fmt(n-(before?.stocks[r]??n),1)}`).join(' · ')}</p>}<Link to="/universe" onClick={()=>setOpen(false)}>Ir para a Visão geral</Link></ContentPages></WorkspaceDialog>}</>;
}
