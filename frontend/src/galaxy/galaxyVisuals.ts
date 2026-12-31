import {seededRandom,fbmNoise2D,starVisualConfig} from '../planet3d/planetVisual';

/** Decorative points only: rejection density + minimum separation, never gameplay locations. */
export function decorativeStars(seed:string,count=420){
 const stars:{x:number;y:number;size:number;brightness:number}[]=[];
 const clusters=Array.from({length:3},(_,i)=>({x:seededRandom(seed,'cluster-x',i),y:seededRandom(seed,'cluster-y',i)}));
 for(let i=0;stars.length<count&&i<count*40;i++){
  const x=seededRandom(seed,'point-x',i),y=seededRandom(seed,'point-y',i);
  const density=.25+clusters.reduce((sum,c)=>sum+.25*Math.exp(-((x-c.x)**2+(y-c.y)**2)/.035),0);
  if(seededRandom(seed,'density',i)>density||stars.some(p=>(p.x-x)**2+(p.y-y)**2<.012**2))continue;
  const bright=seededRandom(seed,'brightness',i);
  stars.push({x,y,size:bright>.985?2:1,brightness:bright>.985?.8:bright>.78?.52:.3});
 }
 return stars;
}

/** Decorative backdrop only: a banded low-resolution nebula in the approved palette; null where canvas is unavailable. */
export function nebulaImage(seed:string,width=180,height=150){
 if(typeof document==='undefined')return null;
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 let ctx:CanvasRenderingContext2D|null=null;try{ctx=canvas.getContext('2d');}catch{return null;}
 if(!ctx)return null;
 const image=ctx.createImageData(width,height),tones=[[24,63,85],[33,97,120],[78,56,117],[20,114,138]];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const cloud=fbmNoise2D(seed,x/38,y/38,4,'nebula-cloud'),hue=fbmNoise2D(seed,x/70+9,y/70-4,2,'nebula-hue');
  const level=Math.min(4,Math.floor(Math.max(0,cloud-.36)*16)),tone=tones[hue>.58?2:hue<.42?3:level>2?1:0],offset=(y*width+x)*4;
  image.data[offset]=tone[0];image.data[offset+1]=tone[1];image.data[offset+2]=tone[2];image.data[offset+3]=level*46;
 }
 ctx.putImageData(image,0,0);return canvas.toDataURL();
}

// Display radii only: class is not a measured physical size. Typical planet radius is .634.
export const STELLAR_VISUAL_RADII={O:1.58,B:1.55,A:1.5,F:1.47,G:1.44,K:1.42,M:1.3} as const;
export function stellarAppearance(stellarClass:string){
 const type=stellarClass.toUpperCase();
 return {color:starVisualConfig({stellar_class:type,luminosity:1}).color,stellarClass:type,radius:STELLAR_VISUAL_RADII[type as keyof typeof STELLAR_VISUAL_RADII]??1.44};
}
/** Sample the sphere in 3D before projecting to noise, so both longitude edges agree. */
export function stellarSurface(seed:string,width=96,height=48){
 const data=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const longitude=x/(width-1)*Math.PI*2,latitude=y/(height-1)*Math.PI;
  const nx=Math.cos(longitude)*Math.sin(latitude),ny=Math.cos(latitude),nz=Math.sin(longitude)*Math.sin(latitude);
  const macro=fbmNoise2D(seed,nx*4+nz*2,ny*4-nz*3,3,'stellar-cells');
  const grain=fbmNoise2D(seed,nx*23+nz*11,ny*23-nz*7,2,'stellar-grain');
  const level=Math.max(0,Math.min(3,Math.floor((macro*.65+grain*.35)*5.2-.7)));
  const offset=(y*width+x)*4;data[offset]=data[offset+1]=data[offset+2]=level*85;data[offset+3]=255;
 }
 return data;
}

/** Project a complete circular orbit, including body radius, into camera right/up axes. */
export function orbitalFrame(radius:number,bodyRadius:number,width:number,height:number,right:{x:number;z:number},up:{x:number;z:number},starRadius=0){
 const x=Math.max(starRadius,radius*Math.hypot(right.x,right.z)+bodyRadius),y=Math.max(starRadius,radius*Math.hypot(up.x,up.z)+bodyRadius);
 const marginX=Math.min(52,width*.1),marginY=Math.min(40,height*.12);
 const halfHeight=Math.max(y*height/Math.max(1,height-2*marginY),x*height/Math.max(1,width-2*marginX));
 return {halfHeight,halfWidth:halfHeight*width/Math.max(1,height),x,y};
}

export const visualOrbitRadius=(starRadius:number,slot:number)=>starRadius+.72+.5+slot*1.85;

/** Stars evenly spaced on a circle, .24 apart at the nearest; `radius` encloses them all. A single star stays at the centre. */
export function starClusterLayout(radii:readonly number[]){
 if(radii.length<2)return {points:[{x:0,y:0}],radius:radii[0]??0};
 const widest=Math.max(...radii.flatMap((a,i)=>radii.slice(i+1).map(b=>a+b)));
 const distance=(widest+.24)/(2*Math.sin(Math.PI/radii.length));
 return {points:radii.map((_,i)=>{const angle=Math.PI*(.85+2*i/radii.length);return{x:Math.cos(angle)*distance,y:Math.sin(angle)*distance};}),radius:distance+Math.max(...radii)};
}
