import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { designForHull, type ShipDesignId } from '../../visual/ShipDesignRegistry';
import type { Hull } from '../../types/game';
import './ships.css';
/** Asked once per session, before the scene opens: without WebGL it would write over the name of the ship. */
function hasWebGL() {
  try { const probe = document.createElement('canvas').getContext('webgl2'); probe?.getExtension('WEBGL_lose_context')?.loseContext(); return !!probe; } catch { return false; }
}
const NoModel = () => <p role="status">Modelo 3D indisponível: o navegador está sem WebGL. Os dados e as ordens continuam funcionando.</p>;
const Scene = lazy<ComponentType<{ design: ShipDesignId }>>(() => hasWebGL() ? import('./ShipPreviewScene').catch(() => ({ default: () => <p role="status">Modelo 3D indisponível.</p> })) : Promise.resolve({ default: NoModel }));
/** The ship itself, as the scene of a naval screen: name on top, model, camera angles. */
export function ShipPreview({ hull, detail, action }: { hull?: Hull; detail?: ReactNode; action?: ReactNode }) {
  const design = designForHull(hull);
  return <section className="naval-preview" aria-label={`Modelo 3D de ${hull?.name ?? 'nave desconhecida'}`}>
    <header><div><h2>{hull?.name ?? 'Modelo desconhecido'}</h2>{detail && <p>{detail}</p>}</div>{action}</header>
    {design ? <Suspense fallback={<p role="status">Carregando modelo…</p>}><Scene design={design} /></Suspense> : <p>Este casco não tem modelo 3D.</p>}
  </section>;
}
