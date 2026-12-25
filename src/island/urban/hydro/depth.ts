import * as T from 'three'
import type { UrbanGrid } from '../types'

type Pixels=ArrayLike<number>
type Flow={vx:number,vz:number}
type TownBinding={kind:'town'; grid:UrbanGrid; a:Pixels; b:Pixels; f:number}
type IslandBinding={
  kind:'island'; width:number; height:number; land:Pixels; mask:Pixels; flow?:Pixels; bed?:Pixels; seaFlow?:Pixels; f:number
  shown?:(lon:number,lat:number)=>number; sea:Pixels; seaWidth:number; seaHeight:number; marineBlend:number
}

let current:TownBinding|IslandBinding|null=null

const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v))
const fraction=(f:number)=>Number.isFinite(f)?clamp(f,0,1):0
const kutaOrigin={lon:116.28,lat:-8.899}
const islandBounds=[115.72,-9.095,116.82,-8.14] as const
const {lerp}=T.MathUtils
const decodeHalf=T.DataUtils.fromHalfFloat

function pixels(texture:T.DataTexture,width:number,height:number,channels:number):Pixels|undefined {
  const image=texture.image
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0||
    image?.width!==width||image.height!==height||image.data?.length!==width*height*channels)return
  return image.data
}

/** Bind the pair of currently displayed city frames. Row zero is south. */
export function bindTownDepth(grid:UrbanGrid,a:T.DataTexture,b:T.DataTexture,f:number):void {
  const {nx,ny}=grid,pa=pixels(a,nx,ny,4),pb=pixels(b,nx,ny,4)
  const [west,south,east,north]=grid.bounds
  current=pa&&pb&&grid.bounds.every(Number.isFinite)&&east>west&&north>south?
    {kind:'town',grid,a:pa,b:pb,f:fraction(f)}:null
}

/** All regional rasters have their first row in the north (flipY=true on the GPU). */
export function bindIslandDepth(land:T.DataTexture,sea:T.DataTexture,mask:T.DataTexture,f:number,flow?:T.DataTexture,marineBlend=1,bed?:T.DataTexture,seaFlow?:T.DataTexture,shown?:(lon:number,lat:number)=>number):void {
  const {width,height}=land.image,{width:seaWidth,height:seaHeight}=sea.image
  const pl=pixels(land,width,height,2),pm=pixels(mask,width,height,1),ps=pixels(sea,seaWidth,seaHeight,4)
  const pf=flow&&pixels(flow,width,height,4)
  const pb=bed&&pixels(bed,width,height,1),psf=seaFlow&&pixels(seaFlow,seaWidth,seaHeight,4)
  current=pl&&pm&&ps?{kind:'island',shown,width,height,land:pl,mask:pm,sea:ps,seaWidth,seaHeight,flow:pf,bed:pb,seaFlow:psf,marineBlend:fraction(marineBlend),f:fraction(f)}:null
}

/** Clear the active binding when its owning water layer is disposed. */
export function clearDepth():void { current=null }

function location(width:number,height:number,u:number,v:number){
  const x=clamp(u*width-.5,0,width-1),y=clamp(v*height-.5,0,height-1)
  const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(width-1,x0+1),y1=Math.min(height-1,y0+1)
  return {nearest:Math.round(y)*width+Math.round(x),i00:y0*width+x0,i10:y0*width+x1,
    i01:y1*width+x0,i11:y1*width+x1,tx:x-x0,ty:y-y0}
}

function bilinear(p:ReturnType<typeof location>,at:(i:number)=>number){
  return lerp(lerp(at(p.i00),at(p.i10),p.tx),lerp(at(p.i01),at(p.i11),p.tx),p.ty)
}

function townPoint(binding:TownBinding,lon:number,lat:number){
  const {grid,a,b,f}=binding,[west,south,east,north]=grid.bounds
  if(grid.id==='kuta'){
    // Same east/north tangent origin in metres as flight.ts.
    lon=(lon-kutaOrigin.lon)*109995
    lat=(lat-kutaOrigin.lat)*110605
  }
  if(lon<west||lon>east||lat<south||lat>north)return
  const p=location(grid.nx,grid.ny,(lon-west)/(east-west),(lat-south)/(north-south))
  return lerp(a[p.nearest*4],b[p.nearest*4],f)>0?p:undefined
}

function islandPoint(binding:IslandBinding,lon:number,lat:number){
  const [west,south,east,north]=islandBounds
  if(lon<west||lon>east||lat<south||lat>north)return
  return location(binding.width,binding.height,(lon-west)/(east-west),(north-lat)/(north-south))
}

function landCm(binding:IslandBinding,i:number){
  return lerp(decodeHalf(binding.land[i*2]),decodeHalf(binding.land[i*2+1]),binding.f)
}

/** Horizontal water velocity in m/s along the local east (+x) and south (+z) axes. */
export function urbanFlowAt(lon:number,lat:number):Flow {
  const binding=current
  if(binding&&Number.isFinite(lon)&&Number.isFinite(lat)){
    if(binding.kind==='town'){
      const p=townPoint(binding,lon,lat)
      if(p){
        const {a,b,f}=binding
        const read=(channel:number)=>bilinear(p,i=>lerp(a[i*4+channel],b[i*4+channel],f)-128)
        // Town B stores north velocity. Regional G/A already point south.
        return {vx:read(1)*.15,vz:read(2)*-.15||0}
      }
    }else if(binding.flow){
      const p=islandPoint(binding,lon,lat)
      if(p&&binding.mask[p.nearest]===0&&binding.seaFlow){
        const raw=landCm(binding,p.nearest)
        if(raw<0&&raw>-6)return {vx:0,vz:0}
        const {seaFlow,f}=binding
        const s=marinePoint(binding,lon,lat)
        const read=(c:number)=>bilinear(s,i=>lerp(seaFlow[i*4+c],seaFlow[i*4+c+2],f)-128)*.125
        return {vx:read(0),vz:read(1)}
      }
      if(p&&binding.mask[p.nearest]===1&&landCm(binding,p.nearest)>=5){
        const {flow,f}=binding
        const read=(c:number)=>bilinear(p,i=>lerp(flow[i*4+c],flow[i*4+c+2],f)-128)*.125
        return {vx:read(0),vz:read(1)}
      }
    }
  }
  return {vx:0,vz:0}
}

/** Positive height above ground or the mean sea surface, in metres. */
export function urbanDepthAt(lon:number,lat:number):number {
  return Math.max(0,urbanSurfaceAt(lon,lat))
}

/** As for urbanDepthAt, with signed marine elevation for objects on the water. */
export function urbanSurfaceAt(lon:number,lat:number):number {
  const binding=current
  if(!binding||!Number.isFinite(lon)||!Number.isFinite(lat))return 0
  if(binding.kind==='town'){
    const p=townPoint(binding,lon,lat)
    if(!p)return 0
    const {a,b,f}=binding
    // Town red is decimetres per byte (25.5 m in the normalized shader).
    return bilinear(p,i=>lerp(a[i*4],b[i*4],f))*.1
  }
  if(binding.shown)return binding.shown(lon,lat)
  const p=islandPoint(binding,lon,lat)
  if(!p)return 0
  const cell=binding.mask[p.nearest],raw=landCm(binding,p.nearest)
  if(cell===1){
    if(raw<5)return 0
    // Keep dry neighbours at zero, as in near.ts. Renormalizing their weights
    // to wet cells would give a false vertical step at the moving shoreline.
    return bilinear(p,i=>{
      const h=landCm(binding,i)
      return h>=5?h:0
    })*.01
  }
  // Shallow marine cells store -(depthCm + 1), where -1..-5 are dry.
  if(cell!==0||(raw<0&&raw>-6))return 0
  const bed=binding.bed
  if(bed&&bed[p.nearest]&&raw<0){
    return bilinear(p,i=>{
      const h=landCm(binding,i)
      const eta=h<0?(-h-1)*.01-decodeHalf(bed[i]):Math.max(0,h)*.01
      return eta>=0?eta:Math.max(-9,eta)*binding.marineBlend
    })
  }
  const s=marinePoint(binding,lon,lat)
  const {sea,f}=binding
  // Interpolate weighted eta and validity before dividing, like the GPU.
  const read=(c:number)=>bilinear(s,i=>lerp(decodeHalf(sea[i*4+c]),decodeHalf(sea[i*4+c+2]),f))
  const weight=read(1)
  const eta=weight>.025?read(0)/weight:0
  return eta>=0?eta:Math.max(-9,eta)*binding.marineBlend
}


function marinePoint(binding:IslandBinding,lon:number,lat:number){
  const [west,south,east,north]=islandBounds
  return location(binding.seaWidth,binding.seaHeight,(lon-west)/(east-west),(north-lat)/(north-south))
}
