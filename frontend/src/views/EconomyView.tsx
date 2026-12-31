import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import { useRef, useState } from 'react';
import { Tabs } from '../components/ui/Tabs';
import { Costs } from '../universe/ExperienceUI';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { duration, fmt, label, nominalRate } from '../app/format';
import { DataRow } from '../components/ui/DataRow';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/ui/Icon';
import { Inspector, InspectorSection } from '../components/ui/Inspector';
import { Progress } from '../components/ui/Progress';
import type { ShellContext } from '../components/shell/AppShell';
import type { Content, District } from '../types/game';
import { resourceIcon } from '../visual/IconRegistry';
import { ResearchConnections } from '../universe/ResearchConnections';
import { buildingArt } from '../universe/buildingArt';

type Selection = { kind: 'resource'; item: Content } | { kind: 'district'; item: District };
const rate = (value: number) => value > 0 ? `+${fmt(value, 2)}/min nom.` : '—';
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${fmt(Math.abs(value), 2)}/min`;
const flowEntries = (catalog: ShellContext['catalog'], values: Record<string, number>, level: number) => Object.entries(values).map(([id, amount]) => ({ id, name: label(catalog, id), value: amount * level }));
/** Nominal consumption of a resource by every active processor on the planet. */
const consumptionRate = (catalog: ShellContext['catalog'], state: ShellContext['state'], id: string) => catalog.districts.reduce((total, district) => total + (state.districts[district.id] ?? 0) * (district.processing[id] ?? 0), 0);
const layerTitles = ['Extração', 'Recursos', 'Processamento', 'Produtos'];

/** Longest-path layers of the local chain: extractors, what they yield, processors, then their products. */
export function economyLayers(districts: District[], resources: Content[]) {
  const depth = new Map<string, number>(), known = new Set(resources.map(item => item.id));
  const visit = (key: string, path: string[]): number => {
    if (depth.has(key)) return depth.get(key)!;
    if (path.includes(key)) return 0; // A recipe loop stops here instead of recursing forever.
    const id = key.slice(key.indexOf(':') + 1), next = [...path, key];
    const value = key.startsWith('district:')
      ? Math.max(-1, ...Object.keys(districts.find(item => item.id === id)!.processing).filter(input => known.has(input)).map(input => visit(`resource:${input}`, next))) + 1
      : Math.max(0, ...districts.filter(item => id in item.production).map(item => visit(`district:${item.id}`, next))) + 1;
    depth.set(key, value);
    return value;
  };
  const nodes: Selection[] = [...districts.map(item => ({ kind: 'district' as const, item })), ...resources.map(item => ({ kind: 'resource' as const, item }))];
  const layers: Selection[][] = [];
  for (const node of nodes) (layers[visit(`${node.kind}:${node.item.id}`, [])] ??= []).push(node);
  return Array.from(layers, layer => layer ?? []);
}

/** What the snapshot proves about an installation, by the rules of `starz.economy.produce`. */
export function productionStatus(catalog: ShellContext['catalog'], state: ShellContext['state'], district: District): { stopped: boolean; short: string; text?: string } {
  const active = catalog.districts.filter(item => (state.districts[item.id] ?? 0) > 0), inputs = Object.keys(district.processing), outputs = Object.keys(district.production);
  const { energy_coverage, workforce_coverage } = state.capacities;
  if (Math.min(energy_coverage, workforce_coverage) <= 0) { const lack = energy_coverage <= 0 ? 'energia' : 'trabalhadores'; return { stopped: true, short: `Sem ${lack}`, text: `Parado: sem ${lack} neste planeta.` }; }
  const full = (id: string) => state.storage?.[id] !== undefined && (state.stocks[id] ?? 0) >= state.storage[id];
  if (inputs.length && outputs.length && outputs.every(id => full(id) && !active.some(item => id in item.processing))) return { stopped: true, short: 'Armazém cheio', text: 'Parado: o armazém do que ele produz está cheio.' };
  // An empty stock stops a processor only when nothing here yields the input: else it runs on that yield.
  const empty = inputs.filter(id => (state.stocks[id] ?? 0) <= 0), lost = empty.filter(id => !active.some(item => id in item.production));
  const names = (ids: string[]) => ids.map(id => label(catalog, id)).join(', ');
  if (lost.length) return { stopped: true, short: `Sem ${names(lost)}`, text: `Parado: falta ${names(lost)} no estoque, sem produção neste planeta.` };
  if (empty.length) return { stopped: false, short: `Estoque zerado: ${names(empty)}`, text: `Estoque zerado: ${names(empty)}. Trabalha no máximo no ritmo em que o planeta produz.` };
  return { stopped: false, short: inputs.length ? 'Processando' : 'Extraindo' };
}

export function EconomyView() {
  const { catalog: sourceCatalog, state } = useOutletContext<ShellContext>();
  const catalog = { ...sourceCatalog, districts: state.economic_districts };
  const navigate = useNavigate(), map = useRef<HTMLDivElement>(null);
  const localResources = [...catalog.resources, ...catalog.fuels].filter(item => item.id in state.stocks);
  const economicDistricts = catalog.districts.filter(district => (state.districts[district.id] ?? 0) > 0 && (Object.keys(district.processing).length > 0 || Object.keys(district.production).length > 0));
  const selectionCandidates: Selection[] = [...localResources.map(item => ({ kind: 'resource' as const, item })), ...economicDistricts.map(item => ({ kind: 'district' as const, item }))];
  const [selectionId, setSelectionId] = useState(selectionCandidates[0] ? `${selectionCandidates[0].kind}:${selectionCandidates[0].item.id}` : '');
  const [area, setArea] = useState('flow');
  const choose = (key: string) => { setSelectionId(key); setArea('detail'); };
  const selected = selectionCandidates.find(item => `${item.kind}:${item.item.id}` === selectionId) ?? selectionCandidates[0];
  const selectedKey = selected ? `${selected.kind}:${selected.item.id}` : '';
  const energyMargin = state.capacities.energy_generation - state.capacities.energy_consumption;
  const energyTone = state.capacities.energy_coverage >= 1 ? 'positive' : 'warning';
  const workforceTone = state.capacities.workforce_coverage >= 1 ? 'positive' : 'warning';
  const layers = economyLayers(economicDistricts, localResources);
  const local = new Set(localResources.map(item => item.id));
  const edges = economicDistricts.flatMap(district => {
    const key = `district:${district.id}`, tone = productionStatus(catalog, state, district).stopped ? 'locked' : 'met';
    return [...Object.keys(district.processing).filter(id => local.has(id)).map(id => ({ from: `resource:${id}`, to: key })), ...Object.keys(district.production).filter(id => local.has(id)).map(id => ({ from: key, to: `resource:${id}` }))]
      .map(edge => ({ ...edge, className: `${tone} ${edge.from === selectedKey || edge.to === selectedKey ? 'chain' : ''}` }));
  });

  return <div className="command-board economy-command economy-board" data-area={area}>
    <header className="economy-command-header"><div><span className="eyebrow">REDE INDUSTRIAL LOCAL</span><WorkspaceHeader as="div" title="Produção" icon="ore"/><p>{state.system.planet.name} · {state.system.name} · {state.system.x}:{state.system.y}. Recursos existem fisicamente neste planeta.</p></div><button className="button button-ghost" onClick={() => navigate('/development?section=population')}>Gerenciar planeta →</button></header>

    <Tabs label="Áreas da produção" value={area} onChange={setArea} items={[{ id: 'flow', label: 'Cadeia' }, { id: 'detail', label: 'Detalhe' }, { id: 'capacity', label: 'Capacidade' }]}/>

    <section className="economy-capacity-strip" aria-label="Capacidade local"><div className={`capacity-module tone-${energyTone}`}><Icon name="energy" className="ui-icon" /><div><strong>Energia</strong><DataRow label="Geração" value={fmt(state.capacities.energy_generation)} /><DataRow label="Demanda" value={fmt(state.capacities.energy_consumption)} /><DataRow label="Margem" value={`${energyMargin >= 0 ? '+' : ''}${fmt(energyMargin)}`} tone={energyTone} /><Progress value={state.capacities.energy_coverage * 100} text={`Cobertura: ${fmt(state.capacities.energy_coverage * 100)}%`} tone={energyTone} /></div></div><div className={`capacity-module tone-${workforceTone}`}><Icon name="population" className="ui-icon" /><div><strong>Trabalhadores</strong><DataRow label="Oferta" value={fmt(state.capacities.workforce_supply)} /><DataRow label="Demanda" value={fmt(state.capacities.workforce_demand)} /><Progress value={state.capacities.workforce_coverage * 100} text={`Cobertura: ${fmt(state.capacities.workforce_coverage * 100)}%`} tone={workforceTone} /></div></div><div className="capacity-module"><Icon name="economy" className="ui-icon" /><div><strong>Capacidade industrial</strong><DataRow label="Capacidade nominal" value={fmt(state.capacities.industrial_capacity)} /><DataRow label="Construção" value={`${fmt(state.capacities.construction_slots_available)} / ${fmt(state.capacities.construction_slots)} livre(s)`} />{state.capacities.shipyard_slots > 0 && <DataRow label="Estaleiro" value={`${fmt(state.capacities.shipyard_slots_available)} / ${fmt(state.capacities.shipyard_slots)} livre(s)`} />}</div></div></section>

    <div className="economy-workspace"><section className="economy-flow" aria-label="Rede industrial local">
      {!economicDistricts.length && <EmptyState title="Nenhuma cadeia industrial ativa" icon="operations">Construa infraestrutura no planeta para iniciar extração ou processamento.</EmptyState>}
      <div ref={map} className="economy-flow-map" style={{ paddingBottom: edges.length * 6 + 40 }}><ResearchConnections container={map} edges={edges} />{layers.map((layer, depth) => <div className="economy-layer" key={depth}><h2>{layerTitles[depth] ?? (depth % 2 ? 'Produtos avançados' : 'Processamento avançado')}</h2>{layer.map(node => { const key = `${node.kind}:${node.item.id}`, pressed = key === selectedKey;
        if (node.kind === 'resource') { const gross = nominalRate(catalog, state, node.item.id), used = consumptionRate(catalog, state, node.item.id), net = gross - used, limit = state.storage?.[node.item.id], full = limit !== undefined && state.stocks[node.item.id] >= limit;
          return <button type="button" key={key} data-tech-id={key} className="economy-node economy-resource" data-full={full || undefined} data-net={net < 0 ? 'negative' : net > 0 ? 'positive' : 'flat'} aria-pressed={pressed} aria-label={`Selecionar recurso ${node.item.name}`} onClick={() => choose(key)}><Icon resourceId={node.item.id} name={resourceIcon(node.item.id) ?? 'economy'} className="ui-icon" /><strong>{node.item.name}</strong><b>{fmt(state.stocks[node.item.id], 1)}</b>{limit !== undefined && <small>de {fmt(limit)}</small>}<em>{rate(gross)}</em>{used > 0 && <em>−{fmt(used, 2)}/min</em>}<span className="economy-net" aria-label={`Saldo de ${node.item.name}`}>{full && net > 0 ? 'armazém cheio' : gross || used ? signed(net) : 'sem fluxo'}</span></button>; }
        const level = state.districts[node.item.id] ?? 0, status = productionStatus(catalog, state, node.item);
        return <button type="button" key={key} data-tech-id={key} className="economy-node economy-district" data-category={node.item.category} data-starved={status.stopped} aria-pressed={pressed} aria-label={`Selecionar infraestrutura ${node.item.name}`} onClick={() => choose(key)}>{buildingArt[node.item.id] ? <img src={buildingArt[node.item.id]} alt="" /> : <Icon name="operations" className="ui-icon" />}<strong>{node.item.name}</strong><small>Nível {level}</small><em>{status.short}</em></button>; })}</div>)}</div>
    </section>
      <div className="economy-inspection"><EconomyDetail catalog={catalog} state={state} selection={selected} /></div>
    </div>
  </div>;
}

/** Cost of the next level, from the quote that the snapshot already carries. */
const nextLevel = (catalog: ShellContext['catalog'], state: ShellContext['state'], district?: District) => {
  const quote = district && state.building_quotes?.[district.id];
  return quote && <section className="build-review economy-next" data-page-title="Próximo nível"><h3 className="installation-cost-title">{district.name} · nível {quote.next_level}</h3><Costs catalog={catalog} state={state} values={quote.cost}/></section>;
};
const order = (state: ShellContext['state'], district?: District) => district && <div className="fleet-actions"><Link className="button primary" to={`/development?building=${district.id}`}>{(state.districts[district.id] ?? 0) > 0 ? 'Ampliar' : 'Construir'} em Instalações</Link></div>;

function EconomyDetail({ catalog, state, selection }: { catalog: ShellContext['catalog']; state: ShellContext['state']; selection?: Selection }) {
  if (!selection) return <Inspector label="Detalhe econômico" className="economy-detail ux-inspector" state="empty"><EmptyState title="Nenhum detalhe disponível" icon="economy">Selecione um recurso ou uma instalação.</EmptyState></Inspector>;
  if (selection.kind === 'resource') {
    const resource = selection.item, stock = state.stocks[resource.id] ?? 0, limit = state.storage?.[resource.id];
    const producers = catalog.districts.filter(district => (state.districts[district.id] ?? 0) > 0 && resource.id in district.production);
    const consumers = catalog.districts.filter(district => (state.districts[district.id] ?? 0) > 0 && resource.id in district.processing);
    const gross = nominalRate(catalog, state, resource.id), used = consumptionRate(catalog, state, resource.id), net = gross - used, target = producers[0] ?? catalog.districts.find(district => resource.id in district.production), full = limit !== undefined && stock >= limit;
    return <Inspector label="Detalhe do recurso" className="economy-detail ux-inspector" header={<div className="px-building-heading"><span className="installation-art"><Icon resourceId={resource.id} name={resourceIcon(resource.id) ?? 'economy'} className="ui-icon" /></span><div><h2>{resource.name}</h2><span className="eyebrow">RECURSO LOCAL</span></div></div>}>
      <ContentPages label="Fluxo do recurso" resetKey={resource.id}>
        <dl className="installation-stats" aria-label="Estoque e fluxo nominal"><div data-tone={full ? 'bad' : undefined}><dt>Estoque</dt><dd>{fmt(stock, 1)}</dd></div>{limit !== undefined && <div><dt>Limite</dt><dd>{fmt(limit)}</dd></div>}<div data-tone={net < 0 ? 'bad' : net > 0 ? 'good' : undefined}><dt>Saldo</dt><dd>{gross || used ? signed(net) : '—'}</dd></div><div><dt>Produção</dt><dd>{gross > 0 ? signed(gross) : '—'}</dd></div><div><dt>Consumo</dt><dd>{used > 0 ? signed(-used) : '—'}</dd></div>{net < 0 && <div data-tone="bad"><dt>Esgota em</dt><dd>~{duration(stock / -net * 60)}</dd></div>}</dl>
        {nextLevel(catalog, state, target)}
        {full && <p className="ux-warning">Armazém cheio: o estoque não aumenta mais. <Link to="/development?building=storage_depot">Ampliar armazém →</Link></p>}
        <p className="fleet-note">Conta com energia, trabalhadores e insumos suficientes. Se faltar algum deles, a produção é menor.</p>
        <InspectorSection title="Produtores">{producers.length ? producers.map(district => <DataRow key={district.id} label={district.name} value={rate((district.production[resource.id] ?? 0) * (state.districts[district.id] ?? 0))} />) : <span className="muted">Nenhum produtor ativo.</span>}</InspectorSection>
        <InspectorSection title="Processadores">{consumers.length ? consumers.map(district => <DataRow key={district.id} label={district.name} value={signed(-(district.processing[resource.id] ?? 0) * (state.districts[district.id] ?? 0))} />) : <span className="muted">Nenhum processamento ativo.</span>}</InspectorSection>
      </ContentPages>{order(state, target)}</Inspector>;
  }
  const district = selection.item, level = state.districts[district.id] ?? 0;
  const status = productionStatus(catalog, state, district);
  return <Inspector label="Detalhe da infraestrutura" className="economy-detail ux-inspector" header={<div className="px-building-heading"><span className="installation-art">{buildingArt[district.id] ? <img src={buildingArt[district.id]} alt="" /> : <Icon name="operations" className="ui-icon" />}</span><div><h2>{district.name}</h2><span className="eyebrow">NÍVEL {level}</span></div></div>}>
    <ContentPages label="Fluxo da instalação" resetKey={district.id}>
      {status.text && <p className="ux-warning">{status.text}</p>}
      <dl className="installation-stats" aria-label="Impacto local"><div><dt>Trabalhadores</dt><dd>{fmt(district.workforce * level)}</dd></div><div data-tone={district.energy_generation ? 'good' : undefined}><dt>Energia</dt><dd>{district.energy_generation ? `+${fmt(district.energy_generation * level)}` : `−${fmt(district.energy_consumption * level)}`}</dd></div>{district.industrial_capacity > 0 && <div><dt>Capacidade industrial</dt><dd>{fmt(district.industrial_capacity * level)}</dd></div>}</dl>
      {nextLevel(catalog, state, district)}
      <InspectorSection title="Fluxo">{flowEntries(catalog, district.processing, level).map(entry => <DataRow key={`in-${entry.id}`} label={entry.name} value={signed(-entry.value)} />)}{flowEntries(catalog, district.production, level).map(entry => <DataRow key={`out-${entry.id}`} label={entry.name} value={rate(entry.value)} tone="positive" />)}</InspectorSection>
      <p>{district.description}</p>
    </ContentPages>{order(state, district)}</Inspector>;
}
