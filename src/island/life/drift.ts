import type {BodyMotion} from './body'

type Foot={x:number,z:number,yaw:number}
type Current={h:number,vx:number,vz:number}
type Options={
  key:number
  start:number
  step:number
  path:(t:number)=>Foot
  flow:(x:number,z:number,t:number)=>Current
  solid?:(x:number,z:number,t:number)=>boolean
  /** Stop sampling only once outside the neighbourhood represented by this track. */
  limit?:number
  /** Long regional histories permit coarser steps after the initial impact. */
  archiveStep?:number
}
type Knot={t:number,x:number,z:number,vx:number,vz:number,spin:number,h:number}
export type Carried=Foot & {motion:BodyMotion}

const clamp=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v))
const blend=(a:number,b:number,f:number)=>a+f*(b-a)
function finite(v:number){return Number.isFinite(v)?v:0}
function current(a:Current){
  const h=clamp(finite(a.h),0,80)
  const vx=finite(a.vx),vz=finite(a.vz)
  const scale=h>.02?Math.min(1,14/(Math.hypot(vx,vz)||1)):0
  return {h,vx:vx*scale,vz:vz*scale}
}

/**
 * A visual Lagrangian tracer with relaxation, bed contact and a short
 * ballistic impulse. Thresholds pace the animation, not human outcomes.
 * Only complete time steps are cached. A partial step for presentation
 * never feeds the next step, so direct seek and live replay agree.
 */
export function createDrift({key,start,step,path,flow,solid,limit=380,archiveStep=0}:Options){
  const dt=clamp(finite(step),.025,.5)
  const phase=((Math.imul(key,0x9e3779b9)>>>0)/4294967296)
  const side=phase<.5?1:-1
  const knots:Knot[]=[]
  let next=Math.max(0,start),yaw=0,heading=0,launch=0,exited=false
  function contact(t:number){
    const p=path(t)
    if(!Number.isFinite(p.x+p.z+p.yaw)||solid?.(p.x,p.z,t))return false
    const {h,vx,vz}=current(flow(p.x,p.z,t))
    const v=Math.hypot(vx,vz)
    if(h<.14||h*(.86+v*v*.46)<.73+.26*phase)return false
    yaw=p.yaw
    heading=v>.04?Math.atan2(vx,vz):yaw
    // A short loss of support at the crest. Launch is the vertical
    // component of a deflection, bounded by the incoming flow speed.
    launch=Math.min(4.2,v*(.78+.14*phase))*clamp(h*2.3,.2,1)
    knots.push({x:p.x,z:p.z,vx:vx*.36,vz:vz*.36,h,t,spin:0})
    return true
  }
  function integrate(last:Knot,elapsed:number){
    const age=last.t-knots[0].t
    let x=last.x,z=last.z,vx=last.vx,vz=last.vz
    const {h,vx:u,vz:v}=current(flow(x,z,last.t+elapsed*.5))
    const speed=Math.hypot(u,v)
    const buoyancy=clamp((h-.055)/.52,0,1)
    const slip=buoyancy*(.91+.078*phase)
    const response=.3+.11*phase+.38*(1-buoyancy)
    const decay=Math.exp(-elapsed/response)
    const endX=blend(u*slip,vx,decay),endZ=blend(v*slip,vz,decay)
    // Integrate exponential relaxation analytically over the interval.
    const dx=u*slip*elapsed+response*(vx-endX)
    const dz=v*slip*elapsed+response*(vz-endZ)
    vx=endX;vz=endZ
    const steps=solid?Math.max(1,Math.ceil(Math.hypot(dx,dz)/.55)):1
    for(let i=1;i<=steps;i++){
      const tx=x+dx/steps,tz=z+dz/steps,clock=last.t+i*elapsed/steps
      if(!solid||!solid(tx,tz,clock)){x=tx;z=tz;continue}
      // Slide where a component is unblocked, stop against a closed face.
      if(Math.abs(dx)>1e-5&&!solid(tx,z,clock)){x=tx;vz=0}
      else if(Math.abs(dz)>1e-5&&!solid(x,tz,clock)){z=tz;vx=0}
      else{vx=vz=0;break}
    }
    const travel=Math.hypot(x-last.x,z-last.z)
    const spin=last.spin+side*(travel*(.028+.04*phase)+
      Math.min(speed,5)*.44*Math.exp(-age/1.1)*elapsed*buoyancy)
    if(Math.hypot(x-knots[0].x,z-knots[0].z)>limit)exited=true
    return {t:last.t+elapsed,x,z,vx,vz,spin,h}
  }
  return function at(t:number):Carried|null{
    if(!Number.isFinite(t)||t<start||!Number.isFinite(next))return null
    while(!knots.length&&next<=t+1e-9){
      if(contact(next))break
      // Only sample sparsely long after a known first-arrival window.
      next+=archiveStep&&next-start>50?Math.min(archiveStep*.2,2):dt
    }
    if(!knots.length||t<knots[0].t-1e-9)return null
    const first=knots[0]
    let last=knots[knots.length-1]
    while(!exited&&last.t<t){
      const age=last.t-first.t
      const quiet=last.h<.06&&Math.hypot(last.vx,last.vz)<.035
      const interval=age<10||!archiveStep?dt:
        quiet?Math.min(4,archiveStep*.3):age<45?.35:Math.min(1.5,archiveStep*.2)
      last=integrate(last,Math.max(dt,interval))
      knots.push(last)
    }
    let i=0,j=knots.length-1
    while(i+1<j){
      const mid=(i+j)>>1
      if(knots[mid].t<t)i=mid
      else j=mid
    }
    const a=knots[i],b=knots[j],f=clamp((t-a.t)/(b.t-a.t||1),0,1)
    const x=blend(a.x,b.x,f),z=blend(a.z,b.z,f)
    const vx=blend(a.vx,b.vx,f),vz=blend(a.vz,b.vz,f)
    const age=Math.max(0,t-first.t),speed=Math.hypot(vx,vz)
    const water=clamp(finite(flow(x,z,t).h),0,80)
    const lift=Math.max(0,launch*age-4.905*age*age)
    return {x,z,yaw,motion:{age,water,speed,spin:blend(a.spin,b.spin,f),lift,
      heading:speed>.03?Math.atan2(vx,vz):heading,wet:clamp(.36+age*1.8,.36,1)}}
  }
}
