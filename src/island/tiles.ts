import {bounds,tileDegrees,type Site} from './terrain'

export type Entry={col:number,row:number,buildings:number,details:number,roads:number,sha256Decoded:string}
export type Inventory=Site & {tiles:Entry[],groundSha256:string}
export type Catalog={version:number,tileMicrodegrees:number,sites:Inventory[],detailsSha256:string}
export type Payload={version:number,site:string,col:number,row:number,houses:number[][],details:number[][],roads:number[][]}
export type Sight={lon:number,lat:number,dist:number}

export function nearby(s:Site,{lon,lat,dist}:Sight){
  const [w,b,e,n]=bounds(s)
  return dist<11&&lon>=w-.01&&lon<=e+.01&&lat>=b-.01&&lat<=n+.01
}

export function priority(s:Site,t:Entry,p:Sight){
  const x=s.west+(t.col+.5)*tileDegrees,y=s.south+(t.row+.5)*tileDegrees
  return Math.hypot((x-p.lon)*110,(y-p.lat)*111)
}

export function selectTiles(s:Inventory,p:Sight,small:boolean){
  if(!nearby(s,p)||p.dist>5.5)return []
  const radius=Math.min(2.3,1.03+p.dist*.95)
  return s.tiles.map(tile=>({tile,d:priority(s,tile,p)})).filter(x=>x.d<radius)
    .sort((a,b)=>a.d-b.d).slice(0,small?9:16)
}

export function validateTile(data:Payload,site:Site,t:Entry){
  if(data.version!==1||data.site!==site.id||data.col!==t.col||data.row!==t.row||
    !Array.isArray(data.houses)||!Array.isArray(data.details)||!Array.isArray(data.roads)||data.roads.length!==t.roads||
    data.houses.length!==t.buildings||data.details.length!==t.details||
    data.houses.length>5000||data.details.length>7000)throw Error('Riquadro urbano incoerente')
  for(const h of data.houses){
    if(h.length<10||h.length>2052||h.length%2||!h.every(Number.isSafeInteger)||
      h[1]<10||h[1]>1600||h[2]<0||h[2]>2||h[3]<0||h[3]>1||h[3]===1&&h.length!==12)
      throw Error('Impronta urbana non valida')
  }
  for(const r of data.roads){
    if(r.length<5||r.length%2!==1||!r.every(Number.isSafeInteger)||r[0]<1||r[0]>12)
      throw Error('Strada urbana non valida')
  }
  for(const a of data.details){
    if(a.length!==4||!a.every(Number.isSafeInteger)||a[2]<0||a[2]>2||a[3]<50||a[3]>200)
      throw Error('Arredo urbano non valido')
  }
  return data
}

export async function checked(path:string,hash:string,signal:AbortSignal){
  const response=await fetch('/island/'+path,{signal})
  if(!response.ok)throw Error('Risorsa urbana assente · '+path)
  let bytes=await response.arrayBuffer()
  // Some static hosts already decompress .gz via Content-Encoding.
  if(bytes.byteLength>=2&&new DataView(bytes).getUint16(0)===0x1f8b){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  }
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  if(Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==hash)
    throw Error('Dati urbani alterati · '+path)
  signal.throwIfAborted()
  return bytes
}
