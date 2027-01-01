import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import * as THREE from 'three';
import {PlanetRenderer} from '../frontend/src/planet3d/PlanetRenderer';
import type {PlanetVisualState} from '../frontend/src/planet3d/types';

// jsdom has no WebGL and no 2D canvas: both are stand-ins, and the content of the globe is the real one.
const gpu=vi.hoisted(()=>({scene:null as unknown,reduced:false,freed:[] as string[]}));
vi.mock('three',async original=>({...await original<typeof import('three')>(),WebGLRenderer:class{domElement=document.createElement('canvas');setPixelRatio(){}setSize(){}render(scene:unknown){gpu.scene=scene;}dispose(){gpu.freed.push('dispose');}forceContextLoss(){gpu.freed.push('context');}}}));
// The pixels of the surface are not under test, and their noise takes most of a minute here.
vi.mock('../frontend/src/planet3d/planetVisual',async original=>({...await original<typeof import('../frontend/src/planet3d/planetVisual')>(),fbmNoise2D:()=>.5,planetSurfaceSample:()=>({elevation:.5,moisture:.5,temperature:.5,ocean:false,ice:false,coast:false})}));
const context=():unknown=>new Proxy({},{get:(_,key)=>key==='createImageData'||key==='getImageData'?(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}):()=>context(),set:()=>true});

let frame:FrameRequestCallback|undefined,now=0;
beforeEach(()=>{vi.stubGlobal('requestAnimationFrame',(next:FrameRequestCallback)=>{frame=next;return 1;});vi.stubGlobal('cancelAnimationFrame',()=>undefined);vi.spyOn(performance,'now').mockImplementation(()=>now);vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(()=>context() as never);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();document.body.innerHTML='';});

const world=(slots:number):PlanetVisualState=>({seed:'globe',systemX:0,systemY:0,planetIndex:0,planet:{name:'Gaia',temperature:288,atmosphere:'temperate nitrogen',water:60,geological_activity:.2},star:{stellar_class:'G',luminosity:1},districts:[],capacities:{shipyard_slots:slots},fleets:[]});
const station=()=>{const list:THREE.Mesh[]=[];const scene=gpu.scene as THREE.Scene;scene.updateMatrixWorld(true);scene.traverse(object=>{if(object instanceof THREE.Mesh&&object.userData.id==='orbital_shipyard')list.push(object);});return list;};
const draw=(seconds:number)=>{now=seconds*1000;frame?.(now);};
/** Poses inside the station, without the slow turn of its orbit around the globe. */
const pose=()=>JSON.stringify(station().map(mesh=>[mesh.position.toArray(),mesh.quaternion.toArray(),mesh.parent!.position.toArray(),mesh.parent!.quaternion.toArray()]));
function globe(slots:number,reduced=false){
  const media=window.matchMedia;window.matchMedia=(query:string)=>({...media(query),matches:reduced&&query.includes('reduced-motion')});
  const host=document.createElement('div');document.body.append(host);const renderer=new PlanetRenderer(host);window.matchMedia=media;
  renderer.update(world(slots));draw(0);return renderer;
}
it('shows the voxel station on the globe only while the planet has a shipyard, in front of the surface',()=>{
  const renderer=globe(0);expect(station()).toHaveLength(0);
  renderer.update(world(1));draw(0);expect(station().length).toBeGreaterThan(1);
  const box=new THREE.Box3();station().forEach(mesh=>box.expandByObject(mesh,true));
  expect(box.isEmpty()).toBe(false);expect(box.getCenter(new THREE.Vector3()).length()).toBeGreaterThan(1.09);expect(box.min.z).toBeGreaterThan(0);
  const freed=vi.fn(),parts=new Set(station().map(mesh=>mesh.geometry));parts.forEach(part=>part.addEventListener('dispose',freed));
  renderer.update(world(0));draw(0);expect(station()).toHaveLength(0);expect(freed.mock.calls.length).toBeGreaterThanOrEqual(parts.size);renderer.dispose();
});
it('moves the parts of the station, and holds them still with reduced motion',()=>{
  const moving=globe(1),start=pose();draw(1.3);expect(pose()).not.toBe(start);moving.dispose();
  const still=globe(1,true),rest=pose();draw(1.3);expect(pose()).toBe(rest);still.dispose();
});
it('gives its WebGL context back, and does not wait for the browser to do it',()=>{
  const renderer=globe(0);gpu.freed.length=0;renderer.dispose();expect(gpu.freed).toEqual(['dispose','context']);
});
