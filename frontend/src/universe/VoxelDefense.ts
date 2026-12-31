import {AMBER,CYAN,GRAPHITE,GRAPHITE_LIGHT,IVORY,IVORY_DARK,MOLTEN,STEEL,STEEL_LIGHT,TRIM,VOXEL,Voxels,WHITE,assemble,at,capsule,hoop,lot,sphere,type Model} from './VoxelBuilding';

const RED=0xf06a6a,OLIVE=0x5a6b4a;

/** Point defence: low twin-barrel turrets on round mounts, one per operational unit up to four, around the ammunition bunker. */
function pointDefense(selected:boolean,count:number):Model {
  const v=lot(selected,TRIM.military),spots=[[7,18],[22,7],[22,18],[7,7]].slice(0,Math.max(1,Math.min(4,count)));
  v.box(11,2,9,18,2,16,GRAPHITE);v.box(12,3,10,17,6,15,OLIVE);v.box(12,5,15,17,5,15,x=>x%2?AMBER:null,true);v.box(17,5,10,17,5,15,(_,__,z)=>z%2?AMBER:null,true);v.box(13,7,11,16,7,14,TRIM.military);
  const turret=()=>{
    const part=new Voxels(17,8,9,VOXEL);
    part.box(5,0,1,10,4,7,(x,y,z)=>y===4&&(x===5||z===1||z===7)?null:y===1?TRIM.military:STEEL);part.box(6,5,3,8,5,5,IVORY);
    for(const z of [2,6]){part.box(11,2,z,12,4,z,GRAPHITE_LIGHT);part.box(13,4,z,14,4,z,GRAPHITE);part.box(14,5,z,15,5,z,GRAPHITE);part.set(16,6,z,MOLTEN,true);}
    part.box(6,6,4,6,6,4,GRAPHITE_LIGHT);part.set(6,7,4,RED,true);part.box(10,2,4,10,3,4,CYAN,true);
    return part;
  };
  for(const [x,z] of spots){v.cylinder(x,z,4.2,2,2,GRAPHITE);v.cylinder(x,z,3.2,3,5,(_,y)=>y===4?TRIM.military:IVORY);}
  const built=assemble('point_defense',[{voxels:v},...spots.map(([x,z])=>({voxels:turret(),pivot:at(x+.5,6,z+.5)}))]);
  const heads=built.holders.slice(1);
  return {group:built.group,dispose:built.dispose,animate:time=>{heads.forEach((head,i)=>{head.rotation.y=-.5+Math.sin(time*.5+i*1.7)*.8;});}};
}

/** Heavy electromagnetic cannon: one very long twin-rail barrel raised across the lot, with charge running along its coils. */
function heavyCannon(selected:boolean):Model {
  const v=lot(selected,TRIM.military);
  v.cylinder(11,12.5,8,2,3,GRAPHITE);v.cylinder(11,12.5,7,4,5,(x,_,z)=>(x+z)%6===0?TRIM.military:IVORY_DARK);v.cylinder(11,12.5,5,6,8,STEEL);
  for(const z of [7,17])v.box(8,6,z,14,14,z+1,(x,y)=>Math.abs(x-11)>(15-y)/2+1?null:y===10?TRIM.military:IVORY);
  for(const z of [3,20]){v.box(23,2,z,27,7,z+2,GRAPHITE_LIGHT);v.box(23,5,z+2,27,5,z+2,CYAN,true);v.box(27,5,z,27,5,z+2,CYAN,true);v.box(24,8,z,26,8,z+2,IVORY);}
  const gun=new Voxels(48,9,8,VOXEL);
  gun.box(16,0,1,27,7,6,(x,y,z)=>(y===0||y===7)&&(z===1||z===6)?null:x===16||x===27?GRAPHITE:y===5?TRIM.military:STEEL);gun.box(18,8,2,24,8,5,IVORY);
  for(const z of [1,5]){gun.box(28,3,z,46,5,z+1,(x)=>x%9===0?GRAPHITE:STEEL_LIGHT);gun.box(45,2,z,47,6,z+1,TRIM.military);}
  gun.box(28,4,3,45,4,4,(x)=>x%3?CYAN:WHITE,true);
  const coil=()=>{const part=new Voxels(2,9,8,VOXEL);part.box(0,0,0,1,8,7,(_,y,z)=>y>1&&y<7&&z>0&&z<7?null:CYAN,true);return part;};
  const spots=[30,35,40],angle=.55,pivot=at(11,12,13);
  const built=assemble('heavy_em_cannon',[{voxels:v},{voxels:gun,pivot},...spots.map(()=>({voxels:coil(),pivot}))]);
  const [,barrel,...coils]=built.holders;
  // The gun grid is centred on the trunnion, so the barrel swings about its breech.
  for(const mesh of barrel.children)mesh.position.set(2*VOXEL,-3.5*VOXEL,0);
  coils.forEach((ring,i)=>{for(const mesh of ring.children)mesh.position.set((spots[i]+1-28+6)*VOXEL,-4*VOXEL,0);});
  for(const part of [barrel,...coils]){part.rotation.order='YZX';part.rotation.z=angle;part.scale.setScalar(.74);}
  return {group:built.group,dispose:built.dispose,animate:time=>{
    const turn=1.25+Math.sin(time*.25)*.16;for(const part of [barrel,...coils])part.rotation.y=turn;
    coils.forEach((ring,i)=>{ring.visible=Math.floor(time*4)%5===i;});
  }};
}

/** Orbital missile battery: tall missiles standing in an armoured block, two per operational battery up to six, beside a loading mast. */
function missileBattery(selected:boolean,count:number):Model {
  const v=lot(selected,TRIM.military),tubes=[[6,17],[13,17],[20,17],[6,9],[13,9],[20,9]].slice(0,Math.max(2,Math.min(6,count*2)));
  v.box(2,2,5,24,2,21,GRAPHITE);v.box(3,3,6,23,6,20,(x,y)=>y===5?TRIM.military:x%7===2?GRAPHITE:GRAPHITE_LIGHT);
  for(const [x,z] of [[6,17],[13,17],[20,17],[6,9],[13,9],[20,9]]){v.cylinder(x,z,2.8,7,7,GRAPHITE);v.cylinder(x,z,1.6,7,7,AMBER,1.6,true);}
  for(const [x,z] of tubes){
    v.cylinder(x,z,1.8,8,20,(_,y)=>y===17||y===11?TRIM.military:IVORY);v.cylinder(x,z,1.8,21,25,TRIM.military,.3);
    v.box(x-3,8,z,x+3,10,z,GRAPHITE_LIGHT);v.box(x,8,z-3,x,10,z+3,GRAPHITE_LIGHT);
  }
  v.box(26,2,11,27,27,12,(_,y)=>y%4<2?TRIM.military:IVORY);
  const arm=new Voxels(3,3,9,VOXEL);arm.box(0,0,0,2,1,8,(_,__,z)=>z%3===0?GRAPHITE:STEEL);arm.box(0,2,0,2,2,2,AMBER,true);
  const lamp=new Voxels(2,2,2,VOXEL);lamp.box(0,0,0,1,1,1,RED,true);
  const built=assemble('orbital_missile_battery',[{voxels:v},{voxels:arm,pivot:at(27,12,14)},{voxels:lamp,pivot:at(27,28,12)}]);
  const [,lift,light]=built.holders,y=lift.position.y;
  return {group:built.group,dispose:built.dispose,animate:time=>{lift.position.y=y+Math.sin(time*.6)*7*VOXEL;light.visible=time%1.4<.7;}};
}

/** Missile interceptor: a tilted box of launch cells on a turntable, and a flat tracking array that keeps scanning. */
function missileInterceptor(selected:boolean):Model {
  const v=lot(selected,TRIM.military);
  v.cylinder(10,13,7.5,2,2,GRAPHITE);v.cylinder(10,13,6.5,3,4,IVORY);v.cylinder(10,13,6.5,3,3,TRIM.military);
  for(const z of [7,18])v.box(7,5,z,12,11,z+1,(x,y)=>Math.abs(x-9.5)>(12-y)/2+.6?null:GRAPHITE_LIGHT);
  v.box(20,2,3,27,2,9,GRAPHITE);v.box(22,3,5,25,9,7,(_,y)=>y===8?TRIM.military:IVORY);
  capsule(v,19,17,27,23,6,TRIM.military);
  const rack=new Voxels(17,11,12,VOXEL);
  rack.box(0,0,0,15,10,11,(x,y,z)=>x===0||x===15?GRAPHITE:y===5?TRIM.military:z===0||z===11||y===0||y===10?OLIVE:GRAPHITE);
  for(const y of [1,4,7])for(const z of [1,5,9]){rack.box(16,y,z,16,y+1,z+1,WHITE);rack.box(15,y,z,15,y+1,z+1,RED,true);rack.set(16,y,z,RED,true);}
  const array=new Voxels(3,12,13,VOXEL);array.box(0,1,0,1,11,12,(x,y,z)=>x===0?GRAPHITE:y===1||y===11||z===0||z===12?IVORY:STEEL);array.box(2,2,1,2,10,11,(_,y,z)=>y%2===0&&z%2===1?CYAN:null,true);array.box(0,0,5,1,0,7,GRAPHITE_LIGHT);
  const built=assemble('missile_interceptor',[{voxels:v},{voxels:rack,pivot:at(10.5,12,13.5)},{voxels:array,pivot:at(24,10,6.5)}]);
  const [,cells,radar]=built.holders;
  for(const mesh of cells.children)mesh.position.y=-3*VOXEL;
  cells.rotation.order='YZX';cells.rotation.z=.62;
  return {group:built.group,dispose:built.dispose,animate:time=>{radar.rotation.y=-.7+Math.sin(time*.8)*.8;cells.rotation.y=-.35+Math.sin(time*.4)*.3;}};
}

/** Planetary shield: a ribbed cage of light closes over a charged core, fed by four emitter pylons. */
function planetaryShield(selected:boolean):Model {
  const v=lot(selected,TRIM.military);
  v.cylinder(14.5,12.5,6,2,3,GRAPHITE);v.cylinder(14.5,12.5,4.6,4,5,(x,_,z)=>(x+z)%4===0?TRIM.orbit:IVORY);v.cylinder(14.5,12.5,2,6,11,(_,y)=>y%3===0?TRIM.orbit:GRAPHITE_LIGHT);
  for(const [x,z] of [[3,3],[25,3],[3,21],[25,21]]){v.box(x,2,z,x+1,9,z+1,(_,y)=>y===6?TRIM.military:IVORY);v.box(x,10,z,x+1,11,z+1,CYAN,true);}
  const cage=new Voxels(27,25,27,VOXEL);
  for(let y=0;y<=24;y++)for(let z=0;z<=26;z++)for(let x=0;x<=26;x++){
    const dx=x-13,dz=z-13,d=Math.hypot(dx,y*13/24.5,dz);if(d<12.2||d>13.2)continue;
    if(dx===0||dz===0)cage.set(x,y,z,y%5===0?WHITE:CYAN,true);else if(y===12)cage.set(x,y,z,TRIM.orbit,true);
  }
  const core=new Voxels(9,9,9,VOXEL);sphere(core,4,4,4,4,(_,y)=>y%3===1?WHITE:TRIM.orbit,true);
  const pulse=hoop(17,8,1.2,CYAN);
  const built=assemble('planetary_shield',[{voxels:v},{voxels:cage,pivot:at(15,3,13)},{voxels:core,pivot:at(15,17,13)},{voxels:pulse,pivot:at(15,16.5,13)}]);
  const [,shell,heart,halo]=built.holders;
  for(const mesh of heart.children)mesh.position.y=-4.5*VOXEL;
  return {group:built.group,dispose:built.dispose,animate:time=>{shell.rotation.y=time*.25;heart.scale.setScalar(1+Math.sin(time*1.6)*.12);halo.scale.set(.7+time*.4%1*.5,1,.7+time*.4%1*.5);}};
}

/** Orbital platform: an armed satellite with two solar wings, held over its uplink station by a column of light. */
function orbitalPlatform(selected:boolean):Model {
  const v=lot(selected,TRIM.military);
  v.cylinder(14.5,12.5,7,2,2,GRAPHITE);v.cylinder(14.5,12.5,6,3,4,(x,_,z)=>(x-14.5)**2+(z-12.5)**2<12?null:IVORY);v.cylinder(14.5,12.5,6,3,3,(x,_,z)=>(x-14.5)**2+(z-12.5)**2<12?null:TRIM.military);v.cylinder(14.5,12.5,2.4,3,3,WHITE,2.4,true);
  capsule(v,2,3,8,8,6,TRIM.military);v.box(24,2,18,26,9,20,GRAPHITE_LIGHT);v.box(23,10,17,27,10,21,IVORY);v.set(25,11,19,RED,true);
  const beam=new Voxels(3,16,3,VOXEL);beam.box(0,0,0,2,15,2,(x,y,z)=>(x===1||z===1)&&(x+y+z)%3?CYAN:null,true);
  const craft=new Voxels(33,12,15,VOXEL);
  craft.box(11,3,2,21,6,12,(x,y,z)=>Math.abs(x-16)+Math.abs(z-7)>8?null:y===4?TRIM.military:IVORY);craft.box(13,7,4,19,7,10,GRAPHITE_LIGHT);
  for(const x of [0,23])craft.box(x,5,3,x+9,5,11,(xx,_,z)=>z===7?GRAPHITE_LIGHT:(xx-x)%3===2?0x5aa9d6:0x16294a);craft.box(10,5,7,22,5,7,GRAPHITE_LIGHT);
  craft.box(15,8,6,17,9,8,STEEL);craft.box(15,9,9,15,9,14,GRAPHITE);craft.box(17,9,9,17,9,14,GRAPHITE);craft.set(15,9,14,RED,true);craft.set(17,9,14,RED,true);
  craft.cylinder(16,7,2.4,1,2,GRAPHITE);craft.cylinder(16,7,1.6,0,0,CYAN,1.6,true);craft.box(13,5,12,19,5,12,x=>x%2?null:AMBER,true);
  const built=assemble('orbital_platform',[{voxels:v},{voxels:beam,pivot:at(15,4,13)},{voxels:craft,pivot:at(15,19,13)}]);
  const [,light,body]=built.holders,y=body.position.y;
  return {group:built.group,dispose:built.dispose,animate:time=>{body.position.y=y+Math.sin(time*.9)*.08;body.rotation.y=Math.sin(time*.3)*.35;light.rotation.y=time*1.5;}};
}

const BUILDERS:Record<string,(selected:boolean,count:number)=>Model>={point_defense:pointDefense,heavy_em_cannon:heavyCannon,orbital_missile_battery:missileBattery,
  missile_interceptor:missileInterceptor,planetary_shield:planetaryShield,orbital_platform:orbitalPlatform};
/** Voxel models by defence id; `count` is the number of operational units of that type. */
export function createVoxelDefense(id:string,selected:boolean,count:number):Model|null {
  return BUILDERS[id]?.(selected,count)??null;
}
