import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ShipLabRenderer} from '../frontend/src/shipgeometrylab/ShipLabRenderer';
import {DEFAULT_SHIP_SETTINGS} from '../frontend/src/shipgeometrylab/shipLabTypes';
import {OrbitalSystemRenderer} from '../frontend/src/galaxy/OrbitalSystemRenderer';
import {FLEET_DESIGNS} from '../frontend/src/shipgeometrylab/FleetStudy';

// jsdom has no WebGL: the renderer is a stand-in that tells what was given back.
const gpu=vi.hoisted(()=>({freed:[] as string[]}));
vi.mock('three',async original=>({...await original<typeof import('three')>(),WebGLRenderer:class{domElement=document.createElement('canvas');info={autoReset:true,reset(){},render:{},memory:{}};setPixelRatio(){}setSize(){}setClearColor(){}setRenderTarget(){}render(){}dispose(){gpu.freed.push('dispose');}forceContextLoss(){gpu.freed.push('context');}}}));
beforeEach(()=>{gpu.freed.length=0;vi.stubGlobal('requestAnimationFrame',()=>1);vi.stubGlobal('cancelAnimationFrame',()=>undefined);});
afterEach(()=>{vi.unstubAllGlobals();document.body.innerHTML='';});
const host=()=>document.body.appendChild(document.createElement('div')),nothing=()=>undefined;
it.each([
 ['a ship',()=>new ShipLabRenderer(host(),DEFAULT_SHIP_SETTINGS,nothing,FLEET_DESIGNS[0].id)],
 ['the orbits of a system',()=>new OrbitalSystemRenderer(host(),nothing,nothing,nothing)],
])('the view of %s gives its WebGL context back when it closes',(_,open)=>{const view=open();expect(gpu.freed).toEqual([]);view.dispose();expect(gpu.freed).toEqual(['dispose','context']);expect(document.querySelector('canvas')).toBeNull();});
