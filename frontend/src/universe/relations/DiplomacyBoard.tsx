import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ContentPages } from '../../pixel-command/ContentPages';
import { PixelIcon } from '../../pixel-command/PixelIcon';
import { WorkspaceDialog } from '../../pixel-command/WorkspaceDialog';
import type { Universe } from '../types';
import { Board, Gone, PanelHeading, Stats, Vacant } from './Board';
import { diplomacyOrders, relationOf, reportedName, spot, stamp, timeLeft, useKept, type Order, type Orders, type Player } from './relations';

const rank = (player: Player) => { const { received, status } = relationOf(player); return received ? 0 : status === 'war' ? 1 : status === 'allied' ? 2 : 3; };
const keyOf = (player: Player) => player.id;

export function DiplomacyBoard({ universe, now, compact, orders: { pending, hold, send } }: { universe: Universe; now: number; compact: boolean; orders: Orders }) {
  const players = universe.players.filter(player => !player.self).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const { selected: player, choose } = useKept(players, keyOf);
  const [war, setWar] = useState<Player>();
  const ownProtection = universe.players.find(p => p.self)?.protected_until;
  const order = (target: Player, { intent }: Pick<Order, 'intent'>) => send('diplomacy', { target: target.id, intent }, 'Relação diplomática atualizada.');
  // A second click of a double click must not land on the confirmation.
  const start = (target: Player, chosen: Order) => { if (chosen.intent !== 'war' || relationOf(target).status === 'war') order(target, chosen); else { setWar(target); void hold(); } };
  const button = (target: Player, item: Order, primary = false) => <button type="button" className={primary ? 'button primary' : undefined} data-intent={item.intent} aria-describedby={primary ? undefined : `order-${item.intent}`} disabled={pending || item.refused} onClick={() => start(target, item)}>{item.name}</button>;
  const rules = [
    ownProtection && <p key="own" className="own-protection"><b>Proteção de iniciante até {stamp(ownProtection)}.</b> Ninguém pode declarar guerra contra você. Ela termina antes se você declarar guerra.</p>,
    <p key="rules">Uma declaração de guerra permite ataques. Alianças e paz impedem combate inclusive durante trânsito. Propostas de paz e aliança precisam ser aceitas pela outra parte.</p>,
  ];
  if (!players.length) return <Vacant icon="people" title="Ninguém à vista"><p>Nenhum outro império conhecido neste universo.</p>{rules}</Vacant>;

  const panel = () => {
    if (!player) return <Gone title="Império ausente">Este império não faz mais parte do universo. Escolha outro na lista.</Gone>;
    const relation = relationOf(player), { main, others } = diplomacyOrders(player), attack = relation.status === 'war' && !player.protected_until;
    const allows: [string, boolean][] = [['Ataques e mísseis', attack], ['Reconhecimento e espionagem', true], ['Transporte e mercado', true], ['Cessão de núcleo selado', relation.status !== 'war']];
    return <>
      <PanelHeading picture={<PixelIcon name={relation.icon}/>} title={player.name} tag={relation.text.toUpperCase()}/>
      <ContentPages label="Relação e ordens" resetKey={player.id}>
        <Stats label="Relação" items={[
          { name: 'Relação', value: relation.text, tone: relation.status === 'war' ? 'bad' : relation.status === 'allied' ? 'good' : undefined },
          { name: 'Proposta', value: relation.received ? 'Recebida' : relation.sent ? 'Enviada' : 'Nenhuma', detail: relation.received || relation.sent ? relation.offer : undefined },
          { name: 'Proteção', value: player.protected_until ? timeLeft(player.protected_until - now) : 'Nenhuma' }]}/>
        {relation.received && <p className="ux-warning">{player.name} propõe {relation.offer}.</p>}
        {player.protected_until && <p>Sob proteção de iniciante até {stamp(player.protected_until)}: ninguém pode declarar guerra contra este império.</p>}
        {allows.map(([name, allowed]) => <p className="relation-fact" key={name} data-allowed={allowed}><span>{name}</span><b>{allowed ? '✓ Permitido' : '✕ Proibido'}</b></p>)}
        {others.map((item, i) => <div className="relation-order" key={item.intent} data-page-title="Outras ordens">{!i && <h3>Outras ordens</h3>}{button(player, item)}<small id={`order-${item.intent}`} data-refused={item.refused}>{item.note}</small></div>)}
        <p>Mundos conhecidos: {player.planets.map(world => [reportedName(universe, world.id), spot([world.x, world.y, world.index])].filter(Boolean).join(' · ')).join(', ') || 'nenhum'}</p>
        {player.planets[0] && <Link className="relation-link" to={`/fleets?plan=1&target=${player.planets[0].id}&mission=RECON`}>Reconhecer território →</Link>}
        {compact && rules}
      </ContentPages>
      <div className="fleet-actions">{main ? button(player, main, true) : <p>{relation.sent ? `Proposta de ${relation.offer} enviada: aguarda resposta.` : 'Aliança em vigor.'}</p>}</div>
    </>;
  };
  return <>
    <Board label="Impérios conhecidos" selected={player?.id} onSelect={choose} note={!compact && rules} panel={panel()} cards={players.map(item => {
      const relation = relationOf(item);
      return { key: item.id, title: item.name, state: relation.status, badge: relation.received ? '!' : undefined, picture: <PixelIcon name={relation.icon}/>, lines: [
        { text: relation.text, tone: relation.status === 'war' ? 'bad' as const : relation.status === 'allied' ? 'good' as const : undefined },
        ...(relation.received ? [{ text: `Propõe ${relation.offer}`, tone: 'warn' as const }] : relation.sent ? [{ text: `Você propôs ${relation.offer}` }] : []),
        ...(item.protected_until ? [{ text: `Protegido: ${timeLeft(item.protected_until - now)}` }] : [])] };
    })}/>
    {war && <WorkspaceDialog title={ownProtection ? 'Encerrar sua proteção?' : 'Declarar guerra?'} onClose={() => setWar(undefined)}>
      <p className="ux-warning" role="alert">{ownProtection ? `Declarar guerra contra ${war.name} encerra a sua proteção de iniciante agora e de vez: qualquer império poderá declarar guerra contra você.` : `Declarar guerra contra ${war.name} libera ataques dos dois lados agora. A paz só volta quando a outra parte aceitar.`}</p>
      <div className="first-war-actions"><button type="button" disabled={pending} onClick={() => { setWar(undefined); order(war, { intent: 'war' }); }}>{ownProtection ? 'Encerrar proteção e declarar guerra' : `Confirmar guerra contra ${war.name}`}</button><button type="button" onClick={() => setWar(undefined)}>{ownProtection ? 'Manter proteção' : 'Voltar sem declarar'}</button></div>
    </WorkspaceDialog>}
  </>;
}
