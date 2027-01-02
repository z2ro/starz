import {WorkspaceDialog} from './WorkspaceDialog';
import {PixelPanel,PixelButton,WorkspaceHeader} from './master/MasterUI';
import {PlanetaryStatus} from './master/PlanetaryStatus';
import {GameStatusBar} from './master/GameStatusBar';
import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import type { ShellContext } from '../components/shell/AppShell';
import { PlanetProceduralView } from '../components/planet/PlanetProceduralView';
import { planetArtworkFor } from '../visual/PlanetArtworkRegistry';
import { useUniverse } from '../universe/useUniverse';
import { useStellar } from '../universe/stellar';
import { readLocal, recommendation, writeLocal } from '../universe/experience';
import { PixelIcon } from './PixelIcon';

export function PixelCommand() {
 const {state,catalog,activePlanetId,setActivePlanetId,snapshotReady}=useOutletContext<ShellContext>();
 const q=useUniverse(activePlanetId);const [failed,setFailed]=useState(false),[imageMode,setImageMode]=useState(false),[suggestions,setSuggestions]=useState(true),[situation,setSituation]=useState(false),[transmission,setTransmission]=useState(false);
 const preference=`starz.suggestions.${q.data?.empire_id??''}`;
 useEffect(()=>{if(q.data)setSuggestions(readLocal(preference,true));},[preference,!!q.data]);
 const toggleSuggestions=(enabled:boolean)=>{setTransmission(false);setSuggestions(enabled);if(q.data)writeLocal(preference,enabled);};
 useEffect(()=>setSituation(false),[activePlanetId]);
 const p=state.system.planet,mission=recommendation(catalog,state,state.observed_at??Date.now()/1000,q.data?.research);
 // What `contacts` of the stellar answer tells of this orbit. A sealed core is no threat.
 const visitors=useStellar(activePlanetId).data?.contacts?.filter(unit=>unit.planet_id===activePlanetId&&['operational','damaged','incapacitated'].includes(unit.state))??[];
 // One line for all of them, for a low phone has no room for more. Who is no ally comes first: a narrow screen cuts the end.
 const owners=visitors.map(unit=>q.data?.players.find(player=>player.id===unit.owner_id)),threats=owners.filter(owner=>owner?.relation.status!=='allied').map(owner=>owner?.name??'outro império'),allies=owners.filter(owner=>owner?.relation.status==='allied').map(owner=>owner!.name+(threats.length?' (aliado)':''));
 return <div className="strategy-command master-overview">
 <WorkspaceHeader title="Visão geral" icon="planet"/>
 <PixelPanel className="strategy-world master-planet-hero" label="Planeta atual">
 <div className="strategy-world-scene" data-visual-mode={!failed&&!imageMode?'procedural':'image'}><img src={planetArtworkFor(p).path} className="px-fallback" alt=""/>{!failed&&!imageMode&&<PlanetProceduralView state={state} catalog={catalog} snapshotReady={snapshotReady??true} orbitGuide onReady={()=>undefined} onFailure={()=>setFailed(true)}/>}</div>
 <header className="strategy-world-identity"><span className="px-kicker">{state.active_planet?.home?'PLANETA NATAL':'COLÔNIA'} · {state.system.x}:{state.system.y}</span><h2>{p.name}</h2><span>{state.system.name} · planeta {(state.active_planet?.planet_index??0)+1}</span>{visitors.length>0&&<p className={threats.length?'ux-warning strategy-orbit':'strategy-orbit'}>{`${visitors.length>1?`${visitors.length} Stargraves`:'Stargrave'} na sua órbita: ${[...new Set([...threats,...allies])].join(', ')}.`}</p>}</header>
 <PlanetaryStatus state={state}/>
 <button className="short-situation" onClick={()=>setSituation(true)}>Abrir situação do planeta em tela cheia →</button>{situation&&<WorkspaceDialog title={p.name} onClose={()=>setSituation(false)}><PlanetaryStatus state={state}/></WorkspaceDialog>}
 <div className="strategy-world-modes"><PixelButton aria-pressed={!imageMode&&!failed} disabled={failed} onClick={()=>setImageMode(false)}>Gerado</PixelButton><PixelButton aria-pressed={imageMode||failed} onClick={()=>setImageMode(true)}>Imagem</PixelButton></div>
 {failed&&<p className="master-render-failure" role="status">Planeta gerado indisponível. Exibindo imagem.</p>}
 </PixelPanel>
 <GameStatusBar state={state} onPlanet={setActivePlanetId} limit={q.data?.colony_limit} recommendation={suggestions?<aside className="strategy-transmission" aria-label="Missão recomendada"><button aria-label={`Transmissão · ${mission.title}`} onClick={()=>setTransmission(true)}><PixelIcon name="log"/><span className="transmission-label">Transmissão · {mission.title}</span></button>{transmission&&<WorkspaceDialog title={`Transmissão · ${mission.title}`} onClose={()=>setTransmission(false)}><div className="transmission-text"><p>{mission.text}</p><Link className="action-link" to={mission.path}>{mission.cta} →</Link><button onClick={()=>toggleSuggestions(false)}>Ocultar recomendações</button></div></WorkspaceDialog>}</aside>:<button className="strategy-restore" onClick={()=>toggleSuggestions(true)}>Ativar recomendações contextuais</button>}/>
 </div>;
}
