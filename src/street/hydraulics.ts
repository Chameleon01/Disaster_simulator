import {clamp} from '../data'

export const cols=513, rows=457, land=108
export const velocityCols=257
const length=cols*rows, steps=241
const velocityMaxZ=120, legacyVelocityMinZ=-8

// Depth is on the half-metre mesh. The velocity file covers the seaward
// strip at one metre, interleaved x/z, every quarter-second in cm/s.
function interpolate(data:Int16Array,base:number,width:number,pitch:number,x:number,y:number){
  const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
  const a=base+(iy*width+ix)*pitch,b=a+width*pitch
  return (data[a]*(1-fx)+data[a+pitch]*fx)*(1-fy)+(data[b]*(1-fx)+data[b+pitch]*fx)*fy
}
export function hydraulics(depth:Int16Array,velocity:Int16Array){
  const velocityRows=velocity.length/(steps*velocityCols*2)
  if(depth.length!==length*(steps+1)||(velocityRows!==129&&velocityRows!==139))
    throw Error('Campi della spiaggia incompleti')
  const velocityMinZ=velocityMaxZ-velocityRows+1
  const velocityStride=velocityCols*velocityRows*2
  // Shift the frame's base index instead of adding the offset to fractional rows.
  // Samples on the shared strip retain the exact legacy interpolation weights.
  const velocityBaseOffset=(legacyVelocityMinZ-velocityMinZ)*velocityCols*2
  function flowAt(x:number,z:number,t:number){
    const col=clamp(x+128,0,255.99999)
    const frame=clamp(t*4,0,240),i=Math.min(239,Math.floor(frame)),f=frame-i
    const a=(i+1)*length,y=clamp((z+land)*2,0,rows-1.00001)
    const h=.001*(interpolate(depth,a,cols,1,2*col,y)*(1-f)+interpolate(depth,a+length,cols,1,2*col,y)*f)
    if(h<.018||z<velocityMinZ||z>velocityMaxZ||Math.abs(x)>128)return {vx:0,vz:0,h}
    const row=clamp(z-legacyVelocityMinZ,velocityMinZ-legacyVelocityMinZ,127.99999)
    const u=i*velocityStride+velocityBaseOffset
    const component=(k:number)=>.01*((1-f)*interpolate(velocity,u+k,velocityCols,2,col,row)+f*interpolate(velocity,u+velocityStride+k,velocityCols,2,col,row))
    return {h,vx:component(0),vz:component(1)}
  }
  // Reference each shore-normal transect to its first wet cell at rest.
  // Count land flooded to at least 5 cm and keep the running envelope.
  const start=new Uint16Array(cols),limit=new Uint16Array(cols)
  const extent=new Float32Array(steps),edge=new Uint16Array(steps*cols)
  for(let x=0;x<cols;x++){
    let row=0
    while(row<rows&&depth[length+row*cols+x]===0)row++
    if(row===rows)throw Error('Battigia assente nella griglia')
    limit[x]=start[x]=row
  }
  for(let frame=0;frame<steps;frame++){
    const base=(frame+1)*length
    for(let x=0;x<cols;x++){
      for(let row=0;row<limit[x];row++){
        if(depth[base+row*cols+x]>=50){limit[x]=row;break}
      }
      edge[frame*cols+x]=limit[x]
      extent[frame]=Math.max(extent[frame],.5*(start[x]-limit[x]))
    }
  }
  function gauge(t:number){
    const {h,vx,vz}=flowAt(0,0,t)
    return {depth:h,speed:Math.hypot(vx,vz),reach:extent[clamp(Math.floor(t*4),0,240)]}
  }
  // Consumers that only receive the sampler can still distinguish the
  // recorded strip from the zero-velocity fallback farther inland.
  return {flowAt:Object.assign(flowAt,{velocityMinZ}),gauge,edge,extent,velocityMinZ,velocityRows}
}
