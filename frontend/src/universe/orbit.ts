import * as THREE from 'three';
import {seedNumber} from '../planetlab/planetGenerator';

/** The colony camera never turns, so the sky can be laid out on its view plane: `u` to the right and `v` up, in scene units, from the
 *  colony centre. `LIMB` is the edge of the planet on that plane; past it there is only space. */
export const VIEW={centre:new THREE.Vector3(-.75,.4,-.75),right:new THREE.Vector3(Math.SQRT1_2,0,-Math.SQRT1_2),up:new THREE.Vector3(-.35355,.86603,-.35355),toward:new THREE.Vector3(.61237,.5,.61237)};
export const LIMB={u:3.5,v:-6.6,radius:14};
/** Height of a point over the limb: negative on the planet, positive in space. */
export const overLimb=(u:number,v:number)=>Math.hypot(u-LIMB.u,v-LIMB.v)-LIMB.radius;
export const onView=(u:number,v:number,toward=0)=>VIEW.centre.clone().addScaledVector(VIEW.right,u).addScaledVector(VIEW.up,v).addScaledVector(VIEW.toward,toward);
export function viewOf(point:THREE.Vector3) { const d=point.clone().sub(VIEW.centre);return {u:d.dot(VIEW.right),v:d.dot(VIEW.up)}; }

/** Where the shipyard floats: the middle of the station, past the limb and far above the roofs. */
export const STATION={u:-8,v:4.6,toward:4,height:2.07,halfWidth:2.15,halfHeight:1.6};
/** Normal framing with the station and the whole colony: centre on the view plane, half height, and the least half width. */
export const FRAME={u:.1,v:1,extent:5.4,reach:10.4};

/** Air glow along the limb and the stars beyond it, as one unlit mesh drawn before everything else. */
export function createSky(seed:string,air:THREE.ColorRepresentation) {
  const positions:number[]=[],colours:number[]=[],space=new THREE.Color('#0c1224'),glow=new THREE.Color(air);
  const push=(u:number,v:number,c:THREE.Color)=>{positions.push(u,v,0);colours.push(c.r,c.g,c.b);};
  // Bands from the haze under the horizon to the dark: radius offset and share of glow.
  const bands=[[-.8,.5],[-.05,.8],[.1,.85],[.24,.5],[.6,.2],[1.3,0]] as const,STEPS=160;
  const tone=(share:number)=>space.clone().lerp(glow,share),at=(angle:number,offset:number):[number,number]=>[LIMB.u+Math.cos(angle)*(LIMB.radius+offset),LIMB.v+Math.sin(angle)*(LIMB.radius+offset)];
  for(let n=0;n<STEPS;n++)for(let k=0;k<bands.length-1;k++){
    const a=n/STEPS*Math.PI*2,b=(n+1)/STEPS*Math.PI*2,[r0,s0]=bands[k],[r1,s1]=bands[k+1],c0=tone(s0),c1=tone(s1);
    const p=at(a,r0),q=at(a,r1),r=at(b,r1),s=at(b,r0);
    push(...p,c0);push(...q,c1);push(...r,c1);push(...p,c0);push(...r,c1);push(...s,c0);
  }
  let state=seedNumber(`${seed}:sky`);
  const rnd=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const tints=['#f4fbe8','#9fd4ea','#6f8fae','#ffd166','#c9b6f2'].map(hex=>new THREE.Color(hex));
  for(let n=0;n<520;n++){
    const u=-26+rnd()*56,v=-6+rnd()*26,half=rnd()<.12?.07:.035,tint=tints[Math.floor(rnd()*tints.length)];
    if(overLimb(u,v)<.7)continue;
    push(u-half,v-half,tint);push(u+half,v+half,tint);push(u-half,v+half,tint);push(u-half,v-half,tint);push(u+half,v-half,tint);push(u+half,v+half,tint);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
  const material=new THREE.MeshBasicMaterial({vertexColors:true,depthTest:false,depthWrite:false,side:THREE.DoubleSide});
  const mesh=new THREE.Mesh(geometry,material);mesh.renderOrder=-1;mesh.frustumCulled=false;
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(VIEW.right,VIEW.up,VIEW.toward));mesh.position.copy(VIEW.centre);
  return {mesh,dispose:()=>{geometry.dispose();material.dispose();}};
}
