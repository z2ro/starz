import * as THREE from 'three';

/** A small voxel canvas that becomes one lit mesh plus one unlit mesh for lamps and windows. */
export class Voxels {
  private readonly cells=new Map<number,number>();
  private static readonly GLOW=1<<24;
  constructor(readonly sx:number,readonly sy:number,readonly sz:number,readonly size:number) {}
  private key(x:number,y:number,z:number) { return (y*this.sz+z)*this.sx+x; }
  private inside(x:number,y:number,z:number) { return x>=0&&y>=0&&z>=0&&x<this.sx&&y<this.sy&&z<this.sz; }
  has(x:number,y:number,z:number) { return this.inside(x,y,z)&&this.cells.has(this.key(x,y,z)); }
  set(x:number,y:number,z:number,color:number,glow=false) { if(this.inside(x,y,z))this.cells.set(this.key(x,y,z),color|(glow?Voxels.GLOW:0)); }
  clear(x:number,y:number,z:number) { if(this.inside(x,y,z))this.cells.delete(this.key(x,y,z)); }
  /** Inclusive box. `pick` may vary the colour per voxel, for plating, stripes and rubble. */
  box(x0:number,y0:number,z0:number,x1:number,y1:number,z1:number,color:number|((x:number,y:number,z:number)=>number|null),glow=false) {
    for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const value=typeof color==='number'?color:color(x,y,z);
      if(value!==null)this.set(x,y,z,value,glow);
    }
  }
  /** Vertical cylinder; `r1` tapers it into a cone or a dome step. */
  cylinder(cx:number,cz:number,r0:number,y0:number,y1:number,color:number|((x:number,y:number,z:number)=>number|null),r1=r0,glow=false) {
    for(let y=y0;y<=y1;y++){
      const r=y1===y0?r0:r0+(r1-r0)*(y-y0)/(y1-y0);
      for(let z=Math.floor(cz-r);z<=Math.ceil(cz+r);z++)for(let x=Math.floor(cx-r);x<=Math.ceil(cx+r);x++){
        if((x-cx)**2+(z-cz)**2>r*r+.25)continue;
        const value=typeof color==='number'?color:color(x,y,z);
        if(value!==null)this.set(x,y,z,value,glow);
      }
    }
  }
  /** Only faces that touch empty space are emitted, so a solid block costs its surface, not its volume. */
  geometry(glow:boolean) {
    const positions:number[]=[],normals:number[]=[],colors:number[]=[],tint=new THREE.Color();
    const faces:[number,number,number,number[][]][]=[
      [1,0,0,[[1,0,0],[1,1,0],[1,1,1],[1,0,1]]],[-1,0,0,[[0,0,1],[0,1,1],[0,1,0],[0,0,0]]],
      [0,1,0,[[0,1,0],[0,1,1],[1,1,1],[1,1,0]]],[0,-1,0,[[0,0,1],[0,0,0],[1,0,0],[1,0,1]]],
      [0,0,1,[[1,0,1],[1,1,1],[0,1,1],[0,0,1]]],[0,0,-1,[[0,0,0],[0,1,0],[1,1,0],[1,0,0]]],
    ];
    for(const [key,value] of this.cells){
      if(!!(value&Voxels.GLOW)!==glow)continue;
      const x=key%this.sx,z=Math.floor(key/this.sx)%this.sz,y=Math.floor(key/this.sx/this.sz);
      tint.set(value&0xffffff);
      for(const [nx,ny,nz,corners] of faces){
        if(this.has(x+nx,y+ny,z+nz))continue;
        for(const i of [0,1,2,0,2,3]){
          const c=corners[i];
          positions.push((x+c[0]-this.sx/2)*this.size,(y+c[1])*this.size,(z+c[2]-this.sz/2)*this.size);
          normals.push(nx,ny,nz);colors.push(tint.r,tint.g,tint.b);
        }
      }
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    return geometry;
  }
}

export type Model={group:THREE.Group;animate:(time:number)=>void;dispose:()=>void};
// One voxel is about two art pixels at the default zoom: fine enough for shape, coarse enough to survive the pixel filter.
export const VOXEL=.09;
/** Cheap repeatable noise, so plating looks hand-placed and never flickers between rebuilds. */
const speck=(x:number,y:number,z:number)=>{const n=Math.sin(x*12.9898+y*78.233+z*37.719)*43758.5453;return n-Math.floor(n);};
export const AMBER=0xffd166,MOLTEN=0xff8a3a,STEEL=0x6f8fae,STEEL_LIGHT=0xb3c4c9;
/** Lot edge by category, the same colour roles the interface uses. */
export const TRIM={industry:0xd9632b,energy:0xe8b23a,civil:0x78a04a,science:0x8a6fd1,orbit:0x3aa3a8,military:0xc0453f};
export const IVORY=0xe4dfc9,IVORY_DARK=0xb9b39c,GRAPHITE=0x2f3a47,GRAPHITE_LIGHT=0x4d5c6b,CYAN=0x9be7dc,WHITE=0xf4fbe8;

export function assemble(id:string,parts:{voxels:Voxels;pivot?:THREE.Vector3}[]) {
  const group=new THREE.Group(),lit=new THREE.MeshLambertMaterial({vertexColors:true,flatShading:true}),glow=new THREE.MeshBasicMaterial({vertexColors:true});
  const geometries:THREE.BufferGeometry[]=[],holders:THREE.Group[]=[];
  for(const part of parts){
    const holder=new THREE.Group();if(part.pivot)holder.position.copy(part.pivot);
    for(const emissive of [false,true]){
      const geometry=part.voxels.geometry(emissive);geometries.push(geometry);
      if(!geometry.getAttribute('position').count)continue;
      const mesh=new THREE.Mesh(geometry,emissive?glow:lit);mesh.castShadow=!emissive;mesh.receiveShadow=!emissive;mesh.userData.id=id;holder.add(mesh);
    }
    group.add(holder);holders.push(holder);
  }
  return {group,holders,dispose:()=>{geometries.forEach(g=>g.dispose());lit.dispose();glow.dispose();}};
}

/** The shared lot: graphite foundation, ceramic deck with seams, an edge in the category colour and four corner beacons. */
export function lot(selected:boolean,trim:number) {
  const v=new Voxels(30,36,26,VOXEL),accent=selected?0x83e5e5:0xffd166;
  v.box(0,0,0,29,0,25,GRAPHITE);
  v.box(1,1,1,28,1,24,(x,_,z)=>x%7===0||z%6===0?IVORY_DARK:speck(x,0,z)>.9?WHITE:IVORY);
  v.box(0,1,0,29,1,25,(x,_,z)=>x>0&&x<29&&z>0&&z<25?null:(x+z)%6<4?trim:GRAPHITE);
  for(const [x,z] of [[0,0],[29,0],[0,25],[29,25]]){v.box(x,2,z,x,3,z,GRAPHITE_LIGHT);v.set(x,4,z,accent,true);}
  return v;
}

/** Ferrite extractor: three pylons hold an emitter over the bore and a plasma lance cuts down into it, ringed by a field
 *  stabiliser. A control capsule, sealed ore canisters and a hauler drone complete the site. */
function oreExtractor(selected:boolean):Model {
  const ORANGE=0xf29a38,ORANGE_DARK=0xd9632b,cxr=10,czr=10,v=lot(selected,ORANGE_DARK);
  // Bore: graphite collar around a molten throat.
  v.cylinder(cxr,czr,5,2,2,GRAPHITE);v.cylinder(cxr,czr,3.4,2,2,MOLTEN,3.4,true);v.cylinder(cxr,czr,1.6,2,2,WHITE,1.6,true);
  // Three ceramic pylons lean in to meet at the emitter head.
  for(const angle of [Math.PI/2,Math.PI*7/6,Math.PI*11/6])for(let y=2;y<=21;y++){
    const reach=6.2-(y-2)*.2,x=Math.round(cxr+Math.cos(angle)*reach),z=Math.round(czr+Math.sin(angle)*reach);
    v.box(x,y,z,x+1,y,z+1,y===2||y===3?GRAPHITE:y>=7&&y<=13?(y===10?ORANGE_DARK:ORANGE):y%5===0?IVORY_DARK:IVORY);
  }
  v.cylinder(cxr+.5,czr+.5,3,21,24,(_,y)=>y===22?GRAPHITE:ORANGE);v.cylinder(cxr+.5,czr+.5,2,25,25,IVORY);
  v.box(cxr,26,czr,cxr,29,czr,GRAPHITE_LIGHT);v.set(cxr,30,czr,CYAN,true);
  // Control capsule: ceramic shell, lit visor on both visible sides, hatch, and a dish on the roof.
  v.box(18,2,4,27,2,11,GRAPHITE);v.box(18,3,4,27,8,11,IVORY);v.box(19,9,5,26,9,10,ORANGE);v.box(21,9,5,24,9,10,WHITE);
  for(const [x,z] of [[18,4],[27,4],[18,11],[27,11]])v.clear(x,8,z);
  v.box(19,6,11,26,6,11,CYAN,true);v.box(27,6,5,27,6,10,CYAN,true);v.box(22,3,11,23,5,11,GRAPHITE);v.box(18,4,4,27,4,11,(x,_,z)=>x===18||x===27||z===4||z===11?ORANGE_DARK:null);
  v.box(24,10,6,24,12,6,GRAPHITE_LIGHT);v.box(23,13,5,25,13,7,IVORY);v.set(24,14,6,MOLTEN,true);
  // Energy conduit set into the deck, from the capsule to the bore.
  v.box(15,1,8,18,1,8,CYAN,true);v.box(15,1,8,15,1,10,CYAN,true);
  // Sealed ore canisters with a glowing fill band.
  for(const [x,z,h] of [[19,18,6],[24,18,7],[21.5,22,5]]){v.cylinder(x,z,1.9,2,1+h,(_,y)=>y===2?GRAPHITE:GRAPHITE_LIGHT);v.cylinder(x,z,1.9,3+Math.floor(h/3),3+Math.floor(h/3),MOLTEN,1.9,true);v.cylinder(x,z,1.9,2+h,2+h,ORANGE);}
  // Hauler pad: painted target on the deck.
  v.cylinder(8,20,3.6,1,1,ORANGE_DARK);v.cylinder(8,20,2.6,1,1,IVORY);v.cylinder(8,20,1,1,1,ORANGE_DARK);
  // Moving parts: the plasma lance, the stabiliser ring around it, and the drone hovering over its pad.
  const lance=new Voxels(4,20,4,VOXEL);lance.box(1,0,1,2,18,2,(_,y)=>y%3===0?WHITE:CYAN,true);
  // The ring is unlit-bright and wider than the pylons, so it reads against them from any side.
  const ring=new Voxels(16,2,16,VOXEL);ring.cylinder(7.5,7.5,7.4,0,1,(x,_,z)=>(x-7.5)**2+(z-7.5)**2<33?null:(Math.atan2(z-7.5,x-7.5)+Math.PI)%(Math.PI/3)<.55?WHITE:MOLTEN,7.4,true);
  const drone=new Voxels(6,4,6,VOXEL);drone.box(1,1,1,4,2,4,GRAPHITE_LIGHT);drone.box(2,3,2,3,3,3,IVORY);drone.box(0,1,0,5,1,5,(x,_,z)=>(x===0||x===5)&&(z===0||z===5)?GRAPHITE:null);drone.box(2,0,2,3,0,3,CYAN,true);drone.set(4,2,4,MOLTEN,true);
  const at=(x:number,y:number,z:number)=>new THREE.Vector3((x-15)*VOXEL,y*VOXEL,(z-13)*VOXEL);
  const built=assemble('ore_extractor',[{voxels:v},{voxels:lance,pivot:at(cxr+.5,3,czr+.5)},{voxels:ring,pivot:at(cxr+.5,12,czr+.5)},{voxels:drone,pivot:at(8.5,7,20.5)}]);
  const [,beam,halo,hauler]=built.holders,haloY=halo.position.y,haulerY=hauler.position.y;
  return {group:built.group,dispose:built.dispose,animate:time=>{
    beam.rotation.y=time*3;beam.scale.set(1+Math.sin(time*9)*.12,1,1+Math.sin(time*9)*.12);
    halo.rotation.y=-time*.9;halo.position.y=haloY+Math.sin(time*1.1)*.4;
    hauler.position.y=haulerY+Math.sin(time*1.7)*.07;hauler.rotation.y=Math.sin(time*.4)*.5;
  }};
}

export type Paint=number|((x:number,y:number,z:number)=>number|null);
/** Lot coordinates to scene units, for the pivot of a moving part. */
export const at=(x:number,y:number,z:number)=>new THREE.Vector3((x-15)*VOXEL,y*VOXEL,(z-13)*VOXEL);
/** Ceramic module with a lit visor on the two sides the camera sees, a hatch and a coloured roof. */
export function capsule(v:Voxels,x0:number,z0:number,x1:number,z1:number,top:number,roof:number,visor=CYAN) {
  v.box(x0,2,z0,x1,2,z1,GRAPHITE);v.box(x0,3,z0,x1,top,z1,IVORY);
  for(const [x,z] of [[x0,z0],[x1,z0],[x0,z1],[x1,z1]])v.clear(x,top,z);
  v.box(x0+1,top+1,z0+1,x1-1,top+1,z1-1,roof);
  v.box(x0+1,top-2,z1,x1-1,top-2,z1,visor,true);v.box(x1,top-2,z0+1,x1,top-2,z1-1,visor,true);
  const mid=Math.floor((x0+x1)/2);v.box(mid,3,z1,mid+1,Math.min(5,top-3),z1,GRAPHITE);
}
export function dish(v:Voxels,x:number,y:number,z:number,glow:number) {
  v.box(x,y,z,x,y+2,z,GRAPHITE_LIGHT);v.box(x-1,y+3,z-1,x+1,y+3,z+1,IVORY);v.set(x,y+4,z,glow,true);
}
/** Upright tank: dark foot, body, a lit level band and a domed cap. */
export function tank(v:Voxels,cx:number,cz:number,r:number,top:number,body:Paint,band:number) {
  v.cylinder(cx,cz,r,2,top,typeof body==='number'?(_,y)=>y===2?GRAPHITE:body:body);
  const level=Math.round((2+top)/2);v.cylinder(cx,cz,r,level,level,band,r,true);
  v.cylinder(cx,cz,r,top+1,top+2,IVORY,r*.45);
}
export function sphere(v:Voxels,cx:number,cy:number,cz:number,r:number,color:Paint,glow=false) {
  for(let dy=-r;dy<=r;dy++){const rr=Math.sqrt(r*r-dy*dy);if(rr>=.5)v.cylinder(cx,cz,rr,cy+dy,cy+dy,color,rr,glow);}
}
/** Flat ring of voxels around the centre of its own small grid, for halos and orbiting parts. */
export function hoop(size:number,radius:number,width:number,color:Paint,glow=true) {
  const part=new Voxels(size,1,size,VOXEL),c=(size-1)/2,inner=(radius-width)**2;
  part.cylinder(c,c,radius,0,0,(x,y,z)=>(x-c)**2+(z-c)**2<inner?null:typeof color==='number'?color:color(x,y,z),radius,glow);
  return part;
}
function flame() {
  const part=new Voxels(3,5,3,VOXEL);
  part.box(0,0,0,2,1,2,MOLTEN,true);part.box(1,2,1,1,3,1,AMBER,true);part.set(1,4,1,WHITE,true);part.clear(0,1,0);part.clear(2,1,2);
  return part;
}

/** Civil district: a ribbed habitat dome, a residential spire with lit floors and a garden court. */
function civilDistrict(selected:boolean):Model {
  const v=lot(selected,TRIM.civil);
  v.cylinder(10,13,7.6,2,2,GRAPHITE);
  for(let y=0;y<=7;y++)v.cylinder(10,13,Math.sqrt(49-y*y),3+y,3+y,(x,yy,z)=>x===10||z===13||yy===6?IVORY:0x3aa3a8);
  v.box(19,2,4,26,2,11,GRAPHITE);v.box(19,3,4,26,22,11,(_,y)=>y%4===0?IVORY_DARK:IVORY);
  for(let y=5;y<=21;y+=4){v.box(20,y,11,25,y+1,11,x=>x%3===2?null:AMBER,true);v.box(26,y,5,26,y+1,10,(_,__,z)=>z%3===1?null:AMBER,true);}
  v.box(20,23,5,25,23,10,TRIM.civil);v.box(22,24,7,23,28,8,GRAPHITE_LIGHT);
  v.box(19,2,16,27,2,23,0x4b8743);
  for(const [x,z] of [[20,17],[24,18],[22,21],[26,22]]){v.box(x,3,z,x,4,z,0x7a4638);v.cylinder(x,z,1.3,5,6,0x5f8a4c);v.set(x,7,z,0x78a04a);}
  const built=assemble('civil_district',[{voxels:v},{voxels:hoop(11,5,1.4,(x,_,z)=>(x+z)%4<2?0xa9e36a:WHITE),pivot:at(23,26,8)}]);
  const halo=built.holders[1],y=halo.position.y;
  return {group:built.group,dispose:built.dispose,animate:time=>{halo.rotation.y=time*.7;halo.position.y=y+Math.sin(time*1.2)*.08;}};
}

/** Solar field: two tracking rows of panels and a collector spire with a charged core. */
function solarField(selected:boolean):Model {
  const v=lot(selected,TRIM.energy);
  v.cylinder(5.5,5.5,2.6,2,3,GRAPHITE);v.box(5,4,5,6,15,6,(_,y)=>y%5===0?TRIM.energy:IVORY);v.cylinder(5.5,5.5,1.8,16,16,GRAPHITE);
  const row=()=>{const part=new Voxels(26,2,7,VOXEL);for(let i=0;i<3;i++){part.box(i*9,1,0,i*9+7,1,6,(x,_,z)=>(x-i*9)%4===3||z===3?0x5aa9d6:0x16294a);part.box(i*9,0,0,i*9+7,0,6,GRAPHITE_LIGHT);}return part;};
  for(const z of [13,21])for(const x of [6,15,24])v.box(x,2,z,x,5,z,GRAPHITE_LIGHT);
  v.box(6,1,9,6,1,12,AMBER,true);v.box(6,1,9,14,1,9,AMBER,true);
  const core=new Voxels(5,5,5,VOXEL);sphere(core,2,2,2,2,(x,y,z)=>x===2&&z===2||y===2?WHITE:AMBER,true);
  const built=assemble('solar_field',[{voxels:v},{voxels:row(),pivot:at(15,6,13)},{voxels:row(),pivot:at(15,6,21)},{voxels:core,pivot:at(6,17,6)}]);
  const [,a,b,orb]=built.holders;
  return {group:built.group,dispose:built.dispose,animate:time=>{a.rotation.x=b.rotation.x=.5+Math.sin(time*.35)*.14;orb.scale.setScalar(1+Math.sin(time*2.2)*.14);orb.rotation.y=time;}};
}

/** Materials processor: an arc furnace with a molten mouth, twin stacks and a casting line that runs hot billets to the rack. */
function processor(selected:boolean):Model {
  const v=lot(selected,TRIM.industry);
  v.box(3,2,3,14,2,13,GRAPHITE);v.box(3,3,3,14,12,13,(_,y)=>y===9?TRIM.industry:GRAPHITE_LIGHT);v.box(4,13,4,13,13,12,IVORY);
  v.box(5,4,13,12,6,13,MOLTEN,true);v.box(6,5,13,11,5,13,WHITE,true);v.box(14,4,5,14,6,11,MOLTEN,true);
  for(const [x,z,h] of [[6,6,25],[11,6,21]]){v.cylinder(x,z,1.6,14,h,(_,y)=>y%6===0?TRIM.industry:IVORY);v.cylinder(x,z,2.1,h+1,h+1,GRAPHITE);}
  v.box(7,2,14,10,2,23,GRAPHITE);v.box(7,2,14,7,2,23,GRAPHITE_LIGHT);v.box(10,2,14,10,2,23,GRAPHITE_LIGHT);
  v.box(17,2,15,27,2,23,GRAPHITE);v.box(18,3,16,26,3,22,(_,__,z)=>z%2?null:STEEL_LIGHT);v.box(19,4,17,25,4,21,(_,__,z)=>z%2?STEEL:null);
  capsule(v,19,4,26,10,8,TRIM.industry);
  const billet=new Voxels(2,1,3,VOXEL);billet.box(0,0,0,1,0,2,(_,__,z)=>z===1?WHITE:MOLTEN,true);
  const built=assemble('processor',[{voxels:v},{voxels:billet,pivot:at(9,3,15)}]);
  const hot=built.holders[1],z=hot.position.z;
  return {group:built.group,dispose:built.dispose,animate:time=>{hot.position.z=z+(time*.35%1)*8*VOXEL;}};
}

/** Volatile well: a siphon column wrapped in collector rings, a pressure sphere on legs and a flare. */
function volatileWell(selected:boolean):Model {
  const v=lot(selected,TRIM.industry),GAS=0xe8c170;
  v.cylinder(8,9,3.2,2,3,GRAPHITE);v.cylinder(8,9,1.6,4,23,(_,y)=>y%6===1?GAS:IVORY);v.cylinder(8,9,2.4,24,25,GRAPHITE);v.set(8,26,9,CYAN,true);
  for(const [x,z] of [[18,9],[24,9],[18,15],[24,15]])v.box(x,2,z,x,6,z,GRAPHITE_LIGHT);
  sphere(v,21,10,12,5,(_,y)=>y>12?WHITE:IVORY);v.cylinder(21,12,5,10,10,AMBER,5,true);v.cylinder(21,12,5,9,9,GAS);
  v.box(11,3,9,17,3,9,GRAPHITE_LIGHT);v.box(11,1,9,16,1,9,CYAN,true);
  tank(v,7,20,2.2,8,GRAPHITE_LIGHT,AMBER);tank(v,13,21,1.8,6,GRAPHITE_LIGHT,AMBER);
  v.box(24,2,21,25,10,22,GRAPHITE_LIGHT);
  const rings=[8,13,18].map(y=>({voxels:hoop(12,5.4,1.3,(x,_,z)=>(x+z)%5===0?WHITE:CYAN),pivot:at(8.5,y,9.5)}));
  const built=assemble('volatile_well',[{voxels:v},...rings,{voxels:flame(),pivot:at(25,11,22)}]);
  const [,r0,r1,r2,fire]=built.holders,base=[r0,r1,r2].map(r=>r.position.y);
  return {group:built.group,dispose:built.dispose,animate:time=>{
    [r0,r1,r2].forEach((ring,i)=>{ring.position.y=base[i]+Math.sin(time*1.4+i*1.6)*.14;ring.rotation.y=time*(i%2?-1:1)*.8;});
    fire.scale.set(1,1+Math.sin(time*11)*.25,1);
  }};
}

/** Fuel refinery: three graded tanks with lit gauges, a fractioning tower with walkways, a pipe run and a rack of fuel pods. */
function fuelRefinery(selected:boolean):Model {
  const v=lot(selected,TRIM.industry),TEAL=0x3aa3a8;
  tank(v,7,7,3.4,18,TEAL,CYAN);tank(v,15,6,2.8,13,TEAL,CYAN);tank(v,7,16,2.6,10,0x2f8f96,CYAN);
  v.cylinder(23,7,2,2,23,(_,y)=>y%5===0?GRAPHITE:IVORY);
  for(const y of [10,18])v.cylinder(23,7,3.6,y,y,(x,_,z)=>(x-23)**2+(z-7)**2<6?null:GRAPHITE_LIGHT);
  v.box(10,9,7,21,9,7,GRAPHITE_LIGHT);v.box(7,11,10,7,11,13,GRAPHITE_LIGHT);
  v.box(16,2,16,27,2,23,GRAPHITE);
  for(let i=0;i<3;i++){v.box(17,3,17+i*2,26,4,17+i*2,x=>x===17||x===26?TRIM.industry:IVORY);v.set(27,3,17+i*2,CYAN,true);}
  const built=assemble('fuel_refinery',[{voxels:v},{voxels:flame(),pivot:at(23.5,24,7.5)}]);
  const fire=built.holders[1];
  return {group:built.group,dispose:built.dispose,animate:time=>{fire.scale.set(1,1+Math.sin(time*10)*.3,1);}};
}

/** Advanced manufacturing: a vaulted assembly hall with a lit bay door, and a robot arm fitting a hull section outside. */
function manufacturing(selected:boolean):Model {
  const v=lot(selected,TRIM.industry);
  v.box(3,2,3,20,2,13,GRAPHITE);v.box(3,3,3,20,8,13,IVORY);
  for(let z=3;z<=13;z++)v.box(3,9,z,20,9+Math.round(3*Math.sqrt(Math.max(0,1-((z-8)/5.6)**2))),z,x=>x%6===3?TRIM.industry:IVORY);
  v.box(20,3,5,20,9,11,AMBER,true);v.box(20,3,8,20,9,8,GRAPHITE);v.box(5,6,13,18,6,13,x=>x%3===0?null:CYAN,true);
  v.cylinder(22,19,4.6,2,2,GRAPHITE);v.cylinder(22,19,3.6,2,2,IVORY_DARK);
  v.box(20,3,18,24,4,20,STEEL);v.box(21,5,18,23,5,20,STEEL_LIGHT);v.set(24,4,19,CYAN,true);
  v.box(4,2,17,7,5,20,TRIM.industry);v.box(5,6,18,7,7,20,IVORY);v.box(9,2,18,11,4,20,GRAPHITE_LIGHT);
  const arm=new Voxels(17,10,3,VOXEL);
  arm.box(7,0,0,9,6,2,TRIM.industry);arm.box(8,7,1,15,8,1,IVORY);arm.box(15,4,1,15,8,1,IVORY);arm.set(15,3,1,WHITE,true);arm.box(7,7,0,9,7,2,GRAPHITE);
  const built=assemble('manufacturing',[{voxels:arm,pivot:at(15,2,19.5)},{voxels:v}]);
  const robot=built.holders[0];
  return {group:built.group,dispose:built.dispose,animate:time=>{robot.rotation.y=Math.sin(time*.9)*.55-.1;}};
}

/** Orbital shipyard: a station in open space, with no lot and no floor. A truss joins the turning habitat wheel, the hub with
 *  its two solar wings, and an open dock whose three ribs cradle a hull that is still half frame. */
function orbitalShipyard():Model {
  const PANEL=0x1a5a78,CELL=0x9fd4ea,v=new Voxels(38,23,36,VOXEL);
  // Truss from the wheel axle to the hub, with a lit conduit inside.
  v.box(1,10,16,21,12,18,(x,y,z)=>y!==11&&z!==17?GRAPHITE_LIGHT:x%4===1?STEEL_LIGHT:null);v.box(1,11,17,13,11,17,x=>x%3?CYAN:GRAPHITE,true);
  v.box(0,10,16,1,12,18,TRIM.orbit);
  // Hub: a ceramic drum with a teal band and lit ports, a mast above and a fuel keel below.
  v.box(13,7,13,20,15,21,(x,y,z)=>{const cut=Number(y===7||y===15)+Number(z===13||z===21);return cut>1?null:x===13||x===20?GRAPHITE:x===16||x===17?TRIM.orbit:IVORY;});
  v.box(14,11,21,19,12,21,x=>x%2?null:AMBER,true);v.box(14,15,15,19,15,19,(x,_,z)=>x%2&&z%2?CYAN:null,true);
  v.box(16,16,17,17,20,17,GRAPHITE_LIGHT);v.box(14,19,16,19,19,18,IVORY);v.set(16,21,17,MOLTEN,true);v.set(17,21,17,MOLTEN,true);
  sphere(v,16,3,17,3,(_,y)=>y===3?TRIM.orbit:IVORY_DARK);
  // Dock: two keels run aft from the hub and carry three ribs, open above and on the side that faces the viewer.
  for(const y of [3,19])v.box(20,y,11,36,y,12,x=>x%4===0?TRIM.orbit:GRAPHITE_LIGHT);
  for(const x of [20,21])for(const y of [3,19])v.box(x,Math.min(y,11),12,x,Math.max(y,11),13,GRAPHITE_LIGHT);
  for(const x of [23,29,35]){
    v.box(x,3,10,x,20,11,(_,y)=>y%6===0?TRIM.orbit:IVORY);v.box(x,20,10,x,21,15,IVORY);v.box(x,18,15,x,20,15,TRIM.industry);v.set(x,17,15,AMBER,true);
    v.box(x,3,10,x,4,25,(_,__,z)=>z%5===0?TRIM.orbit:IVORY);v.box(x,5,25,x,7,25,TRIM.industry);v.set(x,8,25,AMBER,true);
  }
  // Hull in assembly: plated at the bow, bare frames and a lit core toward the stern.
  v.box(22,11,17,36,11,18,x=>x%2?MOLTEN:AMBER,true);
  for(const x of [23,25,27])v.box(x,8,14,x,14,21,(_,y,z)=>y===8||y===14||z===14||z===21?STEEL_LIGHT:null);
  v.box(28,8,14,33,14,21,(x,y,z)=>(y===8||y===14)&&(z===14||z===21)?null:x===28?STEEL_LIGHT:y>12?STEEL_LIGHT:STEEL);
  v.box(34,9,15,36,13,20,STEEL);v.box(37,10,16,37,12,19,STEEL_LIGHT);v.box(30,15,16,32,16,19,IVORY);v.box(33,15,16,33,15,19,CYAN,true);v.box(29,11,21,33,11,21,x=>x%2?AMBER:null,true);
  // Habitat wheel, turned about the truss.
  const wheel=new Voxels(3,21,21,VOXEL);
  wheel.box(0,0,0,2,20,20,(x,y,z)=>{const d=Math.hypot(y-10,z-10);return d>10.3||d<7.4?null:x===1&&d>9.4?TRIM.orbit:IVORY;});
  wheel.box(1,0,0,1,20,20,(_,y,z)=>{const d=Math.hypot(y-10,z-10);return d<=7.6&&d>2&&(Math.abs(y-10)<1||Math.abs(z-10)<1)?GRAPHITE_LIGHT:null;});
  wheel.box(2,0,0,2,20,20,(_,y,z)=>{const d=Math.hypot(y-10,z-10);return d>8.3&&d<9.3&&(y+z)%3?AMBER:null;},true);
  // Solar wings, one on each side of the hub.
  const wing=()=>{const part=new Voxels(11,1,15,VOXEL);part.box(0,0,0,10,0,14,(x,_,z)=>x===5||z%5===4?CELL:PANEL);return part;};
  v.box(16,11,12,17,11,12,GRAPHITE_LIGHT);v.box(16,11,22,17,11,23,GRAPHITE_LIGHT);
  const tender=new Voxels(5,3,3,VOXEL);tender.box(1,0,0,4,1,2,TRIM.industry);tender.box(2,2,1,3,2,1,IVORY);tender.set(4,1,1,CYAN,true);tender.box(0,0,1,0,1,1,MOLTEN,true);
  const spark=new Voxels(2,2,2,VOXEL);spark.box(0,0,0,1,1,1,WHITE,true);
  const place=(x:number,y:number,z:number)=>new THREE.Vector3((x-19)*VOXEL,y*VOXEL,(z-18)*VOXEL);
  const built=assemble('orbital_shipyard',[{voxels:v},{voxels:wheel,pivot:place(6.5,11.5,17.5)},{voxels:wing(),pivot:place(17,11,4)},{voxels:wing(),pivot:place(17,11,32)},{voxels:tender,pivot:place(30,14,30)},{voxels:spark,pivot:place(26,14,21)}]);
  const [,rim,left,right,tug,weld]=built.holders,tugX=tug.position.x;
  // Nothing in orbit throws a shadow on the colony far below.
  built.group.traverse(object=>{object.castShadow=false;object.receiveShadow=false;});
  for(const mesh of rim.children)mesh.position.y=-10.5*VOXEL;
  return {group:built.group,dispose:built.dispose,animate:time=>{
    rim.rotation.x=time*.35;left.rotation.z=right.rotation.z=-.5+Math.sin(time*.3)*.12;
    tug.position.x=tugX+Math.sin(time*.45)*6*VOXEL;weld.visible=time*7%3<1;
  }};
}

/** Research centre: an observatory drum and slit dome, a tracking dish and a lab module. */
function researchLab(selected:boolean):Model {
  const v=lot(selected,TRIM.science),LILAC=0xc9b6f2;
  v.cylinder(9,9,6,2,8,(_,y)=>y===2?GRAPHITE:y===7?TRIM.science:IVORY);v.cylinder(9,9,6,5,5,(x,_,z)=>(x+z)%3?CYAN:null,6,true);
  for(let y=0;y<=6;y++)v.cylinder(9,9,Math.sqrt(36-y*y),9+y,9+y,(x,_,z)=>z===9&&x>=10?GRAPHITE:IVORY);
  v.cylinder(22,8,2.2,2,5,GRAPHITE_LIGHT);
  capsule(v,5,18,16,23,7,TRIM.science,LILAC);
  for(const [x,z,h] of [[21,19,9],[24,21,13],[26,18,7]]){v.box(x,2,z,x,h,z,GRAPHITE_LIGHT);v.set(x,h+1,z,LILAC,true);}
  const scope=new Voxels(9,8,9,VOXEL);
  scope.box(4,0,4,4,3,4,GRAPHITE_LIGHT);scope.cylinder(4,4,4,4,4,IVORY);scope.cylinder(4,4,4,5,5,(x,_,z)=>(x-4)**2+(z-4)**2<9?null:IVORY_DARK);scope.box(4,5,4,4,6,4,GRAPHITE);scope.set(4,7,4,LILAC,true);
  const built=assemble('research_lab',[{voxels:v},{voxels:scope,pivot:at(22.5,6,8.5)}]);
  const eye=built.holders[1];eye.rotation.order='YXZ';
  return {group:built.group,dispose:built.dispose,animate:time=>{eye.rotation.y=time*.35;eye.rotation.z=.45+Math.sin(time*.5)*.12;}};
}

/** Civil engineering lab: an open-ribbed greenhouse with crop rows under grow lights, sample tanks and a scanning arch. */
function civilLab(selected:boolean):Model {
  const v=lot(selected,TRIM.science),LEAF=0xa9e36a;
  v.box(3,2,4,18,2,13,0x4b3a2a);
  for(const [z,h] of [[6,4],[9,5],[12,4]])v.box(4,3,z,17,h,z,(x,y)=>(x+y)%2?0x5f8a4c:0x78a04a);
  const arch=(z:number)=>3+Math.round(5*Math.sqrt(Math.max(0,1-((z-8.5)/5.2)**2)));
  for(let x=3;x<=18;x+=5)for(let z=4;z<=13;z++)v.box(x,z===4||z===13?3:arch(z)+2,z,x,arch(z)+2,z,IVORY);
  v.box(3,9,8,18,10,9,IVORY);v.box(4,8,8,17,8,9,x=>x%3===1?0xc9b6f2:null,true);
  capsule(v,20,5,27,12,8,0xa9c466);
  tank(v,6,20,2.1,8,GRAPHITE_LIGHT,LEAF);tank(v,11,20,2.1,6,GRAPHITE_LIGHT,LEAF);tank(v,16,21,1.7,5,GRAPHITE_LIGHT,LEAF);
  const scan=new Voxels(1,11,12,VOXEL);for(let z=0;z<12;z++)scan.set(0,arch(z+3)+3,z,z%2?WHITE:LEAF,true);
  const built=assemble('civil_lab',[{voxels:v},{voxels:scan,pivot:at(10.5,0,9)}]);
  const beam=built.holders[1],x=beam.position.x;
  return {group:built.group,dispose:built.dispose,animate:time=>{beam.position.x=x+Math.sin(time*.8)*6.5*VOXEL;}};
}

/** Fundamental science institute: an accelerator ring with a particle racing around it and a crystal core turning at the centre. */
function fundamentalLab(selected:boolean):Model {
  const v=lot(selected,TRIM.science),VIOLET=0xb79cf0;
  v.cylinder(14,12.5,10.4,2,4,(x,_,z)=>(x-14)**2+(z-12.5)**2<62?null:(Math.atan2(z-12.5,x-14)+Math.PI)%(Math.PI/3)<.22?GRAPHITE:IVORY);
  v.cylinder(14,12.5,9.6,5,5,(x,_,z)=>{const d=(x-14)**2+(z-12.5)**2;return d<74||(Math.atan2(z-12.5,x-14)+Math.PI)%(Math.PI/3)<.22?null:VIOLET;},9.6,true);
  v.cylinder(14,12.5,3.2,2,4,GRAPHITE);v.cylinder(14,12.5,2.2,5,5,TRIM.science);
  for(const [x,z] of [[11,10],[17,10],[11,15],[17,15]]){v.box(x,5,z,x,8,z,IVORY);v.set(x,9,z,VIOLET,true);}
  const crystal=new Voxels(7,9,7,VOXEL);for(let y=0;y<9;y++){const r=(4-Math.abs(y-4))*.75;if(r>0)crystal.cylinder(3,3,r,y,y,(x,_,z)=>x===3&&z===3?WHITE:VIOLET,r,true);}
  const racer=new Voxels(21,2,21,VOXEL);racer.box(19,0,9,20,1,11,WHITE,true);racer.box(18,0,7,19,0,8,VIOLET,true);
  const built=assemble('fundamental_lab',[{voxels:v},{voxels:crystal,pivot:at(14.5,8,13)},{voxels:racer,pivot:at(14.5,6,13)}]);
  const [,core,particle]=built.holders,y=core.position.y;
  return {group:built.group,dispose:built.dispose,animate:time=>{core.rotation.y=time*1.1;core.position.y=y+Math.sin(time*1.6)*.07;particle.rotation.y=-time*3.2;}};
}

/** Military research complex: a stepped armoured bunker with a search radar, and a firing range where a test cannon pulses at a target. */
function militaryLab(selected:boolean):Model {
  const v=lot(selected,TRIM.military),RED=0xf06a6a;
  v.box(3,2,3,17,2,12,GRAPHITE);
  for(let y=3;y<=9;y++){const inset=Math.floor((y-3)/2);v.box(3+inset,y,3+inset,17-inset,y,12-inset,y===5?TRIM.military:GRAPHITE_LIGHT);}
  v.box(6,6,11,14,6,11,x=>x%3===0?null:RED,true);v.box(16,6,5,16,6,10,(_,__,z)=>z%3===0?null:RED,true);v.box(7,10,6,13,10,9,IVORY_DARK);
  v.cylinder(22,7,2.4,2,4,GRAPHITE);v.box(20,5,5,24,7,9,GRAPHITE_LIGHT);v.box(20,6,5,24,6,9,(x)=>x===20||x===24?TRIM.military:null);
  v.box(21,6,10,22,6,17,IVORY_DARK);v.box(21,6,18,22,6,18,GRAPHITE);
  v.box(19,2,23,25,9,23,(x,y)=>(Math.abs(x-22)+Math.abs(y-5))%4<2?IVORY:TRIM.military);
  v.box(4,2,17,8,4,20,GRAPHITE_LIGHT);v.box(4,3,20,8,3,20,RED,true);v.box(10,2,18,13,3,21,0x5a6b4a);v.box(5,5,18,7,6,19,0x5a6b4a);
  const radar=new Voxels(7,6,7,VOXEL);radar.box(3,0,3,3,2,3,GRAPHITE_LIGHT);radar.box(0,3,3,6,5,3,IVORY);radar.box(1,4,3,5,4,3,GRAPHITE);radar.set(3,5,3,RED,true);
  const bolt=new Voxels(2,1,4,VOXEL);bolt.box(0,0,0,1,0,3,(_,__,z)=>z%2?WHITE:RED,true);
  const built=assemble('military_lab',[{voxels:v},{voxels:radar,pivot:at(10.5,11,8)},{voxels:bolt,pivot:at(22,6,20.5)}]);
  const [,sweep,shot]=built.holders;
  return {group:built.group,dispose:built.dispose,animate:time=>{sweep.rotation.y=time*1.2;shot.visible=time%2.4<.22;}};
}

/** Planetary depot: stacked cargo modules with status lights and a gantry whose hoist carries a module back and forth. */
function storageDepot(selected:boolean):Model {
  const v=lot(selected,TRIM.orbit),TONES=[IVORY,0x3aa3a8,TRIM.industry,GRAPHITE_LIGHT,0xe8c170];
  const crate=(x:number,y:number,z:number,tone:number)=>{v.box(x,y,z,x+5,y+2,z+2,tone);v.box(x,y+1,z+2,x+5,y+1,z+2,xx=>xx%2?null:GRAPHITE);v.set(x+5,y+2,z+2,CYAN,true);};
  [[3,4,3],[10,4,2],[3,8,2],[10,8,1],[20,4,2],[20,8,3]].forEach(([x,z,n],i)=>{for(let k=0;k<n;k++)crate(x,2+k*3,z,TONES[(i+k*2)%TONES.length]);});
  v.box(4,2,18,5,15,19,IVORY);v.box(25,2,18,26,15,19,IVORY);v.box(4,15,18,26,16,19,x=>x%5===0?TRIM.orbit:IVORY);
  crate(8,2,21,TONES[2]);crate(18,2,21,TONES[0]);
  const hoist=new Voxels(6,11,3,VOXEL);
  hoist.box(1,10,0,4,10,2,GRAPHITE);hoist.box(2,4,1,3,9,1,GRAPHITE_LIGHT);hoist.box(0,1,0,5,3,2,0x3aa3a8);hoist.box(0,2,2,5,2,2,x=>x%2?null:GRAPHITE);hoist.set(5,3,2,AMBER,true);
  const built=assemble('storage_depot',[{voxels:v},{voxels:hoist,pivot:at(15,4,19)}]);
  const load=built.holders[1],x=load.position.x;
  return {group:built.group,dispose:built.dispose,animate:time=>{load.position.x=x+Math.sin(time*.5)*6*VOXEL;}};
}

const BUILDERS:Record<string,(selected:boolean)=>Model>={ore_extractor:oreExtractor,civil_district:civilDistrict,solar_field:solarField,processor,volatile_well:volatileWell,
  fuel_refinery:fuelRefinery,manufacturing,orbital_shipyard:orbitalShipyard,research_lab:researchLab,civil_lab:civilLab,fundamental_lab:fundamentalLab,military_lab:militaryLab,storage_depot:storageDepot};
/** Voxel models by installation id. Defences have their own set in VoxelDefense. */
export function createVoxelBuilding(id:string,selected:boolean):Model|null {
  return BUILDERS[id]?.(selected)??null;
}
