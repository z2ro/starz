import type { ReactNode } from 'react';
import { PixelIcon, type PixelIconName } from '../../pixel-command/PixelIcon';
import { CardPager, cardPages, useCardsPerPage } from '../../views/CardPages';

export type Card = { key: string; picture: ReactNode; title: string; lines: { text: string; tone?: 'good' | 'bad' | 'warn' }[]; state: string; badge?: string };

/** Two columns from 1181 px, and as many rows as leave room for the note. */
const onDesktop = () => (window.innerWidth > 1180 ? 2 : 1) * Math.max(1, Math.floor((window.innerHeight - (window.innerHeight > 760 ? 560 : 440)) / 70));
/** On a phone fewer cards, down to one on a short phone; those with long lines take the whole width. */
const shortLines = () => window.innerWidth > 700 ? onDesktop() : window.innerHeight > 820 ? 4 : window.innerHeight > 760 ? 2 : 1;
const longLines = () => window.innerWidth > 700 ? onDesktop() : window.innerHeight > 820 ? 2 : 1;

/** Cards at the left and one panel about the chosen card, as in Frotas. */
export function Board({ label, cards, selected, onSelect, note, panel, wide = false }: { label: string; cards: Card[]; selected?: string; onSelect: (key: string) => void; note?: ReactNode; panel: ReactNode; wide?: boolean }) {
  const perPage = useCardsPerPage(wide ? longLines : shortLines);
  const { page, pages, visible, firstOf } = cardPages(cards, cards.find(card => card.key === selected), perPage);
  return <div className="naval-fleets relations-layout" data-wide={wide || undefined}>
    <section className="fleet-list" aria-label={label}>
      <div className="ship-strip" role="group" aria-label={label}>{visible.map(card => <button type="button" className="ship-card" key={card.key} data-key={card.key} data-state={card.state} aria-pressed={card.key === selected} onClick={() => onSelect(card.key)}>
        <span className="ship-thumb">{card.picture}</span><strong>{card.title}</strong>{card.lines.map(line => <small key={line.text} data-tone={line.tone}>{line.text}</small>)}{card.badge && <em>{card.badge}</em>}
      </button>)}</div>
      <CardPager label={label} page={page} pages={pages} onPage={next => onSelect(firstOf(next).key)}/>
      {note && <div className="relations-note">{note}</div>}
    </section>
    <section className="ux-inspector fleet-inspector" aria-label={`Detalhe · ${label}`}>{panel}</section>
  </div>;
}

export function PanelHeading({ picture, title, tag }: { picture: ReactNode; title: string; tag: string }) {
  return <div className="px-building-heading"><span className="installation-art" aria-hidden="true">{picture}</span><div><h2>{title}</h2><span className="eyebrow">{tag}</span></div></div>;
}

export function Stats({ label, items }: { label: string; items: { name: string; value: ReactNode; detail?: string; tone?: 'good' | 'bad' }[] }) {
  return <dl className="installation-stats" aria-label={label}>{items.map(item => <div key={item.name} data-tone={item.tone}><dt>{item.name}</dt><dd>{item.value}{item.detail && <small>{item.detail}</small>}</dd></div>)}</dl>;
}

/** A place without cards: still loading, failed, or nothing there yet. */
export function Vacant({ icon, title, children, role }: { icon: PixelIconName; title: string; children?: ReactNode; role?: 'status' | 'alert' }) {
  return <div className="relations-vacant" role={role}><PixelIcon name={icon}/><h2>{title}</h2>{children}</div>;
}

/** The chosen card left the list: no order is offered until the player chooses another. */
export function Gone({ title, children }: { title: string; children: ReactNode }) {
  return <><PanelHeading picture={<PixelIcon name="log"/>} title={title} tag="FORA DA LISTA"/><p role="status">{children}</p></>;
}
