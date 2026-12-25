import {Ray,Sphere,Vector3} from 'three'
import {loadH77,readJson,type Replay} from './data'
import type {RunKind} from './simulations'

const sphere=new Sphere(new Vector3(0,-6371,0),6371)
const deg=Math.PI/180,ref=-8.8*deg
/** Invert the Earth tangent basis on the sea-level sphere, in geographic degrees. */
export function mapPoint(ray:Ray):[number,number]|null{
  const p=ray.intersectSphere(sphere,new Vector3())
  if(!p)return null
  p.sub(sphere.center).normalize()
  return [116.32+Math.atan2(p.x,p.y*Math.cos(ref)+p.z*Math.sin(ref))/deg,
    Math.asin(p.y*Math.sin(ref)-p.z*Math.cos(ref))/deg]
}
export type LocalSummary={
  parameters:{amplitude:number,duration:number,direction:number,drawdown:number,resistance?:number}
  coupling?:{resistance:number,onsets:(number|null)[],openings:(number|null)[]}
  metrics:{roadPeakDepthMeters:number,medianInlandReachMeters:number,maximumInlandReachMeters:number,
    landBoundaryReached:boolean,landBoundaryArrivalSeconds:number|null}
}
type Fault={
  momentMagnitude:number,mode:'magnitude'|'slip',requestedDipDeg:number,
  lengthKm:number,widthKm:number,topDepthKm:number,strikeDeg:number,dipDeg:number,rakeDeg:number,slipM:number
}
export type Experiment={
  ocean?:string,street?:string,local?:LocalSummary,fault?:Fault,warning:string
}
function path(query:URLSearchParams,kind:RunKind){
  const id=query.get(kind)
  return id&&/^[a-f0-9]{64}$/.test(id)?'/api/simulations/'+id:undefined
}
export async function loadExperiment(query:URLSearchParams){
  const experiment:Experiment={warning:''}
  const ocean=path(query,'ocean'),street=path(query,'street')
  async function regional():Promise<Replay>{
    if(ocean){
      try{
        const replay=await loadH77(ocean+'/manifest.json')
        const fault=(replay.meta.source as typeof replay.meta.source & {fault:Fault}).fault
        if(!Number.isFinite(fault?.momentMagnitude))throw Error('Parametri della sorgente assenti')
        experiment.ocean=ocean
        experiment.fault=fault
        return replay
      }catch(e){console.warn(e)}
    }
    return loadH77()
  }
  async function local(){
    if(!street)return
    try{
      const data=await readJson<LocalSummary>(street+'/summary.json')
      if(!Number.isFinite(data.metrics.roadPeakDepthMeters)||!Number.isFinite(data.parameters.amplitude))throw Error('Riepilogo locale incompleto')
      experiment.local=data
      experiment.street=street
    }catch(e){console.warn(e)}
  }
  const [replay]=await Promise.all([regional(),local()])
  const unavailable=(['ocean','street'] as const).filter(k=>query.has(k)&&!experiment[k])
  if(unavailable.length){
    experiment.warning='Calcolo non disponibile. Ripristinato il caso base per '+unavailable.map(k=>k==='street'?'Kuta':'il mare').join(' e ')+'.'
    for(const k of unavailable)query.delete(k)
    history.replaceState(null,'','?'+query)
  }
  return {experiment,replay}
}
export function resultURL(kind:RunKind,id:string,experiment:Experiment){
  const query=new URLSearchParams()
  for(const key of ['ocean','street'] as const){
    const existing=experiment[key]?.split('/').at(-1)
    if(existing)query.set(key,existing)
  }
  query.set(kind,id)
  query.set('view',kind==='street'?'street':'source')
  if(kind==='ocean'){query.set('t','0');query.set('play','1')}
  else query.set('impact','1')
  return '?'+query
}
