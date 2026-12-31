import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import * as planets from '../frontend/src/planetlab/PlanetModel';
import { FLEET_DESIGNS } from '../frontend/src/shipgeometrylab/FleetStudy';
import * as lights from '../frontend/src/spacescenelab/NightLights';
import { createVisualDescriptor } from '../frontend/src/visual-state/VisualStateAdapter';
import { createLiveSceneModel, VIEW_DIRECTION } from '../frontend/src/space-scene-live/LiveSceneModel';
import { heroFrustum } from '../frontend/src/space-scene-live/heroFraming';
import { geographicKey, liveGeneration } from '../frontend/src/space-scene-live/livePresentation';
import { liveCatalog, realSnapshot, localFleetSnapshot, emptySnapshot, transitSnapshot, incompleteSnapshot } from './fixtures/liveSnapshots';

beforeEach(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => undefined } as unknown as CanvasRenderingContext2D));
afterEach(() => vi.restoreAllMocks());
const adapt = (state: ReturnType<typeof realSnapshot>) => createVisualDescriptor(state, liveCatalog);

it('uses exact adapter generation values and stable geography across population updates', () => {
  const factory = vi.spyOn(planets, 'createLabPlanet'), cityFactory = vi.spyOn(lights, 'createNightLights');
  const model = createLiveSceneModel(), state = realSnapshot(), descriptor = adapt(state);
  model.setDescriptor(descriptor);
  expect(factory).toHaveBeenLastCalledWith(expect.objectContaining({ seed: descriptor.identity.seed, family: descriptor.planet.family, ...descriptor.planet.parameters }));
  const planet = model.planet, geometry = planet!.surface.geometry;
  const cityGeometry = model.cities!.geometry;
  const changed = adapt({ ...state, population: { total: 0 } });
  expect(geographicKey(changed)).toBe(geographicKey(descriptor));
  model.setDescriptor(changed); expect(model.cities!.visible).toBe(false);
  model.setDescriptor(adapt({ ...state, population: { total: 20 } }));
  expect(model.cities!.visible).toBe(true); expect(model.cities!.geometry).toBe(cityGeometry);
  expect(factory).toHaveBeenCalledTimes(1); expect(cityFactory).toHaveBeenCalledTimes(1);
  expect(model.planet).toBe(planet); expect(model.planet!.surface.geometry).toBe(geometry);
  expect(model.generationCount).toBe(1); model.dispose();
});

it('does not create fictional ships or lights for empty, unready, transit or incomplete snapshots', () => {
  const shipFactory = vi.spyOn(FLEET_DESIGNS[0], 'create'), cityFactory = vi.spyOn(lights, 'createNightLights');
  const model = createLiveSceneModel();
  model.setDescriptor(adapt(emptySnapshot())); expect(model.cities).toBeNull(); expect(model.ship).toBeNull();
  model.setDescriptor(adapt(transitSnapshot())); expect(model.ship).toBeNull();
  model.setDescriptor(adapt(realSnapshot())); expect(model.ship).toBeNull(); // remote fleet + free ship without observedAt
  model.setDescriptor(adapt(incompleteSnapshot())); expect(model.root.visible).toBe(false);
  expect(shipFactory).not.toHaveBeenCalled(); expect(cityFactory).toHaveBeenCalledTimes(1);
  expect(liveGeneration(adapt(incompleteSnapshot()))).toBeNull(); model.dispose();
});

it('creates one identified compatible representative only for proved local presence, no orbit', () => {
  const factory = vi.spyOn(FLEET_DESIGNS[0], 'create'), model = createLiveSceneModel(), state = localFleetSnapshot();
  model.setDescriptor(adapt(state)); const ship = model.ship!;
  const display = ship.root.parent!;
  expect(display.userData.shipId).toBe(state.fleets![0].ship_ids![0]);
  expect(display.visible).toBe(true); expect(ship.coreMaterial.emissiveIntensity).toBe(0);
  const pose = display.position.clone(), rotation = display.quaternion.clone();
  model.update(1, false, 300); expect(display.position).toEqual(pose); expect(display.quaternion.equals(rotation)).toBe(true);
  model.setDescriptor(adapt(transitSnapshot())); expect(display.visible).toBe(false);
  model.setDescriptor(adapt(state)); expect(display.visible).toBe(true); expect(factory).toHaveBeenCalledTimes(1);
  const unknown = { ...state, ships: state.ships!.map(value => ({ ...value, hull_id: 'unmapped' })) };
  model.setDescriptor(adapt(unknown)); expect(display.visible).toBe(false); expect(factory).toHaveBeenCalledTimes(1);
  // The one orbital object is the station of the built shipyard; no moon and no orbit line.
  expect(names(model).filter(name => /moon|station|orbit/i.test(name))).toEqual([STATION]); model.dispose();
});

const STATION = 'Orbital shipyard station';
const names = (model: ReturnType<typeof createLiveSceneModel>) => { const list: string[] = []; model.root.traverse(object => list.push(object.name)); return list; };
const withShipyard = (level?: number) => { const state = localFleetSnapshot(), { orbital_shipyard: _, ...rest } = state.districts!; return adapt({ ...state, districts: level === undefined ? rest : { ...rest, orbital_shipyard: level } }); };

it('shows the shipyard station only while the shipyard is built, without a new planet', () => {
  const factory = vi.spyOn(planets, 'createLabPlanet'), model = createLiveSceneModel();
  for (const level of [undefined, 0]) { model.setDescriptor(withShipyard(level)); expect(names(model)).not.toContain(STATION); }
  const planet = model.planet;
  model.setDescriptor(withShipyard(1)); const station = model.root.getObjectByName(STATION)!;
  expect(station).toBeDefined();
  model.setDescriptor(withShipyard(2)); expect(model.root.getObjectByName(STATION)).toBe(station); // an upgrade keeps the same model
  model.setDescriptor(withShipyard(0)); expect(names(model)).not.toContain(STATION);
  model.setDescriptor(withShipyard(1)); expect(names(model).filter(name => name === STATION)).toHaveLength(1);
  model.setDescriptor(null); expect(model.root.visible).toBe(false);
  expect(model.planet).toBe(planet); expect(factory).toHaveBeenCalledTimes(1); expect(model.generationCount).toBe(1); model.dispose();
});

it('keeps the station in open space, clear of the planet and the ship and inside the frame', () => {
  const model = createLiveSceneModel(); model.setDescriptor(withShipyard(1)); model.root.updateMatrixWorld(true);
  const view = new THREE.Matrix4().lookAt(VIEW_DIRECTION, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
  const seen = (object: THREE.Object3D) => { const box = new THREE.Box3(), point = new THREE.Vector3(); let nearest = Infinity;
    object.traverse(item => { if (!(item instanceof THREE.Mesh)) return; const at = item.geometry.getAttribute('position'); for (let i = 0; i < at.count; i++) { point.fromBufferAttribute(at, i).applyMatrix4(item.matrixWorld); nearest = Math.min(nearest, point.length()); box.expandByPoint(point.applyMatrix4(view)); } });
    return { box, nearest }; };
  const station = seen(model.root.getObjectByName(STATION)!), ship = seen(model.ship!.root);
  expect(station.nearest).toBeGreaterThan(planets.PLANET_OUTER_RADIUS); expect(station.box.min.x).toBeGreaterThan(ship.box.max.x);
  for (const visible of [true, false]) expect(station.box.max.x).toBeLessThan(heroFrustum(374, 436, { top: 0, bottom: 0 }, visible).right);
  expect(station.box.max.x - station.box.min.x).toBeLessThan(planets.PLANET_OUTER_RADIUS); model.dispose();
});

it('moves the station with the scene, stops it on pause and frees it once, even after demolition', () => {
  const model = createLiveSceneModel(); model.setDescriptor(withShipyard(1));
  const station = model.root.getObjectByName(STATION)!, pose = () => { const list: number[] = []; station.traverse(object => list.push(...object.position.toArray(), ...object.quaternion.toArray())); return list; };
  const start = pose(); model.update(1, true, 300); expect(pose()).toEqual(start);
  model.update(1, false, 300); expect(pose()).not.toEqual(start);
  const resources = new Set<THREE.BufferGeometry | THREE.Material>();
  station.traverse(object => { if (object instanceof THREE.Mesh) resources.add(object.geometry).add(object.material); });
  const spies = [...resources].map(resource => { const spy = vi.fn(); resource.addEventListener('dispose', spy); return spy; });
  expect(spies.length).toBeGreaterThan(2);
  model.setDescriptor(withShipyard(0)); model.dispose(); model.dispose(); spies.forEach(spy => expect(spy).toHaveBeenCalledTimes(1));
});

it('clears the previous presentation during a switch and releases old geography once', () => {
  const model = createLiveSceneModel(), state = realSnapshot(); model.setDescriptor(adapt(state));
  const geometry = model.planet!.surface.geometry, onDispose = vi.fn(); geometry.addEventListener('dispose', onDispose);
  model.setDescriptor(null); expect(model.root.visible).toBe(false);
  model.setDescriptor(adapt(state)); expect(model.generationCount).toBe(1);
  const other = { ...state, active_planet: { id: 'different-planet', planet_index: 1 }, planets: [] };
  model.setDescriptor(adapt(other)); expect(model.root.visible).toBe(true);
  expect(model.generationCount).toBe(2); expect(onDispose).toHaveBeenCalledTimes(1);
  expect(model.planet!.surface.geometry).not.toBe(geometry); model.dispose();
});

it('updates atmosphere and city uniforms in place, pauses rotation and deduplicates disposal', () => {
  const model = createLiveSceneModel(); const descriptor = adapt(localFleetSnapshot()); model.setDescriptor(descriptor);
  const sun = new THREE.Vector3(-1, 2, 3).normalize(); model.setLightDirection(sun);
  expect(model.cities!.material.uniforms.uSun.value).toEqual(sun);
  expect(model.planet!.atmosphere.material.uniforms.uLight.value).toEqual(sun);
  model.update(2, false, 250); const rotation = model.planet!.root.rotation.y;
  model.update(5, true, 250); expect(model.planet!.root.rotation.y).toBe(rotation);
  model.setDescriptor({ ...descriptor, planet: { ...descriptor.planet, atmosphere: { ...descriptor.planet.atmosphere, visible: false } } });
  expect(model.planet!.atmosphere.visible).toBe(false); expect(model.generationCount).toBe(1);
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
  model.root.traverse(object => { if (object instanceof THREE.Mesh || object instanceof THREE.Points) { resources.add(object.geometry); for (const m of Array.isArray(object.material) ? object.material : [object.material]) { resources.add(m); Object.values(m).forEach(value => { if (value instanceof THREE.Texture) resources.add(value); }); } } });
  const spies = [...resources].map(resource => { const spy = vi.fn(); resource.addEventListener('dispose', spy); return spy; });
  model.dispose(); model.dispose(); spies.forEach(spy => expect(spy).toHaveBeenCalledTimes(1));
});

it('selects each real conventional hull, caches geometry and preserves continents across class/population changes', async () => {
  const { default: catalog } = await import('./fixtures/fleet-api-catalog.json');
  const model = createLiveSceneModel(), source = localFleetSnapshot();
  const seen = new Map<string, ReturnType<typeof createLiveSceneModel>['ship']>();
  for (const hull of catalog.ships) {
    const snapshot = { ...source, ships: source.ships!.map(ship => ({ ...ship, hull_id: hull.id })) };
    model.setDescriptor(createVisualDescriptor(snapshot, catalog));
    expect(model.ship!.root.name.toLowerCase()).toContain(hull.name.toLowerCase()); seen.set(hull.id, model.ship);
  }
  const geometry = model.planet!.surface.geometry;
  const disposals: ReturnType<typeof vi.fn>[] = [];
  for (const hull of catalog.ships) {
    model.setDescriptor(createVisualDescriptor({ ...source, population: { total: 0 }, ships: source.ships!.map(ship => ({ ...ship, hull_id: hull.id })) }, catalog));
    expect(model.ship).toBe(seen.get(hull.id)); expect(model.planet!.surface.geometry).toBe(geometry); expect(model.generationCount).toBe(1);
    model.ship!.root.traverse(object => { if (object instanceof THREE.Mesh) { const spy = vi.fn(); object.geometry.addEventListener('dispose', spy); disposals.push(spy); } });
  }
  model.dispose(); model.dispose(); disposals.forEach(spy => expect(spy).toHaveBeenCalledTimes(1));
});
