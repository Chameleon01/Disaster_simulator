export type LocalHistorySample={h:number;vx:number;vz:number}
export type LocalHistorySampler=(lon:number,lat:number,t:number)=>LocalHistorySample

type Grid={id:string;nx:number;ny:number;dx:number;dy:number;dt:number;frames:number;bounds:[number,number,number,number]}
type Manifest={grid:Grid}

const TILE=64
const TILE_BYTES=TILE*TILE*3
const WINDOW_M=300
const sites=new Set(['kuta','ampenan','labuhan','lembar','tanjung'])
const zero=():LocalHistorySample=>({h:0,vx:0,vz:0})
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))

function validGrid(value:unknown,site:string):value is Grid {
  if(!value||typeof value!=='object')return false
  const g=value as Partial<Grid>
  return g.id===site&&Number.isSafeInteger(g.nx)&&g.nx!>0&&g.nx!<=5000&&
    Number.isSafeInteger(g.ny)&&g.ny!>0&&g.ny!<=5000&&
    Number.isSafeInteger(g.frames)&&g.frames===121&&Number.isFinite(g.dt)&&g.dt===4&&
    Number.isFinite(g.dx)&&g.dx!>0&&Number.isFinite(g.dy)&&g.dy!>0&&
    Array.isArray(g.bounds)&&g.bounds.length===4&&g.bounds.every(Number.isFinite)&&
    g.bounds[0]<g.bounds[2]&&g.bounds[1]<g.bounds[3]
}

async function loadTile(url:string,signal:AbortSignal):Promise<Uint8Array|null>{
  const response=await fetch(url,{signal})
  if(!response.ok)return null
  const bytes=new Uint8Array(await response.arrayBuffer())
  if(signal.aborted)return null
  const size=121*TILE_BYTES
  let decoded:Uint8Array
  if(bytes.length===size)decoded=bytes
  else{
    if(bytes.length<2||bytes[0]!==0x1f||bytes[1]!==0x8b||typeof DecompressionStream==='undefined')return null
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'),{signal})
    decoded=new Uint8Array(await new Response(stream).arrayBuffer())
  }
  if(signal.aborted||decoded.length!==size)return null
  // Tile payloads store temporal XOR deltas to keep the local downloads small.
  const words=new Uint32Array(decoded.buffer,decoded.byteOffset,decoded.byteLength/4)
  const frameWords=TILE_BYTES/4
  for(let frame=1;frame<121;frame++){
    const current=frame*frameWords,previous=current-frameWords
    for(let i=0;i<frameWords;i++)words[current+i]^=words[previous+i]
  }
  return decoded
}

function coordinates(site:string,lon:number,lat:number,grid:Grid){
  if(site==='kuta'){
    const x=(lon-116.28)*109995
    const y=(lat+8.899)*110605
    return {x,y}
  }
  return {x:lon,y:lat}
}

/** Load RGB h/vx/vz histories for tiles intersecting a 300 m square window. */
export async function localHistory(
  site:string,signal:AbortSignal,originLon:number,originLat:number,
):Promise<null|LocalHistorySampler>{
  if(!sites.has(site)||signal.aborted||!Number.isFinite(originLon)||!Number.isFinite(originLat))return null
  try{
    const response=await fetch(`/island/urban/${site}/manifest.json`,{signal})
    if(!response.ok||signal.aborted)return null
    const value:unknown=await response.json()
    if(!value||typeof value!=='object'||!validGrid((value as Manifest).grid,site))return null
    const grid=(value as Manifest).grid
    const [west,south,east,north]=grid.bounds
    const origin=coordinates(site,originLon,originLat,grid)
    const originU=(origin.x-west)/(east-west)*grid.nx
    const originV=(origin.y-south)/(north-south)*grid.ny
    if(originU<0||originU>grid.nx||originV<0||originV>grid.ny)return null

    // Include the two interpolation neighbours at each edge of the window.
    const col0=clamp(Math.floor(originU-.5-WINDOW_M/grid.dx),0,grid.nx-1)
    const col1=clamp(Math.floor(originU-.5+WINDOW_M/grid.dx)+1,0,grid.nx-1)
    const row0=clamp(Math.floor(originV-.5-WINDOW_M/grid.dy),0,grid.ny-1)
    const row1=clamp(Math.floor(originV-.5+WINDOW_M/grid.dy)+1,0,grid.ny-1)
    const tileIds=new Set<string>()
    for(let ty=Math.floor(row0/TILE);ty<=Math.floor(row1/TILE);ty++)
      for(let tx=Math.floor(col0/TILE);tx<=Math.floor(col1/TILE);tx++)tileIds.add(`${tx},${ty}`)

    const entries=await Promise.all([...tileIds].map(async key=>{
      const [tx,ty]=key.split(',').map(Number)
      const bytes=await loadTile(`/island/life/town/${site}/tile-${String(tx).padStart(3,'0')}-${String(ty).padStart(3,'0')}.rgb.gz`,signal)
      return bytes?([key,bytes] as const):null
    }))
    if(signal.aborted||entries.some(entry=>!entry))return null
    const tiles=new Map(entries as Array<readonly [string,Uint8Array]>)

    function channel(frame0:number,frame1:number,f:number,x:number,y:number,c:number){
      const tx=Math.floor(x/TILE),ty=Math.floor(y/TILE)
      const data=tiles.get(`${tx},${ty}`)
      if(!data)return 0
      const offset0=(frame0*TILE_BYTES+((y-ty*TILE)*TILE+(x-tx*TILE))*3+c)
      const offset1=(frame1*TILE_BYTES+((y-ty*TILE)*TILE+(x-tx*TILE))*3+c)
      return data[offset0]+(data[offset1]-data[offset0])*f
    }
    function spatial(frame0:number,frame1:number,f:number,x:number,y:number,c:number){
      const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(grid.nx-1,x0+1),y1=Math.min(grid.ny-1,y0+1)
      const tx=x-x0,ty=y-y0
      const a=channel(frame0,frame1,f,x0,y0,c),b=channel(frame0,frame1,f,x1,y0,c)
      const d=channel(frame0,frame1,f,x0,y1,c),e=channel(frame0,frame1,f,x1,y1,c)
      return (a+(b-a)*tx)+((d+(e-d)*tx)-(a+(b-a)*tx))*ty
    }
    return (lon:number,lat:number,t:number)=>{
      if(!Number.isFinite(lon)||!Number.isFinite(lat)||!Number.isFinite(t))return zero()
      const point=coordinates(site,lon,lat,grid)
      const u=(point.x-west)/(east-west),v=(point.y-south)/(north-south)
      if(u<0||u>1||v<0||v>1)return zero()
      const px=clamp(u*grid.nx-.5,0,grid.nx-1),py=clamp(v*grid.ny-.5,0,grid.ny-1)
      if(px<col0||px>col1||py<row0||py>row1)return zero()
      const position=clamp(t/grid.dt,0,grid.frames-1)
      const frame0=Math.floor(position),frame1=Math.min(grid.frames-1,frame0+1),f=position-frame0
      const nearestX=Math.round(px),nearestY=Math.round(py)
      const wet=channel(frame0,frame1,f,nearestX,nearestY,0)>0
      const h=wet?spatial(frame0,frame1,f,px,py,0)*.1:0
      const vx=(spatial(frame0,frame1,f,px,py,1)-128)*.15
      const vz=(128-spatial(frame0,frame1,f,px,py,2))*.15
      return {h,vx,vz}
    }
  }catch{
    return null
  }
}
