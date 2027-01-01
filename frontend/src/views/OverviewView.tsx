import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {Tabs} from '../components/ui/Tabs';
import {useMemo,useState} from 'react';
import {surfaceGeneration} from '../universe/PlanetDiorama';
import {PlanetThumb} from '../galaxy/PlanetThumb';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { fmt, formatTemperatureKelvin, label } from '../app/format';
import { HomeworldBadge } from '../components/planet/HomeworldBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { Metric } from '../components/ui/Metric';
import { SectionHeader } from '../components/ui/SectionHeader';
import type { ShellContext } from '../components/shell/AppShell';
import type { IconName } from '../visual/IconRegistry';
import { useMedia } from './useMedia';
import { advisor } from '../universe/experience';

type StrategicAction = { title: string; detail: string; to: string; icon: IconName; tone?: 'warning' | 'research' | 'active' };

export function OverviewView() {
  const { catalog, state, activePlanetId, setActivePlanetId } = useOutletContext<ShellContext>();
  const navigate = useNavigate();
  // Under 1181 px the panel of the current planet has no room beside the list and takes a tab.
  const narrow = useMedia('(max-width: 1180px)');
  const [chosen,setArea]=useState('worlds'), area = !narrow && chosen === 'planet' ? 'worlds' : chosen;
  const worlds = state.planets ?? [];
  const imperialPopulation = worlds.reduce((total, world) => total + world.population_total, 0);
  const arrived = state.fleets.filter(fleet => fleet.status === 'ARRIVED').length;
  const transit = state.fleets.filter(fleet => fleet.status === 'TRANSIT').length;
  const assembling = state.ships.filter(ship => ship.ready_at > (state.observed_at ?? Date.now() / 1000)).length;
  const selectedWorldId = activePlanetId ?? state.active_planet?.id;
  const actions: StrategicAction[] = [], empty = !Object.values(state.districts).some(level => level > 0);
  if (empty && state.capacities.construction_slots_available > 0) actions.push({ title: 'Construa o Campo solar', detail: 'O planeta ainda não tem nada. A energia vem primeiro.', to: '/development?building=solar_field', icon: 'energy', tone: 'active' });
  else if (!state.districts.research_lab && worlds.length < 2) {
    const { text, path } = advisor(catalog, state, state.observed_at ?? Date.now() / 1000).build('research_lab');
    actions.push({ title: 'Sem Centro de Pesquisa', detail: text, to: path, icon: 'research', tone: 'research' });
  }
  else if (!state.research.active) actions.push({ title: 'Pesquisa inativa', detail: 'Nenhum programa científico está em andamento.', to: '/research', icon: 'research', tone: 'research' });
  if (!empty && state.capacities.construction_slots_available > 0) actions.push({ title: 'Capacidade de construção disponível', detail: `${fmt(state.capacities.construction_slots_available)} equipe(s) de construção livre(s) no planeta atual.`, to: '/development', icon: 'operations', tone: 'active' });
  if (state.capacities.shipyard_slots_available > 0) actions.push({ title: 'Estaleiro disponível', detail: `${fmt(state.capacities.shipyard_slots_available)} vaga(s) de montagem livre(s).`, to: '/shipyard', icon: 'shipyard', tone: 'active' });
  if (transit > 0) actions.push({ title: 'Movimento em andamento', detail: `${fmt(transit)} frota(s) em trânsito.`, to: '/fleets', icon: 'fleets', tone: 'warning' });
  else if (arrived > 0) actions.push({ title: 'Frota disponível para ordens', detail: `${fmt(arrived)} frota(s) estacionada(s).`, to: '/fleets', icon: 'fleets', tone: 'active' });
  if (actions.length < 4 && worlds.length > 1) actions.push({ title: 'Gerenciar mundos', detail: `${fmt(worlds.length)} mundos sob controle imperial.`, to: '/universe', icon: 'planetActive', tone: 'active' });
  const visibleActions = actions.slice(0, 4);

  // The server sends the climate of the current planet only, so only this one has its true picture here.
  const generation = useMemo(() => surfaceGeneration(state, catalog), [state, catalog]);
  const current = worlds.find(world => world.id === selectedWorldId);
  const picture = (size: number) => generation ? <PlanetThumb settings={generation} size={size} /> : <Icon name="planetActive" className="ui-icon" />;
  const { planet } = state.system, { total, available, capacity } = state.population;
  const facts = [['População', `${fmt(total)} / ${fmt(capacity)}`], ['Mão de obra livre', fmt(available)], ['Energia livre', fmt(state.capacities.energy_generation - state.capacities.energy_consumption)], ['Temperatura', formatTemperatureKelvin(planet.temperature)], ['Água', `${fmt(planet.water)} %`], ['Obras', fmt(state.construction.length)]];

  const worldRoster = (<section className="overview-worlds" data-count={worlds.length} aria-label="Mundos imperiais">
        <SectionHeader title="Mundos imperiais" eyebrow="COLÔNIAS E PLANETA NATAL" count={worlds.length} />
        {worlds.length ? <ContentPages label="Colônias" className="world-roster">{worlds.map(world => {
          const selected = world.id === selectedWorldId;
          return <button className={`world-row ${selected ? 'selected' : ''}`} type="button" key={world.id} onClick={() => setActivePlanetId(world.id)} aria-pressed={selected} aria-label={`Selecionar planeta ${world.name}`}><span className="world-row-icon">{selected ? picture(48) : <Icon name="planet" className="ui-icon" />}</span><span className="world-row-name"><strong>{world.name}</strong><small>{world.x}:{world.y} · planeta {world.planet_index + 1}</small></span>{world.home && <HomeworldBadge/>}<span className="world-row-population"><strong>{fmt(world.population_total)}</strong><span>habitantes</span></span><span className="world-row-state">{selected ? 'Atual' : 'Abrir →'}</span></button>;
        })}</ContentPages> : <EmptyState title="Nenhum mundo" icon="planet">Os mundos do império aparecem aqui.</EmptyState>}
        {worlds.length === 1 && <p className="world-hint">Para fundar uma colônia, escolha um planeta viável na <Link to="/galaxy">Galáxia</Link>.</p>}
      </section>);

  return <div className="command-board overview-command strategy-colonies">
    <header className="overview-command-header">
      <div><span className="eyebrow">COMANDO IMPERIAL</span><WorkspaceHeader as="div" title="Colônias" icon="empire"/></div>
    </header>

    <Tabs label="Administração imperial" value={area} onChange={setArea} items={[{id:"worlds",label:"Colônias"},...(narrow?[{id:"planet",label:"Planeta"}]:[]),{id:"summary",label:"Resumo"},{id:"actions",label:"Ordens"}]}/><div className="colony-area" data-area={area} hidden={area!=="worlds"&&area!=="planet"}>{worldRoster}
      <section className="ux-inspector colony-inspector" aria-label="Planeta atual"><div className="px-building-heading"><span className="installation-art">{picture(60)}</span><div><h2>{planet.name}</h2><span className="eyebrow">PLANETA ATUAL{current?.home && ' · PLANETA NATAL'}</span></div></div>
        <p>{state.system.name} · {state.system.x}:{state.system.y}</p>
        <dl className="installation-stats" aria-label="Situação do planeta">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        <div className="fleet-actions">{selectedWorldId && <button type="button" className="primary" onClick={() => setActivePlanetId(selectedWorldId)}>Abrir planeta</button>}<Link className="button" to="/development">Instalações</Link><Link className="button" to="/economy">Produção</Link></div></section>
    </div>
    <div className="overview-command-main" hidden={area!=="summary"}>
      <section className="empire-summary" aria-label="Resumo imperial">
        <SectionHeader title="Resumo imperial" eyebrow="ESTADO ATUAL" />
        <div className="empire-summary-metrics"><Metric label="Mundos controlados" value={fmt(worlds.length)} detail={worlds.length === 1 ? 'mundo imperial' : 'mundos imperiais'} tone="active" /><Metric label="População imperial" value={worlds.length ? fmt(imperialPopulation) : '—'} detail="soma dos mundos" tone="positive" /><Metric label="Frotas" value={fmt(state.fleets.length)} detail={`${fmt(arrived)} estacionada(s) · ${fmt(transit)} em trânsito`} tone={transit ? 'warning' : 'default'} /><Metric label="Naves" value={fmt(state.ships.length)} detail={assembling ? `${fmt(assembling)} em montagem` : 'sem montagem ativa'} /></div>
        <div className="empire-research-status"><Icon name="research" className="ui-icon" /><div><span>Pesquisa</span><strong>{state.research.active ? label(catalog, state.research.active) : 'Pesquisa inativa'}</strong></div></div>
      </section>
    </div>

    <div className="overview-command-secondary" hidden={area!=="actions"}>

      <div className="overview-side-stack">
        <section className="overview-actions" aria-label="Ações estratégicas">
          <SectionHeader title="Ações estratégicas" eyebrow="PRÓXIMOS FLUXOS" count={visibleActions.length} />
          {visibleActions.length ? <ContentPages label="Ordens do império">{visibleActions.map(action => <button type="button" className={`strategic-action tone-${action.tone ?? 'default'}`} key={action.title} onClick={() => navigate(action.to)}><Icon name={action.icon} className="ui-icon" /><span><strong>{action.title}</strong><small>{action.detail}</small></span><i aria-hidden="true">→</i></button>)}</ContentPages> : <EmptyState title="Sem ação pendente" icon="operations">Não há fluxo operacional disponível neste contexto.</EmptyState>}
        </section>
      </div>
    </div>
  </div>;
}
