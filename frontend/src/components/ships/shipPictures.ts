import * as THREE from 'three';
import { createFleetStudy } from '../../shipgeometrylab/FleetStudy';
import { ShipPixelPipeline } from '../../shipgeometrylab/ShipPixelPipeline';
import { SHIP_CAMERA_DIRECTIONS } from '../../shipgeometrylab/shipCamera';
import { DEFAULT_SHIP_SETTINGS } from '../../shipgeometrylab/shipLabTypes';
import type { ShipDesignId } from '../../visual/ShipDesignRegistry';

const WIDTH = 56, HEIGHT = 40;
const SETTINGS = { ...DEFAULT_SHIP_SETTINGS, paused: true, pixelSize: 1, engineEmission: 0 };
const pictures = new Map<ShipDesignId, Promise<string>>();
let last: Promise<unknown> = Promise.resolve(), waiting = 0;
// One session for all queued pictures: a disposed material or pipeline would compile its shaders again.
let session: { renderer: THREE.WebGLRenderer; pipeline: ShipPixelPipeline; fleets: ReturnType<typeof createFleetStudy>[] } | null = null;

function openSession() {
  const renderer = new THREE.WebGLRenderer({ antialias: false }), pipeline = new ShipPixelPipeline();
  renderer.setPixelRatio(1); renderer.setSize(WIDTH, HEIGHT, false); renderer.setClearColor('#030711');
  pipeline.resize(WIDTH, HEIGHT, SETTINGS);
  return { renderer, pipeline, fleets: [] };
}
function closeSession() {
  session?.fleets.forEach(fleet => fleet.dispose()); session?.pipeline.dispose();
  session?.renderer.dispose(); session?.renderer.forceContextLoss(); session = null;
}

function draw(design: ShipDesignId): string {
  const { renderer, pipeline, fleets } = session ??= openSession();
  const scene = new THREE.Scene(), fleet = createFleetStudy([design]);
  fleets.push(fleet);
  const key = new THREE.DirectionalLight('#ecf5ff', SETTINGS.intensity), direction = new THREE.Vector3(...SHIP_CAMERA_DIRECTIONS['3/4 Front']);
  const azimuth = THREE.MathUtils.degToRad(SETTINGS.azimuth), elevation = THREE.MathUtils.degToRad(SETTINGS.elevation);
  key.position.set(Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.sin(azimuth) * Math.cos(elevation));
  scene.add(fleet.root, key, new THREE.HemisphereLight('#c4e4ff', '#101b29', 0.75));
  fleet.layout(design, direction); fleet.entries.forEach(({ ship }) => ship.update(SETTINGS));
  const frame = fleet.framing(WIDTH / HEIGHT, direction), half = frame.halfHeight * 0.68;
  const camera = new THREE.OrthographicCamera(-half * WIDTH / HEIGHT, half * WIDTH / HEIGHT, half, -half, 0.1, frame.distance * 3);
  camera.position.copy(frame.position); camera.lookAt(frame.center);
  pipeline.render(renderer, scene, camera, SETTINGS);
  const canvas = document.createElement('canvas'); canvas.width = WIDTH; canvas.height = HEIGHT;
  const context = canvas.getContext('2d')!; context.drawImage(renderer.domElement, 0, 0);
  // The empty space of the scene becomes transparent, so that the card shows its own background.
  const image = context.getImageData(0, 0, WIDTH, HEIGHT), { data } = image, [r, g, b] = data;
  for (let i = 0; i < data.length; i += 4) if (data[i] === r && data[i + 1] === g && data[i + 2] === b) data[i + 3] = 0;
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/** Small picture of the approved 3D model. Each design is drawn once; the shared WebGL context closes after the last one. */
export function shipPicture(design: ShipDesignId): Promise<string> {
  const known = pictures.get(design);
  if (known) return known;
  waiting += 1;
  const picture = last.then(() => new Promise<string>((resolve, reject) => setTimeout(() => { try { resolve(draw(design)); } catch (error) { reject(error as Error); } })));
  pictures.set(design, picture);
  last = picture.catch(() => { pictures.delete(design); }).finally(() => { waiting -= 1; if (!waiting) closeSession(); });
  return picture;
}
