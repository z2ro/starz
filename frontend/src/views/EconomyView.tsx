import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import { useRef, useState } from 'react';
import { Tabs } from '../components/ui/Tabs';
import { Costs } from '../universe/ExperienceUI';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { coverage, duration, fmt, label, storeFull } from '../app/format';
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
import { pacesOf } from './serverRules';

type Selection = { kind: 'resource'; item: Content } | { kind: 'district'; item: District };
/** Thousands a minute need no decimals, and these numbers stand in narrow cells. */
const signed = (value: number) => `${value >= 0 ? '+' : '−'}${fmt(Math.abs(value), Math.abs(value) < 1000 ? 2 : 0)}/min`;
/** In a narrow cell the unit goes to the next line, never a part of the number. */
const cell = (flow: string) => flow.endsWith('/min') ? <>{flow.slice(0, -4)}<wbr/>/min</> : flow;
const flowEntries = (catalog: ShellContext['catalog'], values: Record<string, number>, level: number) => Object.entries(values).map(([id, amount]) => ({ id, name: label(catalog, id), value: amount * level }));
/** One flow of an installation. `most`: this is the most that it can be. */
const flowText = (value: number, most?: boolean) => value ? `${most ? 'até ' : ''}${signed(value)}` : '—';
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

const isFull = (state: ShellContext['state'], id: string) => storeFull(state.stocks[id] ?? 0, state.storage?.[id]);
/** Batches that each installation makes in a minute of the designed pace, as the stocks are now. */
const pacesNow = (catalog: ShellContext['catalog'], state: ShellContext['state']) => pacesOf(catalog.districts.filter(item => (state.districts[item.id] ?? 0) > 0).map(({ id, processing, production }) => ({ id, most: state.districts[id] * Math.max(0, coverage(state)), processing, production })), id => (state.stocks[id] ?? 0) <= 0, id => isFull(state, id));

/** What the snapshot proves about an installation, by the rules of `starz.economy.produce`. */
export function productionStatus(catalog: ShellContext['catalog'], state: ShellContext['state'], district: District): { stopped: boolean; short: string; text?: string; /** Inputs without stock that the planet yields: they slow it down. */ empty?: string[] } {
  const active = catalog.districts.filter(item => (state.districts[item.id] ?? 0) > 0), inputs = Object.keys(district.processing), outputs = Object.keys(district.production);
  const { energy_coverage, workforce_coverage } = state.capacities;
  if (Math.min(energy_coverage, workforce_coverage) <= 0) { const lack = energy_coverage <= 0 ? 'energia' : 'trabalhadores'; return { stopped: true, short: `Sem ${lack}`, text: `Parado: sem ${lack} neste planeta.` }; }
  // With full stores it makes only what the others use now: nothing, when those stand still too.
  const closed = inputs.length > 0 && outputs.length > 0 && outputs.every(id => isFull(state, id)), paces = pacesNow(catalog, state);
  const asked = active.some(item => item.id !== district.id && paces[item.id] > 0 && outputs.some(id => id in item.processing));
  if (closed && !(paces[district.id] > 0) && !(asked && inputs.some(id => (state.stocks[id] ?? 0) <= 0))) return { stopped: true, short: 'Armazém cheio', text: 'Parado: o armazém do que ele produz está cheio.' };
  // An empty stock stops a processor only when nothing here yields the input: else it runs on that yield.
  const empty = inputs.filter(id => (state.stocks[id] ?? 0) <= 0), lost = empty.filter(id => !active.some(item => id in item.production));
  const names = (ids: string[]) => ids.map(id => label(catalog, id)).join(', ');
  if (lost.length) return { stopped: true, short: `Sem ${names(lost)}`, text: `Parado: falta ${names(lost)} no estoque, sem produção neste planeta.` };
  if (empty.length) return { stopped: false, empty, short: `Estoque zerado: ${names(empty)}`, text: `Estoque zerado: ${names(empty)}. Trabalha no máximo no ritmo em que o planeta produz.` };
  if (closed) return { stopped: false, short: 'Processando', text: 'O armazém do que ele produz está cheio: faz só o que as outras instalações usam.' };
  return { stopped: false, short: inputs.length ? 'Processando' : 'Extraindo' };
}

/**
 * A number without "até" holds for the coming minute. Where a stock may run out or a store may fill before that, the rate changes
 * on the way, and how is a rule that only the server works out: the number is then the most that it can be.
 */
type Doubt = { /** Inputs that may not last a minute. */ lacks: string[]; /** Products whose store, not full yet, would stop the work within a minute. */ fills: string[] };
type Work = Doubt & { /** How many times the amounts of one level it moves in one real minute. */ times: number };
const unsure = ({ lacks, fills }: Doubt) => lacks.length + fills.length > 0;
function workOf(catalog: ShellContext['catalog'], state: ShellContext['state'], district: District, path: string[] = []): Work {
  if (productionStatus(catalog, state, district).stopped) return { times: 0, lacks: [], fills: [] };
  const pace = (state.speed ?? 1) * coverage(state), near = catalog.districts.filter(item => (state.districts[item.id] ?? 0) > 0), stock = (id: string) => state.stocks[id] ?? 0;
  const most = (item: District) => productionStatus(catalog, state, item).stopped ? 0 : state.districts[item.id] * pace, inputs = Object.keys(district.processing);
  const supply = Object.fromEntries(inputs.map(id => {
    const makers = near.filter(item => id in item.production), plants = makers.some(item => Object.keys(item.processing).length);
    /** What surely comes in: of a plant that is itself in doubt, nothing. A recipe loop stops at the same plant. */
    const made = makers.reduce((sum, item) => { const work = path.includes(item.id) ? undefined : workOf(catalog, state, item, [...path, district.id]); return work && !unsure(work) ? sum + work.times * item.production[id] : sum; }, 0);
    return [id, { plants, made, others: near.reduce((sum, item) => item.id === district.id ? sum : sum + most(item) * (item.processing[id] ?? 0), 0) }];
  }));
  const outputs = Object.keys(district.production), others = near.filter(item => item.id !== district.id);
  /** Another installation, as the rule of a product needs it. One that asks for this work itself counts with the most that it can do. */
  const seen = (item: District): Work => path.includes(item.id) ? { times: most(item), lacks: [], fills: [] } : workOf(catalog, state, item, [...path, district.id]);
  const uses = (id: string, sure?: boolean) => others.filter(item => id in item.processing).reduce((sum, item) => { const work = seen(item); return sure && (path.includes(item.id) || unsure(work)) ? sum : sum + work.times * item.processing[id]; }, 0);
  // With full stores it makes what the others use of its products: it is as sure as they are.
  const closed = inputs.length > 0 && outputs.length > 0 && outputs.every(id => isFull(state, id));
  const doubts = closed ? others.filter(item => outputs.some(id => id in item.processing || id in item.production)).map(seen).filter(unsure) : [];
  // With an empty stock nobody gets more than extractors make of an input. Who comes first among several is a rule of the server.
  const limit = Math.min(most(district), ...inputs.filter(id => stock(id) <= 0 && !supply[id].plants).map(id => supply[id].made / district.processing[id]));
  const now = closed ? Math.min(limit, pacesNow(catalog, state)[district.id] * (state.speed ?? 1)) : limit;
  // What a plant makes for an empty stock depends on its own inputs, and on who comes first: the screen says the most.
  const lacks = inputs.filter(id => { const { plants, made, others } = supply[id], use = now * district.processing[id] + others; return stock(id) <= 0 && plants || use - made > stock(id) + use * 1e-9; });
  const times = closed && (doubts.length || lacks.length) ? Math.min(limit, Math.max(...outputs.map(id => uses(id) / district.production[id]))) : now;
  // A store that fills slows it down only when more comes in than the others surely use.
  const room = (id: string) => (state.storage?.[id] ?? Infinity) - stock(id), gain = (id: string) => near.reduce((sum, item) => sum + most(item) * (item.production[id] ?? 0), 0) - uses(id, true);
  const stops = !closed && outputs.every(id => { const more = gain(id); return more > 1e-9 && room(id) <= more; });
  const all = (key: 'lacks' | 'fills', own: string[]) => [...new Set([...own, ...doubts.flatMap(work => work[key])])];
  return { times, lacks: all('lacks', lacks), fills: all('fills', stops ? outputs.filter(id => !isFull(state, id)) : []) };
}

/** What a stock gains and loses in one real minute. With `madeMost` or `usedMost` that number is the most that it can be, and there is no `net`. `full`: the store takes no more, so only what is used is made up for. */
export function flowOf(catalog: ShellContext['catalog'], state: ShellContext['state'], id: string): Doubt & { made: number; used: number; net?: number; madeMost: boolean; usedMost: boolean; full: boolean } {
  const total = (kind: 'production' | 'processing') => {
    const parts = catalog.districts.filter(district => (state.districts[district.id] ?? 0) > 0 && id in district[kind]).map(district => ({ ...workOf(catalog, state, district), district }));
    return { parts, sum: parts.reduce((sum, part) => sum + part.times * part.district[kind][id], 0), most: parts.some(unsure) };
  };
  const making = total('production'), using = total('processing'), stock = state.stocks[id] ?? 0, limit = state.storage?.[id], made = making.sum, used = using.sum;
  // Without stock, what extractors make is used at once.
  if (stock <= 0 && used >= made && making.parts.every(part => !Object.keys(part.district.processing).length) && using.parts.every(part => !part.fills.length && part.lacks.every(input => input === id))) return { made, used: made, net: 0, madeMost: false, usedMost: false, full: false, lacks: [], fills: [] };
  const all = (key: 'lacks' | 'fills') => [...making.parts, ...using.parts].flatMap(part => part[key]), lacks = [...new Set(all('lacks'))], stops = all('fills');
  const gain = Math.abs(made - used) < 1e-6 ? 0 : made - used, room = limit === undefined ? Infinity : limit - stock, full = storeFull(stock, limit);
  // How much a user in doubt leaves of it is not known either: a store with little room may fill.
  if (making.most || using.most) return { made: full ? Math.min(made, used) : made, used, madeMost: making.most || made > room, usedMost: using.most, full, lacks, fills: [...new Set(made > room && !full ? [...stops, id] : stops)] };
  if (full && gain >= 0) return { made: used, used, net: 0, madeMost: false, usedMost: false, full, lacks: [], fills: [] };
  if (gain > room) return { made, used, madeMost: true, usedMost: false, full: false, lacks: [], fills: [id] };
  return { made, used, net: gain, madeMost: false, usedMost: false, full: false, lacks: [], fills: [] };
}
const namesOf = (catalog: ShellContext['catalog'], ids: string[]) => ids.map(id => label(catalog, id)).join(', ');
/** Why a number says "até". */
const doubtNote = (catalog: ShellContext['catalog'], { lacks, fills }: Doubt) => <>
  {lacks.length > 0 && <p className="fleet-note">O estoque de {namesOf(catalog, lacks)} pode não durar um minuto. Sem estoque, as instalações usam só o que o planeta produz na hora, por isso “até”.</p>}
  {fills.length > 0 && <p className="fleet-note">O armazém de {namesOf(catalog, fills)} pode encher em menos de um minuto, por isso “até”.</p>}
</>;
/** Why everything on the planet works slower than it could. */
function slowNote(state: ShellContext['state']) {
  const share = coverage(state), lack = state.capacities.energy_coverage <= state.capacities.workforce_coverage ? 'Falta energia' : 'Faltam trabalhadores';
  return share > 0 && share < 1 ? <p className="fleet-note">{lack}: tudo neste planeta trabalha a {fmt(share * 100)}%. Os valores por minuto já contam com isso.</p> : null;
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
        if (node.kind === 'resource') { const { made, used, net, madeMost, usedMost, full, lacks, fills } = flowOf(catalog, state, node.item.id), limit = state.storage?.[node.item.id];
          return <button type="button" key={key} data-tech-id={key} className="economy-node economy-resource" data-full={full || undefined} data-net={!net ? 'flat' : net < 0 ? 'negative' : 'positive'} aria-pressed={pressed} aria-label={`Selecionar recurso ${node.item.name}`} onClick={() => choose(key)}><Icon resourceId={node.item.id} name={resourceIcon(node.item.id) ?? 'economy'} className="ui-icon" /><strong>{node.item.name}</strong><b>{fmt(state.stocks[node.item.id], 1)}</b>{limit !== undefined && <small>de {fmt(limit)}</small>}<em>{flowText(made, madeMost)}</em>{used > 0 && <em>{flowText(-used, usedMost)}</em>}<span className="economy-net" aria-label={`Saldo de ${node.item.name}`}>{full ? 'armazém cheio' : net === undefined ? lacks.length ? `pode faltar ${namesOf(catalog, lacks)}` : `quase cheio: ${namesOf(catalog, fills)}` : made || used ? signed(net) : 'sem fluxo'}</span></button>; }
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
    const { made, used, net, madeMost, usedMost, full, lacks, fills } = flowOf(catalog, state, resource.id), target = producers[0] ?? catalog.districts.find(district => resource.id in district.production);
    return <Inspector label="Detalhe do recurso" className="economy-detail ux-inspector" header={<div className="px-building-heading"><span className="installation-art"><Icon resourceId={resource.id} name={resourceIcon(resource.id) ?? 'economy'} className="ui-icon" /></span><div><h2>{resource.name}</h2><span className="eyebrow">RECURSO LOCAL</span></div></div>}>
      <ContentPages label="Fluxo do recurso" resetKey={resource.id}>
        <dl className="installation-stats" aria-label="Estoque e fluxo"><div data-tone={full ? 'bad' : undefined}><dt>Estoque</dt><dd>{fmt(stock, 1)}</dd></div>{limit !== undefined && <div><dt>Limite</dt><dd>{fmt(limit)}</dd></div>}<div data-tone={!net ? undefined : net < 0 ? 'bad' : 'good'}><dt>Saldo</dt><dd>{net !== undefined && (made || used || full) ? cell(signed(net)) : '—'}</dd></div><div><dt>Produção</dt><dd>{cell(flowText(made, madeMost))}</dd></div><div><dt>Consumo</dt><dd>{cell(flowText(-used, usedMost))}</dd></div>{net !== undefined && net < 0 && <div data-tone="bad"><dt>Esgota em</dt><dd>~{duration(stock / -net * 60)}</dd></div>}</dl>
        {nextLevel(catalog, state, target)}
        {full && <p className="ux-warning">Armazém cheio: o estoque não aumenta mais. <Link to="/development?building=storage_depot">Ampliar armazém →</Link></p>}
        {doubtNote(catalog, { lacks, fills })}
        {slowNote(state)}
        <InspectorSection title="Produtores">{producers.length ? producers.map(district => ({ district, work: workOf(catalog, state, district) })).map(({ district, work }) => <DataRow key={district.id} label={district.name} value={full ? 'armazém cheio' : flowText((district.production[resource.id] ?? 0) * work.times, unsure(work) || fills.includes(resource.id))} />) : <span className="muted">Nenhum produtor ativo.</span>}</InspectorSection>
        <InspectorSection title="Processadores">{consumers.length ? consumers.map(district => ({ district, work: workOf(catalog, state, district) })).map(({ district, work }) => <DataRow key={district.id} label={district.name} value={flowText(-(district.processing[resource.id] ?? 0) * work.times, unsure(work))} />) : <span className="muted">Nenhum processamento ativo.</span>}</InspectorSection>
      </ContentPages>{order(state, target)}</Inspector>;
  }
  const district = selection.item, level = state.districts[district.id] ?? 0;
  const status = productionStatus(catalog, state, district), work = workOf(catalog, state, district), { times } = work, most = unsure(work);
  return <Inspector label="Detalhe da infraestrutura" className="economy-detail ux-inspector" header={<div className="px-building-heading"><span className="installation-art">{buildingArt[district.id] ? <img src={buildingArt[district.id]} alt="" /> : <Icon name="operations" className="ui-icon" />}</span><div><h2>{district.name}</h2><span className="eyebrow">NÍVEL {level}</span></div></div>}>
    <ContentPages label="Fluxo da instalação" resetKey={district.id}>
      {status.text && <p className="ux-warning">{status.text}</p>}
      <dl className="installation-stats" aria-label="Impacto local"><div><dt>Trabalhadores</dt><dd>{fmt(district.workforce * level)}</dd></div><div data-tone={district.energy_generation ? 'good' : undefined}><dt>Energia</dt><dd>{district.energy_generation ? `+${fmt(district.energy_generation * level)}` : `−${fmt(district.energy_consumption * level)}`}</dd></div>{district.industrial_capacity > 0 && <div><dt>Capacidade industrial</dt><dd>{fmt(district.industrial_capacity * level)}</dd></div>}</dl>
      {nextLevel(catalog, state, district)}
      <InspectorSection title="Fluxo">{flowEntries(catalog, district.processing, times).map(entry => <DataRow key={`in-${entry.id}`} label={entry.name} value={flowText(-entry.value, most)} />)}{flowEntries(catalog, district.production, times).map(entry => { const { full, fills } = flowOf(catalog, state, entry.id); return <DataRow key={`out-${entry.id}`} label={entry.name} value={full ? 'armazém cheio' : flowText(entry.value, most || fills.includes(entry.id))} tone={full ? undefined : 'positive'} />; })}</InspectorSection>
      {doubtNote(catalog, work)}
      {slowNote(state)}
      <p>{district.description}</p>
    </ContentPages>{order(state, district)}</Inspector>;
}
