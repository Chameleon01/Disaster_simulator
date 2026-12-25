import {crestTimes} from '../../../coast/crest'
import * as T from 'three'
import type {Earth} from '../../../earth'
import {sampleLine} from './line'
import type {RollerSample} from '../rollers'

const {clamp,lerp,smoothstep}=T.MathUtils
const half=T.DataUtils.fromHalfFloat
type Fields={
  islandMask:T.IUniform<T.DataTexture>,islandSurface:T.IUniform<T.DataTexture>,
  islandArrival:T.IUniform<T.DataTexture>,islandFlow:T.IUniform<T.DataTexture>,
  islandSeaFlow:T.IUniform<T.DataTexture>,islandSea:T.IUniform<T.DataTexture>,
  islandMix:T.IUniform<number>,islandOuterEnabled:T.IUniform<number>
}

export {crestTimes}

// CPU reference for the roller profile in ocean.vert. Redistribute part
// of the measured rise over the bore; stationary water gets no extra height.
// No displacement affects the SWE field, statistics or damage thresholds.
export function boreProfile(h:number,rise:number,speed:number,age:number){
  const energy=smoothstep(rise,.003,.045)*smoothstep(h,.08,.82)*
    (1-smoothstep(h,14,34))*smoothstep(speed+rise*24,.42,2.55)
  const head=Math.min(2.8,.74*h,Math.max(0,rise)*12,.26+speed*speed/17)
  const span=clamp(.56+.09*head,.52,.96)
  const shape=age/span
  const lip=shape<0?Math.exp(-shape*shape*2.2):Math.exp(-shape*.62)
  const trough=smoothstep(-age,0,span*1.4)*(1-smoothstep(-age,5,17))
  return {lift:energy*head*(lip-.82*trough),energy,lip}
}
export const cellLon=1.1/1200,cellLat=.955/1040
export function createBore(earth:Earth,u:Fields){
  const {width:w,height:h,data}=u.islandArrival.value.image
  const times=crestTimes(data,w,h)
  const crest=new T.DataTexture(times,w,h,T.RedFormat,T.FloatType)
  crest.flipY=true
  crest.needsUpdate=true
  const mask=u.islandMask.value.image.data
  const surface=u.islandSurface.value.image.data
  const sea=u.islandSea.value.image,flow=u.islandFlow.value.image,marine=u.islandSeaFlow.value.image
  let time=0
  // Texture memory starts in the north. All interpolation uses *only*
  // supported wet surface elevations. Never mix in the elevation of a dry hill.
  function point(gx:number,gy:number){
    if(!Number.isFinite(gx+gy)||gx<0||gy<0||gx>=w||gy>=h)return
    const k=Math.floor(gy)*w+Math.floor(gx),mix=u.islandMix.value
    if(mask[k]>1)return
    const column=lerp(half(surface[4*k+1]),half(surface[4*k+3]),mix)
    if(column>=0&&column<.049)return
    const i=Math.floor(gx-.5),j=Math.floor(gy-.5)
    const fx=gx-i-.5,fy=gy-j-.5
    let weight=0,delegated=0,eta=0,depth=0,rise=0,onset=0,at=0,land=0
    for(let a=0;a<4;a++){
      const x=clamp(i+(a&1),0,w-1),y=clamp(j+(a>>1),0,h-1)
      const q=y*w+x,b=4*q,d=(a&1?fx:1-fx)*(a>1?fy:1-fy)
      if(mask[q]>1)continue
      if(times[q]>=0){at+=d;onset+=times[q]*d}
      land+=mask[q]*d
      const ha=half(surface[b+1]),hb=half(surface[b+3])
      if(ha<0){delegated+=d;continue}
      const water=lerp(ha,hb,mix)
      const contrib=d*smoothstep(water,.03,.19)
      const ea=half(surface[b]),eb=half(surface[b+2])
      weight+=contrib
      eta+=lerp(ea,eb,mix)*contrib
      depth+=water*contrib
      rise+=(eb-ea)*contrib/20
    }
    const ocean=(img:typeof sea,channel:number,encoded:boolean)=>{
      const xx=gx/w*img.width-.5,yy=gy/h*img.height-.5
      const i=Math.floor(xx),j=Math.floor(yy)
      let result=0
      for(let a=0;a<4;a++){
        const base=4*(clamp(j+(a>>1),0,img.height-1)*img.width+clamp(i+(a&1),0,img.width-1))+channel
        const A=img.data[base],B=img.data[base+2],p=xx-i,q=yy-j
        const value=encoded?(lerp(A,B,mix)-128)*.125:lerp(half(A),half(B),mix)
        result+=value*(a&1?p:1-p)*(a>1?q:1-q)
      }
      return result
    }
    if(weight>0){eta/=weight;depth/=weight;rise/=weight}
    if(delegated>0){
      const divisor=ocean(sea,1,false)
      if(divisor<.025&&weight===0)return
      const native=weight/(weight+delegated)
      eta=lerp(ocean(sea,0,false)/Math.max(.001,divisor),eta,native)
      depth=lerp(40,depth,native)
      rise*=native
    }else if(weight===0)return
    const speed=Math.hypot(lerp(ocean(marine,0,true),ocean(flow,0,true),land),
      lerp(ocean(marine,1,true),ocean(flow,1,true),land))
    const age=at>.3?time-onset/at:1e5
    const {energy,lift,lip}=boreProfile(depth,rise,speed,age)
    const level=eta+lift
    return {level,depth,age,energy,speed,lip,land,overLand:mask[k]===1}
  }
  function shown(lon:number,lat:number){
    const state=point((lon-115.72)/cellLon,(-8.14-lat)/cellLat)
    if(!state)return 0
    const {overLand,level,age}=state
    if(overLand&&age< -2)return 0
    const shown=level<0?Math.max(-9,level)*earth.uniforms.megaNear.value:level
    const offset=shown-earth.groundMeters(lon,lat)
    return overLand?Math.max(0,offset):offset
  }
  const samples:RollerSample[]=[]
  function rollers(cx:number,cy:number,rangeM:number){
    samples.length=0
    if(rangeM>2100)return samples
    const lat=-9.095+cy*cellLat,scaleX=cellLon*111194.927*Math.cos(lat*Math.PI/180),scaleZ=cellLat*111194.927
    sampleLine(times,w,h,cx,h-cy,time,rangeM,(gx,gy,nx,nz,span,seed)=>{
      const p=point(gx,gy)
      if(!p||p.energy<.06||p.depth<.13||p.speed<.27)return
      const x=(gx-cx)*scaleX,z=(gy-h+cy)*scaleZ
      const ground=earth.groundMeters(115.72+gx*cellLon,-8.14-gy*cellLat)
      if(p.level<ground-.12)return
      // Use the same broad variation as the surface shader. Off-centre
      // filaments recede on the face, so the lip is never a solid white wire.
      const px=(gx-w*.5)*100.778,pz=(gy-h*.5)*102.107
      const surge=.29*Math.sin(.073*px+.151*pz+.24*time)+.17*Math.cos(.217*px-.086*pz-.45*time)
      const drift=surge*clamp(p.speed,.1,5)
      const aeration=.50+.48*Math.sin(.37*px-.18*pz+time*.96)
      samples.push({x:x+nx*drift,z:z+nz*drift,y:p.level-(x*x+z*z)/12742000-.14*(1-aeration),nx,nz,
        clearance:p.overLand?p.level-ground:undefined,span,seed,strength:p.energy*p.lip*(.37+.63*aeration),speed:p.speed})
    })
    samples.sort((a,b)=>(a.x*a.x+a.z*a.z)-(b.x*b.x+b.z*b.z))
    if(samples.length>1000)samples.length=1000
    return samples
  }
  return {crest,shown,rollers,point,setTime(t:number){time=t},dispose(){crest.dispose()}}
}
