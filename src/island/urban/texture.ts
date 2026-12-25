import * as T from 'three'

// A single periodic material tile is reused by the five urban surfaces. Keep
// only immutable source bytes here: every DataTexture gets its own byte array,
// so disposing one material cannot invalidate another texture.
const TURBULENCE_SIZE=512
let turbulenceBytes:Uint8Array|undefined

function makeTurbulenceBytes(){
  const n=TURBULENCE_SIZE,mask=n-1,seed0=29381
  let seed=seed0
  const smooth=(x:number)=>x*x*(3-2*x)
  const height=new Float32Array(n*n)
  const raw=new Uint8Array(n*n*4)
  const at=(x:number,y:number)=>(x&mask)+(y&mask)*n
  // Periodic value-noise octaves make a broad swell with finer surface detail.
  for(let cells=4;cells<=256;cells*=2){
    const values=new Float32Array(cells*cells)
    for(let i=0;i<values.length;i++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0
      values[i]=seed/4294967296-.5
    }
    const lattice=(x:number,y:number)=>values[(x&(cells-1))+(y&(cells-1))*cells]
    const weight=(4/cells)**.57
    for(let j=0;j<n;j++){
      const y=j*cells/n,b=y|0,v=smooth(y-b)
      for(let i=0;i<n;i++){
        const x=i*cells/n,a=x|0,u=smooth(x-a)
        const lo=lattice(a,b)*(1-u)+lattice(a+1,b)*u
        const hi=lattice(a,b+1)*(1-u)+lattice(a+1,b+1)*u
        height[at(i,j)]+=weight*((1-v)*lo+v*hi)
      }
    }
  }
  let heightMean=0
  for(let k=0;k<height.length;k++)heightMean+=height[k]
  heightMean/=height.length
  for(let k=0;k<height.length;k++)height[k]-=heightMean

  // Jittered periodic Worley sites. The difference between the nearest two
  // sites yields broken, branching foam seams instead of a uniform alpha.
  const sites=(count:number,salt:number)=>{
    let state=(seed0^salt)>>>0
    const rand=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296}
    const xy=new Float32Array(count*count*2)
    for(let y=0;y<count;y++)for(let x=0;x<count;x++){
      const k=(x+y*count)*2
      // Store only the jitter within this lattice cell. worley() adds its
      // integer index, including across the wrapped texture seam.
      xy[k]=.18+rand()*.64
      xy[k+1]=.18+rand()*.64
    }
    return xy
  }
  const foamA=sites(17,0x5a17),foamB=sites(31,0x31b1)
  const worley=(x:number,y:number,count:number,xy:Float32Array)=>{
    const gx=x*count/n,gy=y*count/n,cx=Math.floor(gx),cy=Math.floor(gy)
    let first=10,second=10
    for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
      const ix=(cx+ox+count)%count,iy=(cy+oy+count)%count,k=(ix+iy*count)*2
      let dx=ix+xy[k]-gx,dy=iy+xy[k+1]-gy
      // Minimum-image displacement makes the tile seam continuous.
      dx-=Math.round(dx/count)*count;dy-=Math.round(dy/count)*count
      const d=Math.hypot(dx,dy)
      if(d<first){second=first;first=d}else if(d<second)second=d
    }
    return [first,second] as const
  }
  const byte=(v:number)=>Math.max(0,Math.min(255,Math.round(128+v)))
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=at(i,j),h=height[k]
    // Centered finite differences are signed slopes for shader normal detail.
    raw[k*4]=byte((height[at(i+1,j)]-height[at(i-1,j)])*650)
    raw[k*4+1]=byte((height[at(i,j+1)]-height[at(i,j-1)])*650)
    raw[k*4+2]=byte(h*169)
    const wx=((i+height[at(i+7,j-5)]*31+n)%n),wy=((j+height[at(i-11,j+9)]*31+n)%n)
    const [a1,a2]=worley(wx,wy,17,foamA)
    const [b1,b2]=worley(wx+height[k]*18,wy-height[k]*18,31,foamB)
    const seamA=1-smooth(Math.max(0,Math.min(1,(a2-a1-.035)/.22)))
    const seamB=1-smooth(Math.max(0,Math.min(1,(b2-b1-.025)/.15)))
    const grain=.78+.22*(.5+.5*Math.sin(i*1.731+j*2.117+height[k]*39))
    const foam=Math.max(seamA*.67,seamB*.48)*grain
    raw[k*4+3]=Math.min(255,Math.round(54+foam*275))
  }
  return raw
}

// Periodic, mipmapped turbulence. R/G are centered signed slopes, B is broad
// cloud structure, and alpha carries fine organic foam-cell ribbons.
export function turbulence(){
  turbulenceBytes??=makeTurbulenceBytes()
  const tex=new T.DataTexture(turbulenceBytes.slice(),TURBULENCE_SIZE,TURBULENCE_SIZE,T.RGBAFormat)
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.magFilter=T.LinearFilter
  tex.generateMipmaps=true
  tex.needsUpdate=true
  return tex
}

// Only sediment colour is feathered. Wet/dry classification still uses the
// nearest SWE sample. Shoreline and land mask do not change during playback.
export function shoreTint(rgba:ArrayLike<number>,nx:number,ny:number){
  const pixels=new Uint8Array(nx*ny)
  const tmp=new Uint8Array(nx*ny)
  for(let i=0;i<pixels.length;i++)pixels[i]=rgba[i*4+3]
  function blur(from:Uint8Array,to:Uint8Array,w:number,h:number,r:number){
    for(let y=0;y<h;y++){
      let sum=0
      for(let x=-r;x<=r;x++)sum+=from[y*w+Math.max(0,x)]
      for(let x=0;x<w;x++){
        to[x*h+y]=Math.round(sum/(r*2+1))
        sum+=from[y*w+Math.min(w-1,x+r+1)]-from[y*w+Math.max(0,x-r)]
      }
    }
  }
  for(let pass=0;pass<2;pass++){
    const r=Math.min(6,nx-1,ny-1)
    blur(pixels,tmp,nx,ny,r)
    blur(tmp,pixels,ny,nx,r)
  }
  const tex=new T.DataTexture(pixels,nx,ny,T.RedFormat)
  tex.minFilter=tex.magFilter=T.LinearFilter
  tex.needsUpdate=true
  return tex
}
