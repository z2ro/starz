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
import { readLocal, writeLocal } from '../universe/experience';
import { PixelIcon } from './PixelIcon';

export function PixelCommand() {
 const {state,catalog,activePlanetId,setActivePlanetId,snapshotReady}=useOutletContext<ShellContext>();
 const q=useUniverse(activePlanetId);const [failed,setFailed]=useState(false),[imageMode,setImageMode]=useState(false),[suggestions,setSuggestions]=useState(true),[situation,setSituation]=useState(false);
 const preference=`starz.suggestions.${q.data?.empire_id??''}`;
 useEffect(()=>{if(q.data)setSuggestions(readLocal(preference,true));},[preference,!!q.data]);
 const toggleSuggestions=(enabled:boolean)=>{setSuggestions(enabled);if(q.data)writeLocal(preference,enabled);};
 useEffect(()=>setSituation(false),[activePlanetId]);
 const p=state.system.planet,c=state.capacities;
 const now=state.observed_at??Date.now()/1000,away=new Set(state.fleets.filter(f=>f.status==='TRANSIT').flatMap(f=>f.ship_ids)),explorers=state.ships.filter(s=>['exploration','science'].includes(catalog.ships.find(h=>h.id===s.hull_id)?.role??''));
 const level=(id:string)=>state.districts[id]??0,empty=!Object.values(state.districts).some(n=>n>0),alone=(state.planets?.length??1)<2;
 const mission=empty?state.construction.length?{title:'Primeira obra em andamento',text:'O planeta ainda não tem nada. Veja quanto falta e escolha o que vem depois.',path:'/development',cta:'Ver instalações'}:{title:'Comece pelo Campo solar',text:'O planeta ainda não tem nada. A energia vem primeiro.',path:'/development?building=solar_field',cta:'Ver o Campo solar'}
 : c.energy_coverage<1||c.workforce_coverage<1
 ? {title:'Restabeleça a produção',text:'Verifique energia e trabalhadores antes de expandir.',path:'/development',cta:'Desenvolver planeta'}
 : alone&&!level('research_lab')?{title:'Falta o Centro de Pesquisa',text:'Construa um em Instalações para começar a pesquisar.',path:'/development?building=research_lab',cta:'Ver o Centro de Pesquisa'}
 : !state.research.active?{title:'Laboratório disponível',text:'O próximo nível de pesquisa pode melhorar a produção, as viagens ou a expansão.',path:'/research',cta:'Escolher pesquisa'}
 : alone&&!explorers.length&&!level('orbital_shipyard')?{title:'Falta o Estaleiro',text:'Construa o Estaleiro orbital para montar a primeira Horizon.',path:'/development?building=orbital_shipyard',cta:'Ver o Estaleiro orbital'}
 : !explorers.length?{title:'Prepare a primeira exploradora',text:'Uma Horizon permite explorar os sistemas vizinhos.',path:'/shipyard',cta:'Abrir estaleiro'}
 : !explorers.some(s=>s.ready_at<=now&&!away.has(s.id))?{title:'Nenhuma exploradora livre agora',text:'Ela está em montagem ou em viagem. O botão Operações mostra quanto falta.',path:'/fleets',cta:'Ver frotas'}
 : {title:'Novos destinos à vista',text:'Compare os sistemas conhecidos e planeje sua próxima missão.',path:'/galaxy',cta:'Explorar mapa'};
 return <div className="strategy-command master-overview">
 <WorkspaceHeader title="Visão geral" icon="planet"/>
 <PixelPanel className="strategy-world master-planet-hero" label="Planeta atual">
 <div className="strategy-world-scene" data-visual-mode={!failed&&!imageMode?'procedural':'image'}><img src={planetArtworkFor(p).path} className="px-fallback" alt=""/>{!failed&&!imageMode&&<PlanetProceduralView state={state} catalog={catalog} snapshotReady={snapshotReady??true} orbitGuide onReady={()=>undefined} onFailure={()=>setFailed(true)}/>}</div>
 <header className="strategy-world-identity"><span className="px-kicker">{state.active_planet?.home?'PLANETA NATAL':'COLÔNIA'} · {state.system.x}:{state.system.y}</span><h2>{p.name}</h2><span>{state.system.name} · planeta {(state.active_planet?.planet_index??0)+1}</span></header>
 <PlanetaryStatus state={state}/>
 <button className="short-situation" onClick={()=>setSituation(true)}>Abrir situação do planeta em tela cheia →</button>{situation&&<WorkspaceDialog title={p.name} onClose={()=>setSituation(false)}><PlanetaryStatus state={state}/></WorkspaceDialog>}
 <div className="strategy-world-modes"><PixelButton aria-pressed={!imageMode&&!failed} disabled={failed} onClick={()=>setImageMode(false)}>Procedural</PixelButton><PixelButton aria-pressed={imageMode||failed} onClick={()=>setImageMode(true)}>Imagem</PixelButton></div>
 {failed&&<p className="master-render-failure" role="status">Visualização procedural indisponível. Imagem de referência ativa.</p>}
 </PixelPanel>
 <GameStatusBar state={state} onPlanet={setActivePlanetId} limit={q.data?.colony_limit} recommendation={suggestions?<aside className="strategy-transmission" aria-label="Missão recomendada"><details><summary aria-label={`Transmissão · ${mission.title}`}><PixelIcon name="log"/><span className="transmission-label">Transmissão · {mission.title}</span></summary><p>{mission.text} <Link to={mission.path}>{mission.cta} →</Link></p><button onClick={()=>toggleSuggestions(false)}>Ocultar recomendações</button></details></aside>:<button className="strategy-restore" onClick={()=>toggleSuggestions(true)}>Ativar recomendações contextuais</button>}/>
 </div>;
}
