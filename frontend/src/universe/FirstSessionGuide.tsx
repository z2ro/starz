import {useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {ContentPages} from '../pixel-command/ContentPages';
import {label} from '../app/format';
import type {Catalog,State} from '../types/game';
import {GUIDE_STEPS,guideAdvice,guideProgress,nextOfBase,readLocal,serverNow,useServerNow,writeLocal,type GuideChoice} from './experience';
import {stamp} from './relations/relations';

/** The guide of one empire: what is done, from the server, and what the player chose, from this browser. */
export function useGuide(state:State,empireId?:string,protectedUntil?:number|null){
 const [,redraw]=useState(0),key=`starz.guide.v2.${empireId}`,saved=empireId?readLocal<GuideChoice>(key,{}):{};
 serverNow(state); // The answer has just come: the clock of the guide starts here.
 const progress=guideProgress(state,saved,!!protectedUntil);
 return {...progress,
  // Read again: two choices may come before the next drawing.
  choose:(change:GuideChoice)=>{writeLocal(key,{...readLocal<GuideChoice>(key,{}),seen:true,...change});redraw(n=>n+1);},
  fresh:!!progress.current&&!saved.seen,
  // The end was reached and not yet opened.
  ended:!progress.over&&progress.finished,
  label:progress.over?'Ajuda':progress.finished?'Guia concluído':`Guia ${progress.count}/${GUIDE_STEPS.length}`};
}
export function FirstSessionGuide({state,catalog,guide,protectedUntil,manual,onClose}:{state:State;catalog:Catalog;guide:ReturnType<typeof useGuide>;protectedUntil?:number|null;manual?:ReactNode;onClose:()=>void}){
 const {current,done,skipped,finished,choose}=guide,waiting=!!current&&guideAdvice(catalog,state,current,serverNow(state)).until!==undefined,now=useServerNow(state,waiting),advice=current&&guideAdvice(catalog,state,current,now);
 const turned=useRef(-Infinity),record=new Set(state.first_session??[]);
 // A step that was skipped and done afterwards is done.
 const passed=(s:typeof GUIDE_STEPS[number])=>skipped.includes(s.id)&&![...(s.builds??[]),...(s.order?[s.order]:[])].every(part=>record.has(part));
 // A link to the screen that is already open changes no address, so the dialog closes by itself.
 const next=finished?nextOfBase(catalog,state,now):undefined;
 const go=(path:string,name:string,className:string)=><Link className={className} to={path} onClick={onClose}>{name}</Link>;
 return <section className="ux-guide" aria-label="Guia de primeiros passos"><ContentPages label="Guia de primeiros passos" resetKey={current?.id??'end'}>
  <div className="ux-guide-body"><div><small>{current?`ETAPA ${GUIDE_STEPS.indexOf(current)+1} DE ${GUIDE_STEPS.length}`:finished?'PRIMEIROS PASSOS CONCLUÍDOS':'O QUE VEM DEPOIS'}</small><h2>{current?.title??'Seu império anda sozinho'}</h2>
   <p>{advice?advice.text:<>{next?`${next.text} Depois, amplie`:'Amplie'} o Processador sempre que puder, e o Extrator quando faltar ferrita. Para fundar uma colônia, pesquise até Astrofísica colonial.{!state.science?.civil.specialized&&` Ela pede o ${label(catalog,'civil_lab')}.`}{!!protectedUntil&&` Ninguém pode atacar você até ${stamp(protectedUntil)}, a menos que você declare uma guerra antes.`}</>}</p></div>
   {/* The second click of a double click falls on the buttons of the next step: it is no choice. */}
   {current&&advice&&<div className="ux-guide-actions" onClickCapture={e=>{if(performance.now()-turned.current<600){e.preventDefault();e.stopPropagation();}}}>{go(advice.path,advice.cta,'button')}<button onClick={()=>{turned.current=performance.now();choose({skipped:[...skipped,current.id]});}}>Pular esta etapa</button></div>}</div>
  {/* Apart from the text above: on a low screen it is the next page. */}
  {!current&&<div className="ux-guide-body" data-page-title="No longo prazo"><p>Funde colônias e faça alianças ou guerras com outros jogadores. A maior obra do jogo é a Stargrave: uma nave de guerra construída em torno de uma estrela.</p>
   <div className="ux-guide-actions">{go(next?.path??'/development?building=processor',next?.cta??'Ver o Processador','button')}<button onClick={onClose}>Continuar jogando</button></div></div>}
  {!current&&manual}
  {(current||finished)&&<section className="ux-guide-steps" data-page-title="Etapas do guia"><h3>Etapas do guia</h3><ol>{GUIDE_STEPS.map(s=><li key={s.id} data-done={done.has(s.id)} aria-current={s===current?'step':undefined}>{go(s.path,`${passed(s)?'':done.has(s.id)?'✓ ':''}${s.title}${passed(s)?' (pulada)':''}`,'action-link')}</li>)}</ol></section>}
 </ContentPages></section>;
}
