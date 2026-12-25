import type {LifeRoad} from './types'

export type Path = {length:number,width:number}

type Point = {x:number,z:number,yaw:number,s:number}
type InternalPath = {points:Point[]}

const internals = new WeakMap<Path,InternalPath>()
const epsilon = 1e-4

function finite(value:number) { return Number.isFinite(value) }
function distance(a:{x:number,z:number},b:{x:number,z:number}) { return Math.hypot(b.x-a.x,b.z-a.z) }
function yaw(dx:number,dz:number) { return Math.atan2(dx,dz) }
function addPoint(points:Point[],x:number,z:number,heading:number) {
  const previous=points[points.length-1]
  if(previous && Math.hypot(x-previous.x,z-previous.z)<epsilon) {
    previous.yaw=heading
    return
  }
  points.push({x,z,yaw:heading,s:0})
}

/** Build a compact, gently rounded centreline from road survey points. */
export function makePath(road:LifeRoad):Path|null {
  const source=Array.isArray(road?.points)?road.points:[]
  const vertices:{x:number,z:number}[]=[]
  for(const p of source) {
    if(!p || !finite(p.x) || !finite(p.z)) continue
    const next={x:p.x,z:p.z}
    if(!vertices.length || distance(vertices[vertices.length-1],next)>=epsilon) vertices.push(next)
  }
  if(vertices.length<2) return null

  const width=road.width!==undefined && finite(road.width) && road.width>0 ? Math.max(.5,Math.min(80,road.width)) : 3.5
  const count=vertices.length
  const dirs:{x:number,z:number,length:number}[]=[]
  for(let i=0;i<count-1;i++) {
    const dx=vertices[i+1].x-vertices[i].x
    const dz=vertices[i+1].z-vertices[i].z
    const length=Math.hypot(dx,dz)
    if(length<epsilon) return null
    dirs.push({x:dx/length,z:dz/length,length})
  }
  const cuts=Array.from({length:count},()=>0)
  for(let i=1;i<count-1;i++) {
    const incoming=dirs[i-1],outgoing=dirs[i]
    // A near reversal has no useful rounded corner; keep the surveyed vertex.
    const dot=incoming.x*outgoing.x+incoming.z*outgoing.z
    if(dot<-.94) continue
    cuts[i]=Math.min(incoming.length*.2,outgoing.length*.2,width*.4)
  }

  const points:Point[]=[]
  addPoint(points,vertices[0].x,vertices[0].z,yaw(dirs[0].x,dirs[0].z))
  for(let i=1;i<count-1;i++) {
    const v=vertices[i],before=dirs[i-1],after=dirs[i],cut=cuts[i]
    const sx=v.x-before.x*cut,sz=v.z-before.z*cut
    const ex=v.x+after.x*cut,ez=v.z+after.z*cut
    addPoint(points,sx,sz,yaw(before.x,before.z))
    if(cut===0) {
      addPoint(points,v.x,v.z,yaw(after.x,after.z))
      continue
    }
    const bend=Math.acos(Math.max(-1,Math.min(1,before.x*after.x+before.z*after.z)))
    const steps=Math.max(4,Math.min(16,Math.ceil(bend*10)))
    for(let j=1;j<=steps;j++) {
      const t=j/steps,one=1-t
      const x=one*one*sx+2*one*t*v.x+t*t*ex
      const z=one*one*sz+2*one*t*v.z+t*t*ez
      const dx=2*one*(v.x-sx)+2*t*(ex-v.x)
      const dz=2*one*(v.z-sz)+2*t*(ez-v.z)
      addPoint(points,x,z,yaw(dx,dz))
    }
  }
  const last=vertices[count-1],finalDir=dirs[dirs.length-1]
  addPoint(points,last.x,last.z,yaw(finalDir.x,finalDir.z))
  if(points.length<2) return null

  let length=0
  for(let i=1;i<points.length;i++) {
    length+=Math.hypot(points[i].x-points[i-1].x,points[i].z-points[i-1].z)
    points[i].s=length
  }
  if(!finite(length) || length<epsilon) return null
  const path:Path={length,width}
  internals.set(path,{points})
  return path
}

/** Sample position and tangent; positive offset is the +x side when heading +z. */
export function pointAt(path:Path,s:number,offset:number):{x:number,z:number,yaw:number} {
  const data=internals.get(path)
  if(!data || data.points.length<2) return {x:0,z:0,yaw:0}
  const points=data.points
  const at=finite(s)?Math.max(0,Math.min(path.length,s)):0
  const side=finite(offset)?offset:0
  let lo=0,hi=points.length-1
  while(lo+1<hi) {
    const mid=(lo+hi)>>1
    if(points[mid].s<=at) lo=mid
    else hi=mid
  }
  const a=points[lo],b=points[Math.min(lo+1,points.length-1)]
  const span=b.s-a.s
  const t=span>epsilon?Math.max(0,Math.min(1,(at-a.s)/span)):0
  let delta=b.yaw-a.yaw
  while(delta>Math.PI) delta-=Math.PI*2
  while(delta< -Math.PI) delta+=Math.PI*2
  const heading=a.yaw+delta*t
  const x=a.x+(b.x-a.x)*t+Math.cos(heading)*side
  const z=a.z+(b.z-a.z)*t-Math.sin(heading)*side
  return {x,z,yaw:heading}
}
