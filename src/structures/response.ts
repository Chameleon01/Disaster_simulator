import type {FlowAt} from '../probe'

// Physical coordinates are metres, time in seconds, SI internally. The row is
// imaginary. These are reproducible scenario assumptions, not rated buildings.
export const block=[1,4,0,3,2,1,3,0,4,2,3,1,4,0,2,3,0,1,4,2,3,0,4,1,2]
export const designs=[
  {name:'Warung Segara',width:9.1,eave:3.75,frame:'Legno',lineMass:1950,capacity:14,solid:.56,yieldDisp:.025,drift:.038},
  {name:'Kopi Bukit',width:9.5,eave:6.25,frame:'Telaio rinforzato',lineMass:6500,capacity:52,solid:.72,yieldDisp:.018,drift:.032},
  {name:'Selatan Surf',width:8.7,eave:3.75,frame:'Legno leggero',lineMass:1570,capacity:11,solid:.49,yieldDisp:.026,drift:.036},
  {name:'Pasar Kecil',width:8.55,eave:3.75,frame:'Muratura semplice',lineMass:4140,capacity:32,solid:.68,yieldDisp:.012,drift:.016},
  {name:'Rumah Biru',width:9.45,eave:6.25,frame:'Telaio rinforzato',lineMass:6880,capacity:58,solid:.79,yieldDisp:.020,drift:.035}
]
export const sites=block.map((variant,i)=>({
  x:(i-12)*10.2+Math.sin(i*4.77)*.34,z:-8-(.5+Math.sin(i*8.13))*.22,variant
}))
export type Site=typeof sites[number]
export const factors=[.75,1,1.25] as const
export const sampleDt=.25,frames=241
const gravity=9.81,rho=1100,Cd=2,storey=3, damping=.05
function pressure(h:number){
  const wet=Math.min(h,storey)
  return rho*gravity*wet*(h-.5*wet)
}

// Drag on the approach and pressure head across the footprint are overlapping
// estimates in a wall-resolving solver. Take the larger resultant, never sum.
export function lineLoad(site:Site,t:number,flowAt:FlowAt){
  const design=designs[site.variant]
  let drag=0,head=0
  const strips=9
  for(let j=0;j<strips;j++){
    const x=site.x+8.2*((j+.5)/strips-.5)
    const front=flowAt(x,site.z+.85,t),rear=flowAt(x,site.z-8.1,t)
    const approach=flowAt(x,site.z+2.25,t)
    head+=pressure(front.h)-pressure(rear.h)
    drag-=.5*rho*Cd*Math.min(storey,approach.h)*approach.vz*Math.abs(approach.vz)
  }
  const fraction=design.solid/strips
  return fraction*(Math.abs(drag)>Math.abs(head)?drag:head)
}
// Base shear response per metre of frontage with an elastic-perfectly plastic
// restoring force. Yield can occur before the residual
// drift leaves the assumed ductility range. No post-failure load prediction.
export function solve(loads:Float64Array,variant:number,factor=1,substeps=30){
  const design=designs[variant],mass=design.lineMass,fy=design.capacity*1000*factor
  const k=design.capacity*1000/design.yieldDisp,c=2*damping*Math.sqrt(mass*k)
  const dt=sampleDt/substeps
  let x=0,v=0,xp=0,onset:number|null=null,yieldS:number|null=null,sign=1
  const displacement=new Float32Array(loads.length)
  for(let i=0;i<loads.length-1;i++){
    if(onset===null)for(let j=0;j<substeps;j++){
      const f=loads[i]+(loads[i+1]-loads[i])*(j+.5)/substeps
      const restoring=k*(x-xp)
      v+=dt*(f-restoring-c*v)/mass
      x+=dt*v
      const trial=x-xp,limit=fy/k
      if(Math.abs(trial)>limit){
        xp=x-Math.sign(trial)*limit
        yieldS??=i*sampleDt+dt*(j+1)
      }
      if(Math.abs(xp)>=storey*design.drift){
        onset=i*sampleDt+dt*(j+1);sign=Math.sign(xp);break
      }
    }
    displacement[i+1]=x
  }
  return {onset,yieldS,displacement,sign}
}
export function assess(flowAt:FlowAt){
  return sites.map((site,id)=>{
    const loads=Float64Array.from({length:frames},(_,i)=>lineLoad(site,i*sampleDt,flowAt))
    const runs=factors.map(f=>solve(loads,site.variant,f))
    const peak=Math.max(...loads.map(Math.abs))
    return {id,...site,design:designs[site.variant],loads,runs,peak,peakS:loads.findIndex(v=>Math.abs(v)===peak)*sampleDt}
  })
}
export type Report=ReturnType<typeof assess>[number]
export function sampleSeries(values:ArrayLike<number>,t:number){
  const p=Math.min(values.length-1,Math.max(0,t/sampleDt)),i=Math.floor(p)
  return values[i]+(values[Math.min(i+1,values.length-1)]-values[i])*(p-i)
}
