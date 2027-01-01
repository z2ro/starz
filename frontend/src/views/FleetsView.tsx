import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {apiRequest} from '../api/client';
import {useQueries,useQueryClient} from '@tanstack/react-query';
import { Progress } from '../components/ui/Progress';
import { Icon } from '../components/ui/Icon';
import { OperationsView } from '../universe/OperationsView';
import { Link, useSearchParams } from 'react-router-dom';
import { missionNames, serverNow, useServerNow, useSingleOrder } from '../universe/experience';
import { useState, type ReactNode } from 'react';
import { useOutletContext } from 'react-router-dom';
import { duration, fmt, label } from '../app/format';
import { ShipPreview } from '../components/ships/ShipPreview';
import { ShipThumb } from '../components/ships/ShipThumb';
import type { ShellContext } from '../components/shell/AppShell';
import type { Fleet } from '../types/game';
import type { Universe } from '../universe/types';
import { useMedia } from './useMedia';
import { CardPager, cardPages, useCardsPerPage } from './CardPages';
import { berthsToAsk, CORE_HOLDS, freeToGo, LACKS_FUEL, ORDER_FAILED, readyHere, repairRate, stranded, type Stranded } from './serverRules';
import { useHeldFleets } from './useHeldFleets';
import { saveMissionDraft } from '../universe/missionDraft';

export function FleetWorkspace(){
 const {state,activePlanetId}=useOutletContext<ShellContext>();const [params]=useSearchParams();
 const planning=params.get('plan')==='1';const to=(plan:boolean)=>{const next=new URLSearchParams(params);if(plan)next.set('plan','1');else next.delete('plan');return '/fleets?'+next;};
 return <>{!planning&&<nav className="universe-tabs fleet-mode-nav" aria-label="Frotas e missões"><Link to={to(false)} aria-current={!planning?'page':undefined}>Frotas</Link><Link to={to(true)} aria-current={planning?'page':undefined}>Planejar missão</Link></nav>}{planning?<OperationsView key={`${activePlanetId??state.active_planet?.id}:${params.toString()}`}/>:<FleetsView/>}</>;
}

const modeNames: Record<string, string> = { NORMAL: 'Normal', ECONOMY: 'Econômico', FORCED: 'Forçado' };
const missions: Record<string, string> = { ...missionNames, CORE_PICKUP: 'Coleta do núcleo', CORE_TRANSPORT: 'Transporte do núcleo', CORE_RETURN: 'Retorno do núcleo' };
const missionOf = (fleet: Fleet) => missions[fleet.operation ?? fleet.mission] ?? 'Missão';
/** Why the server refuses to call back this fleet in transit; undefined when no reason is known here. */
function recallRefusal(fleet: Fleet): Stranded | undefined {
  const operation = fleet.operation ?? fleet.mission;
  if (operation === 'RETURN' || operation === 'CORE_RETURN') return { refusal: 'Já está voltando.' };
  if (operation === 'COLONIZE') return { refusal: 'Colonizando: não pode voltar.' };
  return fleet.fuel_reserve !== undefined && fleet.fuel_reserve < fleet.fuel_cost ? { refusal: LACKS_FUEL } : undefined;
}
/** Only a fleet that arrived can be held with a core, have an order that was set aside, or lack the fuel from where it stands, so only then the server is asked. */
function ArrivedOrders({ fleet, planetId, children }: { fleet: Fleet; planetId?: string; children: (refusal?: Stranded, held?: boolean) => ReactNode }) {
  const { state, catalog } = useOutletContext<ShellContext>(), berths = berthsToAsk(catalog, state, fleet);
  const { locked, failed } = useHeldFleets(state, planetId);
  // The defenders of each planet say on which one a fleet stands.
  const answers = useQueries({ queries: berths.map(world => ({ queryKey: ['universe', world.id], queryFn: () => apiRequest<Universe>(`/api/universe?planet_id=${world.id}`), refetchInterval: 10000 })) });
  if (locked.includes(fleet.id)) return children({ refusal: CORE_HOLDS }, true);
  if (!failed) return children();
  if (failed.includes(fleet.id)) return children({ help: [ORDER_FAILED] }, true);
  const at = answers.findIndex(answer => answer.data?.defenses?.ships?.some(ship => fleet.ship_ids.includes(ship.id)));
  return children(stranded(catalog, state, fleet, at >= 0 ? berths[at].id : answers.every(answer => answer.data) ? null : undefined, n => fmt(n, 1), [...locked, ...failed]));
}
/** The number that "Planejar missão" says, by the same clock: it counts the ships of the fleets that are parked here too, and none that stands elsewhere. */
function ReadyHere({ now }: { now: number }) {
  const { state, activePlanetId } = useOutletContext<ShellContext>(), { locked, failed = [] } = useHeldFleets(state, activePlanetId);
  const here = readyHere(state, freeToGo(state, [...locked, ...failed], now)), parked = here.filter(ship => state.fleets.some(fleet => fleet.ship_ids.includes(ship.id))).length;
  // Two lines of it still fit in a page of the smallest phone.
  return <p style={{ lineHeight: 1.3 }}>{`Prontas em ${state.system.planet.name}: ${here.length}${parked ? `, com ${parked} de frotas paradas aqui` : ''}.`}</p>;
}
const shipCount = (n: number) => `${n} nave${n === 1 ? '' : 's'}`;
/** Fleet cards that leave room for the panel: fewer on a phone, down to one on a short phone. */
const cardsPerPage = () => window.innerHeight <= 500 ? 3 : window.innerWidth > 700 ? 8 : window.innerHeight > 820 ? 4 : window.innerHeight > 760 ? 2 : 1;

export function FleetsView() {
  const { catalog, state,activePlanetId,setFeedback } = useOutletContext<ShellContext>();
  const client=useQueryClient(),{resting,give}=useSingleOrder(state);
  const recall=(fleet_id:string)=>give(async()=>{
    try{await apiRequest('/api/universe/recall',{method:'POST',body:JSON.stringify({planet_id:activePlanetId,fleet_id})});}catch(e){setFeedback({kind:'error',message:(e as Error).message});throw e;}
    for(const key of ['state','universe'])void client.invalidateQueries({queryKey:[key]});setFeedback({kind:'success',message:'Retorno ordenado. Acompanhe a chegada à origem.'});
  });
  const [selectedId, select] = useState(''),[operation,setOperation]=useState(''),perPage=useCardsPerPage(cardsPerPage);
  // On a phone each step of an advice is a part of its own, so that a low panel turns them in pages.
  const phone = useMedia('(max-width:700px),(max-height:500px)');
  const now = useServerNow(state, state.ships.some(ship => ship.ready_at > serverNow(state)));
  const ships = [...new Map(state.ships.map(ship => [ship.id, ship])).values()];
  const attached = new Set(state.fleets.flatMap(fleet => fleet.ship_ids));
  const free = ships.filter(ship => !attached.has(ship.id)), ready = free.filter(ship => ship.ready_at <= now);
  const fleet=state.fleets.find(f=>f.id===operation)??(operation==='free'&&free.length?undefined:state.fleets[0]);
  const members = fleet ? [...new Set(fleet.ship_ids)] : free.map(ship => ship.id);
  const selected = ships.find(ship => ship.id === selectedId && members.includes(ship.id)) ?? ships.find(ship => members.includes(ship.id));
  const hullOf = (id?: string) => catalog.ships.find(hull => hull.id === ships.find(ship => ship.id === id)?.hull_id);
  const inTransit = fleet?.status === 'TRANSIT';
  const progressOf = (item: Fleet) => 100 * (now - item.departure_at) / Math.max(1, item.arrival_at - item.departure_at);
  const row = (id: string) => {
    const ship = ships.find(item => item.id === id), hull = hullOf(id);
    if (!ship) return <p key={id} title={id} data-open-name={`nave ${id.slice(0, 8)}`}>Nave sem dados neste momento · ID {id.slice(0, 8)}</p>;
    const total = hull?.hull_points ?? 0, health = Math.ceil(state.ship_health?.[id] ?? total);
    return <button type="button" className="ship-card naval-ship-row" title={id} key={id} data-open-name={`${label(catalog, ship.hull_id)} · ${id.slice(0, 8)}`} aria-current={selected?.id === id || undefined} onClick={() => select(id)}><ShipThumb hull={hull}/><strong>{label(catalog, ship.hull_id)}</strong><small data-damaged={health < total || undefined}>{ship.ready_at > now ? `Em montagem · ${duration(ship.ready_at - now)}` : `Casco ${fmt(health)} / ${fmt(total)}`}</small><small>ID {id.slice(0, 8)}{!fleet && ship.system_x != null && ship.system_y != null && ` · em ${ship.system_x}:${ship.system_y}`}</small></button>;
  };
  /** The ships that the advice asks for, when they stand at the selected planet. A ship of no fleet never left the planet where it was built. */
  const rescuers = (second: Stranded['second']) => second && second.from === activePlanetId ? ready.filter(ship => ship.hull_id === second.hull && ship.origin_planet_id === second.from && ship.propulsion_id === fleet?.propulsion).slice(0, second.count).map(ship => ship.id) : [];
  /** The next mission that the advice asks for, with its ships already chosen. The planner reads the choice from its draft. */
  const advised = (fleet: Fleet, refusal?: Stranded) => {
    const ids = refusal?.together ? state.fleets.filter(item => refusal.together!.includes(item.id)).flatMap(item => item.ship_ids) : rescuers(refusal?.second);
    if (ids.length < (refusal?.second?.count ?? 1)) return;
    const mission = refusal?.together ? 'REINFORCE' : 'MOVE', target = refusal?.together ? refusal.target! : '';
    return <Link className="button primary" to="/fleets?plan=1" onClick={() => saveMissionDraft(activePlanetId!, { ids, mission, target, x: fleet.x, y: fleet.y, index: 0, resource: 'raw_ore', amount: 20 })}>{refusal?.together ? `Nova missão com as ${refusal.together.length} frotas` : `Reposicionar ${ids.length} ${hullOf(ids[0])?.name}`}</Link>;
  };
  const orders = (fleet: Fleet, refusal?: Stranded, held?: boolean) => <div className="fleet-actions">{fleet.status==='ARRIVED'&&!held&&(advised(fleet, refusal) ?? <Link className="button primary" to={`/fleets?plan=1&fleet=${encodeURIComponent(fleet.id)}&x=${fleet.x}&y=${fleet.y}${refusal?.target ? `&mission=REINFORCE&target=${encodeURIComponent(refusal.target)}` : ''}`}>Nova missão com esta frota</Link>)}{refusal?.refusal && <p>{refusal.refusal}</p>}<button type="button" disabled={resting || !!refusal?.refusal} onClick={() => void recall(fleet.id)}>{inTransit ? 'Recolher frota' : 'Retornar à origem'}</button></div>;
  const cards = [
    ...state.fleets.map(item => ({ key: item.id, hull: hullOf(item.ship_ids[0]), title: missionOf(item), count: item.ship_ids.length, state: item.status === 'TRANSIT' ? 'transit' : 'arrived', text: item.status === 'TRANSIT' ? `Chega em ${duration(item.eta)}` : `Em ${item.x}:${item.y}`, progress: item.status === 'TRANSIT' ? progressOf(item) : undefined })),
    ...(free.length ? [{ key: 'free', hull: hullOf(free[0].id), title: 'Naves sem frota', count: ready.length, state: ready.length ? 'ready' : 'waiting', text: ready.length < free.length ? `Mais ${free.length - ready.length} em montagem` : 'Prontas para missão', progress: undefined }] : []),
  ];
  const selectedCard = fleet?.id ?? 'free', choose = (key: string) => { setOperation(key); select(''); };
  const { page, pages, visible, firstOf } = cardPages(cards, cards.find(card => card.key === selectedCard), perPage);
  const example = selected ? undefined : catalog.ships.find(item => item.id === 'scout_hull');
  const repair = <p className="fleet-note">{repairRate(state) > 0 ? `O Estaleiro orbital deste planeta (nível ${state.districts.orbital_shipyard}) recupera ${fmt(repairRate(state), 2)} HP/s no total, uma nave depois da outra, só das estacionadas aqui.`
    : state.districts.orbital_shipyard ? 'O Estaleiro orbital deste planeta está parado: sem energia ou trabalhadores, ele não recupera cascos.' : 'Este planeta não tem Estaleiro orbital: cascos danificados não se recuperam aqui.'}</p>;

  const body = (fleet: Fleet, refusal?: Stranded, held?: boolean) => <>
    <ContentPages label="Dados da frota" resetKey={fleet.id}>
      {(phone ? refusal?.help ?? [] : refusal?.help ? [refusal.help.join(' ')] : []).map(step => <p className="ux-warning" role="status" data-page-title="Volta" key={step}>{step}</p>)}
      {refusal?.numbers && <p>{refusal.numbers}</p>}
      <ReadyHere now={now}/>
      <dl className="installation-stats" aria-label="Viagem"><div><dt>Chegada</dt><dd>{inTransit ? duration(fleet.eta) : 'Chegou'}</dd></div>{fleet.fuel_reserve !== undefined && <div><dt>Combustível</dt><dd>{fmt(fleet.fuel_reserve, 1)}</dd></div>}<div><dt>Modo</dt><dd>{modeNames[fleet.mode] ?? label(catalog, fleet.mode)}</dd></div></dl>
      <p>{label(catalog, fleet.propulsion)}</p>
      <div className="fleet-composition" aria-label="Composição da frota">{catalog.ships.map(hull => { const count = members.filter(id => hullOf(id)?.id === hull.id).length; return count ? <span key={hull.id}>{count} × {hull.name}</span> : null; })}</div>
      {members.map(row)}
      {repair}
    </ContentPages>
    <div className="fleet-route" role="group" aria-label="Frota desta ordem"><p><Icon name="fleets"/><b>{missionOf(fleet)}</b><strong>{fleet.x}:{fleet.y}</strong>{inTransit && <><span aria-label="para">→</span><strong>{fleet.destination_x}:{fleet.destination_y}</strong></>}</p>{inTransit && <Progress value={progressOf(fleet)} text="Progresso da viagem"/>}</div>
    {orders(fleet, refusal, held)}
  </>;

  return <div className="command-board naval-board"><header className="board-header"><span className="eyebrow">OPERAÇÕES ESPACIAIS</span><WorkspaceHeader as="div" title="Frotas" icon="ship"/></header>
    <div className="naval-fleets">
      <div className="ship-stage"><ShipPreview hull={hullOf(selected?.id) ?? example} detail={selected ? <span title={selected.id}>ID {selected.id.slice(0, 8)} · {label(catalog, selected.propulsion_id)} · {label(catalog, selected.fuel_id)}</span> : 'Sua primeira exploradora. Ainda não construída.'}/></div>
      <section className="fleet-list" aria-label="Frotas e naves" hidden={!cards.length}>
        <div className="ship-strip" role="group" aria-label="Operações">{visible.map(card => <button type="button" className="ship-card" key={card.key} data-state={card.state} aria-pressed={card.key === selectedCard} aria-label={`${card.title}, ${shipCount(card.count)}, ${card.text}`} onClick={() => choose(card.key)}><ShipThumb hull={card.hull}/><strong>{card.title}</strong><small>{card.text}</small><em data-empty={!card.count || undefined}>{card.count}</em>{card.progress !== undefined && <Progress value={card.progress}/>}</button>)}</div>
        <CardPager label="Frotas" page={page} pages={pages} onPage={next => choose(firstOf(next).key)}/>
      </section>
      <section className="ux-inspector fleet-inspector" aria-label="Detalhe da frota">{fleet ? <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={hullOf(fleet.ship_ids[0])}/></span><div><h2>{missionOf(fleet)}</h2><span className="eyebrow">{inTransit ? 'EM VIAGEM' : 'NO SISTEMA'} · {shipCount(fleet.ship_ids.length)}</span></div></div>
        {inTransit ? body(fleet, recallRefusal(fleet)) : <ArrivedOrders fleet={fleet} planetId={activePlanetId}>{(refusal, held) => body(fleet, refusal, held)}</ArrivedOrders>}
      </> : free.length ? <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={hullOf(selected?.id)}/></span><div><h2>Naves sem frota</h2><span className="eyebrow">{ready.length} {ready.length === 1 ? 'PRONTA' : 'PRONTAS'}{ready.length < free.length && ` · ${free.length - ready.length} EM MONTAGEM`}</span></div></div>
        <ContentPages label="Naves sem frota"><ReadyHere now={now}/>{free.map(ship => row(ship.id))}{repair}</ContentPages>
        <div className="fleet-actions"><Link className="button primary" to="/fleets?plan=1">Planejar missão</Link></div>
      </> : <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={example}/></span><div><h2>Nenhuma frota</h2><span className="eyebrow">SEM NAVES</span></div></div>
        <ReadyHere now={now}/>
        {state.districts.orbital_shipyard ? <><p>Construa uma Horizon no Estaleiro. Quando ela ficar pronta, planeje sua primeira missão de exploração.</p>
        <div className="fleet-actions"><Link className="button primary" to="/shipyard">Construir minha primeira nave</Link></div></>
        : <><p>Construa primeiro o Estaleiro orbital, em Instalações.</p>
        <div className="fleet-actions"><Link className="button primary" to="/development?building=orbital_shipyard">Abrir Instalações</Link></div></>}
      </>}</section>
    </div></div>;
}
