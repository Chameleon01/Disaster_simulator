import * as T from 'three'
import type {BayView} from '../../bay'
import type {Earth} from '../../earth'
import {localFrame, R, rad} from '../projection'
import {tileDegrees} from '../terrain'
import {checked, validateTile, type Catalog, type Payload} from '../tiles'
import type {District, House, Road, XZ} from './types'

const radius=235
const perDegree=R*1000*rad
export const bayScale={east:109995,north:110605}
export const districtScale=(lat:number)=>({east:perDegree*Math.cos(lat*rad),north:perDegree})
type Geo={lon:number,lat:number}
type Source=Omit<District,'sample'|'camera'|'target'>
type Onset=(id:string,blockId?:string,blockIndex?:number)=>number
type Tile=Pick<Payload,'houses'|'roads'>
type Blocks={west:number,south:number,step:number,tiles:{col:number,row:number,count:number}[]}
type Input={tile:Tile,west:number,south:number,block?:string}
const roadWidth:Record<string,number>={
  trunk:11,trunk_link:6,primary:11,primary_link:5.7,secondary:9,tertiary:8,
  residential:5.7,unclassified:5.6,service:3.8,living_street:4.2,track:3.5,
  pedestrian:3,footway:1.6,path:1.4,steps:1.4,
}

let blocks:Blocks|undefined, catalog:Catalog|undefined
const recentlyRead=new Map<string,Tile>()
async function read(path:string,signal:AbortSignal){
  const response=await fetch('/island/'+path,{signal})
  if(!response.ok||response.headers.get('content-type')?.includes('text/html'))
    throw Error('Dati del quartiere non disponibili · '+path)
  const bytes=await response.arrayBuffer()
  const compressed=bytes.byteLength>1&&new DataView(bytes).getUint16(0)===0x1f8b
  const decoded=compressed?await new Response(new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream('gzip'),{signal})).arrayBuffer():bytes
  signal.throwIfAborted()
  return JSON.parse(new TextDecoder().decode(decoded))
}

async function cached(key:string,loader:()=>Promise<Tile>,signal:AbortSignal){
  const data=recentlyRead.get(key)??await loader()
  signal.throwIfAborted()
  recentlyRead.delete(key)
  recentlyRead.set(key,data)
  if(recentlyRead.size>10)recentlyRead.delete(recentlyRead.keys().next().value!)
  return data
}

async function loadTiles(site:string,center:Geo,signal:AbortSignal):Promise<Input[]>{
  const {east,north}=districtScale(center.lat)
  // Include adjacent tiles whose building centres may lie just outside.
  const intersects=(w:number,s:number,step:number)=>
    (w-center.lon)*east<=radius+50&&(w+step-center.lon)*east>=-radius-50&&
    (s-center.lat)*north<=radius+50&&(s+step-center.lat)*north>=-radius-50
  if(site==='lombok'||site==='mega'){
    const index:Blocks=blocks??=await read('blocks/index.json',signal)
    const {west,south,step}=index
    return Promise.all(index.tiles.filter(t=>intersects(west+step*t.col,south+step*t.row,step))
      .map(async ({col,row,count})=>{
        const block=col+'-'+row,key='blocks/'+block+'.json.gz'
        const tile=await cached(key,async()=>{
          const data=await read(key,signal)
          if(data?.houses?.length!==count||!Array.isArray(data.roads))
            throw Error('Tassello di Lombok incoerente · '+block)
          return data
        },signal)
        return {tile,block,west:west+step*col,south:south+step*row}
      }))
  }
  const meta:Catalog=catalog??=await read('manifest.json',signal)
  const city=meta.sites.find(s=>s.id===site)
  if(!city)throw Error('Quartiere sconosciuto · '+site)
  const {west,south}=city
  return Promise.all(city.tiles.filter(t=>intersects(west+tileDegrees*t.col,south+tileDegrees*t.row,tileDegrees))
    .map(async entry=>{
      const key=site+'/'+entry.col+'-'+entry.row+'.json.gz'
      const tile=await cached(key,async()=>{
        const data=await checked(key,entry.sha256Decoded,signal)
        return validateTile(JSON.parse(new TextDecoder().decode(data)),city,entry)
      },signal)
      // City payloads reference their SW corner, regional payloads the block SW.
      return {tile,west,south}
    }))
}

function bounds(ring:XZ[]){
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,x=0,z=0
  for(const p of ring){
    left=Math.min(left,p.x);right=Math.max(right,p.x)
    top=Math.min(top,p.z);bottom=Math.max(bottom,p.z)
    x+=p.x;z+=p.z
  }
  return {left,right,top,bottom,x:x/ring.length,z:z/ring.length}
}

function overlaps(ring:XZ[]){
  if(ring.length<3)return
  const box=bounds(ring)
  if(box.left>radius||box.right< -radius||box.top>radius||box.bottom< -radius)return
  return box
}

function occupancy(houses:House[]){
  const bins=new Map<number,XZ[][]>()
  const bin=(v:number)=>Math.floor(v/14)
  for(const {ring} of houses){
    const {left,right,top,bottom}=bounds(ring)
    for(let j=bin(top);j<=bin(bottom);j++)for(let i=bin(left);i<=bin(right);i++){
      const key=j*1024+i
      const members=bins.get(key)
      if(members)members.push(ring)
      else bins.set(key,[ring])
    }
  }
  return (x:number,z:number,margin=0)=>{
    const r=Math.max(margin,0),rr=r*r
    for(let j=bin(z-r);j<=bin(z+r);j++)for(let i=bin(x-r);i<=bin(x+r);i++){
      const rings=bins.get(j*1024+i)
      if(!rings)continue
      for(const ring of rings){
        let inside=false,a=ring[ring.length-1]
        for(const b of ring){
          const dx=b.x-a.x,dz=b.z-a.z,u=x-a.x,v=z-a.z
          if((a.z>z)!==(b.z>z)&&u<dx*v/dz)inside=!inside
          const f=T.MathUtils.clamp((dx*u+dz*v)/(dx*dx+dz*dz||1),0,1)
          if((u-f*dx)**2+(v-f*dz)**2<=rr)return true
          a=b
        }
        if(inside)return true
      }
    }
    return false
  }
}

// Crop even two-vertex highways whose endpoints both lie outside the window.
function addRoad(roads:Road[],points:XZ[],width:number){
  let line:XZ[]|undefined
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z
    let lo=0,hi=1
    for(const [p,d] of [[a.x,dx],[a.z,dz]]){
      if(d===0){if(Math.abs(p)>radius)hi=-1;continue}
      const m=(-radius-p)/d,n=(radius-p)/d
      lo=Math.max(lo,Math.min(m,n))
      hi=Math.min(hi,Math.max(m,n))
    }
    if(hi<=lo||Math.hypot(dx,dz)*(hi-lo)<.02)continue
    const start={x:a.x+dx*lo,z:a.z+dz*lo},end={x:a.x+dx*hi,z:a.z+dz*hi}
    const last=line?.[line.length-1]
    if(!line||!last||Math.hypot(last.x-start.x,last.z-start.z)>.025){
      line=[start];roads.push({line,width})
    }
    line.push(end)
  }
}

// Join continuations at tile borders while keeping genuine junctions intact.
function stitch(roads:Road[]){
  const byEnd=new Map<string,Road[]>()
  const key=({x,z}:XZ)=>Math.round(x*100)+','+Math.round(z*100)
  for(const r of roads)for(const endpoint of [r.line[0],r.line[r.line.length-1]]){
    const k=key(endpoint),ends=byEnd.get(k)
    if(ends)ends.push(r)
    else byEnd.set(k,[r])
  }
  const visited=new Set<Road>(),result:Road[]=[]
  for(const road of roads){
    if(visited.has(road))continue
    visited.add(road)
    const line=road.line.slice()
    for(let side=0;side<2;side++){
      for(;;){
        const k=key(line[line.length-1]),ends=byEnd.get(k)
        if(ends?.length!==2)break
        const adjacent=ends.find(other=>!visited.has(other)&&other.width===road.width)
        if(!adjacent)break
        visited.add(adjacent)
        const points=adjacent.line.slice()
        if(key(points[0])!==k)points.reverse()
        for(let i=1;i<points.length;i++)line.push(points[i])
      }
      line.reverse()
    }
    result.push({width:road.width,line})
  }
  return result
}

function bayDistrict(bay:BayView,center:Geo,houses:House[],roads:Road[],onset:Onset){
  const origin={x:(center.lon-116.28)*bayScale.east,z:(-8.899-center.lat)*bayScale.north}
  const root=new T.Group()
  root.position.set(origin.x,0,origin.z)
  const ground=(x:number,z:number)=>bay.heightAt(origin.x+x,-origin.z-z)
  const land=(x:number,z:number)=>bay.onLand(origin.x+x,-origin.z-z)
  const local=([x,n]:number[])=>({x:x-origin.x,z:-n-origin.z})
  for(const building of bay.features.buildings)for(const poly of building.polygons){
    const ring=poly[0].map(local)
    const box=overlaps(ring)
    if(!box)continue
    const {x,z}=box,{id}=building
    let base=ground(x,z),shoelace=0,a=ring[ring.length-1]
    for(const b of ring){
      shoelace+=a.x*b.z-b.x*a.z
      base=Math.max(base,ground(b.x,b.z))
      a=b
    }
    if(base<=.1)continue
    // Match the exact roof and wall heights in bay/structures.ts.
    let seed=2166136261
    for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619)
    seed>>>=0
    const area=Math.abs(shoelace)*.5
    const guess=area<18?2.5:area>650?6.3:3.05+(seed%144)/100
    const height=T.MathUtils.clamp(building.h||((building.floors??0)>0?building.floors!*3.15:guess),2.15,100)
    const pitched=ring.length===4&&poly.length===1&&building.roof!=='flat'&&area>19&&
      (building.roof==='hipped'||building.roof==='gabled'||seed%13>1)
    const roofRise=pitched?Math.min(height*.36,building.roofHeight||.69+Math.min(2.65,Math.sqrt(area)*.067)):.18
    if(shoelace>0)ring.reverse()
    houses.push({id,x,z,ring,base,height,pitched,roofRise,onset:onset(id)})
  }
  for(const route of bay.features.roads)addRoad(roads,route.line.map(local),roadWidth[route.type]??3.1)
  return {origin,root,ground,land}
}

async function earthDistrict(site:string,earth:Earth,center:Geo,signal:AbortSignal,
  houses:House[],roads:Road[],onset:Onset){
  const inputs=await loadTiles(site,center,signal)
  signal.throwIfAborted()
  const {lon,lat}=center,{east,north}=districtScale(lat)
  const frame=localFrame({id:site,name:site,lon,lat,west:lon,south:lat,rows:1,cols:1},
    {col:-.5,row:-.5},earth.groundMeters)
  const origin={x:(lon-116.28)*east,z:(-8.899-lat)*north}
  const ground=(x:number,z:number)=>earth.groundMeters(lon+x/east,lat-z/north)-(x*x+z*z)/(2000*R)
  // The fine DEM's sign was fixed by the coastal mask. Read the underlying
  // pixel directly so coarser triangles do not put palms into the ocean.
  const u=earth.uniforms
  const image=u?.hasFine.value?u.fineHeight.value.image:null
  const land=(x:number,z:number)=>{
    if(!image)return ground(x,z)>.1
    const area=u.detail.value
    const i=Math.floor((lon+x/east-area.x)*image.width/(area.z-area.x))
    const j=Math.floor((area.w-lat+z/north)*image.height/(area.w-area.y))
    return i>=0&&j>=0&&i<image.width&&j<image.height&&
      T.DataUtils.fromHalfFloat(image.data[j*image.width+i])>0
  }
  for(const {west,south,tile,block} of inputs){
    const x0=(west-lon)*east,z0=(lat-south)*north
    const local=(data:number[],start:number)=>{
      const result:XZ[]=[]
      for(let i=start;i<data.length;i+=2)result.push({x:x0+data[i]*1e-6*east,z:z0-data[i+1]*1e-6*north})
      return result
    }
    for(let k=0;k<tile.houses.length;k++){
      const data=tile.houses[k],ring=local(data,4),box=overlaps(ring)
      if(!box)continue
      const {x,z}=box,id=String(data[0]),height=data[1]/10,pitched=data[3]===1
      let base=-Infinity
      for(const p of ring)base=Math.max(base,ground(p.x,p.z))
      houses.push({id,x,z,ring,base,height,pitched,roofRise:pitched?Math.min(2.15,height*.29):0,
        onset:block?onset(id,block,k):onset(id)})
    }
    for(const data of tile.roads)addRoad(roads,local(data,1),data[0])
  }
  return {root:frame.group,origin,ground,land}
}

export async function collectDistrict(site:string,earth:Earth,bay:BayView|undefined,
  center:Geo,signal:AbortSignal,onset:Onset):Promise<Source>{
  signal.throwIfAborted()
  const houses:House[]=[],roads:Road[]=[]
  if(site==='kuta'&&!bay)throw Error('Scena di Kuta assente')
  const frame=site==='kuta'?bayDistrict(bay!,center,houses,roads,onset):
    await earthDistrict(site,earth,center,signal,houses,roads,onset)
  signal.throwIfAborted()
  frame.root.name='Quartiere · '+site
  // Callers can place lighting and the camera before adding the group to a scene.
  frame.root.updateMatrixWorld(true)
  return {...frame,center:{x:0,z:0},site,bay:site==='kuta',signal,houses,
    roads:stitch(roads),occupied:occupancy(houses)}
}
