import {Ray,Vector3} from 'three'
import type {Earth} from './earth'
import {mapPoint} from './experiments'
import {R,rad} from './island/projection'

const ref=-8.8*rad
const sinRef=Math.sin(ref),cosRef=Math.cos(ref)
const maxGroundKm=4 // The Lombok relief raster tops out at 3702 m.
const verticalTolerance=1e-8 // km
type PickTerrain=Pick<Earth,'groundMeters'> & {uniforms:Pick<Earth['uniforms'],'exaggeration'>}

function coordinates(point:Vector3,radius:number):[number,number]{
  const latitude=(point.y*sinRef-point.z*cosRef)/radius
  return [116.32+Math.atan2(point.x,point.y*cosRef+point.z*sinRef)/rad,
    Math.asin(Math.max(-1,Math.min(1,latitude)))/rad]
}

/** Pick the first visible intersection with the globe's sampled relief. */
export function islandPoint(ray:Ray,earth:PickTerrain):[number,number]|null{
  const origin=ray.origin.clone()
  origin.y+=R
  const directionLength=ray.direction.length()
  if(origin.length()<R-verticalTolerance||!Number.isFinite(directionLength)||directionLength===0)return null

  const direction=ray.direction.clone().divideScalar(directionLength)
  const along=-origin.dot(direction)
  const closest=origin.clone().addScaledVector(direction,along).lengthSq()
  const exaggeration=earth.uniforms.exaggeration.value
  const envelope=R+maxGroundKm*exaggeration
  const outerHalfChord=Math.sqrt(envelope*envelope-closest)
  if(!Number.isFinite(outerHalfChord)||along+outerHalfChord<0)return null

  const seaRay=new Ray(ray.origin,direction)
  const seaHalfChord=Math.sqrt(R*R-closest)
  const seaEntry=along-seaHalfChord
  const seaStop=seaEntry>=-verticalTolerance?Math.max(0,seaEntry):Infinity
  const start=Math.max(0,along-outerHalfChord)
  const stop=Math.min(seaStop,along+outerHalfChord)
  const point=new Vector3()
  let ground=0
  const gapAt=(t:number)=>{
    point.copy(origin).addScaledVector(direction,t)
    const radius=point.length()
    const [lon,lat]=coordinates(point,radius)
    ground=Math.max(0,earth.groundMeters(lon,lat))*exaggeration*.001
    return radius-R-ground
  }

  let previous=start,previousGap=gapAt(start)
  let hasExterior=previousGap>=-verticalTolerance
  while(previous<stop){
    // Keep samples closer than a fine terrain cell, especially near the camera.
    const next=Math.min(stop,previous+Math.max(.0075,Math.min(.03,previous/1024)))
    const gap=gapAt(next)
    if(previousGap>=-verticalTolerance&&gap<=0&&ground>0){
      let lo=previous,hi=next
      for(let i=0;i<18;i++){
        const middle=(lo+hi)/2
        if(gapAt(middle)>0)lo=middle
        else hi=middle
      }
      point.copy(origin).addScaledVector(direction,hi)
      return coordinates(point,point.length())
    }
    if(gap>verticalTolerance)hasExterior=true
    previous=next
    previousGap=gap
  }

  return Number.isFinite(seaStop)&&hasExterior?mapPoint(seaRay):null
}
