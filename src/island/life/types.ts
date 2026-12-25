import type {Object3D} from 'three'

/** All lengths are metres in the parent group's local frame. +y is up. */
export type LifeRoad = {
  shore?:boolean
  id?: string | number
  points: readonly {x:number,z:number}[]
  width?: number
}
export type LifeSample = {
  ground:number
  h:number
  vx?:number
  vz?:number
  /** Optional time in replay seconds at which the road first floods. */
  arrival?:number|null
}
export type LifeSampler = (x:number,z:number,t:number)=>LifeSample|null
export type LifeAtlas = {
  interval:number
  firstWet:(x:number,z:number)=>number|null
}
export type LifeHistory = {
  step:number
  flow:(x:number,z:number,t:number)=>{h:number,vx:number,vz:number}
  solid?:(x:number,z:number,t:number)=>boolean
  /** Ground and actual visible surface, including the ocean, for the current frame. */
  surface:(x:number,z:number,t:number)=>LifeSample
}
export type LifeOptions = {
  history?:LifeHistory
  atlas?:LifeAtlas
  parent:Object3D
  roads:readonly LifeRoad[]
  sample:LifeSampler
  /** Optional footprint check after steering, in the same local metre frame. */
  occupied?:(x:number,z:number,margin?:number)=>boolean
  seed?:number
}
export type LifeView = {
  x:number
  z:number
  range:number
  /** Optional street camera bearing, degrees clockwise from local north. */
  yaw?:number
  /** If true x,z is the position of the viewer on the road. */
  eyeLevel?:boolean
}
export type IslandLife = {
  update(t:number,view:LifeView):void
  setRoads(roads:readonly LifeRoad[]):void
  dispose():void
}
