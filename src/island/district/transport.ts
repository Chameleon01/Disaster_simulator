import {MathUtils} from 'three'
import type {District,DistrictHistory,WaterSample,XZ} from './types'

// Approximate props, not hydraulic obstructions. draft [m], drag time [s],
// response to depth × velocity² [m³/s²], final tip [rad], spin [rad/m].
// A short reach limits bulky props snagging in a developed neighbourhood.
export const properties={
  lamp:    [7,   6,   10.0,1.54,.001],
  bench:   [.70, 4,    3.50,1.33,.046],
  scooter: [1.3, 3.7,  1.42,1.50,.083],
  cart:    [.46, 2.5,   .79,1.56,.061],
  parasol: [.18, 1.2,   .32,1.50,.092],
  lounger: [.13, 1.85,  .15,1.36,.074],
  surf:    [.37, 1.65,  .45,1.49,.048],
  table:   [.24, 1.66,  .29,1.46,.102],
  boat:    [.25, 3.5,   .28, .21,.019],
  menu:    [.15,  .83,  .12,1.49,.118],
  chair:   [.14, 1.18,  .14,1.57,.135],
  crate:   [.13, 1.01,  .13,1.42,.115],
  board:   [.09,  .85,  .09,1.56,.082],
} as const

export type Kind=keyof typeof properties
export type Anchor=XZ & {kind:Kind, phase:number, onset?:number}
type Knot=XZ & {t:number,vx:number,vz:number,spin:number,tip:number,travel:number}
const {clamp,lerp,smoothstep}=MathUtils
const scratch=()=>({h:0,vx:0,vz:0,eta:0,z:0,wet:false,marine:false,arrivalS:-1})

// No dependency on previous render times. Extend on a fixed time lattice,
// including the sample just beyond the requested instant. Interpolate on
// that lattice in both directions during scrubbing. No poses in GPU history.
export function traceProp(d:District,a:Anchor){
  const [draft,lag,load,angle,turn]=properties[a.kind]
  const lamp=a.kind==='lamp',boat=a.kind==='boat'
  const side=Math.cos(a.phase*4.31)<0?-1:1
  const variation=.88+.12*Math.sin(a.phase*2.69)
  const first:Knot={x:a.x,z:a.z,t:0,vx:0,vz:0,spin:0,tip:0,travel:0}
  const knots:Knot[]=[first],result={...first}
  const water=scratch(),next=scratch()
  const radius=boat?.65:lamp?.1:.21
  const inside=d.occupied(a.x,a.z,radius)
  let history:DistrictHistory|null|undefined,gate=0,done=false,blocked=0
  const anchorLift=d.ground(a.x,a.z)
  function reset(h:DistrictHistory|null){
    history=h;knots.length=1;blocked=0;done=false
    gate=0
    if(!h){
      // A live renderer with no history must wait for the archive instead
      // of using the currently visible frame to invent motion in the past.
      done=!!d.history
      return
    }
    const water=h.sample(a.x,a.z,0,next)
    const crest=h.crestAt?.(a.x,a.z)??-1
    const start=water.arrivalS
    if(start<0&&!water.marine){done=true;return}
    gate=Math.max(0,start,crest<0?0:crest-.68)
    if(water.marine&&crest<0&&start<0)done=true
    if(gate>0)knots.push({...first,t:gate})
  }
  function sample(x:number,z:number,t:number,out:WaterSample){
    if(history)return history.sample(x,z,t,out)
    const v=d.sample(x,z,t)
    out.h=v.h;out.vx=v.vx;out.vz=v.vz;out.wet=v.h>.01
    return out
  }
  function extend(k:Knot){
    const {x,z,t}=k
    const w=sample(x,z,t,water)
    const speed=Math.hypot(w.vx,w.vz)
    let column=w.h
    if(history&&(w.marine||history.scenario==='mega'||history.scenario==='island')){
      // A source cell may straddle both the beach and the sea. A submerged
      // seabed alone cannot float furniture which is still on dry sand.
      column=Math.max(0,Math.min(w.h,w.eta-(k.travel<.001?anchorLift:d.ground(x,z))))
    }
    const wet=w.wet&&column>.035
    const active=wet&&(speed>.06||Math.hypot(k.vx,k.vz)>.04)
    const dt=history?Math.min(
      t-gate<9?.25:t-gate<25?.5:active?clamp(2.5/Math.max(speed,.1),.35,3):
        Math.min(10,history.stepS*.5),
      history.durationS-t):.25
    if(!(dt>0)){done=true;return}
    const terminal=t+dt
    const force=column*speed*speed
    const drive=wet?smoothstep(force,load*variation*.48,load*variation*1.52):0
    const afloat=wet?smoothstep(column,draft*.43,draft*1.37):0
    const lift=lamp?0:Math.max(drive,afloat*smoothstep(speed,.07,.75))
    const target=lamp?drive:boat?lift:Math.max(drive,lift,smoothstep(column,.18+draft,.6+draft))
    // Plastic rotation. After the water drains the same side stays down.
    const tip=k.tip+Math.max(0,target*angle*(boat?.97:.89+.11*variation)-k.tip)*
      (1-Math.exp(-dt/Math.max(.25,lag*.29)))
    const drag=lift*variation*(.25+.65*afloat)*(1-Math.exp(-Math.max(0,t-gate)/.52))
    const relax=1-Math.exp(-dt/(active?lag:.35))
    const skew=.124*Math.sin(a.phase*1.37+k.travel*.043)
    let vx=lerp(k.vx,(w.vx-skew*w.vz)*drag,relax)
    let vz=lerp(k.vz,(w.vz+skew*w.vx)*drag,relax)
    if(!wet||lamp){vx=0;vz=0}
    let dx=(k.vx+vx)*.5*dt,dz=(k.vz+vz)*.5*dt
    if(!wet){dx=0;dz=0}
    if(Math.hypot(dx,dz)>.001){
      // A shop fixture can start inside the OSM polygon of its own porch.
      // Permit it to emerge, then use the same wall test as all street props.
      const test=(u:number,v:number)=>{
        if((!inside||k.travel>5)&&d.occupied(u,v,radius))return false
        const p=sample(u,v,terminal,next)
        if(!p.wet||p.h<.04)return false
        return !history||!(p.marine||history.scenario==='mega'||history.scenario==='island')||
          d.ground(u,v)<=p.eta+.035
      }
      if(!test(x+dx,z+dz)){
        if(Math.abs(dx)>.003&&test(x+dx,z)){vz=0;dz=0}
        else if(Math.abs(dz)>.003&&test(x,z+dz)){vx=0;dx=0}
        else{vx=0;vz=0;dx=0;dz=0;blocked+=dt}
      }else blocked=0
    }
    const ds=Math.hypot(dx,dz)
    const travel=k.travel+ds
    const spin=k.spin+ds*turn*side*(.79+.46*Math.cos(a.phase+travel*.18))
    const p={x:x+dx,z:z+dz,t:terminal,vx,vz,tip,travel,spin}
    // Compact idle intervals to two endpoints, while retaining seek accuracy.
    const old=knots[knots.length-2]
    if(ds===0&&tip===k.tip&&old&&old.travel===travel&&old.tip===tip&&old.t>=gate&&
        !k.vx&&!k.vz&&!old.vx&&!old.vz)knots[knots.length-1]=p
    else knots.push(p)
    if(terminal>=(history?.durationS??7200)||Math.hypot(p.x,p.z)>285||
      (lamp&&tip>angle*.995)||(blocked>18&&speed>.2&&k.travel>.2))done=true
  }
  function at(t:number){
    const h=d.history?.()??null
    if(h!==history)reset(h)
    while(!done&&knots[knots.length-1].t<t)extend(knots[knots.length-1])
    let left=0,right=knots.length-1
    while(right-left>1){
      const mid=(left+right)>>1
      if(knots[mid].t<=t)left=mid
      else right=mid
    }
    const p=knots[left],q=knots[right],f=clamp((t-p.t)/(q.t-p.t||1),0,1)
    result.t=t
    for(const key of ['x','z','vx','vz','tip','spin','travel'] as const)result[key]=p[key]===q[key]?p[key]:lerp(p[key],q[key],f)
    return result
  }
  return {at,side,draft}
}
