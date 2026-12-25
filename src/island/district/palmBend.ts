import type { DistrictHistory, WaterSample, XZ } from './types'

type Palm = XZ & { width:number, height:number, variation:number }
export type Yield = { at:number, x:number, z:number }
type Track = { next:number, hit?:Yield }

// Illustrative root rotation, never fed back into the water solver. Integrate
// the moment of uniform drag on the immersed part of a vertical cylinder.
// Neither root strength nor diameter is surveyed. Only the first load above
// the illustrative strength is retained, independently of playback direction.
export function palmHistory(history:DistrictHistory){
  const tracks=new WeakMap<Palm,Track>()
  const sample={} as WaterSample
  return (p:Palm,t:number):Yield|undefined=>{
    let track=tracks.get(p)
    if(!track){
      const {marine,arrivalS}=history.sample(p.x,p.z,0,sample)
      const next=marine||arrivalS<0?Infinity:Math.ceil(arrivalS/history.stepS)
      tracks.set(p,track={next})
    }
    const end=Math.min(t,history.durationS)/history.stepS
    if(!track.hit&&track.next<=end){
      const strength=(8500+13200*p.variation)*p.width**3
      for(;track.next<=end;track.next++){
        const at=track.next*history.stepS
        const {h,vx,vz,wet,marine}=history.sample(p.x,p.z,at,sample)
        if(!wet||marine)continue
        const speed2=vx*vx+vz*vz
        const moment=.25*1025*1.1*.32*p.width*Math.min(h,8*p.height)**2*speed2
        if(moment>strength){
          const speed=Math.sqrt(speed2)
          track.hit={at:at+.22+1.63*p.variation,x:vx/speed,z:vz/speed}
          break
        }
      }
    }
    return track.hit&&t>=track.hit.at?track.hit:undefined
  }
}
