import {describe,it,expect} from 'vitest';
import {defenseLevels, dioramaBuildings, groundPlan, terrainSample} from '../frontend/src/universe/PlanetDiorama';
import * as THREE from 'three';
import {createColonyBuilding} from '../frontend/src/universe/ColonyBuilding';
import {FRAME, STATION, onView, overLimb, viewOf} from '../frontend/src/universe/orbit';
import type {State} from '../frontend/src/types/game';
const COLONY=['civil_district','ore_extractor','fuel_refinery','processor','volatile_well','manufacturing','solar_field','research_lab','civil_lab','fundamental_lab','military_lab','storage_depot'];
const everything=Object.fromEntries([...COLONY,'orbital_shipyard'].map(id=>[id,3]));

describe('planetary diorama',()=>{
  it('keeps terrain deterministic and distinct across planets',()=>{
    const sample=(id:string)=>Array.from({length:10},(_,i)=>terrainSample(id,i/2,1.2));
    expect(sample('planet-a')).toEqual(sample('planet-a'));
    expect(sample('planet-a')).not.toEqual(sample('planet-b'));
    expect(new Set(sample('planet-a')).size).toBeGreaterThan(1);
  });
  it('shows only constructed supported buildings and keeps positions through level updates',()=>{
    const first=dioramaBuildings('planet-a',{civil_district:1,ore_extractor:2,fuel_refinery:0,orbital_battery:7});
    expect(first.map(b=>b.id)).toEqual(['civil_district','ore_extractor']);
    const next=dioramaBuildings('planet-a',{civil_district:2,ore_extractor:2,fuel_refinery:1});
    expect(next.slice(0,2).map(b=>b.position)).toEqual(first.map(b=>b.position));
    expect(dioramaBuildings('planet-a',{civil_district:1})).toEqual(dioramaBuildings('planet-a',{civil_district:1}));
    expect(dioramaBuildings('planet-b',{})).toEqual([]);
    expect(new Set(next.map(b=>b.position.join(','))).size).toBe(3);
    expect(next[0].position[0]).toBeLessThan(0);
    expect(next[0].position[1]).toBeLessThan(0);
    expect(next[1].position[1]).toBeGreaterThan(0);
    expect(next[2].position[0]).toBeGreaterThan(0);
    expect(dioramaBuildings('planet-b',{civil_district:1,ore_extractor:1})).not.toEqual(first);
  });
  it('keeps the shipyard off the ground: no lot, no road, and every other lot in place',()=>{
    const {orbital_shipyard:_,...rest}=everything,list=dioramaBuildings('planet-a',everything),plan=groundPlan(list);
    expect(list.filter(b=>b.orbit).map(b=>b.id)).toEqual(['orbital_shipyard']);
    expect(plan.lots.map(lot=>lot.id).sort()).toEqual([...COLONY].sort());
    expect(plan).toEqual(groundPlan(dioramaBuildings('planet-a',rest)));
    expect(groundPlan(dioramaBuildings('planet-a',{orbital_shipyard:1}))).toEqual({lots:[],roads:[]});
  });
  it('floats the shipyard in space, inside the normal view and clear of the colony',()=>{
    const list=dioramaBuildings('planet-a',everything),station=list.find(b=>b.orbit)!,centre=onView(STATION.u,STATION.v,STATION.toward);
    expect([station.position[0]-.75,station.position[1]-.75]).toEqual([expect.closeTo(centre.x),expect.closeTo(centre.z)]);
    expect(centre.y-STATION.height/2).toBeGreaterThan(3); // above the tallest roof
    expect(overLimb(STATION.u,STATION.v)).toBeGreaterThan(0);
    // Every vertex, dropped on the view plane in cells of 0.1: no building may share a cell with the station.
    const cells=(id:string,x:number,y:number,z:number)=>{
      const model=createColonyBuilding(id,false),taken=new Set<string>(),point=new THREE.Vector3();model.group.position.set(x,y,z);model.group.updateMatrixWorld(true);
      model.group.traverse(o=>{if(!(o instanceof THREE.Mesh))return;const p=o.geometry.attributes.position;for(let i=0;i<p.count;i++){const {u,v}=viewOf(point.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld));taken.add(`${Math.round(u*10)}:${Math.round(v*10)}`);}});
      model.dispose();return taken;
    };
    const covered=cells('orbital_shipyard',centre.x,centre.y-STATION.height/2,centre.z);expect(covered.size).toBeGreaterThan(100);
    for(const {id,x,z} of groundPlan(list).lots){
      const lot=viewOf(new THREE.Vector3(x,0,z));expect(overLimb(lot.u,lot.v)).toBeLessThan(0);
      expect([...cells(id,x,.05,z)].filter(cell=>covered.has(cell))).toEqual([]);
    }
    expect(STATION.u-STATION.halfWidth).toBeGreaterThan(FRAME.u-FRAME.reach);expect(STATION.v+STATION.halfHeight).toBeLessThan(FRAME.v+FRAME.extent);
  });
  it('does not show a shipyard that is not built',()=>{
    for(const levels of [{},{orbital_shipyard:0},{...everything,orbital_shipyard:0}])expect(dioramaBuildings('planet-a',levels).some(b=>b.id==='orbital_shipyard')).toBe(false);
  });
  it('counts only the defence units that still have HP',()=>{
    const unit=(type:string,hp:number)=>({id:`${type}-${hp}`,type,hp,charge:0});
    const levels=defenseLevels({defenses:{units:[unit('point_defense',100),unit('point_defense',1),unit('point_defense',0),unit('planetary_shield',0)]}} as unknown as Pick<State,'defenses'>);
    expect(levels).toEqual({point_defense:2});expect(dioramaBuildings('planet-a',levels).map(b=>b.id)).toEqual(['point_defense']);
  });
});
