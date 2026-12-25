import * as T from 'three'

// One seamless, mip-filtered material sample for the whole block. The channels
// hold broad stains, runoff, fine grain and the local colour of the aggregate.
// Only the immutable bytes survive district changes, never a WebGL resource.
const size=256
let bytes:Uint8Array<ArrayBuffer>|undefined

function generate(){
  let seed=714971
  const noise=new Float32Array(size*size)
  for(let k=0;k<noise.length;k++){
    seed=Math.imul(seed,1664525)+1013904223
    noise[k]=(seed>>>0)/4294967296
  }
  const smooth=(t:number)=>t*t*(3-2*t)
  function value(x:number,y:number,nx:number,ny=nx){
    const u=x*nx/size,v=y*ny/size,i=u|0,j=v|0
    const a=smooth(u-i),b=smooth(v-j),next=(i+1)%nx
    const top=j*size,bottom=((j+1)%ny)*size
    return (noise[top+i]*(1-a)+noise[top+next]*a)*(1-b)
      +(noise[bottom+i]*(1-a)+noise[bottom+next]*a)*b
  }
  const pixels=new Uint8Array(size*size*4)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=x+y*size
    const large=value(x,y,4),mid=value(x,y,16),chip=value(x,y,64)
    pixels[4*k]=255*(.42*large+.31*value(x,y,8)+.16*mid+.11*chip)
    pixels[4*k+1]=255*(.43*value(x,y,32,4)+.29*value(x,y,128,8)+.28*chip)
    pixels[4*k+2]=255*noise[k]
    pixels[4*k+3]=255*(.55*chip+.27*mid+.18*noise[k])
  }
  return pixels
}

export function facadeGrain(){
  const map=new T.DataTexture(bytes??=generate(),size,size,T.RGBAFormat)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter
  map.generateMipmaps=true
  map.anisotropy=2
  map.needsUpdate=true
  return map
}
