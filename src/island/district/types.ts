import type * as T from 'three'

// Local metre frame. Right = east, up = y, south = +z.
// All coordinates (including buildings, camera and target) share this origin.
export type XZ={x:number,z:number}
export type House={
  id:string, ring:XZ[], x:number,z:number, base:number, height:number,
  pitched:boolean, roofRise:number, onset:number // Infinity until/unless exposed
}
export type Road={ line:XZ[],width:number }
export type Flow={h:number,vx:number,vz:number}
export type WaterSample=Flow & {
  eta:number,z:number,marine:boolean,arrivalS:number,wet:boolean,
}
export type GeoHistory={
  scenario:string,stepS:number,durationS:number,
  sample(lon:number,lat:number,t:number,out?:WaterSample):WaterSample
  crestAt?(lon:number,lat:number):number
}
export type DistrictHistory=Omit<GeoHistory,'sample'|'crestAt'> & {
  sample(x:number,z:number,t:number,out?:WaterSample):WaterSample
  crestAt?(x:number,z:number):number
}
export type District={
  root:T.Group, bay:boolean, site:string,
  houses:House[],roads:Road[],
  center:XZ, // fixed neighbourhood centre
  camera:T.Vector3, target:T.Vector3, // updated in place
  origin:XZ, // add to x,z to get stable metre coordinates
  ground:(x:number,z:number)=>number,
  land:(x:number,z:number)=>boolean,
  occupied:(x:number,z:number,margin?:number)=>boolean, // houses only
  sample:(x:number,z:number,t:number)=>Flow,
  history?:()=>DistrictHistory|null,
  signal:AbortSignal,
}
export type Layer={update(t:number):void,dispose():void}
