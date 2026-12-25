import {createDrift} from './drift'
import type {BodyMotion} from './body'
import {MathUtils} from 'three'
import {makePath,pointAt,type Path} from './paths'
import type {LifeRoad,LifeSample,LifeSampler,LifeView,LifeOptions,LifeAtlas} from './types'

const {clamp,smoothstep,euclideanModulo,lerp}=MathUtils
const cell=64,halfTurn=Math.PI
const bucket=(x:number,z:number)=>x+z*1048576
export const maxPeople=20
export type Pose={
  key:number,x:number,z:number,yaw:number,ground:number,opacity:number,
  motion?:BodyMotion,foot:LifeSample,walk:number,run:number,chat:number,distance:number
}
type Trace={s:number,offset:number,heading:number}
type Run={anchor:Trace,cue:number,dir:number,reach:number}
type History=LifeOptions['history']
type Block={shore:boolean,tracks:Map<number,ReturnType<typeof createDrift>>,plans:Map<number,Run|null>,path:Path,start:number,length:number,x:number,z:number,key:number}
type Candidate=Pose & {rank:number}

function mix(x:number){
  x=Math.imul(x^(x>>>16),0x7feb352d)
  x=Math.imul(x^(x>>>15),0x846ca68b)
  return (x^(x>>>16))>>>0
}
const random=(key:number,k:number)=>mix(key+Math.imul(k,0x9e3779b9))/4294967296

function signature(road:LifeRoad,seed:number){
  let key=seed
  const id=String(road.id??'')
  for(let i=0;i<id.length;i++)key=mix(key^id.charCodeAt(i))
  if(id)return key
  // Never use a tile's position in the current stream as an identity.
  for(const p of road.points)if(p)key=mix(mix(key^Math.round(10*p.x))^Math.round(10*p.z))
  return key
}

function valid(a:LifeSample|null):a is LifeSample{
  return !!a&&Number.isFinite(a.ground)&&Number.isFinite(a.h)
}

// A continuous walking circuit on one shoulder. The small semicircles avoid
// snapping through 180 degrees at a tile boundary or backing up in a walk clip.
function circuit(length:number,progress:number,r:number){
  const arc=r*halfTurn,straight=length-2*r
  let u=euclideanModulo(progress,2*(straight+arc))
  if(u<straight)return {s:r+u,lateral:-r,heading:0}
  u-=straight
  if(u<arc)return {s:length-r+r*Math.sin(u/r),lateral:-r*Math.cos(u/r),heading:u/r}
  u-=arc
  if(u<straight)return {s:length-r-u,lateral:r,heading:halfTurn}
  u-=straight
  return {s:r-r*Math.sin(u/r),lateral:r*Math.cos(u/r),heading:halfTurn+u/r}
}

function along(path:Path,start:number,length:number,s:number,offset:number){
  return pointAt(path,start+clamp(s,0,length),offset)
}

// Sample fixed points on both pavements, not successive frame positions.
// A short approach on either side of furniture bends the path around it.
function steering(occupied?:LifeOptions['occupied']){
  const widths=new WeakMap<Path,Map<number,number>>()
  return (path:Path,s:number,offset:number)=>{
    if(!occupied)return offset
    const side=Math.sign(offset),half=path.width/2,step=.5
    let cache=widths.get(path)
    if(!cache)widths.set(path,cache=new Map())
    let adjusted=Math.abs(offset)
    const base=Math.round(s/step)
    for(let i=Math.max(0,base-4);i<=base+4&&i*step<=path.length;i++){
      const k=side*(i+1)
      let clear=cache.get(k)
      if(clear===undefined){
        const edge=half+(path.width<4?.45:path.width<=6?1.2:1.8)*.5
        clear=Infinity
        for(let width=edge;width>0;width-=.32){
          const p=pointAt(path,i*step,side*width)
          if(!occupied(p.x,p.z,.51))break
          clear=Math.max(0,width-.32)
        }
        cache.set(k,clear)
      }
      if(clear<adjusted){
        const weight=1-smoothstep(Math.abs(i*step-s),.32,2)
        adjusted=Math.min(adjusted,lerp(Math.abs(offset),clear,weight))
      }
    }
    return side*adjusted
  }
}

// These weights only drive character animation. They are not a measure of
// vulnerability, a route recommendation, or the outcome for any individual.
function cue(a:LifeSample){
  const speed=Math.hypot(a.vx||0,a.vz||0)
  return smoothstep(Math.max(0,a.h)*(1+.28*Math.min(6,speed)),.014,.16)
}

// The atlas contains the first positive *exported frame*, not a person's
// response time. Search the short visible section of this side of the street,
// then anchor each actor at its unperturbed location as the water appears.
// All subsequent movement is analytic in replay time (including a direct seek).
function planRun(block:Block,phase:number,atTime:(t:number)=>Trace,atlas:LifeAtlas,sample:LifeSampler):Run|null{
  const {path,start,length}=block
  const timeAt=(s:number,offset:number)=>{
    const p=along(path,start,length,s,offset)
    const first=atlas.firstWet(p.x,p.z)
    return first!==null&&first>0&&Number.isFinite(first)?first:Infinity
  }
  const offset=atTime(0).offset
  const steps=Math.ceil(length/3)
  let cue=Infinity
  for(let i=0;i<=steps;i++){
    const s=i/steps*length
    const wet=timeAt(s,offset)
    if(!Number.isFinite(wet))continue
    // Both water renderers interpolate from the previous output. Use that
    // interval as an animation cue, keeping the original raster unchanged.
    const trigger=Math.max(0,wet-atlas.interval+.34+1.04*phase)
    if(trigger>=cue)continue
    const near=atTime(trigger)
    if(Math.abs(s-near.s)<13)cue=trigger
  }
  if(!Number.isFinite(cue))return null
  const anchor=atTime(cue)
  const prev=timeAt(anchor.s-11,anchor.offset),next=timeAt(anchor.s+11,anchor.offset)
  let dir=next>prev?1:-1
  if(next===prev){
    const a=along(path,start,length,anchor.s-8,anchor.offset)
    const b=along(path,start,length,anchor.s+8,anchor.offset)
    const slope=(sample(b.x,b.z,cue)?.ground??0)-(sample(a.x,a.z,cue)?.ground??0)
    dir=Math.abs(slope)>.05?Math.sign(slope):Math.cos(anchor.heading)>=0?1:-1
  }
  const end=dir>0?path.length-start-anchor.s:start+anchor.s
  const reach=Math.max(0,Math.min(end-.4,16+phase*12))
  return {anchor,cue,dir,reach}
}

function pose(block:Block,index:number,count:number,t:number,sample:LifeSampler,steer:ReturnType<typeof steering>,atlas?:LifeAtlas,history?:History):Candidate|null{
  const {path,start,length}=block
  const key=mix(block.key+index),phase=random(key,1)
  const talking=index>=count
  const lane=(index%2===0?1:-1)*(random(block.key,2)>.5?1:-1)
  const side=talking?(random(block.key,3)>.5?1:-1):lane
  // Pavement width and kerb follow the metre section in district/ground.ts.
  const pavement=path.width<4?.45:path.width<=6?1.2:1.8
  const radius=Math.min(.29,pavement*.20)
  const shoulder=path.width*.5+pavement*(talking?.67:.48)
  const lateral=side*shoulder
  const period=2*(length-2*radius+Math.PI*radius)
  const pace=.92+.53*random(key,2)
  const position=period*((index+random(block.key,5)*.8+.16*phase)/count)
  const chatAt=length*(.25+.5*random(block.key,4))+(index===count?-.59:.59)
  const trace=(clock:number):Trace=>{
    if(talking)return {s:chatAt,offset:lateral,heading:index===count?0:halfTurn}
    const loop=circuit(length,position+clock*pace,radius)
    return {s:loop.s,offset:lateral+loop.lateral,heading:loop.heading}
  }
  if(atlas&&!block.plans.has(key))block.plans.set(key,planRun(block,phase,trace,atlas,sample))
  const plan=block.plans.get(key)
  // Separate the dry route from the water sampler. A seek into a flooded
  // district must reconstruct the same interception as continuous playback.
  function onFoot(t:number){
    const fleeing=plan&&t>=plan.cue?plan:null
    const origin=fleeing?fleeing.anchor:trace(t)
    const {s,offset,heading}=origin
    let nextS=start+s,facing=heading,distance=talking?0:t*pace
    let run=0,walk=talking?0:1,chat=talking?.42+.52*Math.sin(.66*t+index*Math.PI)**2:0
    const turnTo=(direction:number)=>{
      const delta=(direction>0?0:halfTurn)-heading
      return Math.atan2(Math.sin(delta),Math.cos(delta))
    }
    if(fleeing){
      const {dir,cue:trigger,reach}=fleeing
      const dt=t-trigger,turn=turnTo(dir)
      const delay=Math.abs(turn)*.13
      const v=2.6+phase*.86,up=.72,down=1
      const u=clamp(dt-delay,0,1e5)
      // Integrate a trapezoidal speed law. Short segments use a triangle.
      const peak=Math.min(1,Math.sqrt(2*reach/(v*(up+down))))
      const a=up*peak,b=peak>0?Math.max(a,reach/(peak*v)+(up-down)*peak*.5):0
      const braking=clamp(u-b,0,down*peak)
      const advance=u<a?v*u*u/(2*up):v*(peak*(Math.min(u,b)-.5*a+braking)-.5*braking*braking/down)
      nextS+=dir*advance
      facing+=turn*smoothstep(dt,0,.34+delay)
      run=Math.max(0,Math.min(peak,u/up)-braking/down)
      walk*=1-smoothstep(dt,0,up)
      chat*=1-smoothstep(dt,0,.35)
      distance=(talking?0:trigger*pace)+advance
    }else if(!atlas){
      // A custom caller may supply only a live local sample and no atlas.
      const location=along(path,start,length,s,offset)
      const local=sample(location.x,location.z,t)
      if(!valid(local))return null
      const a=along(path,start,length,s-4.5,offset),b=along(path,start,length,s+4.5,offset)
      const before=sample(a.x,a.z,t),ahead=sample(b.x,b.z,t)
      const nearby=Math.max(valid(before)?cue(before):0,valid(ahead)?cue(ahead):0)
      const lead=local.arrival!=null&&Number.isFinite(local.arrival)&&local.arrival>0
        ?smoothstep(t-local.arrival,-4.8+phase*2,-.4)*(1-smoothstep(t-local.arrival,2,7)):0
      const haste=Math.max(lead,cue(local),.85*nearby)
      let dir=Math.cos(heading)>=0?1:-1
      if(valid(before)&&valid(ahead)){
        const signal=before.h-ahead.h+.23*(ahead.ground-before.ground)
        if(Math.abs(signal)>.045)dir=Math.sign(signal)
      }
      const advance=(1.75+phase*1.8)*haste*haste+1.5*cue(local)
      nextS=start+clamp(s+dir*advance,0,length)
      facing+=turnTo(dir)*smoothstep(haste,.03,.74)
      run=haste
      walk*=1-haste
      chat*=1-haste
      distance+=advance
    }
    const shifted=steer(path,nextS,offset)
    const next=pointAt(path,nextS,shifted)
    // Turn the shoulders into the bend when passing a kiosk or parked scooter.
    const steeringAngle=Math.atan2(steer(path,nextS+.35,offset)-steer(path,nextS-.35,offset),.7)
    const yaw=next.yaw+facing+steeringAngle*Math.max(run,walk)
      +(talking?.15*Math.sin(t*.85+phase*6):.035*Math.sin(t*1.23+phase*6))*(1-run)
    const stepDown=block.shore?.20:.10*(1-smoothstep(Math.abs(shifted)-path.width/2,-.14,.04))
    return {x:next.x,z:next.z,yaw,stepDown,walk,run,chat,distance}
  }
  if(history&&plan&&t>=plan.cue-2){
    let track=block.tracks.get(key)
    if(!track){
      track=createDrift({key,start:Math.max(0,plan.cue-2),step:.125,archiveStep:history.step,
        path:clock=>onFoot(clock)!,flow:history.flow,solid:history.solid,limit:360})
      block.tracks.set(key,track)
    }
    const carried=track(t)
    if(carried){
      const {x,z,yaw,motion}=carried
      const foot=history.surface(x,z,t)
      if(!valid(foot))return null
      motion.water=Math.max(0,foot.h)
      const stride=onFoot(t-motion.age)!
      const weight=1-smoothstep(motion.age,0,.45)
      return {x,z,yaw,motion,foot,key,opacity:1,ground:foot.ground,rank:0,
        walk:stride.walk*weight,run:stride.run*weight,chat:stride.chat*weight,distance:stride.distance}
    }
  }
  const stride=onFoot(t)
  if(!stride)return null
  const {x,z,yaw,stepDown,walk,run,chat,distance}=stride
  const at=sample(x,z,t)
  if(!valid(at))return null
  const depth=Math.max(0,at.h)
  const opacity=history?1:1-smoothstep(depth,.44,.84)
  if(opacity<.015)return null
  const mobility=1-smoothstep(depth,.23,.65)
  return {key,x,z,yaw,foot:at,ground:at.ground-stepDown,opacity,
    walk:walk*mobility,run:run*mobility,chat,distance,rank:0}
}

/** Spatially bucket short road sections once, never walk the island per frame. */
export function createCrowd(roads:readonly LifeRoad[],seed=0,occupied?:LifeOptions['occupied'],atlas?:LifeAtlas,history?:History){
  const steer=steering(occupied)
  const buckets=new Map<number,Block[]>(),seen=new Set<number>()
  for(const road of roads){
    const path=makePath(road)
    if(!path||path.length<6||path.length>200000)continue
    const id=signature(road,seed)
    if(seen.has(id))continue
    seen.add(id)
    const n=Math.ceil(path.length/55),length=path.length/n
    for(let i=0;i<n;i++){
      const start=i*length,p=pointAt(path,start+.5*length,0)
      const idCell=bucket(Math.floor(p.x/cell),Math.floor(p.z/cell))
      let group=buckets.get(idCell)
      if(!group)buckets.set(idCell,group=[])
      group.push({shore:!!road.shore,tracks:new Map(),plans:new Map(),path,start,length,x:p.x,z:p.z,key:mix(id^Math.imul(1442695041,i+1))})
    }
  }
  return (t:number,view:LifeView,sample:LifeSampler):Pose[]=>{
    const {x,z,range}=view
    if(!Number.isFinite(t+x+z+range)||range>=198||range<0)return []
    const fade=1-smoothstep(range,152,198)
    const angle=(view.yaw??0)*Math.PI/180,fx=Math.sin(angle),fz=-Math.cos(angle)
    const limit=view.eyeLevel?56:clamp(range*.83+23,42,88)
    // Include upstream starting positions once the front can carry actors
    // through the scene. Keep the search finite even in an island overview.
    const radius=limit+(history?108:32)
    const nearby:Block[]=[]
    for(let i=Math.floor((x-radius)/cell);i<=Math.floor((x+radius)/cell);i++)
      for(let j=Math.floor((z-radius)/cell);j<=Math.floor((z+radius)/cell);j++){
        const group=buckets.get(bucket(i,j))
        if(group)for(const b of group)if(Math.hypot(b.x-x,b.z-z)<radius)nearby.push(b)
      }
    const candidates:Candidate[]=[]
    for(const block of nearby){
      const count=Math.max(1,Math.round(block.length/(block.path.width>=4?9.2:14)))
      const pair=block.length>23&&block.path.width>2.5&&random(block.key,7)<.46
      for(let i=0;i<count+(pair?2:0);i++){
        const p=pose(block,i,count,t,sample,steer,atlas,history)
        if(!p||(!p.motion&&occupied?.(p.x,p.z,.23)))continue
        const dx=p.x-x,dz=p.z-z,d=Math.hypot(dx,dz)
        if(d>limit)continue
        let rank=d
        // Spend the limited skinning budget near the active face of the wave.
        if(p.motion)rank-=14+16*(1-smoothstep(p.motion.age,1,9))
        else if(block.shore||p.run>.5)rank-=13
        if(view.eyeLevel){
          const forward=dx*fx+dz*fz
          const side=Math.abs(dz*fx-dx*fz)
          if(view.yaw!==undefined&&forward<.4)continue
          if(view.yaw!==undefined)rank+=Math.max(0,side-.48*forward)*3
          p.opacity*=smoothstep(d,.75,1.4)
        }
        p.opacity*=fade*(1-smoothstep(d,.74*limit,limit))
        if(p.opacity<.02)continue
        p.rank=rank
        candidates.push(p)
      }
    }
    candidates.sort((a,b)=>a.rank-b.rank||a.key-b.key)
    const visible:Pose[]=[]
    for(const p of candidates){
      if(visible.some(q=>(p.x-q.x)**2+(p.z-q.z)**2<.68**2))continue
      visible.push(p)
      if(visible.length>=(range>115?12:maxPeople))break
    }
    return visible
  }
}
