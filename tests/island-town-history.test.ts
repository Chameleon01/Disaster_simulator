import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {townHistory} from '../src/island/district/townHistory'
import type {WaterSample} from '../src/island/district/types'

function fixture() {
  const bytes = Buffer.alloc(44+4*4+3*4*3)
  bytes.write('FWH1')
  ;[2,2,3,4].forEach((value,index) => bytes.writeUInt16LE(value,4+index*2))
  ;[116,-9,116.002,-8.998].forEach((value,index) => bytes.writeDoubleLE(value,12+index*8))
  ;[-200,150,210,250].forEach((value,index) => bytes.writeInt16LE(value,44+index*2))
  bytes.set([1,0,0,0],52)
  bytes.set([0,1,255,2],56)
  bytes.set([
    0,128,128, 0,128,128, 0,128,128, 0,128,128,
    2,132,130, 4,136,124, 0,128,128, 0,128,128,
    0,128,128, 0,128,128, 0,128,128, 2,132,130,
  ],60)
  return Uint8Array.from(bytes)
}

const signal = () => new AbortController().signal
const near = (actual:number,expected:number) => assert.ok(Math.abs(actual-expected)<1e-8,`${actual} ≠ ${expected}`)

test('samples southern rows in WGS84, interpolates velocity and preserves the wetting history',async t => {
  t.mock.method(globalThis,'fetch',async () => new Response(Uint8Array.from(gzipSync(fixture()))))
  const history = await townHistory('ampenan',signal())
  assert.ok(history)
  assert.deepEqual([history.scenario,history.stepS,history.durationS],['ampenan',4,8])
  const out = {} as WaterSample
  assert.equal(history.sample(116.0005,-8.9995,2,out),out)
  near(out.z,-2)
  near(out.h,2.1)
  near(out.eta,.1)
  near(out.vx,.3)
  near(out.vz,-.15)
  assert.deepEqual([out.marine,out.wet,out.arrivalS],[true,true,0])

  history.sample(116.00125,-8.9995,2,out)
  near(out.h,.2)
  near(out.eta,1.7)
  near(out.vx,.6)
  near(out.vz,.3)
  assert.deepEqual([out.marine,out.wet],[false,true])
  near(out.arrivalS,.5)
  history.sample(116.0015,-8.9995,8,out)
  assert.equal(out.wet,false)
  near(out.arrivalS,.5)
  history.sample(116.0005,-8.9985,8,out)
  assert.equal(out.arrivalS,-1)
  near(history.sample(116.0015,-8.9985,8).arrivalS,5)
  assert.deepEqual(history.sample(100,0,2,out),{h:0,vx:0,vz:0,z:0,eta:0,marine:false,arrivalS:-1,wet:false})
})

test('shares pending and resolved histories when a district request is cancelled',async t => {
  let release:(response:Response)=>void = () => assert.fail('request never started')
  const response = new Promise<Response>(resolve => {release = resolve})
  let sharedSignal:AbortSignal|null|undefined
  const fetch = t.mock.method(globalThis,'fetch',(_url:string,options:RequestInit) => {
    sharedSignal = options.signal
    return response
  })
  const first = new AbortController()
  const pending = townHistory('labuhan',first.signal)
  const second = townHistory('labuhan',signal())
  assert.equal(fetch.mock.callCount(),1)
  first.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(sharedSignal?.aborted,false)
  release(new Response(fixture()))
  const history = await second
  assert.ok(history)
  assert.equal(await townHistory('labuhan',signal()),history)
  assert.equal(await townHistory('lombok',signal()),null)
  assert.equal(fetch.mock.callCount(),1)
})

test('loads the five generated archives and samples Kuta in geographic coordinates',async t => {
  const archives = ['kuta','ampenan','labuhan','lembar','tanjung']
  t.mock.method(globalThis,'fetch',async (url:string) => {
    const file = await readFile(new URL(`../public${url}`,import.meta.url))
    assert.ok(file.byteLength < 5_000_000)
    return new Response(Uint8Array.from(file))
  })
  for (const site of archives) {
    const history = await townHistory(site,signal())
    assert.ok(history)
    assert.deepEqual([history.scenario,history.stepS,history.durationS],[site,4,480])
    if (site === 'kuta') {
      const water = history.sample(116.28,-8.912,0)
      assert.ok(water.wet && water.marine && water.h > 1 && water.z < 0)
      near(water.eta,0)
    }
  }
})
