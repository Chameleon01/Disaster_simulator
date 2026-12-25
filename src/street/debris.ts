import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { StreetFlow } from './buildingDamage'
import type { Ground } from './environment'

const {clamp, lerp, smoothstep} = T.MathUtils
const samplesPerSecond = 8
const last = 60 * samplesPerSecond
const stride = 3
const pieces = [
  {name:'debris_driftwood', count:22, draft:.038, drag:2.9, halfHeight:.053},
  {name:'debris_fish_crate', count:7, draft:.097, drag:2.2, halfHeight:.125},
  {name:'debris_roof_sheet', count:5, draft:.066, drag:1.5, halfHeight:.045},
] as const

// Visual drifters have no feedback on the hydraulic fields. Build tracks once on
// a fixed clock, so seeking never integrates backwards, nor depends on FPS.
export function beachTrack(x:number,z:number,heading:number,kind:number,flow:StreetFlow) {
  const {drag,draft}=pieces[kind]
  const path=new Float32Array((last+1)*stride)
  const dt=1/samplesPerSecond
  const velocityMinZ=(flow as StreetFlow & {velocityMinZ?:number}).velocityMinZ
  const minZ=velocityMinZ===undefined||velocityMinZ>=-8 ? -6.34 : Math.max(-18,velocityMinZ)
  let vx=0,vz=0
  for(let i=0;i<=last;i++){
    const k=i*stride
    path[k]=x;path[k+1]=z;path[k+2]=heading
    if(i===last)break
    const sample=flow(x,z,(i+.5)*dt)
    const mobile=smoothstep(sample.h,draft,draft+.15)
    const damp=Math.exp(-(1-mobile)*dt*11)
    const pull=1-Math.exp(-drag*mobile*dt)
    vx=lerp(vx,sample.vx,pull)*damp
    vz=lerp(vz,sample.vz,pull)*damp
    // Keep legacy archives outside the old shoreline; coupled archives can
    // enter the newly sampled offshore strip only through continuously wet cells.
    const nextX=clamp(x+vx*dt,-119,119)
    const nextZ=clamp(z+vz*dt,minZ,114)
    const distance=Math.hypot(nextX-x,nextZ-z)
    const steps=Math.ceil(distance/.35)
    let clear=true
    for(let sample=1;sample<=steps;sample++){
      const f=sample/steps
      if(flow(lerp(x,nextX,f),lerp(z,nextZ,f),(i+1)*dt).h<.018){clear=false;break}
    }
    if(clear){x=nextX;z=nextZ}else{vx=0;vz=0}
    if(z<=minZ)vz=Math.max(0,vz)
    const bearing=Math.atan2(-vz,vx)
    const spin=.24*Math.sin(heading*1.7+x*.82+z*.64)
    heading+=dt*mobile*Math.min(1,Math.hypot(vx,vz))*(.55*Math.sin(2*(bearing-heading))+spin)
  }
  return path
}

export async function addBeachDebris(scene:T.Scene,ground:Ground) {
  const {scene:model}=await new GLTFLoader().loadAsync('/street/debris.glb')
  const batches=pieces.map(({name,count,halfHeight,draft},kind)=>{
    const source=model.getObjectByName(name)
    if(!(source instanceof T.Mesh))throw Error('Geometria assente in debris.glb: '+name)
    const batch=new T.InstancedMesh(source.geometry,source.material,count)
    batch.name=name
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
    batch.receiveShadow=true;batch.frustumCulled=false
    scene.add(batch)
    // Driftwood rests on the strand. Crates and light sheets arrive from offshore.
    const seeds=Array.from({length:count},(_,i)=>{
      const phase=kind*7.32+(i+1)*2.39996
      const x=154*((i+.5)/count-.5)+Math.sin(phase*1.3)*3.7
      const z=kind===0 ? 23+9*Math.sin(phase*2.4) : 43+kind*3+9*Math.sin(phase*1.8)
      const size=.82+.22*Math.cos(phase)
      batch.setColorAt(i,new T.Color().setScalar(.87+.22*Math.sin(phase*1.4)))
      return {x,z,phase,size,path:new Float32Array(0)}
    })
    return {batch,kind,halfHeight,draft,seeds}
  })
  const pose=new T.Object3D()
  let previous=NaN,active:StreetFlow|undefined
  return (time:number,flow:StreetFlow)=>{
    if(active!==flow){
      for(const {kind,seeds} of batches)for(const p of seeds)p.path=beachTrack(p.x,p.z,p.phase,kind,flow)
      active=flow;previous=NaN
    }
    if(time===previous)return
    previous=time
    const tick=clamp(time*samplesPerSecond,0,last),i=Math.min(last-1,Math.floor(tick))
    const k=i*stride,f=tick-i
    for(const {batch,halfHeight,draft,seeds} of batches){
      seeds.forEach(({path,phase,size},index)=>{
        const x=lerp(path[k],path[k+stride],f),z=lerp(path[k+1],path[k+stride+1],f)
        const yaw=lerp(path[k+2],path[k+stride+2],f)
        const {h,vx,vz}=flow(x,z,time)
        const wet=smoothstep(h,draft,.24)
        const chop=wet*Math.min(1,.09+.25*Math.hypot(vx,vz))
        const y=ground(x,z)+halfHeight*size+Math.max(0,h-draft*size)
        pose.position.set(x,y+.011+.039*chop*Math.sin(4.3*time+phase),z)
        // Roll about the long axis. Align grounded pieces with the beach slope.
        const slope=z>7 ? .088*(1-wet) : 0
        pose.rotation.set(slope*Math.cos(yaw)+chop*.18*Math.cos(phase+time*3.2),
          yaw,slope*Math.sin(yaw)+chop*.14*Math.sin(phase+time*3.7),'YXZ')
        pose.scale.setScalar(size)
        pose.updateMatrix()
        batch.setMatrixAt(index,pose.matrix)
      })
      batch.instanceMatrix.needsUpdate=true
    }
  }
}
