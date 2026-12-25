import {strict as assert} from 'node:assert'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import * as T from 'three'
import type {Earth} from '../src/earth'
import {createDrift} from '../src/island/urban/drift'

const folder='/island/backwash/'
const stats={afloatLand:0,afloatSea:0,stranded:0,returned:0}
const manifest={
  schemaVersion:1,width:1200,height:1040,bounds:[115.72,-9.095,116.82,-8.14],
  stepS:20,durationS:60,tracks:1,
  stats:[stats,{...stats,afloatLand:1},{...stats,afloatSea:1,returned:1},{...stats,stranded:1,returned:1}],
  chunks:Array.from({length:3},(_,i)=>({start:i*20,frames:2,tracks:1,file:'t'+i+'.bin.gz',
    tiles:[{offset:0,count:1,x0:32760,x1:32780,y0:32768,y1:32768}]}))
}

function makeEarth(dist=.7){
  return {scene:new T.Scene(),pose:{dist,lon:116.27,lat:-8.6175},
    uniforms:{hasFine:{value:1}},groundMeters:()=>0} as unknown as Earth
}
function makeChunk(i:number){
  const bytes=Buffer.alloc(32)
  bytes.write('BWS1')
  bytes.writeUInt16LE(2,4)
  bytes.writeUInt16LE(1,6)
  bytes.writeUInt16LE(9,12)
  bytes.writeUInt16LE(12,14)
  for(let j=0;j<=1;j++){
    const a=16+j*8,k=i+j
    bytes.writeUInt16LE(32760+k*6,a)
    bytes.writeUInt16LE(32768,a+2)
    bytes.writeInt16LE([0,153,34,-25][k],a+4)
    bytes.writeUInt8([251,4,7,15][k],a+6)
    bytes.writeUInt8(k,a+7)
  }
  return Uint8Array.from(gzipSync(bytes))
}

async function ready(step:()=>void,predicate:()=>boolean){
  for(let i=0;i<220;i++){
    step()
    if(predicate())return
    await new Promise(resolve=>setTimeout(resolve,5))
  }
  assert.fail('Backwash frame not available')
}
function mesh(earth:Earth){
  const group=earth.scene.children[0]
  return group?.visible?group.children.find(c=>c instanceof T.InstancedMesh&&
    c.count&&c.name.startsWith('debris_')) as T.InstancedMesh|undefined:undefined
}
function matrix(earth:Earth){
  const m=new T.Matrix4()
  mesh(earth)!.getMatrixAt(0,m)
  return m.elements
}

test('backwash loads tracks only nearby and replays release, time interpolation and stranding',async t=>{
  const requests:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    requests.push(url)
    return url.endsWith('manifest.json')?Response.json(manifest):
      new Response(makeChunk(Number(url.split('/').at(-1)![1])))
  })
  const earth=makeEarth(135)
  const layer=createDrift(earth,assert.fail)
  await ready(()=>layer.update(0),()=>!!layer.stats(0))
  assert.deepEqual(layer.stats(39),manifest.stats[1])
  assert.deepEqual(layer.stats(40),manifest.stats[2])
  assert.deepEqual(requests,[folder+'manifest.json'])
  earth.pose.dist=.7
  await ready(()=>layer.update(10),()=>earth.scene.children.length>0)
  assert.equal(mesh(earth),undefined)
  layer.update(12)
  const first=matrix(earth)
  layer.update(16)
  const halfway=matrix(earth)
  await ready(()=>layer.update(20),()=>!!mesh(earth))
  const later=matrix(earth)
  assert.ok(Math.abs((first[12]+later[12])*.5-halfway[12])<.005)
  assert.ok(later[13]>1.53)
  await ready(()=>layer.update(60),()=>!!mesh(earth))
  const end=matrix(earth)
  assert.ok(end[12]>later[12])
  assert.ok(end[13]<.5)
  await ready(()=>layer.update(16),()=>!!mesh(earth))
  assert.deepEqual(matrix(earth),halfway)
  layer.update(null)
  assert.equal(layer.stats(16),null)
  assert.equal(earth.scene.children.length,0)
  layer.dispose()
})

test('backwash rejects a malformed packet without blocking island data',async t=>{
  const notes:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string)=>url.endsWith('.json')?
    Response.json(manifest):new Response('not a track'))
  const earth=makeEarth()
  const layer=createDrift(earth,s=>notes.push(s))
  await ready(()=>layer.update(30),()=>notes.length>0)
  assert.equal(earth.scene.children.length,0)
  assert.deepEqual(layer.stats(30),manifest.stats[1])
  layer.dispose()
  assert.equal(notes.length,1)
})

test('published MEGA backwash produces renderable fragments at the coastal front',async t=>{
  const root=new URL('../public/',import.meta.url)
  t.mock.method(globalThis,'fetch',async (url:string)=>new Response(
    Uint8Array.from(await readFile(new URL(url.slice(1),root)))))
  const earth=makeEarth(.65)
  earth.pose.lon=116.515203;earth.pose.lat=-8.777352
  const notices:string[]=[]
  const layer=createDrift(earth,n=>notices.push(n))
  await ready(()=>layer.update(2160),()=>!!mesh(earth))
  assert.deepEqual(notices,[])
  assert.ok((layer.stats(7200)?.returned??0)>0)
  assert.ok((layer.stats(7200)?.stranded??0)>0)
  assert.ok(matrix(earth).every(Number.isFinite))
  assert.ok((mesh(earth)?.count??0)>3)
  layer.dispose()
})
