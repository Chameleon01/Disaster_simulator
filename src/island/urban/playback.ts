import * as T from 'three'
import type {UrbanGrid} from './types'

const packetFrames = 6
const maxCells = 1_000_000

type Packet = {start:number,count:number,encoding:'rgba'|'xor',file:string,sha256:string}
type Manifest = {
  version:1,grid:UrbanGrid,metrics:{peakDepth:number,amplitude:number,truncatedAtS?:number},total:number,
  events:[string,number][],packets:Packet[]
}

export type UrbanPlayback = {
  grid:UrbanGrid,peakDepth:number,amplitude:number,truncatedAtS:number|null,total:number,events:Map<string,number>,
  frame(t:number):{a:T.DataTexture,b:T.DataTexture,f:number}|null,
  dispose():void
}

function invalid(message:string):never {
  throw new Error(`Replay urbano non valido · ${message}`)
}

function finite(value:unknown):value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function integer(value:unknown,min:number):value is number {
  return finite(value) && Number.isSafeInteger(value) && value >= min
}

function validateManifest(value:unknown,id:string):Manifest {
  if (!value || typeof value !== 'object') invalid('manifesto assente')
  const manifest = value as Partial<Manifest>
  const grid = manifest.grid
  if (manifest.version !== 1 || !grid || grid.id !== id) invalid('versione o sito')
  if (!integer(grid.nx,1) || !integer(grid.ny,1) || grid.nx*grid.ny > maxCells ||
      !finite(grid.dx) || grid.dx <= 0 || !finite(grid.dy) || grid.dy <= 0 ||
      !integer(grid.frames,1) || grid.frames > 10000 || !finite(grid.dt) || grid.dt <= 0 ||
      !finite(grid.dt*(grid.frames-1))) invalid('dimensioni o passo della griglia')
  const bounds = grid.bounds
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(finite) ||
      bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) invalid('estensione della griglia')
  const metrics = manifest.metrics
  if (!metrics || !finite(metrics.peakDepth) || metrics.peakDepth < 0 ||
      !finite(metrics.amplitude) || metrics.amplitude < 0 || !integer(manifest.total,0)) invalid('statistiche')
  const duration = (grid.frames-1)*grid.dt
  const ids = new Set<string>()
  if (!Array.isArray(manifest.events) || manifest.events.length > manifest.total) invalid('elenco degli eventi')
  for (const event of manifest.events) {
    if (!Array.isArray(event) || event.length !== 2 || typeof event[0] !== 'string' || !event[0] ||
        ids.has(event[0]) || !finite(event[1]) || event[1] < 0 || event[1] > duration) invalid('evento')
    ids.add(event[0])
  }
  if (!Array.isArray(manifest.packets) || manifest.packets.length !== Math.ceil(grid.frames/packetFrames)) invalid('numero di pacchetti')
  for (const [index,packet] of manifest.packets.entries()) {
    const start = index*packetFrames
    if (!packet || packet.start !== start || packet.count !== Math.min(packetFrames,grid.frames-start) ||
        (packet.encoding !== 'rgba' && packet.encoding !== 'xor') ||
        typeof packet.file !== 'string' || !/^frames-\d+-[a-f0-9]{16}\.rgba\.gz$/.test(packet.file) ||
        typeof packet.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(packet.sha256)) invalid('riferimento al pacchetto')
  }
  return manifest as Manifest
}

async function hash(data:Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('')
}

async function gunzip(bytes:Uint8Array<ArrayBuffer>,size:number,signal:AbortSignal) {
  const output = new Uint8Array(size)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'),{signal})
  const reader = stream.getReader()
  let offset = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (value.length > output.length-offset) invalid('pacchetto troppo grande')
      output.set(value,offset)
      offset += value.length
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  if (offset !== size) invalid('pacchetto incompleto')
  return output
}

async function loadPacket(root:string,packet:Packet,frameBytes:number,signal:AbortSignal) {
  const response = await fetch(root+packet.file,{signal})
  if (!response.ok) invalid(`${packet.file} (${response.status})`)
  let bytes = new Uint8Array(await response.arrayBuffer())
  signal.throwIfAborted()
  const size = packet.count*frameBytes
  // Static hosts can apply Content-Encoding:gzip, leaving the decoded bytes in fetch().
  if (bytes.length !== size || await hash(bytes) !== packet.sha256) {
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) invalid(`integrità · ${packet.file}`)
    bytes = await gunzip(bytes,size,signal)
    if (await hash(bytes) !== packet.sha256) invalid(`integrità · ${packet.file}`)
  }
  signal.throwIfAborted()
  if (packet.encoding === 'xor') {
    const words = new Uint32Array(bytes.buffer)
    const frameWords = frameBytes/4
    for (let i = frameWords; i < words.length; i++) words[i] ^= words[i-frameWords]
  }
  return bytes
}

function makeSlot(grid:UrbanGrid,frameBytes:number) {
  const data = new Uint8Array(frameBytes)
  const texture = new T.DataTexture(data,grid.nx,grid.ny,T.RGBAFormat,T.UnsignedByteType)
  texture.minFilter = texture.magFilter = T.LinearFilter
  texture.wrapS = texture.wrapT = T.ClampToEdgeWrapping
  texture.colorSpace = T.NoColorSpace
  texture.flipY = false
  texture.generateMipmaps = false
  return {texture,data,index:-1}
}

export async function loadPlayback(id:string,signal:AbortSignal):Promise<UrbanPlayback> {
  if (!/^[a-z0-9-]+$/.test(id)) invalid('identificativo del sito')
  signal.throwIfAborted()
  const root = `/island/urban/${id}/`
  const response = await fetch(root+'manifest.json',{signal})
  if (!response.ok) invalid(`manifesto · ${id} (${response.status})`)
  const {grid,metrics,total,events,packets} = validateManifest(await response.json(),id)
  signal.throwIfAborted()

  const frameBytes = grid.nx*grid.ny*4
  const slots = [makeSlot(grid,frameBytes),makeSlot(grid,frameBytes)] as const
  const loaded = new Map<number,Uint8Array>()
  const failures = new Map<number,Error>()
  type Job = {index:number,controller:AbortController}
  let active:Job|undefined
  let wanted:number[] = []
  let disposed = false

  function schedule() {
    if (disposed || active) return
    const index = wanted.find(i => !loaded.has(i) && !failures.has(i))
    if (index === undefined) return
    active = {index,controller:new AbortController()}
    void download(active)
  }

  async function download({index,controller}:Job) {
    const packet = packets[index]
    try {
      const bytes = await loadPacket(root,packet,frameBytes,controller.signal)
      if (!disposed && !controller.signal.aborted && wanted.includes(index)) loaded.set(index,bytes)
    } catch (cause) {
      if (!disposed && !controller.signal.aborted) {
        failures.set(index,new Error(`Impossibile caricare il replay urbano · ${id} · ${packet.file}`,{cause}))
      }
    } finally {
      active = undefined
      schedule()
    }
  }

  function upload(slot:typeof slots[number],index:number,bytes:Uint8Array) {
    if (slot.index === index) return
    const offset = (index%packetFrames)*frameBytes
    slot.data.set(bytes.subarray(offset,offset+frameBytes))
    slot.index = index
    slot.texture.needsUpdate = true
  }

  function frame(t:number) {
    if (disposed) return null
    if (!finite(t)) throw new RangeError('Tempo del replay urbano non valido')
    const position = Math.min(grid.frames-1,Math.max(0,t/grid.dt))
    const aIndex = Math.floor(position)
    const f = position-aIndex
    const bIndex = f === 0 ? aIndex : aIndex+1
    const first = Math.floor(aIndex/packetFrames)
    const second = Math.floor(bIndex/packetFrames)
    const failure = failures.get(first) ?? failures.get(second)
    if (failure) throw failure

    // Retain the current packet and its successor. Across a boundary both are required.
    wanted = first+1 < packets.length ? [first,first+1] : [first]
    for (const index of loaded.keys()) if (!wanted.includes(index)) loaded.delete(index)
    if (active && (!wanted.includes(active.index) || (active.index !== first && !loaded.has(first)))) {
      active.controller.abort()
    }
    schedule()

    const firstBytes = loaded.get(first)
    const secondBytes = loaded.get(second)
    const matchesA = slots.find(slot => slot.index === aIndex)
    const matchesB = slots.find(slot => slot.index === bIndex)
    // A seek can evict the compressed packet while these two textures still
    // carry the last complete pair. Reuse it synchronously on a rewind.
    if (matchesA && matchesB) return {a:matchesA.texture,b:matchesB.texture,f}
    if (!firstBytes || !secondBytes) return null
    const a = matchesA ?? (matchesB === slots[0] ? slots[1] : slots[0])
    const b = bIndex === aIndex ? a : matchesB ?? (a === slots[0] ? slots[1] : slots[0])
    upload(a,aIndex,firstBytes)
    upload(b,bIndex,secondBytes)
    return {a:a.texture,b:b.texture,f}
  }

  function dispose() {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort',dispose)
    active?.controller.abort()
    loaded.clear()
    failures.clear()
    for (const slot of slots) slot.texture.dispose()
  }

  signal.addEventListener('abort',dispose,{once:true})
  const truncatedAtS=integer(metrics.truncatedAtS,0)?metrics.truncatedAtS:null
  return {grid,peakDepth:metrics.peakDepth,amplitude:metrics.amplitude,truncatedAtS,total,events:new Map(events),frame,dispose}
}
