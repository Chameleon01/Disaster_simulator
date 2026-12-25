import * as T from 'three'
import {tileDegrees,type Site} from './terrain'

// Shared spherical reference for Earth, camera projection and tile frames.
export const R=6371,rad=Math.PI/180
const ref=-8.8*rad
export function geoBasis(lon:number,lat:number){
  const a=(lon-116.32)*rad,b=lat*rad,sa=Math.sin(a),ca=Math.cos(a),sb=Math.sin(b),cb=Math.cos(b)
  const cr=Math.cos(ref),sr=Math.sin(ref)
  const up=new T.Vector3(cb*sa,ca*cb*cr+sb*sr,ca*cb*sr-sb*cr)
  const right=new T.Vector3(ca,-sa*cr,-sa*sr)
  const north=up.clone().cross(right)
  return {right,north,up}
}
export function position(lon:number,lat:number,h=0) {
  const p=geoBasis(lon,lat).up.multiplyScalar(R+h)
  p.y-=R
  return p
}

const perDegree=R*1000*rad

// A rigid, kilometre-valued tangent frame per tile. Asset coordinates inside
// it are metres east, up and south. Reference Earth uses the same sphere.
export function localFrame(s:Site,t:{col:number,row:number},groundMeters:(lon:number,lat:number)=>number){
  const lon=s.west+(t.col+.5)*tileDegrees,lat=s.south+(t.row+.5)*tileDegrees
  const {right,up,north}=geoBasis(lon,lat)
  const group=new T.Group()
  group.name=s.id+'/'+t.col+'-'+t.row
  group.matrixAutoUpdate=false
  group.matrix.makeBasis(right,up,north.negate()).scale(new T.Vector3(.001,.001,.001))
  group.matrix.setPosition(position(lon,lat))
  const east=perDegree*Math.cos(lat*Math.PI/180)
  function point(u:number,v:number){
    const a=s.west+u*1e-6,b=s.south+v*1e-6
    const x=(a-lon)*east,z=(lat-b)*perDegree
    return new T.Vector3(x,groundMeters(a,b)-(x*x+z*z)/(2000*R),z)
  }
  function groundAt(x:number,z:number){
    return groundMeters(lon+x/east,lat-z/perDegree)-(x*x+z*z)/(2000*R)
  }
  return {group,point,groundAt}
}
