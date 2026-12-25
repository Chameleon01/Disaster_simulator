import * as T from 'three'
import {createSpindrift} from './spindrift'
import {createLace} from './lace'
import {createCrest} from './crest'
import {createDrops} from './drops'
import type {RollerSample,Source} from './types'
export type {RollerSample} from './types'

const maxSources=320
const {clamp,smoothstep}=T.MathUtils

function phase(seed:number,i:number){
  let u=Math.imul(seed>>>0,0x9e3779b9)^Math.imul(i+1,0x1b873593)
  u=Math.imul(u^(u>>>16),0x7feb352d)
  u=Math.imul(u^(u>>>15),0x846ca68b)
  return ((u^(u>>>16))>>>0)/4294967296
}

// D supplies the active, advancing pieces of the contour in priority order.
// This step resamples only along those pieces. Never infer an advancing front
// from a static water level, a terrain gradient, or the flight camera.
function split(samples:readonly RollerSample[],rangeM:number,out:Source[]){
  let count=0
  const fade=1-smoothstep(rangeM,900,1600)
  if(fade>0)for(const p of samples){
    if(!Number.isFinite(p.x+p.y+p.z+p.nx+p.nz+p.span+p.seed+p.speed+p.strength)||
      p.strength<=0||p.speed<=.04||p.span<=0)continue
    const norm=Math.hypot(p.nx,p.nz)
    if(norm<.0001)continue
    // A visible road or kerb can project 11–21 cm above the display DEM.
    // Fade before that intersection, so isolated foam cannot cross dry tarmac.
    const support=p.clearance===undefined?1:Number.isFinite(p.clearance)?smoothstep(p.clearance,.19,.49):0
    const gain=clamp(p.strength,0,1)*smoothstep(p.speed,.04,.53)*fade*support
    if(gain<.016)continue
    const nx=p.nx/norm,nz=p.nz/norm
    const span=Math.min(16,p.span),n=Math.ceil(span/4.8)
    const width=span/n
    for(let i=0;i<n&&count<maxSources;i++){
      const offset=(i+.5-.5*n)*width
      const s=out[count]??={x:0,y:0,z:0,nx:0,nz:0,width:0,strength:0,speed:0,seed:0,land:false}
      s.x=p.x-nz*offset
      s.y=p.y
      s.z=p.z+nx*offset
      s.nx=nx
      s.nz=nz
      s.width=width
      s.land=p.clearance!==undefined
      s.strength=gain
      s.speed=Math.min(25,p.speed)
      s.seed=phase(p.seed,i)
      count++
    }
    if(count>=maxSources)break
  }
  out.length=count
}

export function createRollers(group:T.Group){
  const spray=createSpindrift(group)
  const lace=createLace(group)
  const crest=createCrest(group)
  const drops=createDrops(group)
  const active:Source[]=[],none:Source[]=[]
  let disposed=false
  function update(samples:readonly RollerSample[],t:number,rangeM:number){
    if(disposed)return
    if(!Number.isFinite(t+rangeM)||t<0||rangeM<0){samples=[];t=0;rangeM=0}
    split(samples,rangeM,active)
    spray.update(rangeM<560?active:none,t)
    lace.update(active,t)
    crest.update(active,t)
    drops.update(rangeM<340?active:none,t)
  }
  function dispose(){
    if(disposed)return
    disposed=true
    spray.dispose()
    lace.dispose()
    crest.dispose()
    drops.dispose()
    active.length=0
  }
  return {update,dispose}
}
