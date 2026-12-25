import * as T from 'three'
import {GLTFLoader,type GLTF} from 'three/addons/loaders/GLTFLoader.js'
import type {District,Layer} from '../district/types'
import {bayScale,districtScale} from '../district/source'
import {waterHistory,type WaterHistory,type WaterSample} from '../../coast/history'
import {urbanSurfaceAt} from '../urban/hydro/depth'
import {localHistory} from './localHistory'
import {shoreRoads} from './shore'
import {loadArrival} from './arrivals'
import {furnitureOccupied} from '../district/props'
import {createActor} from './actor'
import {createCrowd,maxPeople} from './crowd'
import {createShadows} from './shadows'
import type {IslandLife,LifeOptions,LifeRoad,LifeView,LifeHistory,LifeAtlas} from './types'
export type {LifeRoad,LifeView,LifeOptions,LifeSample,LifeSampler,IslandLife} from './types'

type Actor=ReturnType<typeof createActor>
type Model={name:string,gltf:GLTF}
const names=['ayu','made','dewi','putu','amara','leo','nina']

function disposeModels(models:Model[]){
  const owned=new Set<T.Texture|T.BufferGeometry|T.Material|T.Skeleton>()
  for(const {gltf} of models)gltf.scene.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    owned.add(o.geometry)
    if(o instanceof T.SkinnedMesh)owned.add(o.skeleton)
    for(const m of Array.isArray(o.material)?o.material:[o.material]){
      owned.add(m)
      for(const value of Object.values(m))if(value instanceof T.Texture)owned.add(value)
    }
  })
  for(const obj of owned){
    obj.dispose()
    if(obj instanceof T.Texture)obj.image?.close?.()
  }
}

async function loadModels(){
  const loader=new GLTFLoader()
  const models=await Promise.all(names.map(async name=>{
    try{
      const gltf=await loader.loadAsync('/street/people/'+name+'.glb')
      return {name,gltf}
    }catch(e){
      console.warn('Personaggio locale non disponibile',name,e)
      return null
    }
  }))
  return models.filter(m=>m!==null)
}

// Neighbourhoods may overlap while a tile is replaced. Only the last release
// frees shared meshes, textures and skeletons. Never mutate a GLB template.
let templates:Promise<Model[]>|undefined,leases=0
function retain(){
  const loading=templates??=loadModels()
  leases++
  return {loading,release(){
    if(--leases===0){
      templates=undefined
      void loading.then(disposeModels)
    }
  }}
}

export function createIslandLife({parent,roads,sample,occupied,atlas,history,seed=0}:LifeOptions):IslandLife{
  const group=new T.Group()
  group.name='Pedoni di quartiere'
  group.visible=false
  parent.add(group)
  const shadows=createShadows(group,maxPeople)
  const actors=new Map<number,Actor>()
  let crowd=createCrowd(roads,seed,occupied,atlas,history),disposed=false
  let models:Model[]|undefined,lease:ReturnType<typeof retain>|undefined
  function setRoads(next:readonly LifeRoad[]){
    if(disposed)return
    crowd=createCrowd(next,seed,occupied,atlas,history)
    group.visible=false
  }
  function update(t:number,view:LifeView){
    if(disposed)return
    const poses=crowd(t,view,sample)
    if(!poses.length){group.visible=false;return}
    if(!lease){
      lease=retain()
      void lease.loading.then(assets=>{if(!disposed)models=assets})
    }
    if(!models?.length)return
    group.visible=true
    const keys=new Set(poses.map(p=>p.key))
    for(const [key,actor] of actors)if(!keys.has(key))actor.root.visible=false
    shadows.begin()
    for(const p of poses){
      let actor=actors.get(p.key)
      if(!actor){
        const template=models[p.key%models.length]
        actor=createActor(template.gltf,template.name,p.key)
        group.add(actor.root)
        actors.set(p.key,actor)
      }
      actor.root.position.set(p.x,p.ground+.008,p.z)
      actor.root.rotation.set(0,p.yaw,0)
      actor.pose(t,p.distance,p.walk,p.run,p.chat,p.opacity,p.motion)
      if(p.motion&&p.motion.water>.26)continue
      const foot=p.foot
      const y=foot.ground
      const gx=sample(p.x+.5,p.z,t)?.ground??y
      const gz=sample(p.x,p.z+.5,t)?.ground??y
      const opacity=p.opacity*(p.motion?.42:1)*(1-T.MathUtils.smoothstep(foot.h,.04,.28))
      shadows.add(p.x,p.ground,p.z,opacity,2*(gx-y),2*(gz-y))
    }
    shadows.end()
    // Keep a small margin for a camera moving along the culling boundary.
    if(actors.size>maxPeople+5){
      for(const [key,actor] of actors){
        if(keys.has(key))continue
        actor.dispose()
        actors.delete(key)
        if(actors.size<=maxPeople+5)break
      }
    }
  }
  function dispose(){
    if(disposed)return
    disposed=true
    for(const actor of actors.values())actor.dispose()
    actors.clear()
    shadows.dispose()
    group.removeFromParent()
    lease?.release()
    models=undefined
  }
  return {setRoads,update,dispose}
}

/** District, island and large-source replays all use this same metre frame. */
export async function createLife(d:District):Promise<Layer>{
  if(d.signal.aborted)return {update(){},dispose(){}}
  const roads:LifeRoad[]=d.roads.map(({line,width})=>({
    points:line,width,
    id:line.map(p=>Math.round((p.x+d.origin.x)*10)+','+Math.round((p.z+d.origin.z)*10)).join('/')
  }))
  roads.push(...shoreRoads(d))
  if(!roads.length)return {update(){},dispose(){}}
  // Invert the same metre origin used by the district. Latitude sets the
  // east-west scale, so recover it from northing before computing longitude.
  const north=d.bay?bayScale.north:districtScale(0).north
  const lat=-8.899-d.origin.z/north
  const east=d.bay?bayScale.east:districtScale(lat).east
  const lon=116.28+d.origin.x/east
  const regional=d.site==='mega'||d.site==='lombok'
  const [firstWet,town]=await Promise.all([
    loadArrival(d.site,d.signal),
    regional?null:localHistory(d.site,d.signal,lon,lat)
  ])
  if(d.signal.aborted)return {update(){},dispose(){}}
  // A district may finish loading before the asynchronous coast archive.
  // Do not permanently bind the actors to a live-only snapshot in that case.
  function bind(field:WaterHistory|null){
    const timeOfCrest=(x:number,z:number)=>{
      const when=field?.crestAt(lon+x/east,lat-z/north)??-1
      if(when>0)return when
      return firstWet?.(lon+x/east,lat-z/north)??null
    }
    // Visual anticipation is shorter than a regional archive interval. In
    // particular, running for 20 s would outrun the entire beach before impact.
    const atlas:LifeAtlas|undefined=field?{interval:4.4,firstWet:timeOfCrest}:firstWet?{
      interval:firstWet.interval,
      firstWet:(x,z)=>firstWet(lon+x/east,lat-z/north)
    }:undefined
    const scratch={} as WaterSample
    function regionalFlow(field:WaterHistory,x:number,z:number,t:number){
      const l=lon+x/east,b=lat-z/north
      const q=field.sample(l,b,t,scratch)
      if(!q.wet)return {h:0,vx:0,vz:0}
      const crest=field.crestAt(l,b)
      // Align the brief transfer of momentum with the reconstructed leading
      // edge. A marine column alone is not evidence of water on dry sand.
      const h=q.marine?Math.max(0,q.eta-d.ground(x,z)):q.h
      const front=crest>0?T.MathUtils.smoothstep(t-crest,-.75,.16):1
      return {h:h*front,vx:q.vx,vz:q.vz}
    }
    const history:LifeHistory|undefined=field||town?{
      step:field?.stepS??4,
      flow:(x,z,t)=>field?regionalFlow(field,x,z,t):town!(lon+x/east,lat-z/north,t),
      solid:(x,z)=>d.occupied(x,z,.24),
      surface(x,z){
        const y=d.ground(x,z)
        const h=urbanSurfaceAt(lon+x/east,lat-z/north)
        return {ground:y+.035,h:Math.max(0,h-.035)}
      },
    }:undefined
    return createIslandLife({
      atlas,history,
      parent:d.root,roads,
      occupied:(x,z,r=0)=>d.occupied(x,z,r)||furnitureOccupied(d,x,z,r),
      sample(x,z,t){
        if(!d.land(x,z))return null
        const flow=d.sample(x,z,t)
        return {ground:d.ground(x,z)+.21,h:flow.h,vx:flow.vx,vz:flow.vz}
      }
    })
  }
  let life:ReturnType<typeof createIslandLife>|undefined=regional?undefined:bind(null)
  let bound:WaterHistory|null=null
  const view:LifeView={x:0,z:0,range:0}
  function update(t:number){
    if(d.signal.aborted)return
    if(regional){
      const field=waterHistory()
      if(!field||field.scenario!==(d.site==='mega'?'mega':'island'))return
      if(field!==bound){
        life?.dispose()
        life=bind(field)
        bound=field
      }
    }
    const {camera,target}=d
    const distance=camera.distanceTo(target)
    const height=camera.y-d.ground(camera.x,camera.z)
    view.eyeLevel=height<6.5&&distance<100
    view.x=view.eyeLevel?camera.x:target.x
    view.z=view.eyeLevel?camera.z:target.z
    view.yaw=Math.atan2(target.x-camera.x,camera.z-target.z)*180/Math.PI
    view.range=view.eyeLevel?Math.max(1.6,height):distance
    life?.update(t,view)
  }
  function dispose(){
    d.signal.removeEventListener('abort',dispose)
    life?.dispose()
  }
  d.signal.addEventListener('abort',dispose,{once:true})
  return {update,dispose}
}
