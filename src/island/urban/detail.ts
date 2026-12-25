import type {BayView} from '../../bay'
import type {Earth} from '../../earth'
import type {Focus,FramePair,prepare} from '../district'

type Prepared=Awaited<ReturnType<typeof prepare>>
type Request={center:Focus,controller:AbortController,ready?:Prepared}
const distance=(a:Focus,b:Focus)=>Math.hypot((a.lon-b.lon)*110000,(a.lat-b.lat)*111195)

export function createDetail(earth:Earth){
  let previous:Request|undefined,pending:Request|undefined
  let failure:Focus|undefined
  let frame:FramePair|undefined
  function clear(){
    previous?.controller.abort()
    pending?.controller.abort()
    previous=pending=failure=frame=undefined
  }

  function update(site:string,t:number,onset:Parameters<typeof prepare>[5],bay?:BayView,pair?:FramePair){
    const range=bay?bay.camera.position.distanceTo(bay.controls.target):earth.pose.dist*1000
    if(range>215||(!bay&&!earth.uniforms.hasFine.value)){clear();return}
    const anchor:Focus|undefined=site==='mega'?earth.scene.userData.waveDistrict:undefined
    const center=anchor&&distance(anchor,earth.pose)<350?anchor:bay?{lon:116.28+bay.controls.target.x/109995,lat:-8.899-bay.controls.target.z/110605}:
      {lon:earth.pose.lon,lat:earth.pose.lat}
    frame=pair
    if(pending&&distance(center,pending.center)>125){
      pending.controller.abort();pending=undefined
    }
    if(pending?.ready){
      previous?.controller.abort()
      previous=pending;pending=undefined
    }
    if(!pending&&(!previous||distance(center,previous.center)>63)&&(!failure||distance(center,failure)>60)){
      const request:Request={controller:new AbortController(),center}
      const {signal}=request.controller
      pending=request
      void import('../district').then(({prepare})=>{
        signal.throwIfAborted()
        return prepare(site,earth,bay,center,signal,onset,()=>frame)
      }).then(value=>{
        if(signal.aborted)value.dispose()
        else request.ready=value
      }).catch(error=>{
        if(signal.aborted)return
        console.warn('Dettaglio ravvicinato non disponibile',error)
        failure=center
        pending=undefined
      })
    }
    previous?.ready?.update(t)
    return previous?.ready?.replaced
  }
  function events(base:ReadonlyMap<string,number>|null){
    return base&&previous?.ready?previous.ready.withDistrict(base):base
  }
  return {clear,update,events,loading:()=>!!pending&&!previous}
}
