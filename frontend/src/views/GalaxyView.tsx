import {PlanetStatus,SystemIdentity} from '../galaxy/PlanetStatus';
import {planetIdentity,knownPlanetValue} from '../galaxy/planetIdentity';
import {WorkspaceDialog} from '../pixel-command/WorkspaceDialog';
import {Costs,Refusal} from '../universe/ExperienceUI';
import {WorkspaceHeader, PixelButton, PixelTabs} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {useUniverse} from '../universe/useUniverse';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useGalaxyQuery } from '../api/queries';
import { Badge } from '../components/ui/Badge';
import { fmt, term, remaining, formatTemperatureKelvin } from '../app/format';
import { colonyRefusal } from './serverRules';
import { missionNames } from '../universe/experience';
import type { ShellContext } from '../components/shell/AppShell';
import type { GalaxySystem as System } from '../types/game';
import { SpatialGalaxyMap } from '../galaxy/SpatialGalaxyMap';
import { OrbitalSystemScene } from '../galaxy/OrbitalSystemScene';
import { systemStars, authorizedSystem, fleetComposition, orbitalPlanets, systemKey, galaxyCenter } from '../galaxy/galaxyPresentation';
import { PlanetThumb } from '../galaxy/PlanetThumb';
import '../galaxy/galaxy.css';

export function GalaxyView() {
  const { state, catalog, setActivePlanetId } = useOutletContext<ShellContext>();
  const [center, setCenter] = useState<[number, number] | undefined>();
  const queryCenter = galaxyCenter(state, center);
  const galaxyQuery = useGalaxyQuery(queryCenter), galaxy = galaxyQuery.data;
  useEffect(() => { if(center && (!queryCenter || center[0] !== queryCenter[0] || center[1] !== queryCenter[1]))setCenter(undefined); }, [center,queryCenter?.[0],queryCenter?.[1]]);
  const [selectedId, setSelectedId] = useState<string>();
  const [level, setLevel] = useState<'galaxy'|'system'>('galaxy');
  const [detail, setDetail] = useState<'system'|'planet'|'fleets'>('system');
  const [selectedFleet, setSelectedFleet] = useState<string>();
  const [planetIndex, setPlanetIndex] = useState<number>();
  const [requirementsOpen,setRequirementsOpen]=useState(false);
  const systems = galaxy?.systems.map(authorizedSystem) ?? [];
  const selected = systems.find(item => systemKey(item) === selectedId) ?? systems.find(item => item.home) ?? systems[0];
  const key = selected ? systemKey(selected) : '';
  useEffect(() => { setPlanetIndex(undefined); setLevel('galaxy'); setDetail('system'); setSelectedFleet(undefined); }, [key]);
  useEffect(()=>setRequirementsOpen(false),[key,planetIndex]);
  const selectSystem = (system: System) => { if(systemKey(system)!==key){setPlanetIndex(undefined);setDetail('system');setLevel('galaxy');} setSelectedId(systemKey(system)); };
  const selectPlanet = (index: number) => { setPlanetIndex(index); setDetail('planet'); };
  const selectFleet = (id: string) => { setSelectedFleet(id); setDetail('fleets'); };
  const surveyed = selected?.knowledge_level === 'SURVEYED';
  const planet = surveyed ? selected?.planets?.find(p => p.planet_index === planetIndex) : undefined;
  const identity=selected&&planet?planetIdentity(selected,planet,state.planets):undefined;
  const ownedPlanet=identity?.ownedId?state.planets?.find(p=>p.id===identity.ownedId):undefined;
  const noColony=identity?.kind==='unclaimed'&&!identity.canColonize&&planet?.viability!=='VIABLE'&&!!planet?.colonization?.reason;
  const refusal=planet&&colonyRefusal(planet.colonization?.reason,planet.viability);
  const contextAction=ownedPlanet?<Link className="button" aria-label="Abrir planeta e instalações" to="/planet" onClick={()=>setActivePlanetId(ownedPlanet.id)}>Administrar</Link>:identity?.kind==='unclaimed'?<PixelButton aria-label="Ver requisitos de colonização" onClick={()=>setRequirementsOpen(true)}>Requisitos</PixelButton>:undefined;
  const fleets = selected ? state.fleets.filter(f => f.status === 'ARRIVED' ? f.x === selected.x && f.y === selected.y : f.destination_x === selected.x && f.destination_y === selected.y) : [];
  if (galaxyQuery.isError) return <section role="alert"><h2>Mapa indisponível</h2><p>Não foi possível consultar os sistemas autorizados.</p><PixelButton onClick={() => void galaxyQuery.refetch()}>Tentar novamente</PixelButton></section>;
  if (galaxyQuery.isPending || !galaxy) return <p role="status">Consultando sistemas conhecidos…</p>;
  if (!selected) return <p>Nenhum sistema disponível nesta região.</p>;
  const stars = surveyed ? systemStars(selected) : [];
  const visuals = new Map(orbitalPlanets(selected).map(item => [item.planet.planet_index, item.settings]));
  return <section className="galaxy-command" aria-label={level==='system'?'Sistema estelar':'Mapa da galáxia'} data-level={level}>
    <WorkspaceHeader title={level === 'system' ? 'Sistema estelar' : 'Galáxia'} icon="map"/>
    <nav className="galaxy-navigation" aria-label="Navegação espacial">
      {level === 'system' ? <PixelButton onClick={() => setLevel('galaxy')}>← Galáxia</PixelButton> : <PixelButton onClick={() => { setCenter(undefined); }}>Planeta natal</PixelButton>}
      <label>Região<select aria-label="Região do mapa" value={center?.join(':') ?? 'home'} onChange={e => { setCenter(e.target.value === 'home' ? undefined : e.target.value.split(':').map(Number) as [number, number]); setLevel('galaxy'); }}><option value="home">Planeta natal · {galaxy.home.join(':')}</option>{[...new Map(state.fleets.filter(f => f.status === 'ARRIVED').map(f => [`${f.x}:${f.y}`, f])).values()].map(f => <option key={`${f.x}:${f.y}`} value={`${f.x}:${f.y}`}>Frota · {f.x}:{f.y}</option>)}</select></label>
      <span className="galaxy-current" hidden={level==='system'}>{selected.name ?? 'Localização não identificada'} · {key}</span>
      {surveyed && level === 'galaxy' && <PixelButton onClick={() => setLevel('system')}>Abrir sistema</PixelButton>}
    </nav>
    <div className="galaxy-layout galaxy-spatial-layout">
      <div className="galaxy-visual-workspace">
        <div className="galaxy-strategic-layer" hidden={level !== 'galaxy'}><SpatialGalaxyMap systems={systems} center={galaxy.center} roster={state.planets} stargraves={state.stargraves} fleets={state.fleets} observedAt={state.observed_at} selected={selected} onSelect={selectSystem} onOpen={() => setLevel('system')}/></div>
        {level === 'system' && surveyed && <OrbitalSystemScene system={selected} state={state} catalog={catalog} selectedIndex={planetIndex} onPlanet={selectPlanet} onFleet={selectFleet}/>}
      </div>
      <aside className="system-detail galaxy-spatial-detail" aria-label="Inspetor do sistema">
        <header><SystemIdentity system={selected} roster={state.planets}/><Badge tone={surveyed ? 'good' : 'warn'}>{surveyed ? 'Mapeado' : 'Não identificado'}</Badge></header>
        <PixelTabs label="Informação do sistema" items={[{id:'system',label:'Sistema'},{id:'planet',label:'Planeta'},{id:'fleets',label:`Frotas (${fleets.length})`}]} value={detail} onChange={setDetail}/>
        {detail==='planet'&&planet&&identity&&<div className="selected-planet-heading">{visuals.has(planet.planet_index)&&<PlanetThumb settings={visuals.get(planet.planet_index)!} size={56}/>}<h3>P{planet.planet_index+1} · {planet.name}</h3><PlanetStatus kind={identity.kind}/></div>}
        <ContentPages label="Sistema e missão" resetKey={`${key}:${detail}:${planetIndex}:${selectedFleet}`}>
          {detail === 'system' && <>{surveyed&&selected.star?.present===false&&<p>Estrela ausente · sistema preservado.</p>}{stars.length>1&&<ul className="galaxy-stars" aria-label="Estrelas do sistema">{stars.map((star,i)=><li key={i}><b>{'ABC'[i]} · Classe {star.stellar_class}</b><span>{i===0&&selected.star?.present===false?'Ausente':`Luminosidade ${fmt(star.luminosity,2)}`}</span></li>)}</ul>}{stars.length>1&&<p>Não pode ser capturado: a captura exige uma estrela única.</p>}{stars.length===1&&selected.star && selected.star.present!==false && <div className="px-stellar-data"><span>Classe estelar <b>{selected.star.stellar_class}</b></span><span>Luminosidade <b>{fmt(selected.star.luminosity,2)}</b></span></div>}{!surveyed ? <p>Localização não identificada. Faça um levantamento para revelar a estrela e seus planetas.</p> : <><p>{selected.planets?.length ?? 0} planetas conhecidos · órbitas ilustrativas.</p>{selected.planets?.map(p => <button key={p.planet_index} className="galaxy-planet" onClick={() => selectPlanet(p.planet_index)}>{visuals.has(p.planet_index)&&<PlanetThumb settings={visuals.get(p.planet_index)!}/>}<b>P{p.planet_index+1} · {p.name}</b><PlanetStatus kind={planetIdentity(selected,p,state.planets).kind}/><span>{p.viability?term(p.viability):'Viabilidade não informada'} · {formatTemperatureKelvin(p.temperature)} · água {knownPlanetValue(p.water,'%')}</span></button>)}</>}</>}
          {detail === 'planet' && (planet ? <><p>{planet.viability?term(planet.viability):'Viabilidade não informada'}{identity?.kind==='unclaimed'?<> · {noColony&&'Não recebe colônia: '}<Refusal reason={refusal??(identity.canColonize?'Elegibilidade confirmada pelo servidor.':'Elegibilidade não informada.')}/></>:identity?.kind==='unknown'?' · Posse não confirmada.':''}</p><div className="galaxy-planet-facts"><span>Gravidade <b>{knownPlanetValue(planet.gravity,'g',2)}</b></span><span>Temperatura <b>{formatTemperatureKelvin(planet.temperature)}</b></span><span>Água <b>{knownPlanetValue(planet.water,'%')}</b></span><span>Radiação <b>{knownPlanetValue(planet.radiation,'',2)}</b></span></div><div><label>Planeta<select aria-label="Planeta do sistema" value={planetIndex} onChange={e => selectPlanet(Number(e.target.value))}>{selected.planets?.map(p => <option value={p.planet_index} key={p.planet_index}>{`P${p.planet_index+1} · ${p.name} · ${planetIdentity(selected,p,state.planets).label}`}</option>)}</select></label></div></> : <p>{surveyed ? 'Selecione um planeta no sistema ou na lista.' : 'Planetas ainda não identificados.'}</p>)}
          {detail === 'fleets' && (fleets.length ? fleets.filter(f => !selectedFleet || f.id === selectedFleet).map(f => <section key={f.id}><h3>{f.name}</h3><p>{f.status === 'TRANSIT' ? `Em viagem · destino ${f.destination_x}:${f.destination_y} · ${remaining(f.arrival_at)}` : `Chegada em ${f.x}:${f.y}`} · {missionNames[f.operation ?? f.mission] ?? 'Missão'}</p>{fleetComposition(f,state,catalog).map(h => <p key={h.id}>{h.count} × {h.name}</p>)}<a className="button" href={`#/fleets?fleet=${encodeURIComponent(f.id)}`}>Inspecionar frota</a>{selectedFleet && <PixelButton onClick={() => setSelectedFleet(undefined)}>Todas as frotas</PixelButton>}</section>) : <p>Nenhuma frota própria presente ou a caminho. Ausência de informação não comprova ausência de frotas estrangeiras.</p>)}
        </ContentPages>
        <TravelPlanner noColony={noColony} contextAction={contextAction} targetIndex={planet?.planet_index} state={state} selected={selected}/>
      </aside>
    </div>
    {requirementsOpen&&planet&&identity?.kind==='unclaimed'&&<WorkspaceDialog title={`Colonização · ${planet.name}`} onClose={()=>setRequirementsOpen(false)}><ContentPages label="Requisitos de colonização"><p>{selected.name} · Sistema {key} · planeta {planet.planet_index+1}</p><p>{identity.canColonize?'Elegibilidade confirmada nesta consulta. A missão ainda exige naves, combustível e recursos válidos.':<Refusal reason={refusal??'Elegibilidade não informada pelo servidor.'}/>}</p>{planet.colonization?.cost&&<Costs state={state} catalog={catalog} values={planet.colonization.cost}/>} {planet.colonization?.population!==undefined&&<p>População da expedição: {fmt(planet.colonization.population)}.</p>}<p>Consulta de requisitos. Nenhum envio ou gasto automático.</p></ContentPages></WorkspaceDialog>}
  </section>;
}

function TravelPlanner({noColony,contextAction,state,selected,targetIndex}:{noColony:boolean;contextAction?:ReactNode;state:ShellContext['state'];selected:System;targetIndex?:number}){
 const q=useUniverse(state.active_planet?.id??undefined);const owner=q.data?.players?.find(p=>p.planets.some(w=>w.x===selected.x&&w.y===selected.y&&w.index===targetIndex));const target=owner?.planets.find(w=>w.x===selected.x&&w.y===selected.y&&w.index===targetIndex);
 const planet=selected.knowledge_level==='SURVEYED'?selected.planets?.find(p=>p.planet_index===targetIndex):undefined;
 const identity=planet?planetIdentity(selected,planet,state.planets):undefined;
 const ownTarget=identity?.ownedId;
 const targetId=ownTarget??(identity?.kind==='occupied'&&!owner?.self?target?.id:undefined);
 const mission=ownTarget?'REINFORCE':targetId?'RECON':identity?.canColonize||identity?.kind==='unclaimed'&&planet?.viability==='VIABLE'?'COLONIZE':selected.knowledge_level==='UNKNOWN'?'SURVEY':'MOVE';
 return <div className="travel-planner"><p>Destino {selected.x}:{selected.y}{targetIndex!==undefined?` · planeta ${targetIndex+1}`:" · sistema"}{noColony&&', sem colônia'}.</p><div className="planet-order-buttons">{contextAction}<a className="button" aria-label={`Planejar missão para ${selected.x}:${selected.y}`} href={`#/fleets?plan=1&x=${selected.x}&y=${selected.y}&mission=${mission}${targetId?`&target=${targetId}`:targetIndex!==undefined?`&planet_index=${targetIndex}`:''}`}>Planejar missão</a></div><small>Seleção e rascunho preservados. Custos e tempo de viagem conferidos pelo servidor.</small></div>;
}
