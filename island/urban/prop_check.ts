// Run with node --import tsx island/urban/prop_check.ts from the project root.
// Recreate the same coastal district, visibility cut and current lookup without
// a clock or a WebGL context. Compare direct entry with forward and reverse seeks.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import * as T from 'three'
import {waveDistrict} from '../../src/waveCamera'
import type {Earth} from '../../src/earth'
import {collectDistrict,districtScale} from '../../src/island/district/source'
import type {District,DistrictHistory} from '../../src/island/district/types'
import {traceProp} from '../../src/island/district/transport'
import {createProps,furnitureLayout} from '../../src/island/district/props'
import {addAccessAprons} from '../../src/island/district/ground'
import {refineTerrain,surfaceSampler} from '../../src/island/terrain'
import {createWaterHistory} from '../../src/coast/history'
import type {IslandField} from '../../src/coast/islandField'

const bytes=(name:string)=>readFileSync('public/'+name)
const json=(name:string)=>JSON.parse(bytes(name).toString())
const field=json('coast/mega/manifest.json')
const files=field.files
const sub=(file:string)=>Uint8Array.from(gunzipSync(bytes(file))).buffer
const raw=(key:string)=>sub('coast/mega/'+files[key].file)
const input: IslandField={...field,
  mask:new Uint8Array(raw('mask')),arrival:new Uint16Array(raw('arrival')),
  elevation:new Uint16Array(raw('elevation')),indices:new Uint32Array(raw('indices')),
  depth:new Uint16Array(raw('depth')),beachDepth:new Uint16Array(raw('beachDepth')),
  beachIds:new Uint32Array(raw('beachIds')),fineIds:new Uint32Array(raw('fineIds')),
  fineEta:new Int16Array(raw('fineEta')),seaFlow:new Int8Array(raw('seaFlow')),
  sea:new Int16Array(raw('sea'))}
const geo=createWaterHistory(input,'mega',new Int8Array(sub('island/backwash/currents.i8.gz')))
const dem=json('terrain/lombok/metadata.json'),surface=dem.elevation
const heights=new Int16Array(Uint8Array.from(bytes('terrain/lombok/'+surface.file)).buffer)
const tex=new T.DataTexture(Uint16Array.from(heights,T.DataUtils.toHalfFloat),surface.width,surface.height,T.RedFormat,T.HalfFloatType)
const area=new T.Vector4().fromArray(dem.bounds)
function axis(a:number,segments:number[][]){
  const coords=[a]
  for(const [b,count] of segments){
    for(let i=1;i<=count;i++)coords.push(a+(b-a)*i/count)
    a=b
  }
  return coords
}
const {west,south,east,north}=json('sim/h77.json').grid
const x=axis(west,[[115.65,110],[116.91,740],[east,220]])
const y=axis(south,[[-9.15,177],[-8.1,644],[north,94]])
const geometry=new T.BufferGeometry()
geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(x.length*y.length*3),3))
geometry.setIndex(new T.BufferAttribute(new Uint32Array((x.length-1)*(y.length-1)*6),1))
const groundMeters=surfaceSampler(refineTerrain(geometry,x,y,true),tex,area)
const earth={groundMeters,uniforms:{hasFine:{value:1},fineHeight:{value:tex},detail:{value:area}}} as unknown as Earth
const target=waveDistrict
async function localFiles<T>(run:()=>Promise<T>){
  const realFetch=globalThis.fetch
  try{
    globalThis.fetch=async url=>new Response(Uint8Array.from(bytes(String(url).slice(1))))
    return await run()
  }finally{globalThis.fetch=realFetch}
}
const context=await localFiles(()=>collectDistrict('mega',earth,undefined,target,new AbortController().signal,()=>Infinity))
const scale=districtScale(target.lat)
const lon=(x:number)=>target.lon+x/scale.east,lat=(z:number)=>target.lat-z/scale.north
const history:DistrictHistory={...geo,
  sample:(x,z,t,out)=>geo.sample(lon(x),lat(z),t,out),
  crestAt:(x,z)=>geo.crestAt(lon(x),lat(z))}
const d:District={...context,history:()=>history,sample:history.sample,target:new T.Vector3(),camera:new T.Vector3()}
addAccessAprons(d)
const items=furnitureLayout(d)
const results=[]
for(const item of items){
  const run=traceProp(d,item)
  const snapshots=[674,690,695,700,705,720,840,1200,2160,7200].map(t=>({...run.at(t)}))
  for(const state of snapshots.slice().reverse()){
    assert.deepEqual(run.at(state.t),state)
    assert.deepEqual(traceProp(d,item).at(state.t),state)
  }
  const [first]=snapshots,last=snapshots.at(-1)!
  const displacement=(a:typeof last)=>Math.hypot(a.x-item.x,a.z-item.z)
  const moves=snapshots.map(p=>Number(displacement(p).toFixed(2)))
  assert.equal(first.travel,0)
  results.push({kind:item.kind,x:item.x,z:item.z,crest:history.crestAt!(item.x,item.z),moves,
    angle:last.tip,travel:last.travel,stop:displacement(last)})
}
for(const kind of new Set(results.map(r=>r.kind))){
  const subset=results.filter(p=>p.kind===kind)
  console.log(kind,subset.length,subset.filter(p=>p.stop>.25||p.angle>.2).length,'moved or tilted',
    subset.map(r=>r.stop.toFixed(1)).join(' '))
  if(['parasol','lounger'].includes(kind))console.log(JSON.stringify(subset[0]))
}
for(const [kind,count] of Object.entries({parasol:7,lounger:14})){
  const group=results.filter(r=>r.kind===kind)
  assert.equal(group.length,count,kind)
  assert.ok(group.every(r=>r.stop>.25&&r.angle>.2),kind)
}
console.log('Verified',items.length,'anchors, seeks / fresh loads:',items.length*20)

// Check the actual GLB instances after the renderer's triangle budget. This
// catches a correct path being ignored when drawing a particular kind of prop.
const layer=await localFiles(()=>createProps(d))
try{
  const meshes=d.root.getObjectByName('Commercio e arredi')!.children.filter(
    (m):m is T.InstancedMesh=>m instanceof T.InstancedMesh&&m.name.startsWith('Arredi ·'))
  assert.equal(meshes.reduce((total,m)=>total+m.count,0),items.length)
  function matrices(t:number){
    layer.update(t)
    return meshes.map(m=>m.instanceMatrix.array.slice())
  }
  const before=matrices(690),after=matrices(7200)
  let moved=0
  for(const [i,m] of meshes.entries()){
    for(let j=0;j<m.count;j++){
      const x=j*16+12,z=x+2
      const distance=Math.hypot(before[i][x]-after[i][x],before[i][z]-after[i][z])
      if(m.name.endsWith('lamp')){
        assert.equal(distance,0)
        assert.notDeepEqual(before[i].slice(x-12,x),after[i].slice(x-12,x))
      }else{
        assert.ok(distance>.25,m.name)
        moved++
      }
    }
  }
  assert.deepEqual(matrices(690),before)
  assert.deepEqual(matrices(7200),after)
  console.log('Reproduced transforms including',moved,'displacements and',items.length-moved,'hinged lamps')
}finally{layer.dispose()}
