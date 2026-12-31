import { lazy, Suspense, type ReactNode } from 'react';
import { designForHull } from '../../visual/ShipDesignRegistry';
import type { Hull } from '../../types/game';
import './ships.css';
const Scene = lazy(() => import('./ShipPreviewScene').catch(() => ({ default: () => <p role="status">Modelo 3D indisponível.</p> })));
/** The ship itself, as the scene of a naval screen: name on top, model, camera angles. */
export function ShipPreview({ hull, detail, action }: { hull?: Hull; detail?: ReactNode; action?: ReactNode }) {
  const design = designForHull(hull);
  return <section className="naval-preview" aria-label={`Modelo 3D de ${hull?.name ?? 'nave desconhecida'}`}>
    <header><div><h2>{hull?.name ?? 'Modelo desconhecido'}</h2>{detail && <p>{detail}</p>}</div>{action}</header>
    {design ? <Suspense fallback={<p role="status">Carregando modelo…</p>}><Scene design={design} /></Suspense> : <p>Este casco não tem modelo 3D.</p>}
  </section>;
}
