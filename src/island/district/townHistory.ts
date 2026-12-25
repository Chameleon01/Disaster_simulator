import type {GeoHistory,WaterSample} from './types'

const towns = new Set(['ampenan','kuta','labuhan','lembar','tanjung'])
const headerBytes = 44
const wetDepth = .05
const noArrival = 255
const maxBytes = 16_000_000

function dry(out:WaterSample) {
  out.h = out.vx = out.vz = out.eta = out.z = 0
  out.marine = out.wet = false
  out.arrivalS = -1
  return out
}

function invalid(site:string):never {
  throw new Error(`Storico idraulico urbano non valido · ${site}`)
}

function decode(site:string,buffer:ArrayBuffer):GeoHistory {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < headerBytes || bytes.length > maxBytes ||
      bytes[0] !== 70 || bytes[1] !== 87 || bytes[2] !== 72 || bytes[3] !== 49) invalid(site)
  const view = new DataView(buffer)
  const w = view.getUint16(4,true), h = view.getUint16(6,true)
  const frames = view.getUint16(8,true), stepS = view.getUint16(10,true)
  const west = view.getFloat64(12,true), south = view.getFloat64(20,true)
  const east = view.getFloat64(28,true), north = view.getFloat64(36,true)
  const size = w*h
  if (!w || !h || !stepS || frames < 2 || frames >= noArrival ||
      !(-180 <= west && west < east && east <= 180 && -90 <= south && south < north && north <= 90) ||
      bytes.length !== headerBytes+size*(4+3*frames)) invalid(site)

  const bed = headerBytes, mask = bed+2*size, first = mask+size, state = first+size
  const durationS = (frames-1)*stepS
  const lonScale = w/(east-west), latScale = h/(north-south)
  return {
    scenario:site,stepS,durationS,
    sample(lon,lat,t,out:WaterSample = {h:0,vx:0,vz:0,eta:0,z:0,marine:false,arrivalS:-1,wet:false}) {
      if (!(lon >= west && lon <= east && lat >= south && lat <= north) || !Number.isFinite(t)) return dry(out)
      const x = Math.max(0,Math.min(w-1,(lon-west)*lonScale-.5))
      const y = Math.max(0,Math.min(h-1,(lat-south)*latScale-.5))
      const ix = Math.floor(x), iy = Math.floor(y), fx = x-ix, fy = y-iy
      const a = iy*w+ix, b = iy*w+Math.min(ix+1,w-1)
      const c = Math.min(iy+1,h-1)*w+ix, d = Math.min(iy+1,h-1)*w+Math.min(ix+1,w-1)
      const marine = bytes[mask+Math.round(y)*w+Math.round(x)]
      // Interpolate among like cells to keep a static marine column from wetting dry land.
      const wa = bytes[mask+a] === marine ? (1-fx)*(1-fy) : 0
      const wb = bytes[mask+b] === marine ? fx*(1-fy) : 0
      const wc = bytes[mask+c] === marine ? (1-fx)*fy : 0
      const wd = bytes[mask+d] === marine ? fx*fy : 0
      const scale = 1/(wa+wb+wc+wd)

      function at(frame:number,channel:number) {
        const offset = state+3*size*frame+channel
        return scale*(wa*bytes[offset+3*a]+wb*bytes[offset+3*b]+wc*bytes[offset+3*c]+wd*bytes[offset+3*d])
      }

      out.z = .01*scale*(wa*view.getInt16(bed+2*a,true)+wb*view.getInt16(bed+2*b,true)+
        wc*view.getInt16(bed+2*c,true)+wd*view.getInt16(bed+2*d,true))
      const base = Math.max(0,-out.z)
      const tick = Math.max(0,Math.min(frames-1,t/stepS))
      const left = Math.min(frames-2,Math.floor(tick)), alpha = tick-left

      function interpolate(channel:number) {
        const leftValue = at(left,channel)
        return leftValue+alpha*(at(left+1,channel)-leftValue)
      }

      out.h = base+.1*interpolate(0)
      out.wet = out.h > wetDepth
      out.vx = out.wet ? .15*(interpolate(1)-128) : 0
      out.vz = out.wet ? .15*(128-interpolate(2)) : 0
      out.eta = out.z+out.h
      out.marine = marine === 1
      out.arrivalS = -1
      if (base > wetDepth) {
        out.arrivalS = 0
      } else {
        const earliest = Math.min(wa ? bytes[first+a] : noArrival,wb ? bytes[first+b] : noArrival,
          wc ? bytes[first+c] : noArrival,wd ? bytes[first+d] : noArrival)
        let previous = earliest > 0 && earliest < frames ? base+.1*at(earliest-1,0) : base
        for (let i = earliest; i < frames; i++) {
          const depth = base+.1*at(i,0)
          if (depth > wetDepth) {
            out.arrivalS = i === 0 ? 0 : (i-1+(wetDepth-previous)/(depth-previous))*stepS
            break
          }
          previous = depth
        }
      }
      return out
    },
  }
}

async function load(site:string,signal:AbortSignal) {
  const response = await fetch(`/island/furniture/${site}.bin.gz`,{signal})
  if (!response.ok) throw new Error(`Storico idraulico urbano assente · ${site} (${response.status})`)
  let buffer = await response.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'),{signal})
    buffer = await new Response(stream).arrayBuffer()
  }
  signal.throwIfAborted()
  return decode(site,buffer)
}

type Pending = {controller:AbortController,users:number,promise:Promise<GeoHistory>}
const pending = new Map<string,Pending>()
let cached:{site:string,history:GeoHistory}|undefined

export async function townHistory(site:string,signal:AbortSignal):Promise<GeoHistory|null> {
  signal.throwIfAborted()
  if (!towns.has(site)) return null
  if (cached?.site === site) return cached.history
  let entry = pending.get(site)
  if (!entry) {
    const controller = new AbortController()
    const promise = load(site,controller.signal).then(history => {
      controller.signal.throwIfAborted()
      cached = {site,history}
      return history
    }).finally(() => {
      if (pending.get(site)?.controller === controller) pending.delete(site)
    })
    entry = {controller,users:0,promise}
    pending.set(site,entry)
  }
  const request = entry
  request.users++
  let abort = () => {}
  try {
    const aborted = new Promise<never>((_,reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
    })
    return await Promise.race([request.promise,aborted])
  } finally {
    signal.removeEventListener('abort',abort)
    request.users--
    if (request.users === 0 && pending.get(site) === request) {
      pending.delete(site)
      request.controller.abort()
    }
  }
}
