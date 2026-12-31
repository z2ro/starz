import * as THREE from 'three';
import { createLabPlanet, disposeLabObject } from '../planetlab/PlanetModel';
import { createNightLights } from '../spacescenelab/NightLights';
import { FLEET_DESIGNS } from '../shipgeometrylab/FleetStudy';
import { modelForDescriptor, type ShipDesignId } from '../visual/ShipDesignRegistry';
import { presentationScale } from '../spacescenelab/orbit';
import type { SpaceSceneDescriptor } from '../visual-state/types';
import { createVoxelBuilding } from '../universe/VoxelBuilding';
import { geographicKey, hasShipyard, liveGeneration, representativeShip } from './livePresentation';

/** From the scene centre to the approved camera. */
export const VIEW_DIRECTION = new THREE.Vector3(3.4, 3.5, 4.6);

/** Display staging on the default view plane: over the upper right limb, clear of the ship, the title and the mode buttons.
 *  `turn` and `tilt` show the station nearly from the side, where the wheel, the wings and the dock stay apart. */
const STATION = { right: 0.88, up: 0.92, toward: 1.75, scale: 0.36, turn: 0.45, tilt: 0.3 };

/** The voxel station of the colony scene, posed for the approved camera. */
function createStation() {
  const model = createVoxelBuilding('orbital_shipyard', false)!, { group } = model;
  model.animate(0);
  group.position.copy(new THREE.Box3().setFromObject(group).getCenter(new THREE.Vector3())).negate();
  // A short lamp on the camera side keeps the shaded faces readable; its range ends before the planet and the ship.
  const lamp = new THREE.PointLight('#d6eff5', 1.6, 1.25, 1);
  const staging = new THREE.Group(), pose = new THREE.Group(); staging.name = 'Orbital shipyard station';
  pose.add(group); pose.position.set(STATION.right, STATION.up, STATION.toward); pose.rotation.set(STATION.tilt, STATION.turn, 0); pose.scale.setScalar(STATION.scale);
  lamp.position.set(STATION.right, STATION.up, STATION.toward + 0.65);
  staging.add(pose, lamp); staging.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(VIEW_DIRECTION, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
  return { root: staging, animate: model.animate, dispose: model.dispose };
}

/** Descriptor consumer only: no API, moon factory or orbital gameplay. */
export function createLiveSceneModel() {
  const root = new THREE.Group(); root.name = 'Gameplay-driven scene'; root.visible = false;
  const shipDisplay = new THREE.Group(); root.add(shipDisplay);
  let planet: ReturnType<typeof createLabPlanet> | null = null;
  let cities: ReturnType<typeof createNightLights> | null = null;
  type ProceduralShip = ReturnType<typeof FLEET_DESIGNS[number]['create']>;
  let ship: ProceduralShip | null = null;
  const shipCache = new Map<ShipDesignId, ProceduralShip>();
  let station: ReturnType<typeof createStation> | null = null;
  let key: string | null = null, descriptor: SpaceSceneDescriptor | null = null, disposed = false, visualTime = 0;
  let generationCount = 0;
  const sun = new THREE.Vector3();
  return {
    root,
    get planet() { return planet; }, get cities() { return cities; }, get ship() { return ship; },
    get generationCount() { return generationCount; }, get key() { return key; },
    setDescriptor(next: SpaceSceneDescriptor | null) {
      if (disposed) return;
      descriptor = next;
      const settings = liveGeneration(next), nextKey = geographicKey(next);
      root.visible = settings !== null;
      if (!settings || !next) return;
      if (key !== nextKey) {
        const replacement = createLabPlanet(settings);
        if (planet) { root.remove(planet.root); disposeLabObject(planet.root); }
        planet = replacement; cities = null; key = nextKey; visualTime = 0; generationCount++;
        root.add(planet.root);
      }
      planet!.atmosphere.visible = next.planet.atmosphere.visible;
      planet!.atmosphere.material.uniforms.uColor.value.set(next.planet.atmosphere.color).multiplyScalar(next.planet.atmosphere.strength);
      planet!.atmosphere.material.uniforms.uLight.value.copy(sun);
      if (next.civilization.lightsEnabled && !cities) { cities = createNightLights(settings); planet!.root.add(cities); }
      if (cities) {
        cities.visible = next.civilization.lightsEnabled;
        cities.material.uniforms.uIntensity.value = next.civilization.intensity;
        cities.material.uniforms.uSun.value.copy(sun);
      }
      const shipyard = hasShipyard(next);
      if (shipyard && !station) station = createStation();
      if (station) { if (shipyard) root.add(station.root); else root.remove(station.root); }
      const selected = representativeShip(next);
      const design = selected ? modelForDescriptor(selected.design) : null;
      ship = design ? shipCache.get(design) ?? null : null;
      if (design && !ship) {
        ship = FLEET_DESIGNS.find(item => item.id === design)!.create();
        shipCache.set(design, ship);
        ship.root.position.copy(ship.bounds.getCenter(new THREE.Vector3())).negate();
        ship.root.traverse(object => { if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; } });
        ship.coreMaterial.emissiveIntensity = 0;
      }
      if (shipDisplay.children[0] !== ship?.root) {
        shipDisplay.clear();
        if (ship) shipDisplay.add(ship.root);
      }
      shipDisplay.visible = selected !== null;
      shipDisplay.userData.shipId = selected?.id ?? null;
      if (ship && selected) {
        shipDisplay.scale.setScalar(presentationScale(ship.bounds, next.presentation.shipLength).scale);
        // Display staging only, explicitly DEFAULT in live diagnostics; no orbit is asserted.
        shipDisplay.position.set(-1.85, -0.3, 1);
        shipDisplay.rotation.set(-0.17, 1.3, 0);
      }
    },
    setLightDirection(direction: THREE.Vector3) {
      sun.copy(direction);
      planet?.atmosphere.material.uniforms.uLight.value.copy(sun);
      cities?.material.uniforms.uSun.value.copy(sun);
    },
    update(delta: number, paused: boolean, height: number) {
      if (disposed) return;
      if (cities) cities.material.uniforms.uHeight.value = height;
      if (paused || !root.visible || !planet) return;
      visualTime += delta;
      planet.root.rotation.y = visualTime * 0.035;
      planet.cloudLayer.rotation.y = visualTime * 0.035 * 1.35;
      station?.animate(visualTime);
    },
    dispose() {
      if (disposed) return; disposed = true;
      if (planet) disposeLabObject(planet.root);
      shipCache.forEach(item => item.dispose()); shipCache.clear(); station?.dispose(); root.clear();
    },
  };
}
