import {createColonyBuilding} from './ColonyBuilding';
import {useEffect, useMemo, useRef} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {derivePlanetFamily} from '../visual-state/planetVisualMapping';
import {ShipPixelPipeline} from '../shipgeometrylab/ShipPixelPipeline';
import {DEFAULT_SHIP_SETTINGS} from '../shipgeometrylab/shipLabTypes';
import {planetSurfaceColor,samplePlanet,seedNumber,type PlanetBiome,type PlanetGenerationSettings} from '../planetlab/planetGenerator';
import {PLANET_PRESETS} from '../planetlab/planetLabTypes';
import type {Catalog,Planet,State} from '../types/game';
import {createVisualDescriptor} from '../visual-state/VisualStateAdapter';
import {FRAME,STATION,VIEW,createSky,onView,overLimb,viewOf} from './orbit';
import './diorama.css';
import civil from '../../assets/buildings/concepts/civil_district.webp';
import ferrite from '../../assets/buildings/concepts/ferrite_extractor.webp';
import refinery from '../../assets/buildings/concepts/fuel_refinery.webp';

const buildings = [
  {id:'civil_district', name:'Distrito civil', image:civil},
  {id:'ore_extractor', name:'Extrator de ferrita', image:ferrite},
  {id:'fuel_refinery', name:'Refinaria de combustível', image:refinery},
  {id:'processor', name:'Processador de materiais'},
  {id:'volatile_well', name:'Poço de voláteis'},
  {id:'manufacturing', name:'Manufatura avançada'},
  {id:'solar_field', name:'Campo solar'},
  {id:'orbital_shipyard', name:'Estaleiro orbital'},
  {id:'research_lab', name:'Centro de Pesquisa Planetário'},
  {id:'civil_lab', name:'Laboratório de Engenharia Civil'},
  {id:'fundamental_lab', name:'Instituto de Ciência Fundamental'},
  {id:'military_lab', name:'Complexo de Pesquisa Militar'},
  {id:'storage_depot', name:'Armazém planetário'},
  {id:'point_defense', name:'Canhão de defesa pontual'},
  {id:'heavy_em_cannon', name:'Canhão eletromagnético pesado'},
  {id:'orbital_missile_battery', name:'Bateria orbital de mísseis'},
  {id:'missile_interceptor', name:'Sistema de interceptação de mísseis'},
  {id:'planetary_shield', name:'Gerador de escudo planetário'},
  {id:'orbital_platform', name:'Plataforma orbital de defesa'},
] as const;
// Fixed sectors: industry along the front row, storage, civil core and energy in the middle row, science on the
// back row. A sector stays natural ground until its installation exists. The orbital shipyard has no sector.
const sites:Record<string,readonly [number,number]> = {
  civil_district:[-1.9,-1.9],ore_extractor:[-2.1,2],fuel_refinery:[2,-2.1],
  processor:[2,2],volatile_well:[-5.9,2],manufacturing:[5.8,2],solar_field:[5.8,-2],
  civil_lab:[-5.9,-5.7],research_lab:[-2,-5.7],fundamental_lab:[2,-5.7],military_lab:[5.8,-5.7],
  storage_depot:[-5.9,-2],
  // Defences have their own scene (the Defesas screen), so they reuse the central sectors: shield in the middle, guns around it.
  planetary_shield:[-1.9,-1.9],point_defense:[-2.1,2],heavy_em_cannon:[2,2],orbital_missile_battery:[2,-2.1],
  missile_interceptor:[-5.9,-2],orbital_platform:[5.8,-2],
};
/** Installed defence structures, counted by type, for the surface scene. */
export const DEFENSE_SITES=['point_defense','heavy_em_cannon','orbital_missile_battery','missile_interceptor','planetary_shield','orbital_platform'] as const;
/** Operational defence structures of each type, for the defence scene. Installations are shown separately. */
export function defenseLevels(state:Pick<State,'defenses'>):Record<string,number> {
  const levels:Record<string,number>={};
  for(const unit of state.defenses?.units??[])if(unit.hp>0)levels[unit.type]=(levels[unit.type]??0)+1;
  return levels;
}
/** Seed, family and parameters of the planet globe, so the surface is generated from the same planet. */
export function surfaceGeneration(state:State,catalog:Catalog):PlanetGenerationSettings|null {
  const visual=createVisualDescriptor(state,catalog);
  return visual.identity.seed&&visual.planet.family?{seed:visual.identity.seed,family:visual.planet.family,...visual.planet.parameters}:null;
}
// Service roads: a main spine, a rear lane for the science row and the link between them.
const SPINE=0,REAR=-4.6,FRONT=3.05,LINK=-.78;

function hash(value:string) { let h=2166136261; for(const c of value) h=Math.imul(h^c.charCodeAt(0),16777619); return h>>>0; }
function terrainHash(value:string) { let h=hash(value);h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);return (h^(h>>>16))>>>0; }
// Interpolated seeded values form broad, repeatable patches rather than isolated tiles.
export function terrainSample(seed:string, x:number, z:number) {
  const ix=Math.floor(x), iz=Math.floor(z), fx=x-ix, fz=z-iz;
  const smooth=(t:number)=>t*t*(3-2*t);
  const value=(a:number,b:number)=>terrainHash(`${seed}:${a}:${b}`)/4294967295;
  const a=THREE.MathUtils.lerp(value(ix,iz),value(ix+1,iz),smooth(fx));
  const b=THREE.MathUtils.lerp(value(ix,iz+1),value(ix+1,iz+1),smooth(fx));
  return THREE.MathUtils.lerp(a,b,smooth(fz));
}
export function dioramaBuildings(planetId:string, levels:Record<string,number>) {
  return buildings.map(building=>{
    const orbit=building.id==='orbital_shipyard',level=levels[building.id]??0;
    if(orbit){const station=onView(STATION.u,STATION.v,STATION.toward);return {...building,level,orbit,position:[station.x+.75,station.z+.75] as const};}
    const site=sites[building.id];
    const jitter=(axis:string)=>(terrainHash(`${planetId}:${building.id}:${axis}`)/4294967295-.5)*.16;
    return {...building,level,orbit,position:[site[0]+jitter('x'),site[1]+jitter('z')] as const};
  }).filter(building=>building.level>0);
}
type Site = ReturnType<typeof dioramaBuildings>[number];
/** Lots and service roads of the structures that stand on the ground. What is in orbit has neither. */
export function groundPlan(list:Site[]) {
  const lots=list.filter(b=>!b.orbit).map(b=>({id:b.id,x:b.position[0]-.75,z:b.position[1]-.75}));
  const roads:[number,number,number,number][]=[];
  if(lots.length>1){
    let rear=false,front=false;
    for(const {x,z} of lots){const lane=z<REAR?REAR:z>FRONT?FRONT:SPINE;rear=rear||lane===REAR;front=front||lane===FRONT;roads.push([x,z,x,lane],[x,lane,LINK,lane]);}
    if(rear)roads.push([LINK,REAR,LINK,SPINE]);
    if(front)roads.push([LINK,FRONT,LINK,SPINE]);
    roads.push([LINK,SPINE,0,SPINE]);
  }
  return {lots,roads};
}
type Scene = {update:(sites:Site[], selected:string|null)=>void; reset:()=>void; dispose:()=>void};

// The colony stands on a patch of the planet's own generated surface, sampled with the same
// generator and seed as the globe. CELL is the voxel size, REACH the half-width of the patch
// and SPAN how much of the globe one scene unit covers, in radians.
const CX=-.75,CZ=-.75,CELL=.25,REACH=20,SPAN=.017;
// Normal framing of the defence scene: all six lots with their tallest models.
const DEFENSE_FRAME={u:1.2,v:1.45,extent:4.45,reach:6.7};
type Ground={top:number;colour:THREE.Color;biome:PlanetBiome|'water'};
// Scenery tones taken from the generator's biome colours and the approved pixel palette.
const TONES={
  canopy:['#1c4a3c','#2c6b3f','#4b8743'],trunk:'#7a4638',bush:['#2c6b3f','#4b8743','#78a04a'],shrub:['#5f8a4c','#8d8b8a'],
  tuft:['#cf9450','#e8c170'],rock:['#4a5a68','#8d8b8a','#6b6a6e'],mineral:['#7a4638','#a8683c','#8a6fd1'],ice:['#d6eff5','#9fd4ea','#ffffff'],
} as const;

function createScene(host:HTMLDivElement, planetId:string, planet:Planet, generation:PlanetGenerationSettings|null, orbit:boolean, onSelect:(id:string)=>void, onError:()=>void):Scene {
  const renderer=new THREE.WebGLRenderer({antialias:false,alpha:false});
  renderer.setPixelRatio(1);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.BasicShadowMap;
  host.appendChild(renderer.domElement);
  // Reuses the approved low-resolution, outline, dither and palette pipeline of the planet and ship scenes.
  const pipeline=new ShipPixelPipeline();
  const settings={...DEFAULT_SHIP_SETTINGS};
  const family=generation?.family??derivePlanetFamily(planet.temperature,planet.water)??'terran';
  const world:PlanetGenerationSettings=generation??{seed:planetId,family,...PLANET_PRESETS[family].parameters};
  const scene=new THREE.Scene();scene.background=new THREE.Color('#0c1224');
  // Fixed 2:1 dimetric view: azimuth 45 degrees, elevation 30 degrees.
  // With the orbit in frame the view backs away along the ground, up and to the left, until the limb shows.
  const frame=orbit?FRAME:DEFENSE_FRAME;
  const home=new THREE.Vector3(CX+(frame.u-2*frame.v)*Math.SQRT1_2,.4,CZ-(frame.u+2*frame.v)*Math.SQRT1_2),offset=new THREE.Vector3(14.7,12,14.7);
  const camera=new THREE.OrthographicCamera(-5,5,5,-5,2,46);
  camera.position.copy(home).add(offset);camera.lookAt(home);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.target.copy(home);controls.enableRotate=false;controls.enableDamping=false;controls.screenSpacePanning=false;controls.minZoom=.6;controls.maxZoom=3;
  controls.touches.TWO=THREE.TOUCH.DOLLY_PAN;

  let state=seedNumber(`${world.seed}:colony`);
  const rnd=()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
  const pick=(list:readonly string[])=>list[Math.floor(rnd()*list.length)];
  const noise=(a:number,b:number)=>{const s=Math.sin(a*127.1+b*311.7+state%977)*43758.5453;return s-Math.floor(s);};
  // Local east/north axes of a point on the globe, to walk across its surface.
  const axes=(d:{x:number;y:number;z:number})=>{
    const length=Math.hypot(d.z,d.x)||1,east={x:d.z/length,y:0,z:-d.x/length};
    return {east,north:{x:d.y*east.z-d.z*east.y,y:d.z*east.x-d.x*east.z,z:d.x*east.y-d.y*east.x}};
  };
  const offsetFrom=(d:{x:number;y:number;z:number},u:number,v:number)=>{
    const {east,north}=axes(d),px=d.x+east.x*u+north.x*v,py=d.y+east.y*u+north.y*v,pz=d.z+east.z*u+north.z*v,length=Math.hypot(px,py,pz);
    return {x:px/length,y:py/length,z:pz/length};
  };
  // The landing site is the best of a deterministic set of candidates: dry land all around, fertile or
  // sandy ground rather than bare rock, low elevation. The first candidate is the fallback.
  let site={x:1,y:0,z:0},best=-1;
  for(let n=0;n<64;n++){
    const latitude=(rnd()-.5)*1.4,longitude=rnd()*Math.PI*2;
    const candidate={x:Math.cos(latitude)*Math.cos(longitude),y:Math.sin(latitude),z:Math.cos(latitude)*Math.sin(longitude)};
    const sample=samplePlanet(candidate,world);
    if(n===0)site=candidate;
    if(!sample.land||(sample.ice&&family!=='frozen'))continue;
    let around=0;for(let k=0;k<8;k++)if(samplePlanet(offsetFrom(candidate,Math.cos(k*Math.PI/4)*9*SPAN,Math.sin(k*Math.PI/4)*9*SPAN),world).land)around++;
    const score=around/4+(sample.biome==='rock'||sample.biome==='mineral'?0:1)+(sample.elevation<.45?.5:0);
    if(score>best){best=score;site=candidate;}
  }
  const directionAt=(x:number,z:number)=>offsetFrom(site,(x-CX)*SPAN,-(z-CZ)*SPAN);
  const centre=samplePlanet(site,world);

  // ---- terrain: voxel columns coloured by the planet generator, flat under the colony, terraced toward the horizon ----
  const N=Math.round(REACH/CELL),SIZE=2*N+1;
  const air=new THREE.Color(PLANET_PRESETS[family].atmosphereColor);
  // Cells past the limb do not exist: there the ground gives way to space.
  const grid:(Ground|undefined)[]=new Array(SIZE*SIZE);
  const groundAt=(x:number,z:number):Ground|undefined=>{const i=Math.round((x-CX)/CELL),j=Math.round((z-CZ)/CELL);return Math.abs(i)>N||Math.abs(j)>N?undefined:grid[(i+N)*SIZE+j+N];};
  for(let i=-N;i<=N;i++)for(let j=-N;j<=N;j++){
    const x=CX+i*CELL,z=CZ+j*CELL,distance=Math.hypot(i,j)*CELL;
    const flat=viewOf(new THREE.Vector3(x,0,z)),depth=orbit?-overLimb(flat.u,flat.v):Infinity;if(depth<.1)continue;
    let sample=samplePlanet(directionAt(x,z),world);
    // The settlement footprint is always dry land, with an irregular edge.
    if(!sample.land&&distance<12.5+terrainSample(planetId,x/2+40,z/2+40)*3)sample=centre;
    const open=THREE.MathUtils.smoothstep(distance,12,16.5);
    // Relief stays low between the camera and the colony so it never hides a building.
    // It also sinks toward the limb, so the horizon stays a clean curve.
    const cap=Math.min(THREE.MathUtils.lerp(3.5,.5,THREE.MathUtils.smoothstep((i+j)*CELL/Math.SQRT2,-2,3)),Math.floor(depth*.5/CELL)*CELL);
    const top=sample.land?Math.min(cap,Math.round(Math.max(0,sample.elevation-centre.elevation)*7*open/CELL)*CELL):sample.ice?-.1:-.25;
    const [r,g,b]=planetSurfaceColor(sample),jitter=(noise(i,j)-.5)*8,fade=(1-.65*THREE.MathUtils.smoothstep(distance,14.5,REACH))/255;
    const channel=(value:number)=>Math.max(0,Math.min(1,(value+jitter)*fade));
    // The air thickens toward the limb and joins the ground to the glow behind it.
    const colour=new THREE.Color().setRGB(channel(r),channel(g),channel(b),THREE.SRGBColorSpace).lerp(air,.6*(1-THREE.MathUtils.smoothstep(depth,0,1.5)));
    grid[(i+N)*SIZE+j+N]={top,colour,biome:sample.land?sample.biome:'water'};
  }
  const positions:number[]=[],colours:number[]=[];
  // Exposed walls darken toward violet instead of plain black: the shadow shifts hue as well as value.
  const shadow=new THREE.Color('#2b1f4d');
  const quad=(a:number[],b:number[],c:number[],d:number[],colour:THREE.Color,shade:number)=>{
    const tint=shade===1?0:shade>.5?.3:.5,keep=shade*(1-tint);
    for(const p of [a,b,c,a,c,d]){positions.push(p[0],p[1],p[2]);colours.push(colour.r*keep+shadow.r*tint,colour.g*keep+shadow.g*tint,colour.b*keep+shadow.b*tint);}
  };
  const half=CELL/2;
  for(let i=-N;i<=N;i++)for(let j=-N;j<=N;j++){
    const cell=grid[(i+N)*SIZE+j+N];if(!cell)continue;
    const x=CX+i*CELL,z=CZ+j*CELL,x0=x-half,x1=x+half,z0=z-half,z1=z+half,y=cell.top;
    quad([x0,y,z1],[x1,y,z1],[x1,y,z0],[x0,y,z0],cell.colour,1);
    for(const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(Math.abs(i+di)>N||Math.abs(j+dj)>N)continue;
      const low=grid[(i+di+N)*SIZE+j+dj+N]?.top;if(low===undefined||low>=y)continue;
      // Exposed soil under the surface colour, darker rock below.
      for(let hi=y;hi>low+1e-3;hi-=CELL){
        const lo=Math.max(low,hi-CELL),shade=hi===y?.62:.42;
        if(di===1)quad([x1,lo,z1],[x1,lo,z0],[x1,hi,z0],[x1,hi,z1],cell.colour,shade);
        else if(di===-1)quad([x0,lo,z0],[x0,lo,z1],[x0,hi,z1],[x0,hi,z0],cell.colour,shade);
        else if(dj===1)quad([x0,lo,z1],[x1,lo,z1],[x1,hi,z1],[x0,hi,z1],cell.colour,shade);
        else quad([x1,lo,z0],[x0,lo,z0],[x0,hi,z0],[x1,hi,z0],cell.colour,shade);
      }
    }
  }
  const terrainGeometry=new THREE.BufferGeometry();
  terrainGeometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));terrainGeometry.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));terrainGeometry.computeVertexNormals();
  const terrainMaterial=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
  const terrain=new THREE.Mesh(terrainGeometry,terrainMaterial);terrain.receiveShadow=true;terrain.frustumCulled=false;scene.add(terrain);

  // ---- scenery kit: one unit box, icosahedron and cone; one material per tone ----
  const scenery=new THREE.Group();scene.add(scenery);
  const geometries:THREE.BufferGeometry[]=[new THREE.BoxGeometry(1,1,1),new THREE.IcosahedronGeometry(1,0),new THREE.ConeGeometry(1,1,5)];
  const materials=new Map<string,THREE.Material>();
  const matte=(hex:string)=>{let m=materials.get(hex);if(!m){m=new THREE.MeshLambertMaterial({color:hex,flatShading:true});materials.set(hex,m);}return m;};
  const shape=(geometry:number,hex:string,w:number,h:number,d:number,x:number,y:number,z:number)=>{
    const m=new THREE.Mesh(geometries[geometry],matte(hex));m.scale.set(w,h,d);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;scenery.add(m);return m;
  };
  const sky=orbit?createSky(world.seed,air):null;if(sky)scene.add(sky.mesh);
  const sectors=Object.entries(sites).filter(([id])=>(DEFENSE_SITES as readonly string[]).includes(id)!==orbit).map(([,site])=>site);
  // Nothing natural stands on a sector, in front of it, on a road or on the junction.
  const blocked=(x:number,z:number)=>
    sectors.some(([sx,sz])=>x-sx+.75>-1.8&&x-sx+.75<3&&z-sz+.75>-1.6&&z-sz+.75<2.8)
    ||((Math.abs(z-SPINE)<.7||Math.abs(z-REAR)<.7||Math.abs(z-FRONT)<.7)&&x>-11.4&&x<10)||(Math.abs(x-LINK)<.7&&z>REAR-.6&&z<FRONT+.6)||Math.hypot(x,z)<1.4;
  const rock=(tones:readonly string[],x:number,y:number,z:number,s:number)=>{shape(1,pick(tones),s,s*.7,s,x,y+s*.3,z).rotation.set(rnd()*3,rnd()*3,0);};
  const bush=(tones:readonly string[],x:number,y:number,z:number)=>{const w=.2+rnd()*.2,h=.12+rnd()*.12;shape(0,pick(tones),w,h,w,x,y+h/2,z);};
  const tree=(x:number,y:number,z:number)=>{
    const s=.55+rnd()*.35;shape(0,TONES.trunk,.1*s,.3*s,.1*s,x,y+.15*s,z);
    for(let k=0;k<3;k++){const w=(.6-k*.17)*s;shape(0,TONES.canopy[k],w,.24*s,w,x,y+(.4+k*.22)*s,z);}
  };
  for(let n=0;n<640;n++){
    const angle=rnd()*Math.PI*2,radius=2.5+rnd()*11.5,x=CX+Math.cos(angle)*radius,z=CZ+Math.sin(angle)*radius,roll=rnd(),size=.14+rnd()*.26;
    const ground=groundAt(x,z);if(!ground||ground.biome==='water'||blocked(x,z))continue;
    const y=ground.top;
    if(ground.biome==='forest'){if(roll<.5)tree(x,y,z);else if(roll<.75)bush(TONES.bush,x,y,z);}
    else if(ground.biome==='grassland'){if(roll<.12)tree(x,y,z);else if(roll<.45)bush(TONES.bush,x,y,z);else if(roll<.62)rock(TONES.rock,x,y,z,size);}
    else if(ground.biome==='tundra'){if(roll<.35)bush(TONES.shrub,x,y,z);else if(roll<.5)rock(TONES.rock,x,y,z,size);}
    else if(ground.biome==='desert'){if(roll<.22)rock(TONES.mineral,x,y,z,size);else if(roll<.4)bush(TONES.tuft,x,y,z);}
    else if(ground.biome==='mineral'){if(roll<.4)rock(TONES.mineral,x,y,z,size*1.3);}
    else if(ground.biome==='rock'){if(roll<.45)rock(TONES.rock,x,y,z,size*1.4);}
    else if(roll<.3)shape(2,pick(TONES.ice),size*.6,size*2.4,size*.6,x,y+size*1.2,z);
  }
  const hemisphere=new THREE.HemisphereLight(PLANET_PRESETS[family].atmosphereColor,'#4e3a8c',1.9);
  const light=new THREE.DirectionalLight(0xffe2a8,3);light.position.set(-5,10,7);light.castShadow=true;light.shadow.mapSize.set(2048,2048);
  light.shadow.camera.left=-17;light.shadow.camera.right=17;light.shadow.camera.top=17;light.shadow.camera.bottom=-17;light.shadow.camera.near=.5;light.shadow.camera.far=40;light.shadow.bias=-.002;
  scene.add(hemisphere,light);

  const objects=new THREE.Group();scene.add(objects);
  const infrastructure=new THREE.Group();scene.add(infrastructure);
  let models:ReturnType<typeof createColonyBuilding>[]=[];
  let beacon:THREE.Mesh|null=null,station:string|null=null;
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let request=0,disposed=false;
  const render=()=>{if(!disposed&&!request)request=requestAnimationFrame(tick);};
  function tick(time:number){
    request=0;if(disposed)return;
    const animated=!motion.matches&&!document.hidden&&host.clientHeight>0&&models.length>0;
    if(animated){models.forEach(m=>m.animate(time/1000));if(beacon)beacon.visible=time/1000%1.6<1;}
    pipeline.render(renderer,scene,camera,settings);
    if(animated)render();
  }
  const wake=()=>{cancelAnimationFrame(request);request=0;render();};
  motion.addEventListener('change',wake);document.addEventListener('visibilitychange',wake);
  const clear=()=>{models.forEach(m=>{objects.remove(m.group);m.dispose();});models=[];};
  const clearInfrastructure=()=>{beacon=null;for(const object of [...infrastructure.children]){infrastructure.remove(object);if(object instanceof THREE.Mesh){object.geometry.dispose();(object.material as THREE.Material).dispose();}}};
  const update=(list:Site[], selected:string|null)=>{clear();clearInfrastructure();
  const slab=(w:number,h:number,d:number,color:number,x:number,y:number,z:number,lit=true)=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),lit?new THREE.MeshLambertMaterial({color}):new THREE.MeshBasicMaterial({color}));m.position.set(x,y,z);m.receiveShadow=lit;infrastructure.add(m);return m;
  };
  // Connect only occupied sectors through an unobstructed central service junction.
  const road=(ax:number,az:number,bx:number,bz:number)=>{
    const length=Math.hypot(bx-ax,bz-az);if(length<.01)return;
    const plane=(l:number,w:number,color:number,y:number,x:number,z:number)=>{
      const m=new THREE.Mesh(new THREE.PlaneGeometry(l,w),new THREE.MeshLambertMaterial({color}));m.rotation.x=-Math.PI/2;m.rotation.z=-Math.atan2(bz-az,bx-ax);m.position.set(x,y,z);m.receiveShadow=true;infrastructure.add(m);
    };
    plane(length+.7,.7,0x7d909b,.015,(ax+bx)/2,(az+bz)/2);
    plane(length+.5,.5,0x2a3340,.022,(ax+bx)/2,(az+bz)/2);
    for(let d=.3;d<length-.1;d+=.5)plane(.18,.04,0xffd166,.028,ax+(bx-ax)*d/length,az+(bz-az)*d/length);
  };
  const {lots,roads}=groundPlan(list);
  for(const [ax,az,bx,bz] of roads)road(ax,az,bx,bz);
  if(roads.length){
    // The junction is a small plaza with a signal mast.
    const plaza=new THREE.Mesh(new THREE.CylinderGeometry(.85,.85,.06,8),new THREE.MeshLambertMaterial({color:0x7d909b,flatShading:true}));plaza.position.set(0,.03,0);plaza.receiveShadow=true;infrastructure.add(plaza);
    slab(.5,.04,.5,0x2a3340,0,.07,0);slab(.07,1.1,.07,0x16294a,0,.6,0).castShadow=true;
    beacon=slab(.13,.13,.13,0xffc465,0,1.2,0,false);
  }
  const add=(id:string,level:number,x:number,y:number,z:number)=>{const model=createColonyBuilding(id,id===selected,level);model.group.position.set(x,y,z);models.push(model);objects.add(model.group);};
  for(const {id,x,z} of lots){
    slab(3.1,.04,2.7,0x4a5a68,x,.02,z);slab(2.9,.02,2.5,0x7d909b,x,.045,z);
    if(id===selected)for(const [w,d,ox,oz] of [[3.3,.07,0,1.42],[3.3,.07,0,-1.42],[.07,2.9,1.62,0],[.07,2.9,-1.62,0]])slab(w,.07,d,0x83e5e5,x+ox,.06,z+oz,false);
    add(id,list.find(b=>b.id===id)!.level,x,.05,z);
  }
  station=null;
  for(const b of list.filter(b=>b.orbit)){
    station=b.id;
    const centre=onView(STATION.u,STATION.v,STATION.toward);add(b.id,b.level,centre.x,centre.y-STATION.height/2,centre.z);
    // In space the frame is a targeting reticle: four corners that face the viewer.
    if(b.id===selected)for(const su of [-1,1])for(const sv of [-1,1])for(const [w,h] of [[.62,.09],[.09,.62]]){
      const bar=slab(w,h,.02,0x83e5e5,0,0,0,false);bar.position.copy(centre).addScaledVector(VIEW.right,su*(STATION.halfWidth-w/2)).addScaledVector(VIEW.up,sv*(STATION.halfHeight-h/2));bar.quaternion.copy(camera.quaternion);
    }
  }render();};
  const resize=()=>{
    const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    const aspect=w/h,extent=Math.max(frame.extent,frame.reach/aspect);
    camera.left=-extent*aspect;camera.right=extent*aspect;camera.top=extent;camera.bottom=-extent;camera.updateProjectionMatrix();
    // Aim for roughly 60 low-resolution rows per unit of normal half height, whatever the panel size.
    settings.pixelSize=Math.max(1,Math.min(4,Math.round(h/60/frame.extent)));renderer.setSize(w,h,false);pipeline.resize(w,h,settings);render();
  };
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  const change=()=>{const x=THREE.MathUtils.clamp(controls.target.x,CX-8,CX+8),z=THREE.MathUtils.clamp(controls.target.z,CZ-8,CZ+8);camera.position.x+=x-controls.target.x;camera.position.z+=z-controls.target.z;controls.target.x=x;controls.target.z=z;render();};
  controls.addEventListener('change',change);controls.update();
  let down:{x:number;y:number}|null=null;
  const pointerDown=(e:PointerEvent)=>{down={x:e.clientX,y:e.clientY};};
  const pointerUp=(e:PointerEvent)=>{if(!down||Math.hypot(e.clientX-down.x,e.clientY-down.y)>7){down=null;return;}down=null;const rect=renderer.domElement.getBoundingClientRect();const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);const hit=ray.intersectObjects(objects.children,true).find(item=>item.object.userData.id);if(hit){onSelect(hit.object.userData.id as string);return;}
    // The station is open lattice, so the whole reticle area answers a click or a finger.
    const {u,v}=viewOf(ray.ray.origin);if(station&&Math.abs(u-STATION.u)<STATION.halfWidth&&Math.abs(v-STATION.v)<STATION.halfHeight)onSelect(station);};
  const contextLost=(event:Event)=>{event.preventDefault();onError();};
  renderer.domElement.addEventListener('webglcontextlost',contextLost);
  renderer.domElement.addEventListener('pointerdown',pointerDown);renderer.domElement.addEventListener('pointerup',pointerUp);
  const reset=()=>{controls.target.copy(home);camera.position.copy(home).add(offset);camera.zoom=1;camera.updateProjectionMatrix();controls.update();render();};
  return {update,reset,dispose:()=>{disposed=true;cancelAnimationFrame(request);observer.disconnect();controls.removeEventListener('change',change);controls.dispose();renderer.domElement.removeEventListener('webglcontextlost',contextLost);renderer.domElement.removeEventListener('pointerdown',pointerDown);renderer.domElement.removeEventListener('pointerup',pointerUp);clear();clearInfrastructure();geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());terrainGeometry.dispose();terrainMaterial.dispose();sky?.dispose();pipeline.dispose();motion.removeEventListener('change',wake);document.removeEventListener('visibilitychange',wake);light.shadow.map?.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();}};
}

export function PlanetDiorama({planetId,planet,generation=null,levels,selected,orbit=false,onSelect,onFallback}:{planetId:string;planet:Planet;generation?:PlanetGenerationSettings|null;levels:Record<string,number>;selected:string|null;orbit?:boolean;onSelect:(id:string)=>void;onFallback:()=>void}) {
  const host=useRef<HTMLDivElement>(null);const scene=useRef<Scene|null>(null);
  const select=useRef(onSelect);select.current=onSelect;const fallback=useRef(onFallback);fallback.current=onFallback;
  const list=useMemo(()=>dioramaBuildings(planetId,levels),[planetId,levels]);
  const name=buildings.find(building=>building.id===selected)?.name;
  // Without WebGL the caller falls back to the installation grid.
  useEffect(()=>{if(!host.current)return;try{scene.current=createScene(host.current,planetId,planet,generation,orbit,id=>select.current(id),()=>fallback.current());}catch{fallback.current();return;}return()=>{scene.current?.dispose();scene.current=null;};},[planetId,generation?.seed,generation?.family,orbit]);
  // Re-applied whenever the scene itself is rebuilt, so a new scene never starts empty.
  useEffect(()=>{scene.current?.update(list,selected);},[list,selected,planetId,generation?.seed,generation?.family,orbit]);
  return <section className="planet-diorama" aria-label={orbit?'Superfície e órbita do planeta':'Superfície planetária'}><div ref={host} className="planet-diorama-canvas"/><div className="planet-diorama-controls"><button onClick={()=>scene.current?.reset()}>Restaurar visão</button>{name&&<strong>{name}</strong>}<span>Arraste: mover · roda ou pinça: zoom · clique: selecionar</span>{!list.length&&<span>{planetId.endsWith(':defense')?'Nenhuma defesa instalada neste planeta.':'Nada construído ainda. Comece pelo Campo solar.'}</span>}</div></section>;
}
