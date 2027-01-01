import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmt, label } from '../../app/format';
import { Tabs } from '../../components/ui/Tabs';
import { ContentPages } from '../../pixel-command/ContentPages';
import { PixelIcon, resourcePixelIcons } from '../../pixel-command/PixelIcon';
import type { Catalog, State } from '../../types/game';
import type { Universe } from '../types';
import { Costs } from '../ExperienceUI';
import { Board, Gone, PanelHeading, Stats, Vacant } from './Board';
import { DELIVERED, OFFER_LIMIT, perUnit, relationOf, useKept, type Offer, type Orders } from './relations';

const picture = (id: string) => <PixelIcon name={resourcePixelIcons[id] ?? 'parts'}/>;
const pair = (from: string, to: string) => <>{picture(from)}<i aria-hidden="true">→</i>{picture(to)}</>;
const keyOf = (offer: Offer) => offer.id;
const missing = (n: number) => fmt(Math.ceil(n * 100) / 100, 2);

export function MarketBoard({ universe, catalog, state, planetId, shown, paged, compact, orders }: { universe: Universe; catalog: Catalog; state: State; planetId?: string; /** Is the tab of the market open? */ shown: boolean; paged: boolean; compact: boolean; orders: Orders }) {
  const [area, setArea] = useState<'orders' | 'offer'>('orders');
  const me = universe.empire_id, name = (id: string) => label(catalog, id);
  const offers = (universe.market as Offer[]).slice().sort((a, b) => Number(b.owner === me) - Number(a.owner === me) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const { selected: offer, choose } = useKept(offers, keyOf);
  // What the viewer pays and gets; the courier keeps 10% of both deliveries.
  const deal = (item: Offer) => item.owner === me ? { own: true, pay: item.give, paid: item.give_amount, get: item.want, got: item.want_amount } : { own: false, pay: item.want, paid: item.want_amount, get: item.give, got: item.give_amount };
  const rules = <p>Os recursos oferecidos ficam reservados até a troca ou o cancelamento. A entrega leva tempo conforme a distância. Taxa de serviço: 10% de cada recurso entregue. Requer Logística 1 para aceitar. Não simula uma nave do jogador.</p>;

  const panel = () => {
    if (!offer) return <Gone title="Oferta encerrada">Esta oferta saiu do mercado: foi aceita ou cancelada. Escolha outra na lista.</Gone>;
    const { own, pay, paid, get, got } = deal(offer), short = paid - (state.stocks[pay] ?? 0), logistics = (state.empire_levels?.logistics ?? 0) >= 1;
    const elsewhere = own && !!offer.planet_id && offer.planet_id !== planetId, world = elsewhere ? state.planets?.find(planet => planet.id === offer.planet_id) : undefined;
    const seller = universe.players.find(player => player.id === offer.owner);
    const refusal = own ? elsewhere ? world ? `Só em ${world.name}.` : 'Só no mundo de origem.' : undefined
      : !logistics ? 'Requer Logística 1.' : short > 0 ? `Faltam ${missing(short)} de ${name(pay)}.` : undefined;
    return <>
      <PanelHeading picture={<span className="offer-pair">{pair(pay, get)}</span>} title={`${name(pay)} por ${name(get)}`} tag={own ? 'SUA OFERTA' : 'OFERTA DE OUTRO IMPÉRIO'}/>
      <ContentPages label="Oferta escolhida" resetKey={offer.id}>
        <Stats label="Troca" items={[{ name: own ? 'Reserva' : 'Paga', value: fmt(paid, 2), detail: name(pay) }, { name: 'Recebe', value: fmt(got * DELIVERED, 2), detail: name(get) }, { name: 'Câmbio', value: perUnit(paid / (got * DELIVERED)), detail: 'pagos por 1' }]}/>
        {own && elsewhere && <p className="ux-warning">Só o mundo que criou a oferta pode cancelar. Selecione {world ? `${world.name} (${world.x}:${world.y})` : 'esse mundo'} em Planeta atual.</p>}
        {!own && !logistics && <p className="ux-warning">O contrato de transporte exige Logística 1. <Link to="/research?tech=logistics">Pesquisar Logística →</Link></p>}
        {!own && <Costs catalog={catalog} state={state} values={{ [pay]: paid }}/>}
        {own ? <p>Sua oferta · recursos reservados. Se alguém aceitar, você recebe {fmt(got * DELIVERED, 2)} de {name(get)}. Ao cancelar, {fmt(paid, 2)} de {name(pay)} voltam ao planeta.</p>
          : <p>De <b>{offer.name}</b>{seller && ` · ${relationOf(seller).text}`}. A oferta é de {fmt(got, 2)} de {name(get)}; 10% ficam com o serviço de entrega.</p>}
        {compact && rules}
        <Link className="relation-link" to="/relations?tab=reports&report=diary">Acompanhar entregas e resultados nos Relatórios →</Link>
      </ContentPages>
      <div className="fleet-actions">{refusal && <p>{refusal}</p>}{own
        ? <button type="button" className="button" disabled={orders.pending || !!refusal} onClick={() => orders.send('market', { action: 'cancel', order_id: offer.id }, 'Oferta cancelada. Recursos devolvidos ao planeta de origem.')}>Cancelar oferta</button>
        : <button type="button" className="button primary" disabled={orders.pending || !!refusal} onClick={() => orders.send('market', { action: 'accept', order_id: offer.id }, 'Troca aceita. A entrega será registrada em Relatórios, no Diário.')}>Aceitar troca</button>}</div>
    </>;
  };
  return <div className="market-area">
    <Tabs label="Mercado" value={area} onChange={setArea} items={[{ id: 'orders', label: `Ofertas abertas (${offers.length})` }, { id: 'offer', label: 'Publicar oferta' }]}/>
    <div className="market-orders" hidden={area !== 'orders'}>{offers.length
      ? <Board wide label="Ofertas abertas" selected={offer?.id} onSelect={choose} note={!compact && rules} panel={panel()} cards={offers.map(item => {
        const { own, pay, paid, get, got } = deal(item);
        return { key: item.id, state: own ? 'own' : 'open', badge: own ? 'SUA' : undefined, picture: <span className="offer-pair">{pair(pay, get)}</span>, title: `${fmt(got * DELIVERED, 1)} ${name(get)}`, lines: [{ text: `por ${fmt(paid, 1)} ${name(pay)}` }, { text: `Câmbio ${perUnit(paid / (got * DELIVERED))}${own ? '' : ` · ${item.name}`}` }] };
      })}/>
      : <Vacant icon="alloy" title="Mercado vazio"><p>Nenhuma oferta aberta. Publique uma troca para outros impérios.</p><button type="button" className="button primary" onClick={() => setArea('offer')}>Publicar a primeira oferta</button><Link className="relation-link" to="/relations?tab=reports&report=diary">Acompanhar entregas e resultados nos Relatórios →</Link></Vacant>}</div>
    <div className="market-orders" hidden={area !== 'offer'}><PublishOffer shown={shown && area === 'offer'} catalog={catalog} state={state} paged={paged} orders={orders} rules={rules} onPublished={id => { choose(id); setArea('orders'); }}/></div>
  </div>;
}

/** It keeps its fields while it is hidden, and its status is none then: nobody hears of an offer that is not on the screen.
 * `paged`: no room for the cards, so the fields are short and turn pages with the review; what stays out of the pages is cut by the shell. */
function PublishOffer({ shown, catalog, state, paged, orders, rules, onPublished }: { shown: boolean; catalog: Catalog; state: State; paged: boolean; orders: Orders; rules: React.ReactNode; onPublished: (id: string) => void }) {
  const [give, setGive] = useState('raw_ore'), [want, setWant] = useState('refined_alloy'), [giveText, setGiveText] = useState('20'), [wantText, setWantText] = useState('10');
  const resources = [...catalog.resources, ...catalog.fuels], stock = (id: string) => state.stocks[id] ?? 0, name = (id: string) => label(catalog, id);
  const giveAmount = Number(giveText), wantAmount = Number(wantText), valid = giveAmount > 0 && wantAmount > 0 && giveAmount <= OFFER_LIMIT && wantAmount <= OFFER_LIMIT;
  const refusal = give === want ? { short: 'Recursos iguais.', text: 'Escolha dois recursos diferentes.' } : !valid ? { short: 'Quantidade inválida.', text: `Use quantidades maiores que zero, até ${fmt(OFFER_LIMIT)}.` } : giveAmount > stock(give) ? { short: 'Estoque insuficiente.', text: 'Estoque insuficiente para reservar esta oferta.' } : undefined;
  const side = (title: string, amountLabel: string, id: string, choose: (id: string) => void, text: string, type: (text: string) => void) => <section className="offer-side" key={title} data-page-title={title}>
    {paged ? <label>{title}<select value={id} onChange={event => choose(event.target.value)}>{resources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      : <><h3>{title}</h3><div className="ship-strip" role="group" aria-label={title}>{resources.map(item => <button type="button" className="ship-card" key={item.id} data-state="resource" aria-pressed={item.id === id} onClick={() => choose(item.id)}><span className="ship-thumb">{picture(item.id)}</span><strong>{item.name}</strong><small>{fmt(stock(item.id), 1)} no planeta</small></button>)}</div></>}
    <label>{amountLabel}<input type="number" inputMode="decimal" min={0} max={OFFER_LIMIT} step="any" value={text} onChange={event => type(event.target.value)}/></label>
    {paged && <small>{fmt(stock(id), 1)} de {name(id)} no planeta</small>}
  </section>;
  const form = [side('Oferecer', 'Quantidade oferecida', give, setGive, giveText, setGiveText), side('Receber', 'Quantidade desejada', want, setWant, wantText, setWantText)];
  return <div className="naval-fleets relations-layout" data-paged={paged || undefined}>
    {!paged && <div className="offer-form">{form}</div>}
    <section className="ux-inspector fleet-inspector offer-review" aria-label="Publicar troca">
      <PanelHeading picture={<span className="offer-pair">{pair(give, want)}</span>} title={`${name(give)} por ${name(want)}`} tag="NOVA OFERTA"/>
      <ContentPages label="Publicar troca">
        {paged && form}
        <Stats label="Revisão da oferta" items={[{ name: 'Reserva', value: fmt(giveAmount, 2), detail: name(give), tone: giveAmount > stock(give) ? 'bad' : undefined }, { name: 'Recebe', value: fmt(wantAmount * DELIVERED, 2), detail: name(want) }, { name: 'Câmbio', value: valid ? perUnit(giveAmount / (wantAmount * DELIVERED)) : '—', detail: 'pagos por 1' }]}/>
        {refusal && <p className="ux-warning">{refusal.text}</p>}
        <p>Estoque local: {fmt(stock(give), 1)} {name(give)}. Ao publicar: reserva de {fmt(giveAmount, 2)} {name(give)}.</p>
        <p>Após a taxa: você recebe {fmt(wantAmount * DELIVERED, 2)} {name(want)}; o outro império recebe {fmt(giveAmount * DELIVERED, 2)} {name(give)}.</p>
        {rules}
      </ContentPages>
      <div className="fleet-actions">{refusal ? <p role={shown ? 'status' : undefined}>{refusal.short}</p> : paged && <p className="offer-rate" title={`Recebe ${fmt(wantAmount * DELIVERED, 2)} de ${name(want)}`}><span>Recebe {fmt(wantAmount * DELIVERED, 1)} {picture(want)}</span> <span>Câmbio {perUnit(giveAmount / (wantAmount * DELIVERED))}</span></p>}<button type="button" className="button primary" disabled={orders.pending || !!refusal} onClick={() => orders.send('market', { action: 'offer', give, want, give_amount: giveAmount, want_amount: wantAmount }, 'Oferta publicada. Recursos reservados até troca ou cancelamento.', result => { if (result.id) onPublished(result.id); })}>Publicar oferta</button></div>
    </section>
  </div>;
}
