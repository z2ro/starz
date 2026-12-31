import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {apiRequest} from '../api/client';
import {useQueryClient} from '@tanstack/react-query';
import { Progress } from '../components/ui/Progress';
import { Icon } from '../components/ui/Icon';
import { OperationsView } from '../universe/OperationsView';
import { Link, useSearchParams } from 'react-router-dom';
import { missionNames } from '../universe/experience';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { duration, fmt, label } from '../app/format';
import { ShipPreview } from '../components/ships/ShipPreview';
import { ShipThumb } from '../components/ships/ShipThumb';
import type { ShellContext } from '../components/shell/AppShell';
import type { Fleet } from '../types/game';

export function FleetWorkspace(){
 const {state,activePlanetId}=useOutletContext<ShellContext>();const [params]=useSearchParams();
 const planning=params.get('plan')==='1';const to=(plan:boolean)=>{const next=new URLSearchParams(params);if(plan)next.set('plan','1');else next.delete('plan');return '/fleets?'+next;};
 return <>{!planning&&<nav className="universe-tabs fleet-mode-nav" aria-label="Frotas e missões"><Link to={to(false)} aria-current={!planning?'page':undefined}>Frotas</Link><Link to={to(true)} aria-current={planning?'page':undefined}>Planejar missão</Link></nav>}{planning?<OperationsView key={`${activePlanetId??state.active_planet?.id}:${params.toString()}`}/>:<FleetsView/>}</>;
}

const modeNames: Record<string, string> = { NORMAL: 'Normal', ECONOMY: 'Econômico', FORCED: 'Forçado' };
const missionOf = (fleet: Fleet) => missionNames[fleet.operation ?? fleet.mission] ?? 'Missão';
const shipCount = (n: number) => `${n} nave${n === 1 ? '' : 's'}`;
/** Fleet cards that leave room for the panel: the phone shows fewer, a short phone one. */
const cardsPerPage = () => window.innerWidth > 700 ? 8 : window.innerHeight > 760 ? 4 : 1;

export function FleetsView() {
  const { catalog, state,activePlanetId,setFeedback } = useOutletContext<ShellContext>();
  const client=useQueryClient(),[recalling,setRecalling]=useState(false);
  async function recall(fleet_id:string){setRecalling(true);try{await apiRequest('/api/universe/recall',{method:'POST',body:JSON.stringify({planet_id:activePlanetId,fleet_id})});await Promise.all([client.invalidateQueries({queryKey:['state']}),client.invalidateQueries({queryKey:['universe']})]);setFeedback({kind:'success',message:'Retorno ordenado. Acompanhe a chegada à origem.'});}catch(e){setFeedback({kind:'error',message:(e as Error).message});}finally{setRecalling(false);}}
  const [selectedId, select] = useState(''),[operation,setOperation]=useState(''),[page,setPage]=useState(0);
  const [perPage,setPerPage]=useState(cardsPerPage);
  useEffect(()=>{const update=()=>setPerPage(cardsPerPage());window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update);},[]);
  const now = state.observed_at ?? Date.now() / 1000;
  const ships = [...new Map(state.ships.map(ship => [ship.id, ship])).values()];
  const attached = new Set(state.fleets.flatMap(fleet => fleet.ship_ids));
  const free = ships.filter(ship => !attached.has(ship.id)), ready = free.filter(ship => ship.ready_at <= now);
  const fleet=state.fleets.find(f=>f.id===operation)??(operation==='free'&&free.length?undefined:state.fleets[0]);
  const members = fleet ? [...new Set(fleet.ship_ids)] : free.map(ship => ship.id);
  const selected = ships.find(ship => ship.id === selectedId && members.includes(ship.id)) ?? ships.find(ship => members.includes(ship.id));
  const hullOf = (id?: string) => catalog.ships.find(hull => hull.id === ships.find(ship => ship.id === id)?.hull_id);
  const inTransit = fleet?.status === 'TRANSIT';
  const progressOf = (item: Fleet) => 100 * (now - item.departure_at) / Math.max(1, item.arrival_at - item.departure_at);
  const committed = fleet && ['RETURN', 'COLONIZE'].includes(fleet.operation ?? fleet.mission) ? (fleet.operation ?? fleet.mission) === 'RETURN' ? 'Esta frota já está voltando.' : 'Colonização em curso: a frota não pode voltar.' : '';
  const row = (id: string) => {
    const ship = ships.find(item => item.id === id), hull = hullOf(id);
    if (!ship) return <p key={id} title={id}>Nave sem dados neste momento · ID {id.slice(0, 8)}</p>;
    const total = hull?.hull_points ?? 0, health = Math.ceil(state.ship_health?.[id] ?? total);
    return <button type="button" className="ship-card naval-ship-row" title={id} key={id} aria-current={selected?.id === id || undefined} onClick={() => select(id)}><ShipThumb hull={hull}/><strong>{label(catalog, ship.hull_id)}</strong><small data-damaged={health < total || undefined}>{ship.ready_at > now ? `Em montagem · ${duration(ship.ready_at - now)}` : `Casco ${fmt(health)} / ${fmt(total)}`}</small><small>ID {id.slice(0, 8)}{!fleet && ship.system_x != null && ship.system_y != null && ` · em ${ship.system_x}:${ship.system_y}`}</small></button>;
  };
  const cards = [
    ...state.fleets.map(item => ({ key: item.id, hull: hullOf(item.ship_ids[0]), title: missionOf(item), count: item.ship_ids.length, state: item.status === 'TRANSIT' ? 'transit' : 'arrived', text: item.status === 'TRANSIT' ? `Chega em ${duration(item.eta)}` : `Em ${item.x}:${item.y}`, progress: item.status === 'TRANSIT' ? progressOf(item) : undefined })),
    ...(free.length ? [{ key: 'free', hull: hullOf(free[0].id), title: 'Naves disponíveis', count: ready.length, state: ready.length ? 'ready' : 'waiting', text: ready.length < free.length ? `Mais ${free.length - ready.length} em montagem` : 'Prontas para missão', progress: undefined }] : []),
  ];
  const pages = Math.max(1, Math.ceil(cards.length / perPage)), current = Math.min(page, pages - 1), selectedCard = fleet?.id ?? 'free';
  const example = selected ? undefined : catalog.ships.find(item => item.id === 'scout_hull');
  const repair = <p className="fleet-note">Cascos danificados recuperam 2 HP/s por nível do estaleiro local, divididos entre as naves estacionadas e limitados por energia e trabalhadores.</p>;

  return <div className="command-board naval-board"><header className="board-header"><span className="eyebrow">OPERAÇÕES ESPACIAIS</span><WorkspaceHeader as="div" title="Frotas" icon="ship"/></header>
    <div className="naval-fleets">
      <div className="ship-stage"><ShipPreview hull={hullOf(selected?.id) ?? example} detail={selected ? <span title={selected.id}>ID {selected.id.slice(0, 8)} · {label(catalog, selected.propulsion_id)} · {label(catalog, selected.fuel_id)}</span> : 'Sua primeira exploradora. Ainda não construída.'}/></div>
      <section className="fleet-list" aria-label="Frotas e naves" hidden={!cards.length}>
        <div className="ship-strip" role="group" aria-label="Operações">{cards.slice(current * perPage, (current + 1) * perPage).map(card => <button type="button" className="ship-card" key={card.key} data-state={card.state} aria-pressed={card.key === selectedCard} aria-label={`${card.title}, ${shipCount(card.count)}, ${card.text}`} onClick={() => { setOperation(card.key); select(''); }}><ShipThumb hull={card.hull}/><strong>{card.title}</strong><small>{card.text}</small><em data-empty={!card.count || undefined}>{card.count}</em>{card.progress !== undefined && <Progress value={card.progress}/>}</button>)}</div>
        {pages > 1 && <nav className="ship-pagination" aria-label="Paginação · Frotas"><button type="button" aria-label="Página anterior · Frotas" disabled={current === 0} onClick={() => setPage(current - 1)}>←</button><span aria-live="polite">{current + 1} / {pages}</span><button type="button" aria-label="Próxima página · Frotas" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>→</button></nav>}
      </section>
      <section className="ux-inspector fleet-inspector" aria-label="Detalhe da frota">{fleet ? <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={hullOf(fleet.ship_ids[0])}/></span><div><h2>{missionOf(fleet)}</h2><span className="eyebrow">{inTransit ? 'EM VIAGEM' : 'NO SISTEMA'} · {shipCount(fleet.ship_ids.length)}</span></div></div>
        <ContentPages label="Dados da frota" resetKey={fleet.id}>
          <div className="fleet-route"><p><Icon name="fleets"/><strong>{fleet.x}:{fleet.y}</strong>{inTransit && <><span aria-label="para">→</span><strong>{fleet.destination_x}:{fleet.destination_y}</strong></>}</p>{inTransit && <Progress value={progressOf(fleet)} text="Progresso da viagem"/>}</div>
          <dl className="installation-stats" aria-label="Viagem"><div><dt>Chegada</dt><dd>{inTransit ? duration(fleet.eta) : 'Chegou'}</dd></div>{fleet.fuel_reserve !== undefined && <div><dt>Combustível</dt><dd>{fmt(fleet.fuel_reserve, 1)}</dd></div>}<div><dt>Modo</dt><dd>{modeNames[fleet.mode] ?? label(catalog, fleet.mode)}</dd></div></dl>
          <p>{label(catalog, fleet.propulsion)}</p>
          <div className="fleet-composition" aria-label="Composição da frota">{catalog.ships.map(hull => { const count = members.filter(id => hullOf(id)?.id === hull.id).length; return count ? <span key={hull.id}>{count} × {hull.name}</span> : null; })}</div>
          {members.map(row)}
          {repair}
        </ContentPages>
        <div className="fleet-actions">{fleet.status==='ARRIVED'&&<Link className="button primary" to={`/fleets?plan=1&fleet=${encodeURIComponent(fleet.id)}&x=${fleet.x}&y=${fleet.y}`}>Nova missão com esta frota</Link>}{committed && <p>{committed}</p>}<button type="button" disabled={recalling || !!committed} onClick={() => void recall(fleet.id)}>{inTransit ? 'Recolher frota' : 'Retornar à origem'}</button></div>
      </> : free.length ? <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={hullOf(selected?.id)}/></span><div><h2>Naves disponíveis</h2><span className="eyebrow">{ready.length} {ready.length === 1 ? 'PRONTA' : 'PRONTAS'}{ready.length < free.length && ` · ${free.length - ready.length} EM MONTAGEM`}</span></div></div>
        <ContentPages label="Naves disponíveis">{free.map(ship => row(ship.id))}{repair}</ContentPages>
        <div className="fleet-actions"><Link className="button primary" to="/fleets?plan=1">Planejar missão</Link></div>
      </> : <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={example}/></span><div><h2>Nenhuma frota</h2><span className="eyebrow">SEM NAVES</span></div></div>
        <p>Construa uma Horizon no Estaleiro. Quando ela ficar pronta, planeje sua primeira missão de exploração.</p>
        <div className="fleet-actions"><Link className="button primary" to="/shipyard">Construir minha primeira nave</Link></div>
      </>}</section>
    </div></div>;
}
