import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmt, label } from '../../app/format';
import { Tabs } from '../../components/ui/Tabs';
import { ContentPages } from '../../pixel-command/ContentPages';
import { PixelIcon } from '../../pixel-command/PixelIcon';
import type { Catalog } from '../../types/game';
import { BattleDetails } from '../BattleDetails';
import type { BattleReport } from '../defenseTypes';
import { IntelligenceReport, fieldStatus, type IntelligenceField, type IntelligenceReportData } from '../IntelligenceReport';
import type { Universe } from '../types';
import { Board, Gone, PanelHeading, Stats, Vacant } from './Board';
import { battleKeys, battleResult, stamp, timeLeft, useKept } from './relations';

const gone = <Gone title="Relatório arquivado">Relatórios novos tomaram o lugar deste. Escolha outro na lista.</Gone>;
const sum = (units: { type: string }[] | undefined, catalog: Catalog) => { const types = [...new Set((units ?? []).map(unit => unit.type))]; return types.map(id => `${units!.filter(unit => unit.type === id).length} × ${label(catalog, id)}`).join(', ') || 'nenhuma'; };

export function ReportsBoard({ universe, catalog, now }: { universe: Universe; catalog: Catalog; now: number }) {
  const [kind, setKind] = useState<'intelligence' | 'battles' | 'diary'>('intelligence');
  const intelligence = universe.intelligence ?? [], battles = universe.battles ?? [], diary = universe.reports ?? [];
  return <>
    <Tabs label="Tipo de relatório" value={kind} onChange={setKind} items={[{ id: 'intelligence', label: `Inteligência (${intelligence.length})` }, { id: 'battles', label: `Batalhas (${battles.length})` }, { id: 'diary', label: 'Diário' }]}/>
    <div className="report-area" hidden={kind !== 'intelligence'}><Observations reports={intelligence} catalog={catalog} now={now}/></div>
    <div className="report-area" hidden={kind !== 'battles'}><Battles battles={battles} empireId={universe.empire_id} catalog={catalog}/></div>
    <section className="report-area relations-diary" aria-label="Diário do império" hidden={kind !== 'diary'}>{diary.length
      ? <ContentPages label="Diário">{diary.map((entry, i) => <p key={i}><small>{stamp(entry.at)}</small> {entry.message}</p>)}</ContentPages>
      : <Vacant icon="log" title="Diário vazio"><p>Nenhum relatório. Missões e interações aparecerão aqui após a resolução.</p></Vacant>}</section>
  </>;
}

const observationKey = (report: IntelligenceReportData) => report.id;
const values = (field: IntelligenceField, catalog: Catalog) => field.value === null ? '' : Object.entries(field.value).map(([id, n]) => `${label(catalog, id)} ${typeof n === 'number' ? fmt(n, 1) : `${fmt(n.min)}–${fmt(n.max)}`}`).join(', ') || 'nenhuma unidade observada';
function Observations({ reports, catalog, now }: { reports: IntelligenceReportData[]; catalog: Catalog; now: number }) {
  const { selected: report, choose } = useKept(reports, observationKey);
  if (!reports.length) return <Vacant icon="research" title="Sem observações"><p>Nenhuma observação coletada.</p><Link className="button primary" to="/fleets?plan=1&mission=RECON">Planejar reconhecimento →</Link></Vacant>;
  const old = report?.status === 'OUTDATED', stellar = report?.scope === 'stellar';
  return <Board wide label="Observações" selected={report?.id} onSelect={choose} cards={reports.map(item => ({ key: item.id, title: item.planet_name, state: item.status === 'OUTDATED' ? 'old' : 'current', picture: <PixelIcon name={item.scope === 'stellar' ? 'energy' : 'research'}/>, lines: [
    { text: `Qualidade ${item.quality}/3 · ${item.coordinates.join(':')}` }, item.status === 'OUTDATED' ? { text: 'Desatualizado', tone: 'warn' as const } : { text: 'Vigente', tone: 'good' as const }] }))}
    panel={!report ? gone : <>
      <PanelHeading picture={<PixelIcon name={stellar ? 'energy' : 'research'}/>} title={report.planet_name} tag={`${stellar ? 'UNIDADE ESTELAR' : 'INTELIGÊNCIA'} · ${report.coordinates.join(':')}`}/>
      <ContentPages label="Resumo da observação" resetKey={report.id}>
        <Stats label="Observação" items={[{ name: 'Qualidade', value: `${report.quality}/3` }, { name: 'Validade', value: old ? 'Vencida' : timeLeft(report.expires_at - now), tone: old ? 'bad' : 'good' }, { name: 'Missão', value: report.detected ? 'Detectada' : 'Discreta' }]}/>
        <p>{report.coordinates.join(':')} · coleta {stamp(report.at)} · validade até {stamp(report.expires_at)}. {old && 'Não use estes números como confirmação da defesa atual.'}</p>
        {!stellar && ([['ships', 'Naves locais'], ['defenses', 'Defesas'], ['stocks', 'Estoques'], ['ammunition', 'Munição'], ['infrastructure', 'Instalações'], ['technology', 'Tecnologia']] as const).map(([key, title]) => <p className="relation-fact" key={key} data-field={report[key].status}><span>{title}<small>{values(report[key], catalog)}</small></span><b>{fieldStatus[report[key].status]}</b></p>)}
        <p>Não observado não significa ausência de ameaça.</p>
      </ContentPages>
      <div className="fleet-actions"><IntelligenceReport key={report.id} report={report} catalog={catalog} label="Abrir relatório"/></div>
    </>}/>;
}

function Battles({ battles, empireId, catalog }: { battles: BattleReport[]; empireId: string; catalog: Catalog }) {
  const keys = battleKeys(battles), items = battles.map((battle, i) => ({ battle, key: keys[i] }));
  const { selected, choose } = useKept(items, item => item.key);
  if (!battles.length) return <Vacant icon="cannon" title="Sem batalhas"><p>Nenhuma batalha registrada.</p></Vacant>;
  const place = (b: BattleReport) => b.planet_name ?? b.planet_id.slice(0, 8), icon = (b: BattleReport) => <PixelIcon name={b.kind === 'fleet' ? 'cannon' : 'missile'}/>;
  const type = (b: BattleReport) => b.kind === 'fleet' ? 'Ataque de frota' : 'Salva estratégica';
  const detail = ({ battle: b, key }: typeof items[number]) => {
    const result = battleResult(b, empireId), lost = b.defenses_before.filter(unit => !b.defenses_after.some(after => after.id === unit.id));
    return <>
      <PanelHeading picture={icon(b)} title={place(b)} tag={`${type(b).toUpperCase()}${b.coordinates ? ` · ${b.coordinates.join(':')}` : ''}`}/>
      <ContentPages label="Resumo da batalha" resetKey={key}>
        <Stats label="Resultado" items={[{ name: 'Resultado', value: result.text, tone: result.tone }, ...(b.incoming !== undefined ? [{ name: 'Mísseis', value: b.incoming }, { name: 'Interceptados', value: b.intercepted ?? 0 }] : [{ name: 'Perdas', value: (b.attacker_losses?.length ?? 0) + (b.defender_losses?.length ?? 0) }, { name: 'Rodadas', value: b.rounds?.length ?? 0 }])]}/>
        <p>{b.attacker_name ?? 'Atacante'} → {b.defender_name ?? 'Defensor'} · {stamp(b.at)}</p>
        <p>Naves perdidas: atacante {b.attacker_losses?.length ?? 0}, defensor {b.defender_losses?.length ?? 0}.</p>
        <p>Estruturas perdidas: {sum(lost, catalog)}.</p>
        <p>Saque: {Object.entries(b.loot).map(([id, n]) => `${label(catalog, id)} ${fmt(n, 1)}`).join(', ') || 'nenhum'}.</p>
      </ContentPages>
      <div className="fleet-actions"><BattleDetails key={key} battle={b} catalog={catalog} label="Abrir relatório"/></div>
    </>;
  };
  return <Board wide label="Batalhas" selected={selected?.key} onSelect={choose} panel={selected ? detail(selected) : gone} cards={items.map(({ battle: b, key }) => {
    const result = battleResult(b, empireId);
    return { key, title: place(b), state: result.tone ?? 'even', picture: icon(b), lines: [{ text: `${result.text} · ${b.kind === 'fleet' ? 'frota' : 'mísseis'}`, tone: result.tone }, { text: stamp(b.at) }] };
  })}/>;
}
