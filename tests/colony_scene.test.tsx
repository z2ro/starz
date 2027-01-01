import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import * as THREE from 'three';
import {PlanetDiorama,dioramaBuildings,groundPlan} from '../frontend/src/universe/PlanetDiorama';
import {STATION,onView} from '../frontend/src/universe/orbit';
import {DevelopmentView} from '../frontend/src/universe/DevelopmentView';
import {DefenseView} from '../frontend/src/universe/DefenseView';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type {Catalog} from '../frontend/src/types/game';

// jsdom has no WebGL: the renderer and the pixel pipeline are stand-ins, and the scene graph, the camera and the pointer code are the real ones.
const gpu=vi.hoisted(()=>({scene:null as unknown,camera:null as unknown,renders:0,lost:0,universe:{} as Record<string,unknown>}));
vi.mock('three',async original=>({...await original<typeof import('three')>(),WebGLRenderer:class{domElement=document.createElement('canvas');shadowMap={};setPixelRatio(){}setSize(){}dispose(){}forceContextLoss(){gpu.lost++;}}}));
vi.mock('../frontend/src/shipgeometrylab/ShipPixelPipeline',()=>({ShipPixelPipeline:class{render(_:unknown,scene:unknown,camera:unknown){gpu.scene=scene;gpu.camera=camera;gpu.renders++;}resize(){}dispose(){}}}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:gpu.universe,isFetching:false})}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()})}));

const COLONY=['civil_district','ore_extractor','fuel_refinery','processor','volatile_well','manufacturing','solar_field','research_lab','civil_lab','fundamental_lab','military_lab','storage_depot'];
const DEFENSES=['point_defense','heavy_em_cannon','orbital_missile_battery','missile_interceptor','planetary_shield','orbital_platform'];
const levels=(ids:string[],level=1)=>Object.fromEntries(ids.map(id=>[id,level]));
const everything=levels([...COLONY,'orbital_shipyard']);
const CYAN=0x83e5e5;

let size={w:703,h:376},frames:FrameRequestCallback[]=[],matching:string[]=[],mediaListeners:(()=>void)[]=[];
const defaultMedia=window.matchMedia;
/** Runs the animation frames that are waiting; a scene at rest leaves none. */
const step=(seconds:number)=>{const due=frames;frames=[];act(()=>due.forEach(frame=>frame(seconds*1000)));return due.length;};
beforeEach(()=>{
  size={w:703,h:376};frames=[];matching=[];mediaListeners=[];gpu.scene=gpu.camera=null;gpu.renders=0;
  vi.stubGlobal('requestAnimationFrame',(frame:FrameRequestCallback)=>frames.push(frame));vi.stubGlobal('cancelAnimationFrame',()=>{frames=[];});
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockImplementation(()=>size.w);vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockImplementation(()=>size.h);
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockImplementation(()=>({left:0,top:0,x:0,y:0,width:size.w,height:size.h,right:size.w,bottom:size.h,toJSON:()=>''}));
  Object.assign(HTMLElement.prototype,{setPointerCapture:()=>undefined,releasePointerCapture:()=>undefined});
  window.matchMedia=(media:string)=>({get matches(){return matching.some(part=>media.includes(part));},media,addEventListener:(_:string,listener:()=>void)=>{mediaListeners.push(listener);},removeEventListener:()=>undefined}) as unknown as MediaQueryList;
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();window.matchMedia=defaultMedia;});

function mount(built:Record<string,number>=everything,selected:string|null=null,orbit=true){
  const onSelect=vi.fn(),onFallback=vi.fn();
  const element=(chosen:string|null)=><PlanetDiorama planetId="planet-a" planet={planetSnapshot().system.planet} levels={built} selected={chosen} orbit={orbit} onSelect={onSelect} onFallback={onFallback}/>;
  const view=render(element(selected));step(0);expect(onFallback).not.toHaveBeenCalled();
  return {...view,onSelect,choose:(id:string|null)=>{view.rerender(element(id));step(0);}};
}
const scene=()=>gpu.scene as THREE.Scene;
const meshes=(match:(mesh:THREE.Mesh)=>boolean)=>{const list:THREE.Mesh[]=[];scene().updateMatrixWorld(true);scene().traverse(object=>{if(object instanceof THREE.Mesh&&match(object))list.push(object);});return list;};
const ofBuilding=(id:string)=>meshes(mesh=>mesh.userData.id===id);
const markers=()=>meshes(mesh=>mesh.material instanceof THREE.MeshBasicMaterial&&mesh.material.color.getHex()===CYAN&&!mesh.userData.id);
/** Canvas pixel of a point of the scene, through the camera that drew it. */
const pixel=(point:THREE.Vector3)=>{const camera=gpu.camera as THREE.OrthographicCamera;camera.updateMatrixWorld(true);const p=point.clone().project(camera);return {x:(p.x+1)/2*size.w,y:(1-p.y)/2*size.h};};
const corners=(list:THREE.Mesh[])=>list.flatMap(mesh=>{const at=mesh.geometry.getAttribute('position');return Array.from({length:at.count},(_,i)=>pixel(new THREE.Vector3().fromBufferAttribute(at,i).applyMatrix4(mesh.matrixWorld)));});
const canvas=()=>document.querySelector('canvas')!;
const press=(x:number,y:number,toX=x,toY=y)=>{const at=(clientX:number,clientY:number)=>({clientX,clientY,pointerId:1,button:0,pointerType:'mouse'});fireEvent.pointerDown(canvas(),at(x,y));if(toX!==x||toY!==y)fireEvent.pointerMove(canvas(),at(toX,toY));fireEvent.pointerUp(canvas(),at(toX,toY));};
/** A pixel of the canvas where a ray meets the building before anything else that can be selected. */
const spotOn=(id:string)=>{
  const camera=gpu.camera as THREE.OrthographicCamera,all=meshes(mesh=>!!mesh.userData.id),ray=new THREE.Raycaster();
  for(const {x,y} of corners(ofBuilding(id)))for(const dy of [0,2,-2]){ray.setFromCamera(new THREE.Vector2(x/size.w*2-1,1-(y+dy)/size.h*2),camera);if(ray.intersectObjects(all,false)[0]?.object.userData.id===id)return {x,y:y+dy};}
  throw new Error(`${id} cannot be seen`);
};

describe('normal framing',()=>{
  const inside=(name:string,points:{x:number;y:number}[])=>{
    expect(points.length,name).toBeGreaterThan(0);
    const box={left:Math.min(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),right:size.w-Math.max(...points.map(p=>p.x)),bottom:size.h-Math.max(...points.map(p=>p.y))};
    for(const [side,gap] of Object.entries(box))expect(gap,`${name}: space left at the ${side} of ${size.w}x${size.h}`).toBeGreaterThan(0);
  };
  // Half of the lot with the frame that marks the selected one.
  const lotEdge=(x:number,z:number)=>[-1.655,1.655].flatMap(dx=>[-1.455,1.455].map(dz=>pixel(new THREE.Vector3(x+dx,0,z+dz))));
  const check=(built:Record<string,number>,orbit:boolean)=>{
    const view=mount(built,orbit?'orbital_shipyard':null,orbit);
    for(const {id,x,z} of groundPlan(dioramaBuildings('planet-a',built)).lots)inside(`lot of ${id}`,lotEdge(x,z));
    if(orbit)inside('reticle',corners(markers()));
    // The moving parts reach their highest at different moments.
    for(const seconds of [0,.4,1,2,3,5]){step(seconds);for(const id of Object.keys(built))inside(id,corners(ofBuilding(id)));}
    view.unmount();
  };
  for(const [w,h] of [[703,376],[372,181]])it(`holds every lot with its building and the station at ${w}x${h}`,()=>{size={w,h};check(everything,true);});
  for(const [w,h] of [[646,245],[372,169]])it(`holds the six defences at ${w}x${h}`,()=>{size={w,h};check(levels(DEFENSES,6),false);});
});

describe('selection in the scene',()=>{
  it('selects the building under a click and nothing on bare ground',()=>{
    const {onSelect}=mount();
    for(const id of ['storage_depot','military_lab','orbital_shipyard']){const {x,y}=spotOn(id);press(x,y);expect(onSelect).toHaveBeenLastCalledWith(id);}
    expect(onSelect).toHaveBeenCalledTimes(3);press(size.w-4,size.h-4);expect(onSelect).toHaveBeenCalledTimes(3);
  });
  it('takes a click anywhere in the area of the station, also between its parts, only while it is built',()=>{
    const gap=()=>pixel(onView(STATION.u+STATION.halfWidth-.1,STATION.v+STATION.halfHeight-.1)),past=()=>pixel(onView(STATION.u+STATION.halfWidth+.2,STATION.v+STATION.halfHeight-.1));
    const first=mount();const {x,y}=gap(),ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(x/size.w*2-1,1-y/size.h*2),gpu.camera as THREE.OrthographicCamera);
    expect(ray.intersectObjects(meshes(mesh=>!!mesh.userData.id),false)).toEqual([]);
    press(x,y);expect(first.onSelect.mock.calls).toEqual([['orbital_shipyard']]);
    press(past().x,past().y);expect(first.onSelect).toHaveBeenCalledTimes(1);first.unmount();
    const second=mount(levels(COLONY));press(gap().x,gap().y);expect(second.onSelect).not.toHaveBeenCalled();
  });
  it('does not select at the end of a drag, and forgives a small slip',()=>{
    const {onSelect}=mount(),{x,y}=spotOn('storage_depot');
    press(x-30,y,x,y);expect(onSelect).not.toHaveBeenCalled();
    act(()=>{fireEvent.click(screen.getByRole('button',{name:'Restaurar visão'}));});step(0);
    press(x-3,y,x,y);expect(onSelect.mock.calls).toEqual([['storage_depot']]);
  });
  it('marks the station with a reticle of four corners that faces the viewer, and a building with a frame on its lot',()=>{
    const view=mount(everything,'orbital_shipyard'),bars=markers();expect(bars).toHaveLength(8);
    const camera=gpu.camera as THREE.OrthographicCamera,centre=pixel(onView(STATION.u,STATION.v));
    for(const bar of bars)expect(bar.quaternion.angleTo(camera.quaternion)).toBeLessThan(1e-6);
    const sides=bars.map(bar=>{const p=pixel(bar.position);return `${p.x>centre.x}:${p.y>centre.y}`;});expect(new Set(sides).size).toBe(4);
    view.choose('storage_depot');expect(markers()).toHaveLength(4);for(const bar of markers())expect(bar.position.y).toBeLessThan(.1);
    view.choose(null);expect(markers()).toHaveLength(0);
  });
  it('writes the name of the selected building over the scene',()=>{
    const view=mount(everything,'orbital_shipyard'),name=()=>document.querySelector('.planet-diorama-controls strong')?.textContent;
    expect(name()).toBe('Estaleiro orbital');view.choose('storage_depot');expect(name()).toBe('Armazém planetário');view.choose(null);expect(name()).toBeUndefined();
  });
});

describe('life of the scene',()=>{
  const pose=()=>JSON.stringify(meshes(mesh=>!!mesh.userData.id).map(mesh=>mesh.matrixWorld.elements));
  it('moves the buildings, and holds them still with reduced motion',()=>{
    const moving=mount();const start=pose();expect(step(1)).toBe(1);expect(pose()).not.toBe(start);expect(frames).toHaveLength(1);moving.unmount();
    matching=['prefers-reduced-motion'];frames=[];mount();expect(gpu.renders).toBeGreaterThan(0);
    const still=pose();expect(frames).toHaveLength(0);step(1);expect(pose()).toBe(still);
    // The preference can change while the scene is open.
    matching=[];act(()=>mediaListeners.forEach(listener=>listener()));step(1);expect(pose()).not.toBe(still);
  });
  it('stops drawing while a tab or a low window hides it',()=>{
    mount();expect(frames).toHaveLength(1);size={w:0,h:0};step(1);expect(frames).toHaveLength(0);
  });
  it('frees the sky with the scene, and has none over the defences',()=>{
    const sky=()=>meshes(mesh=>mesh.renderOrder===-1);
    const {unmount}=mount();expect(sky()).toHaveLength(1);
    const freed=vi.fn();sky()[0].geometry.addEventListener('dispose',freed);(sky()[0].material as THREE.Material).addEventListener('dispose',freed);
    // The context goes back too: a browser keeps only some of them.
    const lost=gpu.lost;expect(freed).not.toHaveBeenCalled();unmount();expect(freed).toHaveBeenCalledTimes(2);expect(gpu.lost).toBe(lost+1);
    mount(levels(DEFENSES),null,false);expect(sky()).toHaveLength(0);
  });
});

describe('the scene in its views',()=>{
  const catalog={...rawCatalog,technologies:[]} as unknown as Catalog;
  function open(view:'development'|'defense'){
    const state=planetSnapshot();state.districts=levels(['ore_extractor','storage_depot','orbital_shipyard']);
    const names=[...COLONY,'orbital_shipyard'].map(id=>({...catalog.districts[0],id,name:id,requires:[]}));
    const guns=DEFENSES.map(id=>({id,name:id,description:'',category:'Defense',cost:{},requires:[],kind:'structure',duration:30,industrial_requirement:1,level_requires:{},hull_points:100,damage:1,shield:0,energy_consumption:1,workforce:1,modifiers:{},ammunition:null,missile_range:0}));
    gpu.universe={players:[],buildings:[],defenses:{inventory:{units:[],queue:[],ammunition:{}},options:guns.map(gun=>({id:gun.id,count:1,cost:{},duration:30,requirements:[]})),repairs:[],operational:1,battles:[],strikes:[]}};
    const context={state,catalog:{...catalog,districts:names,defenses:guns},activePlanetId:'planet-a',execute:vi.fn(),busy:false,setFeedback:vi.fn()};
    render(<MemoryRouter><Routes><Route element={<Outlet context={context}/>}><Route path="/" element={view==='development'?<DevelopmentView/>:<DefenseView/>}/></Route></Routes></MemoryRouter>);step(0);
  }
  it('shows the orbit in Instalações, where a click on the station opens its detail, and only the ground in Defesas',()=>{
    open('development');expect(screen.getByRole('region',{name:'Superfície e órbita do planeta'})).toBeInTheDocument();
    const {x,y}=spotOn('orbital_shipyard');press(x,y);expect(screen.getByRole('heading',{name:'orbital_shipyard'})).toBeInTheDocument();
    cleanup();open('defense');expect(screen.getByRole('region',{name:'Superfície planetária'})).toBeInTheDocument();
  });
  // Which of the two is visible is a matter of the style sheets, which jsdom does not apply; the switch and what it marks are checked here.
  it('switches between scene and list in Instalações without building the scene again',()=>{
    open('development');const surface=document.querySelector('.ux-surface')!,drawn=canvas(),choice=within(screen.getByRole('group',{name:'Cena ou lista'}));
    expect(surface).toHaveAttribute('data-short-panel','scene');
    fireEvent.click(choice.getByRole('button',{name:'Lista'}));expect(surface).toHaveAttribute('data-short-panel','list');expect(choice.getByRole('button',{name:'Lista'})).toHaveAttribute('aria-pressed','true');
    fireEvent.click(choice.getByRole('button',{name:'Cena'}));expect(surface).toHaveAttribute('data-short-panel','scene');
    fireEvent.change(screen.getByRole('combobox'),{target:{value:'production'}});expect(surface).toHaveAttribute('data-short-panel','list');
    expect(canvas()).toBe(drawn);
  });
  it('gives the scene of Defesas its own tab only in a low phone window, and keeps it through a resize',()=>{
    open('defense');const tabs=()=>within(screen.getByRole('tablist',{name:'Instalação defensiva'})).getAllByRole('tab').map(tab=>tab.textContent),panel=()=>document.querySelector('[data-mobile-panel]')!.getAttribute('data-mobile-panel');
    expect(tabs()).toEqual(['Catálogo','Detalhe e construção']);expect(panel()).toBe('models');const drawn=canvas();
    const resize=(low:boolean)=>{matching=low?['max-height: 800px']:[];act(()=>mediaListeners.forEach(listener=>listener()));};
    resize(true);expect(tabs()).toEqual(['Cena','Catálogo','Detalhe e construção']);expect(panel()).toBe('scene');
    fireEvent.click(screen.getByRole('tab',{name:'Catálogo'}));expect(panel()).toBe('models');fireEvent.click(screen.getByRole('tab',{name:'Cena'}));expect(panel()).toBe('scene');
    resize(false);expect(panel()).toBe('models');expect(canvas()).toBe(drawn);
  });
});
