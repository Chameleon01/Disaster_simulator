import * as T from 'three'
import type {Earth} from '../../earth'
import type {BayView} from '../../bay'
import type {District, Layer, GeoHistory, DistrictHistory} from './types'
import {waterHistory} from '../../coast/history'
import {townHistory} from './townHistory'
import {collectDistrict,bayScale,districtScale} from './source'
import {lightDistrict} from './sun'
import {createSky} from './sky'
import {createShops} from './shops'
import {createGround,addAccessAprons} from './ground'
import {createPalms} from './palms'
import {createProps} from './props'
import {createFacades} from './facades'
import {createLife} from '../life'
import {urbanDepthAt,urbanFlowAt} from '../urban/hydro/depth'

export type FramePair={a:T.DataTexture,b:T.DataTexture,f:number,bounds:number[]}
export type Focus={lon:number,lat:number}
type Onset=Parameters<typeof collectDistrict>[5]

// Bind coordinates once per district. A replaced regional solution gets a
// different identity and invalidates tracks even on an immediate time seek.
function historyReader(site:string,center:Focus,bay:boolean,town:GeoHistory|null){
  const {east,north}=bay?bayScale:districtScale(center.lat)
  let previous:GeoHistory|null=null,local:DistrictHistory|null=null
  return ()=>{
    const field:GeoHistory|null=site==='mega'||site==='lombok'?waterHistory():town
    if(!field||field.scenario!==(site==='lombok'?'island':site))return null
    if(previous!==field){
      previous=field
      local={scenario:field.scenario,stepS:field.stepS,durationS:field.durationS,
        sample:(x,z,t,out)=>field.sample(center.lon+x/east,center.lat-z/north,t,out),
        crestAt:field.crestAt?(x,z)=>field.crestAt!(center.lon+x/east,center.lat-z/north):undefined}
    }
    return local
  }
}

function sampler(center:Focus,bay:boolean,read:()=>FramePair|undefined){
  const {east,north}=bay?bayScale:districtScale(center.lat)
  return function sample(x:number,z:number){
    const lon=center.lon+x/east,lat=center.lat-z/north
    const pair=read()
    if(!pair)return {h:urbanDepthAt(lon,lat),...urbanFlowAt(lon,lat)}
    const {a,b,f,bounds:[w,s,e,n]}=pair
    const u=((bay?(lon-116.28)*east:lon)-w)/(e-w)
    const v=((bay?(lat+8.899)*north:lat)-s)/(n-s)
    if(u<0||v<0||u>=1||v>=1)return {h:0,vx:0,vz:0}
    const {width,height,data}=a.image
    const off=(Math.floor(v*height)*width+Math.floor(u*width))*4
    const value=(k:number)=>T.MathUtils.lerp(data[off+k],b.image.data[off+k],f)
    return {h:urbanDepthAt(lon,lat),vx:(value(1)-128)*.15,vz:(128-value(2))*.15}
  }
}

// Layers are prepared off scene. Keep the previous block while crossing a
// district boundary, then exchange all geometry and the base mask at once.
export async function prepare(site:string,earth:Earth,bay:BayView|undefined,center:Focus,
  signal:AbortSignal,onset:Onset,read:()=>FramePair|undefined){
  const [data,town]=await Promise.all([collectDistrict(site,earth,bay,center,signal,onset),
    site==='mega'||site==='lombok'?null:townHistory(site,signal).catch(error=>{
      if(!signal.aborted)console.warn('Archivio degli arredi assente',error)
      return null
    })])
  signal.throwIfAborted()
  const d:District={...data,camera:new T.Vector3(),target:new T.Vector3(),sample:sampler(center,data.bay,read),
    history:historyReader(site,center,data.bay,town)}
  addAccessAprons(d)
  const {scene,camera}=bay??earth
  const {root}=d
  const inverse=new T.Matrix4(),direction=new T.Vector3()
  root.updateMatrixWorld(true)
  inverse.copy(root.matrixWorld).invert()
  function locate(){
    d.camera.copy(camera.position).applyMatrix4(inverse)
    if(bay)d.target.copy(bay.controls.target).applyMatrix4(inverse)
    else{
      camera.getWorldDirection(direction)
      d.target.copy(camera.position).addScaledVector(direction,earth.pose.dist).applyMatrix4(inverse)
    }
  }
  locate()
  const layers:Layer[]=[]
  let disposed=false,mounted=false
  function dispose(){
    if(disposed)return
    disposed=true
    if(mounted){
      scene.userData.nearDistrict=false
      delete scene.userData.districtCenter
    }
    root.removeFromParent()
    for(const layer of layers)layer.dispose()
    layers.length=0
  }
  signal.addEventListener('abort',dispose,{once:true})
  function keep<L extends Layer>(item:L){
    if(signal.aborted||disposed)item.dispose()
    else layers.push(item)
    return item
  }
  function optional<L extends Layer>(fn:()=>Promise<L>){
    return Promise.resolve().then(fn).then(keep).catch(error=>{
      if(!signal.aborted)console.warn('Dettaglio del quartiere non disponibile',error)
      return null
    })
  }
  try{
    // Use a stable reference for the shop budget along the guided flight.
    // The camera may still be offshore when the neighbourhood loads.
    const shopsView:District=scene.userData.waveDistrict?
      {...d,target:new T.Vector3(d.center.x,0,d.center.z),camera:new T.Vector3(d.center.x,0,d.center.z)}:d
    const [shops,,,props]=await Promise.all([optional(()=>createShops(shopsView)),optional(()=>createGround(d)),
      optional(()=>createLife(d)),optional(()=>createProps(d)),optional(()=>createPalms(d))])
    signal.throwIfAborted()
    if(shops&&props)props.attach(shops.fixtures)
    const replaced=shops?.replaced??new Set<string>()
    keep(createFacades(d,replaced))
    if(!bay)keep(createSky(d))
    // Buildings near a tile edge can enter this neighbourhood before their
    // base geometry loads. Merge only when a tile snapshot changes.
    let events:ReadonlyMap<string,number>|undefined,combined:Map<string,number>
    function withDistrict(base:ReadonlyMap<string,number>){
      if(events!==base){
        events=base
        combined=new Map(base)
        for(const {id,onset} of d.houses)if(Number.isFinite(onset))combined.set(id,onset)
      }
      return combined
    }
    return {center,replaced,dispose,withDistrict,update(t:number){
      if(disposed)return
      locate()
      if(!mounted){
        mounted=true
        keep(lightDistrict(d,scene))
        scene.add(root)
        scene.userData.districtCenter=d.origin
        scene.userData.nearDistrict=true
      }
      for(const layer of layers)layer.update(t)
    }}
  }catch(e){dispose();throw e}
}
