import * as T from 'three'
import type { IslandField } from './islandField'

const half=T.DataUtils.toHalfFloat, decode=T.DataUtils.fromHalfFloat

export type SurfaceSample={
  column:number; row:number; marine:boolean; native:boolean
  elevationM:number; etaM:number; depthM:number; arrivalS:number|null
}

/** Original north-first solver cells. Height above datum and column depth
 * remain separate. A depth of -1 delegates to the offshore field. */
export function createIslandSurfaceFields(data:IslandField) {
  const {width,height,mask,indices,depth,beachIds,beachDepth,fineIds,fineEta}=data
  const z=data.elevation??new Uint16Array(mask.length)
  const arrivalS=new Float32Array(mask.length).fill(-1)
  const values=new Uint16Array(mask.length*4)
  const missing=half(-1)
  for(let i=0;i<mask.length;i++){
    if(data.arrival && data.arrival[i]!==65535)arrivalS[i]=data.arrival[i]/8
    values[i*4]=values[i*4+2]=z[i]
    if(mask[i]!==1)values[i*4+1]=values[i*4+3]=missing
  }
  const elevation=new T.DataTexture(z,width,height,T.RedFormat,T.HalfFloatType)
  const arrival=new T.DataTexture(arrivalS,width,height,T.RedFormat,T.FloatType)
  const surface=new T.DataTexture(values,width,height,T.RGBAFormat,T.HalfFloatType)
  function putDepth(i:number,ha:number,hb:number){
    const base=decode(z[i])
    values[i*4]=half(base+ha)
    values[i*4+1]=half(ha)
    values[i*4+2]=half(base+hb)
    values[i*4+3]=half(hb)
  }
  function setPair(a:number,b:number){
    const ia=a*indices.length,ib=b*indices.length
    for(let j=0;j<indices.length;j++)putDepth(indices[j],depth[ia+j]*.01,depth[ib+j]*.01)
    if(beachIds && beachDepth){
      const ia=a*beachIds.length,ib=b*beachIds.length
      for(let j=0;j<beachIds.length;j++)putDepth(beachIds[j],beachDepth[ia+j]*.01,beachDepth[ib+j]*.01)
    }
    if(fineIds && fineEta){
      const ia=a*fineIds.length,ib=b*fineIds.length
      for(let j=0;j<fineIds.length;j++){
        const i=fineIds[j],base=decode(z[i])
        const x=fineEta[ia+j],y=fineEta[ib+j]
        const ea=x===-32768?base:x*.01,eb=y===-32768?base:y*.01
        values[i*4]=half(ea); values[i*4+1]=half(Math.max(0,ea-base))
        values[i*4+2]=half(eb); values[i*4+3]=half(Math.max(0,eb-base))
      }
    }
    surface.needsUpdate=true
  }
  // One native cell at a time, for camera alignment and inspection. Never
  // interpolate a dry hillside into the free surface of its wet neighbour.
  function sample(lon:number,lat:number,a:number,b:number,f:number):SurfaceSample|null {
    const [west,south,east,north]=data.bounds
    if(!Number.isFinite(lon)||!Number.isFinite(lat)||lon<west||lon>east||lat<south||lat>north||!data.elevation)return null
    const column=Math.min(width-1,Math.floor((lon-west)*width/(east-west)))
    const row=Math.min(height-1,Math.floor((north-lat)*height/(north-south)))
    const i=row*width+column
    if(mask[i]>1)return null
    const elevationM=decode(z[i]),native=values[i*4+1]!==missing
    const arrival=arrivalS[i]
    const result={column,row,marine:mask[i]===0,native,elevationM,arrivalS:arrival<0?null:arrival}
    if(native){
      const h=T.MathUtils.lerp(decode(values[i*4+1]),decode(values[i*4+3]),f)
      const eta=T.MathUtils.lerp(decode(values[i*4]),decode(values[i*4+2]),f)
      return {...result,etaM:eta,depthM:h}
    }
    const group=Math.floor(row/4)*(width/4)+Math.floor(column/4),count=width*height/16
    const x=data.sea[a*count+group],y=data.sea[b*count+group]
    if(x===-32768&&y===-32768)return null
    const eta=T.MathUtils.lerp(x===-32768?y:x,y===-32768?x:y,f)*.01
    return {...result,etaM:eta,depthM:Math.max(0,eta-elevationM)}
  }
  return {elevation,arrival,surface,setPair,sample}
}
