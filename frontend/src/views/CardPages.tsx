import { useEffect, useState } from 'react';

/** Cards per page for the current window; `measure` must be a stable function. */
export function useCardsPerPage(measure: () => number) {
  const [perPage, setPerPage] = useState(measure);
  useEffect(() => { const update = () => setPerPage(measure()); window.addEventListener('resize', update); return () => window.removeEventListener('resize', update); }, [measure]);
  return perPage;
}

/**
 * The page is the one of the selected card, and another page selects its first card:
 * the panel and its button are always about a card on the screen.
 */
export function cardPages<T>(cards: T[], selected: T | undefined, perPage: number) {
  const page = Math.max(0, Math.floor(cards.indexOf(selected as T) / perPage));
  return { page, pages: Math.max(1, Math.ceil(cards.length / perPage)), visible: cards.slice(page * perPage, (page + 1) * perPage), firstOf: (next: number) => cards[next * perPage] };
}

export function CardPager({ label, page, pages, onPage }: { label: string; page: number; pages: number; onPage: (page: number) => void }) {
  if (pages < 2) return null;
  return <nav className="ship-pagination" aria-label={`Paginação · ${label}`}><button type="button" aria-label={`Página anterior · ${label}`} disabled={page === 0} onClick={() => onPage(page - 1)}>←</button><span aria-live="polite">{page + 1} / {pages}</span><button type="button" aria-label={`Próxima página · ${label}`} disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>→</button></nav>;
}
