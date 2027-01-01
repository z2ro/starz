import {useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {duration} from '../app/format';
import {ContentPages} from '../pixel-command/ContentPages';
import type {State} from '../types/game';
import {GUIDE_STEPS,guideProgress,guideWait,readLocal,serverNow,useServerNow,writeLocal,type GuideChoice} from './experience';
import {stamp} from './relations/relations';

/** The guide of one empire: what is done, from the server, and what the player chose, from this browser. */
export function useGuide(state:State,empireId?:string){
 const [,redraw]=useState(0),key=`starz.guide.v2.${empireId}`,saved=empireId?readLocal<GuideChoice>(key,{}):{};
 serverNow(state); // The answer has just come: the clock of the guide starts here.
 const progress=guideProgress(state,saved),choose=(change:GuideChoice)=>{writeLocal(key,{...saved,seen:true,...change});redraw(n=>n+1);};
 return {...progress,choose,
  fresh:!!empireId&&!progress.finished&&!saved.seen,
  // Closed at its end, the guide is over: a later mission does not bring the last step back.
  leave:()=>{if(!saved.seen||!progress.current&&!saved.closed)choose(progress.current?{}:{closed:true});}};
}
export function FirstSessionGuide({state,guide,protectedUntil,manual,onClose}:{state:State;guide:ReturnType<typeof useGuide>;protectedUntil?:number|null;manual?:ReactNode;onClose:()=>void}){
 const {current,done,skipped,choose}=guide,now=useServerNow(state,!!guideWait(state,current,serverNow(state))),wait=guideWait(state,current,now);
 // A link to the screen that is already open changes no address, so the dialog closes by itself.
 const go=(path:string,name:string,className:string)=><Link className={className} to={path} onClick={onClose}>{name}</Link>;
 return <section className="ux-guide" aria-label="Guia de primeiros passos"><ContentPages label="Guia de primeiros passos" resetKey={current?.id??'end'}>
  <div className="ux-guide-body"><div><small>{current?`ETAPA ${GUIDE_STEPS.indexOf(current)+1} DE ${GUIDE_STEPS.length}`:'PRIMEIROS PASSOS CONCLUÍDOS'}</small><h2>{current?.title??'Seu império anda sozinho'}</h2>
   <p>{!current?<>Agora amplie o Processador sempre que puder, e o Extrator quando faltar ferrita. Para fundar uma colônia, pesquise até Astrofísica colonial.{!!protectedUntil&&` Ninguém pode atacar você até ${stamp(protectedUntil)}, a menos que você declare uma guerra antes.`}</>:!wait?current.text:wait.until>now?wait.text(duration(wait.until-now)):'A Horizon está chegando em casa.'}</p></div>
   {current&&<div className="ux-guide-actions">{go(current.path,current.cta,'button')}{current.id==='resources'&&<button onClick={()=>choose({understood:true})}>Entendi</button>}<button onClick={()=>choose({skipped:[...skipped,current.id]})}>Pular esta etapa</button></div>}</div>
  {/* Apart from the text above: on a low screen it is the next page. */}
  {!current&&<div className="ux-guide-body" data-page-title="No longo prazo"><p>No longo prazo, a maior obra do jogo é a Stargrave: uma nave de guerra construída em torno de uma estrela.</p>
   <div className="ux-guide-actions">{go('/development?building=processor','Ver o Processador','button')}<button onClick={onClose}>Continuar jogando</button></div></div>}
  {!current&&manual}
  <section className="ux-guide-steps" data-page-title="Etapas do guia"><h3>Etapas do guia</h3><ol>{GUIDE_STEPS.map(s=><li key={s.id} data-done={done.has(s.id)} aria-current={s===current?'step':undefined}>{go(s.path,`${skipped.includes(s.id)?'':done.has(s.id)?'✓ ':''}${s.title}${skipped.includes(s.id)?' (pulada)':''}`,'action-link')}</li>)}</ol></section>
 </ContentPages></section>;
}
