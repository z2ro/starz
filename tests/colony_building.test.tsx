import {describe,it,expect} from 'vitest';
import {createColonyBuilding} from '../frontend/src/universe/ColonyBuilding';
import * as THREE from 'three';
const DEFENSES=['point_defense','heavy_em_cannon','orbital_missile_battery','missile_interceptor','planetary_shield','orbital_platform'];
const triangles=(id:string,count:number)=>{const model=createColonyBuilding(id,false,count);let total=0;model.group.traverse(o=>{if(o instanceof THREE.Mesh)total+=o.geometry.attributes.position.count/3;});model.dispose();return total;};
describe('colony geometry',()=>{
 for(const id of ['civil_district','ore_extractor','fuel_refinery','solar_field','processor','volatile_well','manufacturing','orbital_shipyard','research_lab','civil_lab','fundamental_lab','military_lab','storage_depot',...DEFENSES])it(id+' has valid selectable geometry and deterministic animation',()=>{
  const a=createColonyBuilding(id,false),b=createColonyBuilding(id,false);
  const transforms=(model:ReturnType<typeof createColonyBuilding>)=>model.group.children.map(c=>[...c.position.toArray(),...c.rotation.toArray(),...c.scale.toArray(),c.visible]);
  a.animate(1);const first=transforms(a);a.animate(4);b.animate(4);expect(transforms(a)).toEqual(transforms(b));expect(transforms(a)).not.toEqual(first);
  expect(a.group.position.toArray()).toEqual([0,0,0]);
  const bounds=new THREE.Box3().setFromObject(a.group,true);expect(bounds.min.y).toBeGreaterThanOrEqual(0);expect(bounds.max.y).toBeLessThan(3);
  const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
  a.group.traverse(o=>{if(o instanceof THREE.Mesh){geometries.add(o.geometry);for(const m of [o.material].flat())materials.add(m);}});
  let disposedGeometries=0,disposedMaterials=0;geometries.forEach(g=>g.addEventListener('dispose',()=>disposedGeometries++));materials.forEach(m=>m.addEventListener('dispose',()=>disposedMaterials++));
  a.group.traverse(o=>{if(o instanceof THREE.Mesh){expect(o.userData.id).toBe(id);expect([...o.geometry.attributes.position.array].every(Number.isFinite)).toBe(true);}});
  a.dispose();b.dispose();expect(disposedGeometries).toBe(geometries.size);expect(disposedMaterials).toBe(materials.size);
 });
 it('gives each defence its own model, not the empty lot of an unknown id',()=>{
  const sizes=DEFENSES.map(id=>triangles(id,1)),empty=triangles('unknown_id',1);
  expect(empty).toBeGreaterThan(0);expect(new Set([...sizes,empty]).size).toBe(DEFENSES.length+1);
 });
 it('grows the point cannon up to four turrets and the missile battery up to six missiles',()=>{
  const steps=(id:string,counts:number[])=>counts.map(count=>triangles(id,count));
  const [one,two,four,many]=steps('point_defense',[1,2,4,40]);expect(two).toBeGreaterThan(one);expect(four).toBeGreaterThan(two);expect(many).toBe(four);
  const [pair,double,full,crowd]=steps('orbital_missile_battery',[1,2,3,40]);expect(double).toBeGreaterThan(pair);expect(full).toBeGreaterThan(double);expect(crowd).toBe(full);
  expect(triangles('planetary_shield',1)).toBe(triangles('planetary_shield',9));
 });
 it('builds the shipyard as a station: no lot under it and no shadow on the colony',()=>{
  const lotSize=new THREE.Box3().setFromObject(createColonyBuilding('unknown_id',false).group),station=createColonyBuilding('orbital_shipyard',false);
  station.group.traverse(o=>expect(o.castShadow).toBe(false));
  // A lot is a full slab at the bottom; the lowest slice of the station covers a small part of that area.
  const box=new THREE.Box3(),point=new THREE.Vector3();station.group.updateMatrixWorld(true);
  station.group.traverse(o=>{if(!(o instanceof THREE.Mesh))return;const p=o.geometry.attributes.position;for(let i=0;i<p.count;i++){point.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);if(point.y<.15)box.expandByPoint(point);}});
  const area=(b:THREE.Box3)=>b.isEmpty()?0:(b.max.x-b.min.x)*(b.max.z-b.min.z);expect(area(box)).toBeLessThan(area(lotSize)*.2);station.dispose();
 });
});
