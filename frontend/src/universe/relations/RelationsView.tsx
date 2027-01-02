import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../../api/client';
import type { ShellContext } from '../../components/shell/AppShell';
import { WorkspaceHeader } from '../../pixel-command/master/MasterUI';
import { useMedia } from '../../views/useMedia';
import type { Universe } from '../types';
import { Vacant } from './Board';
import { DiplomacyBoard } from './DiplomacyBoard';
import { MarketBoard } from './MarketBoard';
import { ReportsBoard } from './ReportsBoard';
import { useOrders } from './relations';

const areas = {
  diplomacy: { tab: 'Diplomacia', title: 'Diplomacia', icon: 'people', text: 'Negocie com outros comandantes e acompanhe seus acordos.' },
  market: { tab: 'Mercado', title: 'Mercado entre jogadores', icon: 'alloy', text: 'Ofertas, reservas e entregas entre impérios.' },
  reports: { tab: 'Relatórios', title: 'Relatórios do império', icon: 'log', text: 'Inteligência, batalhas e entregas: registros históricos e privados.' },
} as const;

/** Diplomacia, Mercado and Relatórios. The three stay mounted, so a draft and a selection survive a change of tab. */
export function RelationsView() {
  const { state, catalog, activePlanetId, setFeedback } = useOutletContext<ShellContext>();
  const [params] = useSearchParams(), wanted = params.get('tab') ?? 'diplomacy', tab = (wanted in areas ? wanted : 'diplomacy') as keyof typeof areas;
  // `compact` moves the rules into the pages of the panel; `paged` does the same with the form, whose cards need more height.
  const compact = useMedia('(max-width:1180px),(max-height:760px)'), paged = useMedia('(max-width:1180px),(max-height:860px)');
  const query = useQuery({ queryKey: ['universe', activePlanetId], queryFn: () => apiRequest<Universe>(`/api/universe${activePlanetId ? '?planet_id=' + activePlanetId : ''}`), refetchInterval: 10000 });
  const orders = useOrders(activePlanetId, setFeedback), universe = query.data, area = areas[tab], now = state.observed_at ?? Date.now() / 1000;
  return <div className="command-board naval-board relations-board">
    <header className="board-header"><span className="eyebrow">IMPÉRIO</span><WorkspaceHeader as="div" title={area.title} icon={area.icon}/><p>{area.text} <Link to="/universe">Voltar ao centro de comando</Link> · <Link to="/fleets">Ver inventário e viagens</Link></p></header>
    <nav className="universe-tabs" aria-label="Relações imperiais">{Object.entries(areas).map(([id, item]) => <Link key={id} aria-current={tab === id ? 'page' : undefined} to={`/relations?tab=${id}`}>{item.tab}</Link>)}</nav>
    {universe && query.error && <p className="ux-warning" role="alert">Sem atualização do servidor: {query.error.message}</p>}
    {universe ? <>
      <section className="px-diplomacy" hidden={tab !== 'diplomacy'}><DiplomacyBoard universe={universe} now={now} compact={compact} orders={orders}/></section>
      <section className="px-market" hidden={tab !== 'market'}><MarketBoard shown={tab === 'market'} universe={universe} catalog={catalog} state={state} planetId={activePlanetId} paged={paged} compact={compact} orders={orders}/></section>
      <section className="px-reports" hidden={tab !== 'reports'}><ReportsBoard universe={universe} catalog={catalog} now={now}/></section>
    </> : query.error ? <Vacant role="alert" icon="help" title="Sem resposta do servidor"><p>{query.error.message}</p><button type="button" className="button primary" onClick={() => void query.refetch()}>Tentar novamente</button></Vacant>
      : <Vacant role="status" icon="universe" title="Consultando o universo…"><p>As relações, as ofertas e os relatórios aparecem quando o servidor responder.</p></Vacant>}
  </div>;
}
