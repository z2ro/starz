import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../../api/client';
import type { ShellContext } from '../../components/shell/AppShell';
import type { PixelIconName } from '../../pixel-command/PixelIcon';
import type { BattleReport } from '../defenseTypes';
import type { Universe } from '../types';

export type Player = Universe['players'][number];
export type Offer = Universe['market'][number] & { planet_id?: string };
/** `proposal_status` is the relation that the pending proposal leads to. */
type Relation = Player['relation'] & { proposal_status?: string };

/** What stays of each delivery after the courier fee; the server takes the same 10%. */
export const DELIVERED = .9;
/** The largest amount that the server takes in an offer. */
export const OFFER_LIMIT = 1e8;

export const stamp = (at: number) => new Date(at * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export function timeLeft(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60)), days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60);
  return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
export const perUnit = (n: number) => n.toLocaleString('pt-BR', { maximumSignificantDigits: 3 });

const relations: Record<string, { text: string; icon: PixelIconName }> = {
  war: { text: 'Em guerra', icon: 'cannon' }, allied: { text: 'Aliança', icon: 'people' }, neutral: { text: 'Neutro', icon: 'planet' },
};
export function relationOf(player: Player) {
  const { status, proposal, proposal_status } = player.relation as Relation;
  return { status, ...(relations[status] ?? { text: 'Não informada', icon: 'planet' as const }), offer: proposal_status === 'neutral' ? 'paz' : 'aliança', received: proposal === player.id, sent: !!proposal && proposal !== player.id };
}

export type Order = { intent: 'propose' | 'accept' | 'war' | 'neutral'; name: string; note: string; refused?: boolean };
/** The four orders of the server. Only what it refuses is refused here; the others say when they change little. */
export function diplomacyOrders(player: Player): { main?: Order; others: Order[] } {
  const { status, offer, received, sent } = relationOf(player), war = status === 'war', allied = status === 'allied';
  const pending = (kind: string) => received ? 'Substitui a proposta recebida.' : sent ? offer === kind ? 'Já proposta: aguarda resposta.' : `Substitui sua proposta de ${offer}.` : undefined;
  // The server takes it also when nothing would change. With an alliance proposed it still does something: it takes that proposal away.
  const noWar = status === 'neutral' && !(offer === 'aliança' && (received || sent));
  const orders: Order[] = [
    received ? { intent: 'accept', name: `Aceitar ${offer}`, note: offer === 'paz' ? 'A relação passa a neutra.' : 'Vocês passam a ser aliados.' }
      : { intent: 'accept', name: 'Aceitar proposta', note: 'Nenhuma proposta recebida.', refused: true },
    { intent: 'propose', name: 'Propor aliança', note: pending('aliança') ?? (allied ? 'Vocês já são aliados.' : 'Vale quando a outra parte aceitar.') },
    { intent: 'neutral', name: 'Propor paz', note: pending('paz') ?? (war ? 'A guerra acaba quando a outra parte aceitar.' : 'Se aceita, encerra a aliança.'), ...(noWar && { note: 'A relação já é neutra.', refused: true }) },
    player.protected_until ? { intent: 'war', name: 'Declarar guerra', note: `Sob proteção até ${stamp(player.protected_until)}.`, refused: true }
      : { intent: 'war', name: war ? 'Manter guerra' : 'Declarar guerra', note: war ? received ? 'Recusa a proposta recebida.' : sent ? 'Retira a sua proposta.' : 'A guerra já está em curso.' : allied ? 'Rompe a aliança agora.' : 'Libera ataques dos dois lados agora.' },
  ];
  const intent = received ? 'accept' : sent || allied ? undefined : war ? 'neutral' : 'propose';
  return { main: orders.find(order => order.intent === intent), others: orders.filter(order => order.intent !== intent) };
}

/** Whether the battle went well for this empire; undefined when the report does not say on which side it was. */
export function battleResult(battle: BattleReport, empireId: string): { text: string; tone?: 'good' | 'bad' } {
  if (battle.outcome === 'draw') return { text: 'Sem vencedor' };
  const side = battle.attacker === empireId ? 'attacker' : battle.defender === empireId ? 'defender' : undefined;
  if (battle.outcome === 'attacker' || battle.outcome === 'defender') return side ? side === battle.outcome ? { text: 'Vitória', tone: 'good' } : { text: 'Derrota', tone: 'bad' } : { text: battle.outcome === 'attacker' ? 'Atacante venceu' : 'Defensor venceu' };
  return { text: battle.outcome === 'resolved' ? battle.kind === 'stellar_bombardment' ? 'Bombardeio concluído' : 'Salva resolvida' : 'Resultado não informado' };
}
const battleKinds: Record<string, { name: string; short: string }> = { fleet: { name: 'Ataque de frota', short: 'frota' }, stellar_bombardment: { name: 'Bombardeio estelar', short: 'bombardeio' } };
export const battleKind = (battle: BattleReport) => battleKinds[battle.kind] ?? { name: 'Salva estratégica', short: 'mísseis' };
/** Reports from before the server named the planet have no name. */
export const battlePlace = (battle: BattleReport) => battle.planet_name ?? 'Planeta não informado';
/** Ships that both sides lost, levels of installations and defenses that fell: only what the report holds. */
export function battleLosses(battle: BattleReport) {
  const { attacker_losses: attacker, defender_losses: defender, infrastructure_losses: levels } = battle;
  return {
    ships: attacker || defender ? { attacker: attacker?.length ?? 0, defender: defender?.length ?? 0 } : undefined,
    levels: levels && Object.values(levels).reduce((n, count) => n + count, 0),
    defenses: battle.defenses_before.filter(unit => !battle.defenses_after.some(after => after.id === unit.id)),
  };
}
/** Where a planet is. The map, the names and this count the planets of a system from 1; the server counts them from 0. */
export const spot = ([x, y, index]: number[]) => `${x}:${y}${index === undefined ? '' : ` · P${index + 1}`}`;
/** The name of a planet of somebody else, when a report of the player has it. */
export const reportedName = ({ intelligence, battles }: Pick<Universe, 'intelligence' | 'battles'>, planetId: string) =>
  intelligence?.find(report => report.planet_id === planetId)?.planet_name
  // In the attack of a Stargrave the orbit of a planet of a third empire has no name.
  ?? battles?.find(battle => battle.planet_id === planetId && battle.planet_name !== 'órbita planetária')?.planet_name;
/** Battles have no id and new ones enter at the front, so equal ones are counted from the oldest. */
export function battleKeys(battles: BattleReport[]) {
  const seen = new Map<string, number>();
  return battles.map(b => [b.at, b.kind, b.planet_id, b.attacker, b.outcome].join('|')).reverse().map(key => { const n = seen.get(key) ?? 0; seen.set(key, n + 1); return `${key}|${n}`; }).reverse();
}

/**
 * The selected item stays the same when the list changes. If it leaves the list, nothing is selected:
 * another item never takes its place under the finger of the player.
 */
export function useKept<T>(items: T[], keyOf: (item: T) => string) {
  const [key, choose] = useState<string>();
  if (key === undefined && items.length) choose(keyOf(items[0]));
  return { selected: items.find(item => keyOf(item) === (key ?? keyOf(items[0]))), choose };
}

const DOUBLE_CLICK = 700;
/** One order at a time, held until the new state is here and for at least as long as a double click. */
export function useOrders(planetId: string | undefined, setFeedback: ShellContext['setFeedback']) {
  const client = useQueryClient(), busy = useRef(false), alive = useRef(true), [pending, setPending] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const hold = useCallback(async (work: () => Promise<unknown> = async () => undefined) => {
    if (busy.current) return;
    busy.current = true; setPending(true);
    await Promise.all([work(), new Promise(done => setTimeout(done, DOUBLE_CLICK))]);
    busy.current = false; if (alive.current) setPending(false);
  }, []);
  const send = (path: 'diplomacy' | 'market', body: Record<string, unknown>, message: string, done?: (result: { id?: string }) => void) => void hold(async () => {
    let result: { id?: string } | undefined;
    try { result = await apiRequest('/api/universe/' + path, { method: 'POST', body: JSON.stringify({ planet_id: planetId, ...body }) }); }
    catch (error) { if (alive.current) setFeedback({ kind: 'error', message: (error as Error).message }); }
    // Also after a refusal: the usual reason is that the screen was behind the server.
    await Promise.all(['state', 'universe', 'galaxy', 'stellar', 'stellar-custody'].map(key => client.invalidateQueries({ queryKey: [key] })));
    if (result && alive.current) { setFeedback({ kind: 'success', message }); done?.(result); }
  });
  return { pending, hold, send };
}
export type Orders = ReturnType<typeof useOrders>;
