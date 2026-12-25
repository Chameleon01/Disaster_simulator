import assert from 'node:assert/strict'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import * as T from 'three'
import type {Earth} from '../src/earth'
import {buildOverview} from '../src/island/urban/overview'
import {createWhole} from '../src/island/urban/whole'

// A busy test runner can cross the renderer's yield budget even with a
// tiny fixture. Node has no browser animation clock.
test.before(()=>{
  if(typeof globalThis.requestAnimationFrame==='undefined'){
    globalThis.requestAnimationFrame=callback=>{
      setImmediate(()=>callback(performance.now()))
      return 1
    }
    test.after(()=>{Reflect.deleteProperty(globalThis,'requestAnimationFrame')})
  }
})

const prefix='/island/blocks/'
const thresholdPath='/coast/island/load-threshold.u16.gz'
const near={lon:116.045,lat:-8.585}
const far={lon:116.585,lat:-8.425}
const index={west:116.02,south:-8.61,step:.01,total:5,tiles:[
  {col:56,row:18,count:1},{col:2,row:2,count:4},
]}
const points=[
  [116585000,-8425000],[116043000,-8587000],[116047000,-8584000],
  [116048000,-8583000],[116049000,-8582000],
]

function house(id:number,x=3000){return [id,37,0,1,x,3200,x+70,3200,x+70,3270,x,3270]}
function json(value:unknown){return new TextEncoder().encode(JSON.stringify(value))}
function compressed(bytes:Uint8Array){return Uint8Array.from(gzipSync(bytes))}
function resources(){
  const centres=new ArrayBuffer(points.length*8),positions=new DataView(centres)
  const raster=new Uint8Array(1200*1040*2).fill(255),cells=new DataView(raster.buffer)
  points.forEach(([lon,lat],i)=>{
    positions.setInt32(i*8,lon,true)
    positions.setInt32(i*8+4,lat,true)
    const col=Math.floor((lon/1e6-115.72)/(116.82-115.72)*1200)
    const row=Math.floor((-8.14-lat/1e6)/(-8.14+9.095)*1040)
    cells.setUint16((row*1200+col)*2,[37,0,65535,330,4000][i],true)
  })
  return new Map([
    [prefix+'index.json',json(index)],
    [prefix+'centres.i32.gz',compressed(new Uint8Array(centres))],
    [thresholdPath,raster],
    [prefix+'56-18.json.gz',json({houses:[house(10001)]})],
    [prefix+'2-2.json.gz',compressed(json({houses:[
      house(8000000001),house(20002,7000),house(20003,8000),house(20004,9000),
    ]}))],
  ])
}

function earthAt({lon,lat}:typeof near,dist:number){
  return {scene:new T.Scene(),pose:{lon,lat,dist},uniforms:{hasFine:{value:1}},
    groundMeters:()=>15} as unknown as Earth
}

async function until(predicate:()=>boolean,tick:()=>void=()=>{}){
  // Loading the panorama includes a dynamic module import. Allow a cold
  // TypeScript transform during a concurrent run of the full suite.
  const deadline=performance.now()+10_000
  while(performance.now()<deadline){
    if(predicate())return
    tick()
    await new Promise(resolve=>setTimeout(resolve,5))
  }
  assert.fail('Stato atteso delle impronte non raggiunto')
}

test('island-wide exposure is independent of visibility and matches the north-first LE raster',async t=>{
  const data=resources(),requests:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    requests.push(url)
    const bytes=data.get(url)
    return bytes?new Response(bytes):new Response(null,{status:404})
  })
  const warnings:string[]=[]
  const earth=earthAt(near,135),whole=createWhole(earth,s=>warnings.push(s))
  t.after(()=>whole.dispose())
  assert.deepEqual(whole.status(),{ready:false,failed:false,collapsed:-1,total:-1,peakDepth:-1,dx:-1,amplitude:-1})
  whole.update(-.1)
  await until(()=>whole.status().ready)
  assert.equal(whole.status().collapsed,0)
  assert.equal(whole.status().total,5)
  assert.equal(whole.status().dx,101)
  assert.deepEqual([...whole.events()!],[])
  await until(()=>earth.scene.children.length===1,()=>whole.update(0))
  const panorama=earth.scene.children[0]
  assert.equal(panorama.name,'Tetti panoramici OSM · Lombok')
  assert.equal(panorama.children.length,2)
  assert.deepEqual(requests.sort(),[prefix+'index.json',prefix+'centres.i32.gz',thresholdPath].sort())
  for(const [second,expected] of [[0,1],[36.999,1],[37,2],[329.99,2],[330,3],[2400,3]]){
    whole.update(second)
    assert.equal(whole.status().collapsed,expected)
  }

  earth.pose.dist=.15
  await until(()=>whole.events()?.has('20003')??false,()=>whole.update(330))
  assert.deepEqual([...whole.events()!],[['8000000001',0],['20003',330]])
  assert.equal(whole.status().collapsed,3)
  const root=earth.scene.children[0]
  const geometry=(root.children[0].children[0] as T.Mesh).geometry
  let released=false
  geometry.addEventListener('dispose',()=>{released=true})
  assert.equal(root.children[0].visible,true)
  assert.equal(requests.includes(prefix+'56-18.json.gz'),false)

  Object.assign(earth.pose,far)
  await until(()=>whole.events()?.has('10001')??false,()=>whole.update(330))
  assert.equal(released,true)
  assert.deepEqual([...whole.events()!],[['10001',37]])
  assert.equal(whole.status().collapsed,3)
  whole.update(null)
  assert.equal(whole.events(),null)
  assert.equal(whole.status().ready,false)
  assert.equal(earth.scene.children.length,0)

  whole.update(37)
  assert.equal(whole.status().collapsed,2)
  assert.equal(requests.filter(r=>r===thresholdPath).length,1)
  assert.deepEqual(warnings,[])
})

test('panoramic roofs reuse source centres, preserve sparse exposures and fade with detail',async t=>{
  const earth=earthAt(near,130)
  const count=250
  const positions=new DataView(new ArrayBuffer(count*8))
  const thresholds=new Uint16Array(count).fill(65535)
  for(let i=0;i<count;i++){
    positions.setInt32(i*8,116043000+i,true)
    positions.setInt32(i*8+4,-8587000+i,true)
  }
  thresholds[219]=600
  const overview=await buildOverview(earth,{
    west:116.02,south:-8.61,blocks:[{col:2,row:2,offset:0,count}],
  },positions,thresholds,new AbortController().signal)
  t.after(()=>overview.dispose())
  overview.update(590)
  const layer=earth.scene.children[0]
  const mesh=layer.children[0] as T.Points<T.BufferGeometry,T.ShaderMaterial>
  assert.ok(mesh.geometry.boundingSphere)
  assert.equal(mesh.geometry.drawRange.count,30)
  const events=Array.from(mesh.geometry.getAttribute('threshold').array)
  assert.equal(events.slice(0,30).filter(event=>event===600).length,1)
  assert.equal(events.filter(event=>event===600).length,1)
  earth.pose.dist=48
  overview.update(605)
  assert.equal(mesh.geometry.drawRange.count,86)
  assert.equal(mesh.material.uniforms.clock.value,605)
  earth.pose.dist=4.5
  overview.setDetail(0,.5)
  overview.update(589)
  assert.equal(mesh.geometry.drawRange.count,176)
  assert.equal(mesh.material.uniforms.clock.value,589)
  const texture=mesh.material.uniforms.detailCoverage.value as T.DataTexture
  assert.equal(texture.image.data[0],128)
  overview.update(null)
  assert.equal(earth.scene.children.length,0)
})

test('partial failures leave usable footprints and disabling aborts pending tiles',async t=>{
  const data=resources(),warnings:string[]=[]
  let release:((response:Response)=>void)|undefined
  let pending:AbortSignal|undefined
  t.mock.method(globalThis,'fetch',async (url:string,options?:RequestInit)=>{
    if(url===thresholdPath)return new Response(new Uint8Array(2))
    if(url===prefix+'56-18.json.gz'){
      pending=options?.signal??undefined
      return new Promise<Response>(resolve=>{release=resolve})
    }
    const bytes=data.get(url)
    return bytes?new Response(bytes):new Response(null,{status:404})
  })
  const earth=earthAt(near,.15),whole=createWhole(earth,s=>warnings.push(s))
  t.after(()=>whole.dispose())
  whole.update(100)
  await until(()=>whole.status().failed&&earth.scene.children.length===1,()=>whole.update(100))
  assert.equal(whole.status().ready,false)
  assert.equal(whole.status().collapsed,-1)
  assert.equal(whole.events(),null)
  assert.equal(warnings.length,1)

  Object.assign(earth.pose,far)
  whole.update(100)
  assert.ok(pending)
  whole.update(null)
  assert.equal(pending.aborted,true)
  release?.(new Response(data.get(prefix+'56-18.json.gz')))
  await new Promise(resolve=>setTimeout(resolve,0))
  assert.equal(earth.scene.children.length,0)
  assert.equal(whole.status().failed,false)
})
