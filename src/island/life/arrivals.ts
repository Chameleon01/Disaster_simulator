type Manifest={id:string,nx:number,ny:number,dt:number,bounds:[number,number,number,number],sha256:string}
type Arrival=((lon:number,lat:number)=>number|null)&{interval:number}

function validManifest(value:unknown,site:string):value is Manifest {
  if(!value||typeof value!=='object')return false
  const m=value as Partial<Manifest>
  return m.id===site&&Number.isSafeInteger(m.nx)&&Number.isSafeInteger(m.ny)&&
    (m.nx??0)>0&&(m.ny??0)>0&&(m.nx??0)*(m.ny??0)<=100_000_000&&
    Number.isFinite(m.dt)&&m.dt!>0&&Array.isArray(m.bounds)&&m.bounds.length===4&&
    m.bounds.every(Number.isFinite)&&m.bounds[2]>m.bounds[0]&&m.bounds[3]>m.bounds[1]&&
    typeof m.sha256==='string'&&/^[a-f\d]{64}$/i.test(m.sha256)
}

async function getBytes(url:string,signal:AbortSignal):Promise<ArrayBuffer|null>{
  const response=await fetch(url,{signal})
  if(!response.ok)return null
  return response.arrayBuffer()
}

async function unpack(bytes:ArrayBuffer):Promise<Uint8Array<ArrayBuffer>|null>{
  const compressed=new Uint8Array(bytes)
  if(compressed.length<2||compressed[0]!==0x1f||compressed[1]!==0x8b)return compressed
  if(typeof DecompressionStream==='undefined')return null
  const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function hash(bytes:Uint8Array<ArrayBuffer>):Promise<string|null>{
  if(!globalThis.crypto?.subtle)return null
  const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}

/** Load a nearest-cell first-arrival sampler. Missing or invalid data is optional. */
export async function loadArrival(site:string,signal:AbortSignal):Promise<Arrival|null>{
  if(!/^[a-z0-9_-]+$/i.test(site)||signal.aborted)return null
  try{
    const base=`/island/life/${site}`
    const [manifestBytes,rasterBytes]=await Promise.all([
      getBytes(`${base}.json`,signal),getBytes(`${base}.arrival.gz`,signal),
    ])
    if(signal.aborted||!manifestBytes||!rasterBytes)return null
    const manifest:unknown=JSON.parse(new TextDecoder().decode(manifestBytes))
    if(!validManifest(manifest,site))return null
    const decoded=await unpack(rasterBytes)
    if(signal.aborted||!decoded||decoded.byteLength!==manifest.nx*manifest.ny*2)return null
    if(await hash(decoded)!==manifest.sha256.toLowerCase())return null
    const values=new DataView(decoded.buffer,decoded.byteOffset,decoded.byteLength)
    const [west,south,east,north]=manifest.bounds
    const at=(lon:number,lat:number):number|null=>{
      if(!Number.isFinite(lon)||!Number.isFinite(lat)||lon<west||lon>east||lat<south||lat>north)return null
      const x=Math.min(manifest.nx-1,Math.max(0,Math.floor((lon-west)/(east-west)*manifest.nx)))
      const y=Math.min(manifest.ny-1,Math.max(0,Math.floor((lat-south)/(north-south)*manifest.ny)))
      const seconds=values.getUint16((y*manifest.nx+x)*2,true)
      return seconds===65535?null:seconds
    }
    return Object.assign(at,{interval:manifest.dt})
  }catch{
    // Arrival is optional context. Missing assets and aborted requests must not
    // prevent the dry street replay from loading.
    return null
  }
}
