import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {gzipSync} from 'node:zlib'
import * as T from 'three'
import {loadPlayback,type UrbanPlayback} from '../src/island/urban/playback'

const root = '/island/urban/test-site/'
const nx = 3
const ny = 2
const dt = 4
const frameBytes = nx*ny*4

function fixture() {
  const frames = Array.from({length:13},(_,frame) => Uint8Array.from({length:frameBytes},(_,i) =>
    i%4 === 3 ? (i < 12 ? 0 : 255) : (frame*53+i*11)%256))
  frames[0].set([0x1f,0x8b])
  const route = new Map<string,Uint8Array<ArrayBuffer>>()
  const packets = [0,6,12].map(start => {
    const end = Math.min(start+6,frames.length)
    const count = end-start
    const encoding = start === 6 ? 'xor' : 'rgba'
    const data = new Uint8Array(count*frameBytes)
    for (let i = start; i < end; i++) {
      const row = encoding === 'xor' && i > start
        ? frames[i].map((value,byte) => value ^ frames[i-1][byte]) : frames[i]
      data.set(row,(i-start)*frameBytes)
    }
    const compressed = gzipSync(data)
    const hash = createHash('sha256').update(compressed).digest('hex')
    const file = `frames-${start}-${hash.slice(0,16)}.rgba.gz`
    const sha256 = createHash('sha256').update(data).digest('hex')
    route.set(root+file,start === 0 ? data : Uint8Array.from(compressed))
    return {start,count,encoding,file,sha256}
  })
  const manifest = {
    version:1,grid:{id:'test-site',nx,ny,dt,frames:frames.length,dx:10,dy:10,bounds:[-1,-1,1,1]},
    metrics:{peakDepth:4.2,amplitude:1.5},total:3,events:[['way/5:0',22.25]],packets,
  }
  return {manifest,frames,route}
}

async function ready(playback:UrbanPlayback,t:number) {
  for (let i = 0; i < 400; i++) {
    const frame = playback.frame(t)
    if (frame) return frame
    await delay(5)
  }
  assert.fail(`frame at ${t} s stayed unavailable`)
}

test('decodes RGBA and gzip/XOR, prefetches in order and reuses two normalized textures',async t => {
  const {manifest,frames,route} = fixture()
  const requests:string[] = []
  t.mock.method(globalThis,'fetch',async (url:string) => {
    requests.push(url)
    if (url === root+'manifest.json') return Response.json(manifest)
    return new Response(route.get(url))
  })
  const playback = await loadPlayback('test-site',new AbortController().signal)
  t.after(playback.dispose)
  assert.deepEqual(requests,[root+'manifest.json'])
  assert.deepEqual(playback.grid,manifest.grid)
  assert.deepEqual([playback.peakDepth,playback.amplitude,playback.total],[4.2,1.5,3])
  assert.deepEqual([...playback.events],manifest.events)

  assert.equal(playback.frame(18),null)
  const inside = await ready(playback,18)
  assert.equal(inside.f,.5)
  assert.deepEqual(inside.a.image.data,frames[4])
  assert.deepEqual(inside.b.image.data,frames[5])
  assert.deepEqual(requests.slice(1,3),manifest.packets.slice(0,2).map(packet => root+packet.file))
  for (const texture of [inside.a,inside.b]) {
    assert.equal(texture.image.width,nx)
    assert.equal(texture.image.height,ny)
    assert.equal(texture.format,T.RGBAFormat)
    assert.equal(texture.type,T.UnsignedByteType)
    assert.equal(texture.colorSpace,T.NoColorSpace)
    assert.equal(texture.minFilter,T.LinearFilter)
    assert.equal(texture.magFilter,T.LinearFilter)
    assert.equal(texture.wrapS,T.ClampToEdgeWrapping)
    assert.equal(texture.wrapT,T.ClampToEdgeWrapping)
    assert.equal(texture.flipY,false)
    assert.equal(texture.generateMipmaps,false)
  }

  const version = inside.b.version
  const crossing = await ready(playback,22)
  assert.equal(crossing.a,inside.b)
  assert.equal(crossing.b,inside.a)
  assert.equal(crossing.a.version,version)
  assert.deepEqual(crossing.a.image.data,frames[5])
  assert.deepEqual(crossing.b.image.data,frames[6])
  const delta = await ready(playback,42)
  assert.deepEqual(delta.a.image.data,frames[10])
  assert.deepEqual(delta.b.image.data,frames[11])
  const end = await ready(playback,900)
  assert.equal(end.f,0)
  assert.equal(end.a,end.b)
  assert.deepEqual(end.a.image.data,frames[12])

  const restart = await ready(playback,-3)
  assert.deepEqual(restart.a.image.data,frames[0])
  assert.equal(requests.filter(url => url === root+manifest.packets[0].file).length,2)
})

test('cancels a superseded prefetch on seek and releases both textures on abort',async t => {
  const {manifest,frames,route} = fixture()
  const tasks:{url:string,signal:AbortSignal}[] = []
  t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit) => {
    if (url === root+'manifest.json') return Response.json(manifest)
    const signal = options.signal!
    tasks.push({url,signal})
    if (tasks.length === 2) {
      await new Promise<void>((_,reject) => signal.addEventListener('abort',() => reject(signal.reason),{once:true}))
    }
    return new Response(route.get(url))
  })
  const controller = new AbortController()
  const playback = await loadPlayback('test-site',controller.signal)
  t.after(playback.dispose)
  const opening = await ready(playback,2)
  let disposed = 0
  opening.a.addEventListener('dispose',() => disposed++)
  opening.b.addEventListener('dispose',() => disposed++)
  assert.equal(tasks[1].url,root+manifest.packets[1].file)
  assert.equal(tasks[1].signal.aborted,false)
  assert.equal(playback.frame(48),null)
  assert.equal(tasks[1].signal.aborted,true)
  const ending = await ready(playback,48)
  assert.equal(tasks[2].url,root+manifest.packets[2].file)
  assert.deepEqual(ending.a.image.data,frames[12])

  controller.abort()
  assert.equal(playback.frame(48),null)
  playback.dispose()
  assert.equal(disposed,2)
})

test('reports an invalid prefetched packet when the clock first requires it',async t => {
  const {manifest,route} = fixture()
  t.mock.method(globalThis,'fetch',async (url:string) => {
    if (url === root+'manifest.json') return Response.json(manifest)
    const bytes = url === root+manifest.packets[1].file ? gzipSync(Buffer.alloc(frameBytes*6)) : route.get(url)
    return new Response(bytes && Uint8Array.from(bytes))
  })
  const playback = await loadPlayback('test-site',new AbortController().signal)
  t.after(playback.dispose)
  await ready(playback,4)
  await assert.rejects(ready(playback,24),(error:Error) =>
    /Impossibile caricare il replay urbano/.test(error.message) && /integrità/.test(String(error.cause)))
  assert.ok(playback.frame(4))
})

test('rejects invalid metadata before any frame request',async t => {
  const {manifest} = fixture()
  manifest.packets[1].start = 7
  const fetch = t.mock.method(globalThis,'fetch',async () => Response.json(manifest))
  await assert.rejects(loadPlayback('test-site',new AbortController().signal),/riferimento al pacchetto/)
  assert.equal(fetch.mock.callCount(),1)
})
