import * as T from 'three'
import type {Earth} from '../../../earth'
import {localFrame,R,rad} from '../../projection'
import {triangleHeight} from '../../terrain'

// The inner calculation uses cell edges, with +u east and +v north on GPU.
const width=1200,height=1040,west=115.72,south=-9.095,dx=1.1/width,dy=.955/height
const perDegree=R*1000*rad
const rings=[[85,1.25],[210,2.5],[500,6],[1000,15],[6850,40]] as const

// Two concentric polygons are joined by advancing the edge whose next
// azimuth is smaller. Each ring belongs to both strips. The modulo wrap
// closes the last triangle with the first vertex instead of a duplicate.
function topology(scale:number){
  const radii:number[]=[],counts:number[]=[]
  let start=0,n=1
  for(const [end,spacing] of rings){
    const strips=Math.ceil((end-start)/(spacing*scale))
    for(let j=1;j<=strips;j++){
      const radius=start+(end-start)*j/strips
      const count=4*Math.ceil(Math.PI*.5*radius/(spacing*scale))
      radii.push(radius)
      counts.push(count)
      n+=count
    }
    start=end
  }
  const positions=new Float32Array(3*n)
  const index=new Uint32Array(3*(2*(n-1)-counts[counts.length-1]))
  let first=1,k=0,inside=0
  for(let r=0;r<radii.length;r++){
    const outside=counts[r],radius=radii[r]
    for(let i=0;i<outside;i++){
      const angle=i*(Math.PI*2/outside),p=(first+i)*3
      positions[p]=radius*Math.cos(angle)
      positions[p+1]=-radius*radius/(2000*R)
      positions[p+2]=-radius*Math.sin(angle)
    }
    if(r===0){
      for(let j=0;j<outside;j++){
        index[k++]=0;index[k++]=first+j;index[k++]=first+(j+1)%outside
      }
    }else{
      let i=0,j=0
      while(i<inside||j<outside){
        index[k++]=first-inside+i%inside
        index[k++]=first+j%outside
        if((i+1)*outside<(j+1)*inside)index[k++]=first-inside+(++i)%inside
        else index[k++]=first+(++j)%outside
      }
    }
    first+=outside
    inside=outside
  }
  return {positions,index}
}

const layouts=new Map<number,ReturnType<typeof topology>>()

// Small overlapping, world-anchored height caches. The visual ground is a
// separate visibility attribute. Its height never displaces the sea mesh.
class Heights {
  private x0=Infinity
  private y0=Infinity
  private size:number
  private data:Float32Array
  private scratch:Float32Array
  constructor(private scale:number,private half:number,private padding:number){
    this.size=2*(half+padding)+1
    this.data=new Float32Array(this.size*this.size)
    this.scratch=new Float32Array(this.data.length)
  }
  cover(earth:Earth,cx:number,cy:number){
    const x=cx*this.scale,y=cy*this.scale,limit=this.size-1-this.half
    if(x-this.x0>=this.half&&x-this.x0<=limit&&y-this.y0>=this.half&&y-this.y0<=limit)return
    const x0=Math.round(x)-(this.half+this.padding),y0=Math.round(y)-(this.half+this.padding)
    // Fixed coordinates make overlapping samples exactly reusable during a pan.
    const shiftX=x0-this.x0,shiftY=y0-this.y0
    const old=this.data,next=this.scratch
    const sx=dx/this.scale,sy=dy/this.scale
    for(let j=0,k=0;j<this.size;j++){
      const lat=south+(j+y0)*sy,row=j+shiftY
      for(let i=0;i<this.size;i++){
        const col=i+shiftX
        next[k++]=row>=0&&row<this.size&&col>=0&&col<this.size?old[row*this.size+col]:
          earth.groundMeters(west+(i+x0)*sx,lat)
      }
    }
    this.x0=x0;this.y0=y0
    this.data=next;this.scratch=old
  }
  at(cx:number,cy:number){
    const x=cx*this.scale-this.x0,y=cy*this.scale-this.y0
    const i=Math.floor(x),j=Math.floor(y),a=j*this.size+i
    const h=this.data
    return triangleHeight(h[a],h[a+1],h[a+this.size],h[a+this.size+1],x-i,y-j)
  }
}

const groundCache=new WeakMap<Earth,Heights[]>()

/** cx,cy are fractional cell coordinates, measured from the southwest corner.
 *  The returned tangent frame is centred at the patch origin, in metres. */
export function waveGrid(earth:Earth,cx:number,cy:number,rangeM:number){
  const lon=west+cx*dx,lat=south+cy*dy
  const {group}=localFrame({id:'wave',name:'Lombok',west:lon,south:lat,lon,lat,cols:1,rows:1},
    {col:-.5,row:-.5},earth.groundMeters)
  const mobile=typeof innerWidth==='number'&&innerWidth<800
  const scale=mobile?1.38:1
  let grid=layouts.get(scale)
  if(!grid){grid=topology(scale);layouts.set(scale,grid)}
  const {positions,index}=grid
  let fields=groundCache.get(earth)
  if(!fields){
    // Cell widths exceed 100 m throughout the replay. Reserve an additional
    // sample at both borders for the final two interpolation taps.
    fields=[new Heights(1,70,8),new Heights(4,42,8),new Heights(12,30,9)]
    groundCache.set(earth,fields)
  }
  const [far,mid,near]=fields
  far.cover(earth,cx,cy)
  mid.cover(earth,cx,cy)
  const detailed=rangeM<1250
  if(detailed)near.cover(earth,cx,cy)
  const n=positions.length/3,uv=new Float32Array(n*2),ground=new Float32Array(n)
  const east=1/(dx*perDegree*Math.cos(lat*rad)),north=1/(dy*perDegree)
  for(let i=0;i<n;i++){
    const x=positions[3*i],z=positions[3*i+2],u=cx+x*east,v=cy-z*north
    uv[i*2]=u/width
    uv[i*2+1]=v/height
    const radius2=x*x+z*z
    if(radius2>=1000**2)ground[i]=far.at(u,v)
    else if(detailed&&radius2<235**2){
      const h=near.at(u,v)
      ground[i]=radius2<195**2?h:T.MathUtils.lerp(h,mid.at(u,v),T.MathUtils.smoothstep(radius2,195**2,235**2))
    }else{
      const h=mid.at(u,v)
      ground[i]=radius2<850**2?h:T.MathUtils.lerp(h,far.at(u,v),T.MathUtils.smoothstep(radius2,850**2,1000**2))
    }
  }
  // Immutable vertex and index arrays are shared between recentres. Attribute
  // wrappers stay local so disposing an old mesh cannot affect the new one.
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2))
  geometry.setAttribute('groundM',new T.BufferAttribute(ground,1))
  geometry.setIndex(new T.BufferAttribute(index,1))
  return {geometry,group}
}
