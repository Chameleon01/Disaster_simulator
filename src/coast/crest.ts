import {MathUtils} from 'three'

const {clamp}=MathUtils
// The arrival texture is immutable over the lifetime of the replay. Share
// this field with the renderer and all moving objects following its crest.
const cache=new WeakMap<object,{w:number,h:number,times:Float32Array}>()

// Arrival is a low threshold on a grid centre. Put the foaming part of
// the bore behind the first wetting, by roughly half of the local travel
// time across one cell. Ignore disconnected late pools in the estimate.
export function crestTimes(arrival:ArrayLike<number>,w:number,h:number){
  const known=cache.get(arrival)
  if(known && known.w===w && known.h===h)return known.times
  const times=new Float32Array(arrival.length).fill(-1)
  for(let k=0;k<arrival.length;k++){
    const t=arrival[k]
    if(t<0)continue
    const x=k%w
    const a=arrival[x?k-1:k],b=arrival[x<w-1?k+1:k]
    const c=arrival[k>=w?k-w:k],d=arrival[k+w<w*h?k+w:k]
    const l=a>=0?clamp(a-t,-30,30):0,r=b>=0?clamp(b-t,-30,30):0
    const n=c>=0?clamp(c-t,-30,30):0,s=d>=0?clamp(d-t,-30,30):0
    const travel=Math.hypot(r-l,s-n)*.5
    times[k]=t+clamp(.57*travel+1.8+.084*(l+r+n+s),4,15)
  }
  cache.set(arrival,{w,h,times})
  return times
}

