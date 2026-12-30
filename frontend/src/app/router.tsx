import {StellarView} from '../universe/StellarView';
import {DefenseView} from '../universe/DefenseView';
import { DevelopmentView } from '../universe/DevelopmentView';
import { OperationsView } from '../universe/OperationsView';
import { PixelCommand } from '../pixel-command/PixelCommand';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '../components/shell/AppShell';
import { OverviewView } from '../views/OverviewView';
import { PlanetView } from '../views/PlanetView';
import { EconomyView } from '../views/EconomyView';
import { LevelResearch } from '../universe/LevelResearch';
import { ShipyardView } from '../views/ShipyardView';
import { FleetWorkspace } from '../views/FleetsView';
import { GalaxyView } from '../views/GalaxyView';
import { lazy, Suspense } from 'react';

const PlanetLabView = lazy(() => import('../planetlab/PlanetLabView').then(module => ({ default: module.PlanetLabView })));
const ShipGeometryLabView = lazy(() => import('../shipgeometrylab/ShipGeometryLabView').then(module => ({ default: module.ShipGeometryLabView })));
const SpaceSceneLabView = lazy(() => import('../spacescenelab/SpaceSceneLabView').then(module => ({ default: module.SpaceSceneLabView })));
const SpaceSceneLiveView = lazy(() => import('../space-scene-live/SpaceSceneLiveView').then(module => ({ default: module.SpaceSceneLiveView })));

export function AppRouter() {
  return <HashRouter><Routes>
    <Route path="/space-scene-live" element={<Suspense fallback={<div>Carregando cena procedural…</div>}><SpaceSceneLiveView /></Suspense>} />
    <Route path="/space-scene-lab" element={<Suspense fallback={<div>Carregando Space Scene Lab…</div>}><SpaceSceneLabView /></Suspense>} />
    <Route path="/ship-geometry-lab" element={<Suspense fallback={<div>Carregando Ship Geometry Lab…</div>}><ShipGeometryLabView /></Suspense>} />
    <Route path="/planet-lab" element={<Suspense fallback={<div className="planet-lab-loading">Carregando Planet Lab…</div>}><PlanetLabView /></Suspense>} />
    <Route element={<AppShell />}>
      <Route path="/stellar" element={<StellarView/>}/>
      <Route path="/defenses" element={<DefenseView/>}/>
      <Route path="/development" element={<DevelopmentView />} />
      <Route path="/missions" element={<MissionAlias />} />
      <Route path="/relations" element={<OperationsView />} />
      <Route path="/universe" element={<PixelCommand />} />
      <Route path="/overview" element={<OverviewView />} />
      <Route path="/planet" element={<PlanetView />} />
      <Route path="/economy" element={<EconomyView />} />
      <Route path="/research" element={<LevelResearch />} />
      <Route path="/shipyard" element={<ShipyardView />} />
      <Route path="/fleets" element={<FleetWorkspace />} />
      <Route path="/galaxy" element={<GalaxyView />} />
      <Route path="*" element={<Navigate to="/universe" replace />} />
    </Route>
  </Routes></HashRouter>;
}

function MissionAlias(){const location=useLocation();const params=new URLSearchParams(location.search);params.set("plan","1");return <Navigate replace to={`/fleets?${params}`}/>;}
