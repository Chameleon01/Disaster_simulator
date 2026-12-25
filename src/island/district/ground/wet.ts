import * as T from 'three'
import type {District,DistrictHistory,WaterSample} from '../types'

// Cosmetic moisture only. R is the current film, G the fading imprint of
// recent wet samples. Never feed either channel back to a fluid or damage query.
export function groundMoisture(d:District,radius:number,size=40){
  const pixels=new Uint8Array(size*size*2)
  const texture=new T.DataTexture(pixels,size,size,T.RGFormat)
  texture.minFilter=texture.magFilter=T.LinearFilter
  texture.needsUpdate=true
  const points:{x:number,z:number,k:number}[]=[]
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=d.center.x+radius*((i+.5)*2/size-1)
    const z=d.center.z+radius*((j+.5)*2/size-1)
    if(d.land(x,z))points.push({x,z,k:j*size+i})
  }
  const samples=new Map<number,Uint8Array>()
  // Coarse cells can report inundation before the rendered front arrives.
  // Gate both the current film and past stamps on that same local arrival.
  const crest=new Float64Array(size*size)
  const scratch:WaterSample={h:0,eta:0,vx:0,vz:0,z:0,marine:false,wet:false,arrivalS:-1}
  const film=(h:number)=>Math.round(255*T.MathUtils.smoothstep(h,.012,.14))
  function read(source:DistrictHistory,k:number,x:number,z:number,t:number){
    if(t<crest[k])return 0
    const s=source.sample(x,z,t,scratch)
    return s.wet&&!s.marine?film(s.h):0
  }
  function stamp(source:DistrictHistory,t:number){
    let data=samples.get(t)
    if(!data){
      data=new Uint8Array(size*size)
      for(const {x,z,k} of points)data[k]=read(source,k,x,z,t)
      samples.set(t,data)
    }
    return data
  }
  let prevTime=-1,previous:DistrictHistory|null|undefined
  function update(t:number){
    const source=d.history?.()
    const time=Math.floor(Math.max(0,t)*4)/4
    if(previous===source&&prevTime===time)return
    if(previous!==source){
      samples.clear()
      for(const {k,x,z} of points)crest[k]=source?.crestAt?.(x,z)??-1
    }
    previous=source
    prevTime=time
    for(const {k,x,z} of points){
      pixels[k*2]=source?read(source,k,x,z,time):film(d.sample(x,z,time).h)
      pixels[k*2+1]=0
    }
    if(source){
      // A short, bounded time stencil is replayable after seek, rewind and
      // district changes. Cache all but the moving end of the stencil.
      const step=Math.max(4,source.stepS)
      const end=step*Math.floor(time/step)
      for(const t of samples.keys())if(t>end||t<=end-8*step)samples.delete(t)
      for(let age=0;age<8;age++){
        const at=end-step*age
        if(at<0)break
        const data=stamp(source,at)
        const weight=1-T.MathUtils.smoothstep(time-at,0,step*8)
        for(let k=0;k<data.length;k++){
          const i=k*2+1
          pixels[i]=Math.max(pixels[i],Math.round(data[k]*weight))
        }
      }
    }
    texture.needsUpdate=true
  }
  return {texture,update,dispose(){texture.dispose();samples.clear()}}
}
