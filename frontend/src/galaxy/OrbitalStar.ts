import * as THREE from 'three';
import {SHIP_PIXEL_PALETTE} from '../shipgeometrylab/ShipPixelPipeline';

// Replace three nonstellar/duplicate swatches only in the orbital scene; keep 48 colors.
export const ORBITAL_PALETTE=SHIP_PIXEL_PALETTE.map((color,i)=>i===22?'#633333':i===46?'#b56847':i===47?'#e49a69':color);
import {stellarAppearance,stellarSurface,starClusterLayout} from './galaxyVisuals';

/** Local stellar material; the shared low-resolution palette/dither pass remains unchanged. */
export function createOrbitalStar(seed:string,stellarClass:string,visualScale=1){
 const appearance=stellarAppearance(stellarClass);
 const texture=new THREE.DataTexture(stellarSurface(seed),96,48,THREE.RGBAFormat);
 texture.minFilter=texture.magFilter=THREE.NearestFilter;texture.needsUpdate=true;
 const material=new THREE.ShaderMaterial({
  uniforms:{surface:{value:texture},color:{value:new THREE.Color(appearance.color)}},
  vertexShader:`varying vec2 vUv;varying vec3 vNormal;varying vec3 vView;
   void main(){vUv=uv;vNormal=normalize(normalMatrix*normal);vec4 view=modelViewMatrix*vec4(position,1.0);vView=-view.xyz;gl_Position=projectionMatrix*view;}`,
  fragmentShader:`precision highp float;uniform sampler2D surface;uniform vec3 color;varying vec2 vUv;varying vec3 vNormal;varying vec3 vView;
   void main(){float cell=texture2D(surface,vUv).r*3.0;
    float limb=floor(pow(max(dot(normalize(vNormal),normalize(vView)),0.0),0.4)*3.99);
    float level=clamp(floor(cell*0.7+limb*0.3+0.25),0.0,3.0);
    gl_FragColor=vec4(color*(0.22+level*0.24),1.0);}`,
  toneMapped:false,
 });
 const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,32,24),material);
 const radius=appearance.radius*THREE.MathUtils.clamp(Number.isFinite(visualScale)?visualScale:1,.75,1.5);mesh.scale.setScalar(radius);
 return {mesh,radius,dispose(){texture.dispose();material.dispose();mesh.geometry.dispose();}};
}

/** All the stars of a system. One star keeps its size and place; several are smaller and share a disc that faces the
 *  camera, so no view puts one in front of another. `orbitBase` is where the planetary orbits start to count and
 *  `clearance` is what the camera keeps free around the disc for a planet that passes in front of it. */
export function createOrbitalStars(seed:string,stellarClasses:readonly string[],visualScale=1){
 const stars=stellarClasses.map((type,i)=>createOrbitalStar(i?`${seed}:${i}`:seed,type,visualScale)),root=new THREE.Group(),several=stars.length>1;
 const sizes=stars.map((star,i)=>several?star.radius*(i?.5:.66):star.radius),layout=starClusterLayout(sizes);
 stars.forEach((star,i)=>{star.mesh.scale.setScalar(sizes[i]);star.mesh.position.set(layout.points[i].x,layout.points[i].y,0);root.add(star.mesh);});
 return {root,main:stars[0].mesh,meshes:stars.map(star=>star.mesh),sizes,radius:layout.radius,orbitBase:layout.radius+(several?.6:0),clearance:several?.66:0,
  update(time:number,camera:THREE.Camera){stars.forEach(star=>{star.mesh.rotation.y=time*.006;});if(several)root.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),time*.02));},
  dispose(){stars.forEach(star=>star.dispose());root.clear();}};
}
