import {decorativeStars,nebulaImage} from './galaxyVisuals';
import {PlanetMark} from './PlanetStatus';
import {systemPlanetSummary} from './planetIdentity';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Fleet, GalaxySystem, Stargrave, State } from '../types/game';
import { PixelIcon } from '../pixel-command/PixelIcon';
import { PixelButton } from '../pixel-command/master/MasterUI';
import { fleetMapMarkers, stargraveMover, systemKey, systemStars, visualPosition, visibleGalaxyLabels } from './galaxyPresentation';

const starClass = (stellarClass?: string) => `stellar-${stellarClass?.toLowerCase() ?? 'g'}`;
const ABSENT = <path className='absent-stellar-symbol' fill='none' stroke='currentColor' strokeWidth='2' d='M-8 -8H8V8H-8ZM-4 0H4'/>;
/** One large star, or as many smaller ones as the system has, brightest first. */
function StarSymbol({ system }: { system: GalaxySystem }) {
  const absent = system.star?.present === false, companions = system.companions ?? [], main = starClass(system.star?.stellar_class);
  if (!companions.length) return absent ? ABSENT : <g className={main}><circle className="stellar-glow" r="19"/><circle className="stellar-glow" r="13"/><path className={`stellar-symbol ${main}`} d="M-2 -14H2V-6H6V-2H14V2H6V6H2V14H-2V6H-6V2H-14V-2H-6V-6H-2Z"/><path className="stellar-sparks" d="M-9 -9H-7V-7H-9ZM7 -9H9V-7H7ZM-9 7H-7V9H-9ZM7 7H9V9H7Z"/><rect className="stellar-core" x="-3" y="-3" width="6" height="6"/></g>;
  return <g data-star-count={companions.length + 1}>
    <g transform="translate(-8 -6)">{absent ? ABSENT : <g className={main}><circle className="stellar-glow" r="14"/><path className={`stellar-symbol ${main}`} d="M-2 -11H2V-5H5V-2H11V2H5V5H2V11H-2V5H-5V2H-11V-2H-5V-5H-2Z"/><rect className="stellar-core" x="-2" y="-2" width="4" height="4"/></g>}</g>
    {companions.map((star, i) => <g key={i} transform={i ? 'translate(-9 14)' : 'translate(11 7)'} className={starClass(star.stellar_class)}><circle className="stellar-glow" r="10"/><path className={`stellar-symbol ${starClass(star.stellar_class)}`} d="M-1 -8H1V-3H3V-1H8V1H3V3H1V8H-1V3H-3V1H-8V-1H-3V-3H-1Z"/><rect className="stellar-core" x="-1" y="-1" width="2" height="2"/></g>)}
  </g>;
}

/** A system that nobody of the empire has visited, on the map and in its legend. */
const UnidentifiedSignal = () => <g className="unidentified-signal"><circle className="unidentified-scan" r="13"/><path className="unidentified-symbol" d="M-1 -7H1V-3H3V-1H7V1H3V3H1V7H-1V3H-3V1H-7V-1H-3V-3H-1Z"/></g>;
/** A Stargrave of the player, on the map and in its legend. */
const StargraveSign = () => <path className="stargrave-symbol" fillRule="evenodd" d="M-3 -11H3V-9H7V-7H9V-3H11V3H9V7H7V9H3V11H-3V9H-7V7H-9V3H-11V-3H-9V-7H-7V-9H-3ZM-3 -7V-5H-5V-3H-7V3H-5V5H-3V7H3V5H5V3H7V-3H5V-5H3V-7ZM-3 -3H3V3H-3Z"/>;
/** Under the map: how each sign on it looks. A rare sign has its place only when one is on the map. */
const Sign = ({ children }: { children: ReactNode }) => <svg viewBox="-14 -14 28 28" width="18" height="18" aria-hidden="true">{children}</svg>;
export function SpatialGalaxyMap({ systems, center, roster, fleets, stargraves = [], observedAt, selected, onSelect, onOpen }: {
  systems: GalaxySystem[]; center: number[]; roster: State['planets']; fleets: Fleet[]; stargraves?: Stargrave[]; observedAt?: number; selected: GalaxySystem; onSelect: (system: GalaxySystem) => void; onOpen: () => void;
}) {
  const units = stargraves.map(stargraveMover);
  const host = useRef<SVGSVGElement>(null), layer = useRef<SVGGElement>(null);
  const camera = useRef({ x: 0, y: 0, zoom: 1, width: 1, height: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>()), moved = useRef(false), initial = useRef(true);
  const nodes = useMemo(() => systems.map(system => ({ system, ...visualPosition(system) })), [systems]);
  const dust=useMemo(()=>decorativeStars('starz:galaxy-dust:v2',520),[]);
  const nebula=useMemo(()=>nebulaImage('starz:galaxy-nebula:v1'),[]);
  const backgroundCenter = visualPosition({x:center[0],y:center[1]});
  const nodesRef = useRef(nodes); nodesRef.current = nodes;
  const selectedRef = useRef(systemKey(selected)); selectedRef.current = systemKey(selected);
  const apply = () => {
    const c = camera.current;
    layer.current?.setAttribute('transform', `translate(${c.x} ${c.y}) scale(${c.zoom})`);
    host.current?.style.setProperty('--node-scale', String(1 / c.zoom));
    host.current?.setAttribute('data-labels', c.zoom >= .65 ? 'all' : 'selected');
    const labels = visibleGalaxyLabels(nodesRef.current, c, selectedRef.current);
    host.current?.querySelectorAll<SVGGElement>('[data-system-key]').forEach(node => node.dataset.labelVisible = String(labels.has(node.dataset.systemKey!)));
    host.current?.setAttribute('data-camera', `${c.x},${c.y},${c.zoom}`);
  };
  const fit = () => {
    const points = nodesRef.current; if (!points.length) return;
    const c = camera.current;
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
    c.zoom = Math.max(.45, Math.min(1, (c.width - 100) / Math.max(1, maxX - minX), (c.height - 100) / Math.max(1, maxY - minY)));
    c.x = c.width / 2 - (minX + maxX) / 2 * c.zoom; c.y = c.height / 2 - (minY + maxY) / 2 * c.zoom;
    const selectedPoint=points.find(p=>systemKey(p.system)===selectedRef.current);
    if(selectedPoint&&(selectedPoint.x*c.zoom+c.x<50||selectedPoint.x*c.zoom+c.x>c.width-50||selectedPoint.y*c.zoom+c.y<50||selectedPoint.y*c.zoom+c.y>c.height-90)){
      c.x=c.width/2-selectedPoint.x*c.zoom;c.y=c.height/2-selectedPoint.y*c.zoom;
    }
    apply();
  };
  const zoom = (factor: number, x = camera.current.width / 2, y = camera.current.height / 2) => {
    const c = camera.current, next = Math.max(.45, Math.min(2.5, c.zoom * factor)), ratio = next / c.zoom;
    c.x = x - (x - c.x) * ratio; c.y = y - (y - c.y) * ratio; c.zoom = next; apply();
  };
  const centerSelection = () => { const point = visualPosition(selected), c = camera.current; c.x = c.width / 2 - point.x * c.zoom; c.y = c.height / 2 - point.y * c.zoom; apply(); };
  useEffect(() => {
    const svg = host.current!;
    const measure = () => { const box = svg.getBoundingClientRect(), c = camera.current; c.x += (box.width - c.width) / 2; c.y += (box.height - c.height) / 2; c.width = box.width; c.height = box.height; svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`); if (initial.current) { fit(); initial.current = false; } else apply(); };
    const observer = new ResizeObserver(measure); observer.observe(svg); measure();
    const wheel = (e: WheelEvent) => { e.preventDefault(); const box = svg.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0015), e.clientX - box.left, e.clientY - box.top); };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); svg.removeEventListener('wheel', wheel); };
  }, []);
  const region = systems.map(systemKey).sort().join('|');
  useEffect(() => { fit(); }, [region]);
  useEffect(() => { apply(); }, [nodes, selected]);
  const select = (system: GalaxySystem) => { if (!moved.current) onSelect(system); };
  return <section className="spatial-galaxy galaxy-map-scroll" aria-label="Mapa espacial da galáxia">
    <nav className="spatial-toolbar" aria-label="Câmera da galáxia"><PixelButton aria-label="Reduzir mapa espacial" onClick={() => zoom(1 / 1.25)}>−</PixelButton><PixelButton aria-label="Ampliar mapa espacial" onClick={() => zoom(1.25)}>+</PixelButton><PixelButton onClick={fit}>Enquadrar</PixelButton><PixelButton onClick={centerSelection}>Seleção</PixelButton><small>Arraste · roda/pinça · setas</small></nav>
    <svg ref={host} className="galaxy-space" role="group" aria-label="Sistemas próximos" tabIndex={0}
      onKeyDown={e => { if (e.target !== e.currentTarget) return; const c = camera.current; if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) { e.preventDefault(); c.x += e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0; c.y += e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0; apply(); } else if (e.key === '+') zoom(1.25); else if (e.key === '-') zoom(1 / 1.25); else if (e.key === 'Home') fit(); }}
      onPointerDown={e => { moved.current = false; pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); (e.target as Element).setPointerCapture(e.pointerId); }}
      onPointerMove={e => {
        const previous = pointers.current.get(e.pointerId); if (!previous) return;
        const dx = e.clientX - previous.x, dy = e.clientY - previous.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved.current = true;
        const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (other) { const before = Math.hypot(previous.x - other.x, previous.y - other.y), after = Math.hypot(e.clientX - other.x, e.clientY - other.y); const rect = e.currentTarget.getBoundingClientRect(); if (before > 0) zoom(after / before, (e.clientX + other.x) / 2 - rect.left, (e.clientY + other.y) / 2 - rect.top); }
        else { camera.current.x += dx; camera.current.y += dy; apply(); }
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }} onPointerUp={e => { pointers.current.delete(e.pointerId); }} onPointerCancel={e => { pointers.current.delete(e.pointerId); moved.current = true; }}>
      <g ref={layer}>
        <g className="galaxy-dust" transform={`translate(${backgroundCenter.x} ${backgroundCenter.y})`} aria-hidden="true">{nebula&&<image className="galaxy-nebula" href={nebula} x={-1800} y={-1500} width={3600} height={3000} preserveAspectRatio="none"/>}{dust.map((p,i)=><rect key={i} x={(p.x-.5)*3600} y={(p.y-.5)*3000} width={p.size*2} height={p.size*2} opacity={p.brightness}/>)}</g>
        {nodes.map(({ system, x, y }) => <g key={systemKey(system)} transform={`translate(${x} ${y})`}>
          <g className={`spatial-system ${system.knowledge_level === 'SURVEYED' ? 'charted' : 'unknown'} ${systemKey(selected) === systemKey(system) ? 'selected' : ''} ${system.home ? 'home' : ''}`} data-system-key={systemKey(system)} role="button" tabIndex={0} onFocus={e => {/* A pointer also gives the focus, before its click: a map that moves then takes the star away from under it. */if(!e.currentTarget.matches(':focus-visible'))return;const point=visualPosition(system),c=camera.current;if(point.x*c.zoom+c.x<40||point.x*c.zoom+c.x>c.width-40||point.y*c.zoom+c.y<40||point.y*c.zoom+c.y>c.height-70){c.x=c.width/2-point.x*c.zoom;c.y=c.height/2-point.y*c.zoom;apply();}}} aria-pressed={systemKey(selected) === systemKey(system)} aria-label={`${system.name ?? 'Localização não identificada'}, coordenadas ${system.x}:${system.y}, ${system.knowledge_level==='SURVEYED'?'mapeado':'não identificado'}${system.knowledge_level==='SURVEYED'&&system.star?.present===false?', astro confinado/ausente':''}${systemStars(system).length>1?`, ${systemStars(system).length} estrelas`:''}`} onClick={e => { if(moved.current)e.stopPropagation(); select(system); }} onDoubleClick={() => { if (system.knowledge_level === 'SURVEYED') { onSelect(system); onOpen(); } }} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(system); } }}>
            <rect className="system-hit" x="-23" y="-23" width="46" height="46"/>
            {system.home&&<circle className="system-home-ring" r="27"/>}
            <path className="system-selection" d="M-24 -15V-24H-15M15 -24H24V-15M24 15V24H15M-15 24H-24V15"/>
            {system.knowledge_level === 'SURVEYED' ? <StarSymbol system={system}/> : <UnidentifiedSignal/>}
            <text className="system-label" y="39" textAnchor="middle">{(system.name ?? 'Não identificado').slice(0, 22)}</text><text className="system-label system-coordinate" y="55" textAnchor="middle">Sistema {system.x}:{system.y}</text>
            {system.knowledge_level==='SURVEYED'&&<><text className="system-label system-coordinate" y="71" textAnchor="middle">{system.star?.present===false?'Astro ausente · ':''}{systemPlanetSummary(system,roster).known??'?'} planetas{system.star?.present===false?'':` · ${systemPlanetSummary(system,roster).owned??'?'} próprios`}</text>{(systemPlanetSummary(system,roster).confirmedOwned??0)>0&&<svg x="13" y="-18" width="14" height="14"><PlanetMark kind="owned"/></svg>}</>}
          </g>
        </g>)}
        {[...fleets,...units].filter(fleet=>fleet.status==='TRANSIT').map(fleet=>{const from=visualPosition({x:fleet.x,y:fleet.y}),to=visualPosition({x:fleet.destination_x,y:fleet.destination_y});return <line key={`route-${fleet.id}`} className="galaxy-route" x1={from.x} y1={from.y} x2={to.x} y2={to.y} aria-hidden="true"/>;})}
        {fleetMapMarkers(fleets, observedAt).map(marker => <g key={marker.key} transform={`translate(${marker.x} ${marker.y})`}><a className="galaxy-fleet-marker" href={marker.fleets.length === 1 ? `#/fleets?fleet=${encodeURIComponent(marker.fleets[0].id)}` : '#/fleets'} aria-label={marker.fleets.length === 1 ? `Inspecionar ${marker.fleets[0].name}` : `Inspecionar ${marker.fleets.length} frotas`}><g transform="translate(0 -52)"><title>{marker.fleets.map(f => `${f.name} · ${f.status === 'TRANSIT' ? `Em viagem para ${f.destination_x}:${f.destination_y}` : `Em ${f.x}:${f.y}`}`).join(' · ')}</title><rect x="-22" y="-22" width="44" height="44" fill="transparent"/><svg x="-9" y="-9" width="18" height="18"><PixelIcon name="ship"/></svg>{marker.fleets.length > 1 && <text x="10" y="0">{marker.fleets.length}</text>}</g></a></g>)}
        {fleetMapMarkers(units, observedAt).map(({ key, x, y, fleets: here }) => { const words = here.map(unit => unit.status === 'TRANSIT' ? `Sua Stargrave, em viagem para ${unit.destination_x}:${unit.destination_y}` : `Sua Stargrave, em ${unit.x}:${unit.y}`).join(' · '); return <g key={key} transform={`translate(${x} ${y})`}><a className="galaxy-stargrave-marker" href="#/stellar" aria-label={words}><g transform={`translate(${here[0].status === 'TRANSIT' ? 0 : -76} 0) scale(1.3)`}><title>{words}</title><rect x="-20" y="-22" width="40" height="44" fill="transparent"/><StargraveSign/>{here.length > 1 && <text x="12" y="-6">{here.length}</text>}</g></a></g>; })}
      </g>
    </svg>
    <footer className="spatial-legend"><span>✦ Mapeado</span><span>✦✦ Múltiplo</span><span><Sign><UnidentifiedSignal/></Sign> Não identificado</span>{systems.some(system => system.star?.present === false) && <span><Sign>{ABSENT}</Sign> Estrela removida</span>}<span>▴ Suas frotas</span>{units.length > 0 && <span><Sign><StargraveSign/></Sign> Sua Stargrave</span>}</footer>
  </section>;
}
