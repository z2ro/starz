import { BootScreen } from './BootScreen';
// Before PixelShell, whose style sheets override this one.
import '../../universe/experience.css';
import { PixelShell } from '../../pixel-command/PixelShell';
import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useCatalogQuery, useStateQuery } from '../../api/queries';
import { useGameMutation } from '../../api/mutations';
import type { ActionName, Catalog, State } from '../../types/game';

export type ShellContext = { catalog: Catalog; state: State; activePlanetId?: string; snapshotReady?: boolean; setActivePlanetId: (id: string) => void; execute: (action: ActionName, body: Record<string, unknown>) => Promise<unknown>; busy: boolean; feedback?: { kind: 'success' | 'error'; message: string }; setFeedback: (feedback?: { kind: 'success' | 'error'; message: string }) => void };
export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [activePlanetId, setActivePlanetId] = useState<string>();
  const [feedback, setFeedback] = useState<ShellContext['feedback']>();
  useEffect(() => setFeedback(undefined), [location.pathname, location.search]);
  const catalogQuery = useCatalogQuery();
  const stateQuery = useStateQuery(activePlanetId);
  const mutation = useGameMutation(activePlanetId);
  const isPlanet = location.pathname === '/planet';

  const retained = useRef<{ catalog: Catalog; state: State } | null>(null);
  const queryError = catalogQuery.error ?? stateQuery.error;
  const snapshotReady = !queryError && !!catalogQuery.data && !!stateQuery.data && (!activePlanetId || stateQuery.data.active_planet?.id === activePlanetId);
  if (snapshotReady) retained.current = { catalog: catalogQuery.data!, state: stateQuery.data! };
  const catalog = catalogQuery.data ?? (isPlanet ? retained.current?.catalog : undefined);
  const state = snapshotReady ? stateQuery.data : isPlanet ? retained.current?.state : stateQuery.data;
  const execute = async (action: ActionName, body: Record<string, unknown>) => {
    setFeedback(undefined);
    try { const result = await mutation.mutateAsync({ action, body }); setFeedback({ kind: 'success', message: action === 'build' ? 'Construção iniciada.' : action === 'demolish' ? 'Nível demolido.' : action === 'research' ? 'Programa de pesquisa iniciado.' : 'Montagem da nave iniciada.' }); return result; } catch (error) { const message = error instanceof Error ? error.message : 'Falha de comunicação.'; setFeedback({ kind: 'error', message }); throw error; }
  };
  if (queryError && (!isPlanet || !catalog || !state)) return <div className="fatal"><b>Centro de comando indisponível</b><p>{queryError.message}</p><button onClick={() => { void catalogQuery.refetch(); void stateQuery.refetch(); }}>Tentar novamente</button></div>;
  if (!catalog || !state) return <BootScreen message="Sincronizando centro de comando…"/>;
  const context: ShellContext = { catalog, state, activePlanetId: activePlanetId ?? state.active_planet?.id ?? undefined, snapshotReady, setActivePlanetId: id => { setActivePlanetId(id); navigate('/universe'); }, execute, busy: mutation.isPending, feedback, setFeedback };
  const blocked = !snapshotReady;
  return <div className="app-root pixel-command pixel-game" aria-busy={mutation.isPending || blocked}>
    <div className="shell-snapshot-content" inert={blocked}><PixelShell state={state} catalog={catalog} planetId={context.activePlanetId} onPlanet={setActivePlanetId}><Outlet context={context}/></PixelShell></div>
    {blocked && <div className="planet-snapshot-cover" role={queryError?'alert':'status'}><p>{queryError?'Não foi possível sincronizar o planeta.':'Sincronizando planeta selecionado…'}</p>{queryError&&<button onClick={()=>{void catalogQuery.refetch();void stateQuery.refetch();}}>Tentar novamente</button>}{!queryError&&!stateQuery.isPending&&<button onClick={()=>void stateQuery.refetch()}>Recarregar planeta</button>}</div>}
    {feedback&&<div className={`toast ${feedback.kind}`} role={feedback.kind==='error'?'alert':'status'}><span>{feedback.message}</span><button aria-label="Fechar" onClick={()=>setFeedback(undefined)}>×</button></div>}
    {mutation.isPending&&<div className="loading-line"/>}
  </div>;
}
