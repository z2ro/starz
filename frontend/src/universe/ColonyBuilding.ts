import {TRIM,assemble,createVoxelBuilding,lot} from './VoxelBuilding';
import {createVoxelDefense} from './VoxelDefense';

/** Presentation only: the planet snapshot determines which structures exist. An id without a model gets an empty lot. */
export function createColonyBuilding(id:string,selected:boolean,count=1) {
  return createVoxelBuilding(id,selected)??createVoxelDefense(id,selected,count)??{...assemble(id,[{voxels:lot(selected,TRIM.industry)}]),animate:(_time:number)=>{}};
}
