import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {WorkspaceDialog} from '../pixel-command/WorkspaceDialog';
import { Costs } from '../universe/ExperienceUI';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { duration, fmt, hullRole, isUnlocked, label, meetsRequirements } from '../app/format';
import { ShipPreview } from '../components/ships/ShipPreview';
import { ShipThumb } from '../components/ships/ShipThumb';
import { buildConfiguration } from '../components/ships/buildConfiguration';
import type { ShellContext } from '../components/shell/AppShell';
import type { Hull } from '../types/game';
import { CardPager, cardPages, useCardsPerPage } from './CardPages';
import { useMedia } from './useMedia';

/** What the ship is for, from the mission rules of the server and the numbers of the hull. */
const purpose = (hull: Hull) => hull.role === 'exploration' ? 'Explora sistemas desconhecidos e pode fundar colônias.' : hull.role === 'science' ? 'Explora sistemas desconhecidos e faz expedições científicas.' : hull.role === 'logistics' ? 'Leva recursos entre planetas e pode fundar colônias.' : hull.carrier_capacity ? 'Nave de combate com alas embarcadas.' : 'Nave de combate.';

/** Cards of models that fit over the links: a short phone pages them. */
const cardsPerPage = () => window.innerWidth > 700 || window.innerHeight > 820 ? 100 : window.innerHeight > 720 ? 6 : 4;

export function ShipyardView() {
  const { catalog, state, execute, busy, snapshotReady = true } = useOutletContext<ShellContext>();
  const [hullId, setHull] = useState(''), [propulsionId, setPropulsion] = useState(''), [fuelId, setFuel] = useState(''), [comparing, setComparing] = useState(false), [ordering, setOrdering] = useState(false);
  const client = useQueryClient(), tight = useMedia('(max-width: 700px), (max-height: 760px)'), perPage = useCardsPerPage(cardsPerPage);
  const now = state.observed_at ?? Date.now() / 1000;
  const hulls = [...catalog.ships].sort((a, b) => Number(meetsRequirements(catalog, state, b)) - Number(meetsRequirements(catalog, state, a)) || a.duration - b.duration);
  const hull = hulls.find(item => item.id === hullId) ?? hulls[0];
  const config = buildConfiguration(catalog, state, hull, propulsionId, fuelId);
  const assemblyRate = 1 + catalog.technologies.reduce((n, t) => n + (t.effects?.ship_speed ?? 0) * (state.empire_levels?.[t.id] ?? 0), 0);
  const owned = (id: string) => state.ships.filter(ship => ship.hull_id === id && ship.ready_at <= now).length;
  const assembling = state.ships.filter(ship => ship.ready_at > now && (!ship.origin_planet_id || ship.origin_planet_id === state.active_planet?.id)).sort((a, b) => a.ready_at - b.ready_at);
  const { shipyard_slots: slots, shipyard_slots_available: freeSlots } = state.capacities, noYard = slots < 1;
  const met = (id: string) => state.research.completed.includes(id) || (state.districts[id] ?? 0) > 0;
  const statusOf = (item: Hull) => {
    if (!meetsRequirements(catalog, state, item)) return { state: 'locked', text: 'Bloqueada' };
    const option = buildConfiguration(catalog, state, item, '', '');
    return option.valid ? { state: 'ready', text: 'Disponível' } : { state: 'waiting', text: freeSlots < 1 ? 'Sem vaga livre' : option.missingCost.length ? 'Faltam recursos' : state.population.available < item.crew ? 'Falta tripulação' : 'Falta combustível' };
  };
  const reference = (id: string) => <Link key={id} className="action-link" to={catalog.technologies.some(t => t.id === id) ? `/research?tech=${encodeURIComponent(id)}` : `/development?building=${encodeURIComponent(id)}`}>{label(catalog, id)}</Link>;
  const list = (ids: string[]) => ids.map((id, i) => <span key={id}>{i > 0 && ', '}{reference(id)}</span>);
  const missingRequirements = hull ? [...hull.requires.filter(id => !met(id)), ...(isUnlocked(catalog, state, hull) ? [] : catalog.technologies.filter(t => t.unlocks.includes(hull.id)).map(t => t.id))] : [];
  const reasons = !hull ? [] : noYard ? [<>Este planeta não tem Estaleiro orbital. <Link to="/development?building=orbital_shipyard">Construir em Instalações →</Link></>]
    : missingRequirements.length ? [<>Falta para este modelo: {list([...new Set(missingRequirements)])}.</>]
    : [
      freeSlots < 1 && <>Nenhuma vaga de montagem livre.</>,
      config.missingCost.length > 0 && <>Recursos insuficientes. <Link to="/development">Ampliar produção →</Link></>,
      state.population.available < hull.crew && <>Faltam tripulantes: {fmt(state.population.available)} de {fmt(hull.crew)}. <Link to="/development?section=population">População →</Link></>,
      !config.propulsion && <>Nenhuma propulsão compatível pesquisada.</>,
      config.propulsion && !config.fuel && <>Nenhum combustível compatível pesquisado.</>,
      config.fuel && (state.stocks[config.fuel.id] ?? 0) < 1 && <>Falta 1 de {config.fuel.name} no planeta.</>,
    ].filter(Boolean);
  const choose = (id: string) => { setHull(id); setPropulsion(''); setFuel(''); };
  const { page, pages, visible, firstOf } = cardPages(hulls, hull, perPage);
  // The button stays blocked until the new snapshot shows the slot and the stock that the order took.
  async function build() {
    if (ordering || !hull || !config.valid || !config.propulsion || !config.fuel) return;
    setOrdering(true);
    try { await execute('build-ship', { planet_id: state.active_planet?.id, hull_id: hull.id, propulsion_id: config.propulsion.id, fuel_id: config.fuel.id }); await client.invalidateQueries({ queryKey: ['state'] }, { cancelRefetch: false }); }
    catch { /* AppShell shows the error. */ } finally { setOrdering(false); }
  }
  const stats = (item: Hull) => [['Armas', item.weapon_damage], ['Casco', item.hull_points], ['Escudo', item.shield_points], ['Carga', item.cargo_capacity], ['Bônus científico', item.science_bonus], ['Massa', item.mass]] as const;
  // On a phone or in a low window cost and reasons are pages of the panel; there is no room for them beside the button.
  const costs = hull && <Costs catalog={catalog} state={state} values={hull.cost}/>;
  const blocked = reasons.length > 0 && <ul className="ux-warning" role="status" aria-label="Por que não pode construir">{reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>;

  return <div className="command-board naval-board"><header className="board-header"><span className="eyebrow">ESTALEIRO ORBITAL · {state.system.planet.name}</span><WorkspaceHeader as="div" title="Estaleiro" icon="ship"/></header>
    <div className="naval-command">
      <div className="ship-stage"><ShipPreview hull={hull} detail={hull && hullRole(hull)} action={<button type="button" onClick={() => setComparing(true)}>Comparar classes</button>}/></div>
      <section className="naval-catalog" aria-label="Catálogo naval">
        <div className="naval-queue"><p><b>{fmt(freeSlots)} de {fmt(slots)}</b> vagas de montagem livres</p>{assembling.length ? <ul aria-label="Naves em montagem">{assembling.slice(0, 2).map(ship => <li key={ship.id}><b>{label(catalog, ship.hull_id)}</b> pronta em {duration(ship.ready_at - now)}</li>)}{assembling.length > 2 && <li>e mais {assembling.length - 2}</li>}</ul> : <p>{state.ships.length ? 'Nenhuma nave em montagem.' : 'Comece pela Horizon: ela explora sistemas desconhecidos.'}</p>}</div>
        <div className="ship-strip" role="group" aria-label="Modelos navais">{visible.map(item => { const status = statusOf(item), count = owned(item.id); return <button type="button" key={item.id} className="ship-card naval-ship-row" data-role={item.role} data-state={status.state} aria-pressed={item.id === hull?.id} aria-label={`${item.name}, ${hullRole(item)}, ${status.text}, ${count} no inventário`} title={`${item.name} · ${status.text}`} onClick={() => choose(item.id)}><ShipThumb hull={item}/><strong>{item.name}</strong><small>{status.text}</small><em data-empty={!count || undefined}>{count}</em></button>; })}</div>
        <CardPager label="Modelos navais" page={page} pages={pages} onPage={next => choose(firstOf(next).id)}/>
        <nav className="naval-links" aria-label="Depois da montagem"><Link to="/galaxy">Escolher destino no mapa</Link><Link to="/fleets?plan=1">Planejar missão</Link><Link to="/stellar">Engenharia estelar</Link></nav>
      </section>
      <section className="ux-inspector naval-inspector" aria-label="Montagem da nave">{hull ? <>
        <div className="px-building-heading"><span className="installation-art"><ShipThumb hull={hull}/></span><div><h2>{hull.name}</h2><span className="eyebrow">{hullRole(hull)}</span></div></div>
        <ContentPages label="Dados da nave" resetKey={`${state.active_planet?.id}:${hull.id}`}>
          {tight && blocked}
          {tight && <section className="build-review ship-cost" data-page-title="Custo">{costs}</section>}
          <dl className="installation-stats" aria-label="Montagem"><div><dt>Montagem</dt><dd>{duration(hull.duration / assemblyRate)}</dd></div><div><dt>Tripulação</dt><dd>{fmt(hull.crew)}</dd></div><div><dt>Prontas</dt><dd>{owned(hull.id)}</dd></div></dl>
          <div className="ship-config"><label>Propulsão<select value={config.propulsion?.id ?? ''} disabled={!config.propulsions.length} onChange={e => { setPropulsion(e.target.value); setFuel(''); }}>{!config.propulsions.length && <option value="">Nenhuma pesquisada</option>}{config.propulsions.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <label>Combustível<select value={config.fuel?.id ?? ''} disabled={!config.fuels.length} onChange={e => setFuel(e.target.value)}>{!config.fuels.length && <option value="">Nenhum pesquisado</option>}{config.fuels.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></div>
          <p>{purpose(hull)}</p>
          <dl className="installation-stats" aria-label="Combate e carga">{stats(hull).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{fmt(value)}</dd></div>)}</dl>
          {!!hull.carrier_capacity && <p>{fmt(hull.carrier_capacity)} alas embarcadas: +5 de poder cada.</p>}
          <section data-page-title="Requisitos"><h3>Requisitos</h3><ul className="ship-requirements" aria-label="Requisitos">{hull.requires.map(id => <li key={id} data-met={met(id)}>{reference(id)} <span>{met(id) ? 'Atendido' : 'Pendente'}</span></li>)}</ul></section>
        </ContentPages>
        <div className="build-review">{!tight && <>{costs}{blocked || <p className="installation-ready">Requisitos atendidos.</p>}</>}
          <button className="action primary" disabled={ordering || busy || !snapshotReady || !config.valid} onClick={() => void build()}>Construir nave</button></div>
      </> : <p>Nenhum modelo disponível.</p>}</section>
    </div>
    {comparing && <WorkspaceDialog title="Comparar classes" onClose={() => setComparing(false)}><table className="ship-comparison"><thead><tr><th scope="col">Nave</th><th scope="col"><abbr title="Tripulação">Trip.</abbr></th><th scope="col">Carga</th><th scope="col">Armas</th><th scope="col">Casco</th><th scope="col"><abbr title="Escudo">Esc.</abbr></th><th scope="col">Tempo</th></tr></thead><tbody>{hulls.map(item => <tr key={item.id} aria-current={item.id === hull?.id || undefined}><th scope="row">{item.name}</th><td>{fmt(item.crew)}</td><td>{fmt(item.cargo_capacity)}</td><td>{fmt(item.weapon_damage)}</td><td>{fmt(item.hull_points)}</td><td>{fmt(item.shield_points)}</td><td>{duration(item.duration / assemblyRate)}</td></tr>)}</tbody></table></WorkspaceDialog>}
  </div>;
}
