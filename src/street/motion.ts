import {clamp} from '../data'

type Move = (x:number,z:number,dx:number,dz:number) => [number,number]
const walkSpeed=2.52,runSpeed=5.45

/** Inertia is in world coordinates, independent of replay speed and camera yaw. */
export function createMotion(move:Move){
  let vx=0,vz=0
  function stop(){vx=vz=0}
  function advance(x:number,z:number,right:number,ahead:number,angle:number,run:boolean,elapsed:number){
    const dt=clamp(elapsed,0,.1)
    const amount=Math.hypot(right,ahead)
    if(!dt||(!amount&&!vx&&!vz))return {x,z,pace:0,distance:0}
    const speed=(run?runSpeed:walkSpeed)/Math.max(1,amount)
    const tx=(right*Math.cos(angle)-ahead*Math.sin(angle))*speed
    const tz=(-right*Math.sin(angle)-ahead*Math.cos(angle))*speed
    // Integrate dv/dt = k (target - v) exactly over this display frame.
    // With keys released, stopping distance from full sprint is about 30 cm.
    const k=amount?11:18,blend=-Math.expm1(-k*dt)
    const dx=tx*dt+(vx-tx)*blend/k,dz=tz*dt+(vz-tz)*blend/k
    vx+=(tx-vx)*blend;vz+=(tz-vz)*blend
    const [mx,mz]=move(x,z,dx,dz)
    const nx=clamp(mx,-96,96),nz=clamp(mz,-5.4,27)
    // Contact removes only the obstructed component, allowing wall sliding.
    if(Math.abs(nx-x-dx)>1e-7)vx=0
    if(Math.abs(nz-z-dz)>1e-7)vz=0
    if(!amount&&Math.hypot(vx,vz)<.001)stop()
    const distance=Math.hypot(nx-x,nz-z)
    return {x:nx,z:nz,distance,pace:Math.min(1,distance/(dt*walkSpeed))}
  }
  return {advance,stop}
}
