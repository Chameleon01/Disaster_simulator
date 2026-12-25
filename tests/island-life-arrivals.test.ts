import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import test from 'node:test'
import {loadArrival} from '../src/island/life/arrivals.ts'

const originalFetch=globalThis.fetch
const raw=new Uint8Array([4,0,5,0,255,255,10,0,11,0,12,0])
const manifest={id:'demo',nx:3,ny:2,dt:4,bounds:[100,0,102,1],
  sha256:createHash('sha256').update(raw).digest('hex')}
function mock(data:Uint8Array<ArrayBuffer>,meta=manifest,compressed=false){
  globalThis.fetch=async (url:RequestInfo|URL)=>String(url).endsWith('.json')
    ?new Response(JSON.stringify(meta))
    :new Response(compressed?gzipSync(data):data)
}
test.afterEach(()=>{globalThis.fetch=originalFetch})

test('arrival sampler reads raw uint16 LE values from south to north by nearest cell',async()=>{
  mock(raw)
  const sample=await loadArrival('demo',new AbortController().signal)
  assert.ok(sample)
  assert.equal(sample.interval,4)
  assert.equal(sample(101,0),5)
  assert.equal(sample(102,1),12)
  assert.equal(sample(102,0),null)
  assert.equal(sample(99.99,.5),null)
})

test('arrival sampler accepts gzip and degrades on bad assets',async()=>{
  mock(raw,manifest,true)
  const sample=await loadArrival('demo',new AbortController().signal)
  assert.ok(sample)
  assert.equal(sample(100,1),10)
  assert.equal(sample(102,1),12)

  mock(raw,{...manifest,sha256:'0'.repeat(64)})
  assert.equal(await loadArrival('demo',new AbortController().signal),null)

  mock(raw,{...manifest,nx:4})
  assert.equal(await loadArrival('demo',new AbortController().signal),null)
})

test('missing or aborted arrival requests quietly return null',async()=>{
  globalThis.fetch=async()=>new Response('',{status:404})
  assert.equal(await loadArrival('demo',new AbortController().signal),null)
  const controller=new AbortController()
  controller.abort()
  assert.equal(await loadArrival('demo',controller.signal),null)
})
