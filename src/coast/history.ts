import {DataUtils} from 'three'
import {crestTimes} from './crest'
import type {IslandField} from './islandField'

export type WaterSample = {
  h:number; vx:number; vz:number; eta:number; z:number
  marine:boolean; wet:boolean; arrivalS:number
}
export type WaterHistory = {
  scenario:'mega'|'island'
  durationS:number
  stepS:number
  /** Estimated instant of the visible roller, or -1 outside its support. */
  crestAt(lon:number,lat:number):number
  sample(lon:number,lat:number,t:number,out?:WaterSample):WaterSample
}

let active:WaterHistory|null=null
export function waterHistory(){return active}
export function activateHistory(history:WaterHistory){active=history}
export function releaseHistory(history:WaterHistory|null){if(history===active)active=null}

function reset(out:WaterSample){
  out.h=out.eta=out.z=out.vx=out.vz=0
  out.marine=out.wet=false
  out.arrivalS=-1
  return out
}

const mix=(a:number,b:number,f:number)=>a+(b-a)*f
const half=DataUtils.fromHalfFloat

/** Lookup without seeking or decoding new frames. Positive axes are east and
 * south. Land and the shallow shelf archive depth, the outer belt archives
 * stage. The containing cell defines support, including at a wet/dry front. */
export function createWaterHistory(field:IslandField,scenario:WaterHistory['scenario'],flow=field.landFlow,arrivalSeconds?:ArrayLike<number>):WaterHistory{
  const {width:w,height:h,bounds:[west,south,east,north],stepS,frames,mask,arrival,elevation,
    indices,depth,beachIds,beachDepth,fineIds,fineEta,sea,seaFlow}=field
  // A single signed address table covers both disjoint marine archives and
  // the land archive. The sign distinguishes the two marine encodings.
  const slot=new Int32Array(w*h)
  for(let j=0;j<indices.length;j++)slot[indices[j]]=j+1
  if(beachIds)for(let j=0;j<beachIds.length;j++)slot[beachIds[j]]=j+1
  if(fineIds)for(let j=0;j<fineIds.length;j++)slot[fineIds[j]]=-(j+1)
  const sw=w/4, sh=h/4, seaCells=sw*sh, durationS=(frames-1)*stepS
  const lonScale=w/(east-west),latScale=h/(north-south)
  const seconds=arrivalSeconds??(arrival&&Float32Array.from(arrival,v=>v===65535?-1:v/8))
  const times=seconds&&crestTimes(seconds,w,h)
  function crestAt(lon:number,lat:number){
    if(!times||!Number.isFinite(lon+lat)||lon<west||lon>east||lat<south||lat>north)return -1
    const x=(lon-west)*lonScale-.5,y=(north-lat)*latScale-.5
    const i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j
    let weight=0,onset=0
    for(let a=0;a<4;a++){
      const q=Math.min(h-1,Math.max(0,j+(a>>1)))*w+Math.min(w-1,Math.max(0,i+(a&1)))
      if(mask[q]>1||times[q]<0)continue
      const d=(a&1?fx:1-fx)*(a>1?fy:1-fy)
      weight+=d
      onset+=times[q]*d
    }
    return weight>.3?onset/weight:-1
  }
  function sample(lon:number,lat:number,t:number,out:WaterSample={} as WaterSample){
    reset(out)
    if(!Number.isFinite(lon+lat+t)||lon<west||lon>east||lat<south||lat>north||!elevation)return out
    const x=Math.min(w-1e-7,(lon-west)*lonScale),y=Math.min(h-1e-7,(north-lat)*latScale)
    const col=Math.floor(x),row=Math.floor(y),i=row*w+col
    if(mask[i]>1)return out
    out.marine=mask[i]===0
    out.eta=out.z=half(elevation[i])
    if(arrival&&arrival[i]!==65535)out.arrivalS=arrival[i]/8
    const frame=Math.min(frames-1,Math.max(0,t/stepS))
    const a=Math.floor(frame),b=Math.min(frames-1,a+1),f=frame-a
    const address=slot[i]
    let u=0,v=0
    if(!out.marine){
      if(!address||out.arrivalS<0||t<out.arrivalS)return out
      const j=address-1,ia=a*indices.length+j,ib=b*indices.length+j
      out.h=.01*mix(depth[ia],depth[ib],f)
      if(out.h<.05){out.h=0;return out}
      if(flow){
        // Interpolate momentum direction without allowing a dry neighbour
        // or a late-arriving wave to start moving an object early.
        const x0=Math.floor(x-.5),y0=Math.floor(y-.5),fx=x-.5-x0,fy=y-.5-y0
        let weight=0
        for(let k=0;k<4;k++){
          const xx=x0+(k&1),yy=y0+(k>>1)
          if(xx<0||xx>=w||yy<0||yy>=h)continue
          const q=yy*w+xx,r=slot[q]-1
          if(mask[q]!==1||r<0||!arrival||arrival[q]===65535||arrival[q]>8*t)continue
          const p=a*indices.length+r,s=b*indices.length+r
          if(mix(depth[p],depth[s],f)<5)continue
          const d=(k&1?fx:1-fx)*(k>1?fy:1-fy)
          weight+=d
          u+=d*mix(flow[2*p],flow[2*s],f)
          v+=d*mix(flow[2*p+1],flow[2*s+1],f)
        }
        if(weight>0){u/=weight;v/=weight}
      }
    }else{
      const block=Math.floor(row/4)*sw+Math.floor(col/4)
      if(address>0&&beachDepth&&beachIds){
        const j=address-1,n=beachIds.length
        out.h=.01*mix(beachDepth[a*n+j],beachDepth[b*n+j],f)
      }else if(address<0&&fineIds&&fineEta){
        const j=-address-1,n=fineIds.length
        const p=fineEta[a*n+j],q=fineEta[b*n+j]
        out.h=mix(p===-32768?0:p*.01-out.z,q===-32768?0:q*.01-out.z,f)
      }else{
        const p=sea[a*seaCells+block],q=sea[b*seaCells+block]
        if(p===-32768&&q===-32768)return out
        out.h=.01*mix(p===-32768?q:p,q===-32768?p:q,f)-out.z
      }
      if(out.h<.05){out.h=0;return out}
      if(seaFlow){
        const xx=Math.max(0,Math.min(sw-1,x*.25-.5)),yy=Math.max(0,Math.min(sh-1,y*.25-.5))
        const x0=Math.floor(xx),y0=Math.floor(yy),fx=xx-x0,fy=yy-y0
        let total=0
        for(let k=0;k<4;k++){
          const j=Math.min(sh-1,y0+(k>>1))*sw+Math.min(sw-1,x0+(k&1))
          const ia=2*(a*seaCells+j),ib=2*(b*seaCells+j)
          const weight=(k&1?fx:1-fx)*(k>1?fy:1-fy)
          const wa=sea[ia>>1]===-32768?0:weight*(1-f)
          const wb=sea[ib>>1]===-32768?0:weight*f
          u+=wa*seaFlow[ia]+wb*seaFlow[ib]
          v+=wa*seaFlow[ia+1]+wb*seaFlow[ib+1]
          total+=wa+wb
        }
        if(total>0){u/=total;v/=total}
      }
    }
    out.wet=true
    out.eta=out.z+out.h
    out.vx=.125*u
    out.vz=.125*v
    return out
  }
  return {scenario,durationS,stepS,sample,crestAt}
}
