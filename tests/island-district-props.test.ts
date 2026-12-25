import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import * as T from 'three'
import {createProps,furnitureLayout,furnitureOccupied} from '../src/island/district/props'
import type {District} from '../src/island/district/types'

function coast():District{
  return {
    root:new T.Group(),site:'mega',bay:false,
    center:{x:0,z:0},origin:{x:119,z:5750},target:new T.Vector3(),camera:new T.Vector3(0,5,23),
    roads:[{line:[{x:-147,z:0},{x:147,z:0}],width:8}],houses:[],
    ground:(_x,z)=>Math.max(0,(28-z)*.05),land:(_x,z)=>z<=28,occupied:(_x,z)=>z< -10,
    sample:(_x,_z,t)=>t>1?{h:3,vx:2,vz:0}:{h:0,vx:0,vz:0},
    signal:new AbortController().signal,
  }
}

test('coastal furniture is stable on dry ground, outside traffic lanes and mapped buildings',()=>{
  const d=coast()
  const items=furnitureLayout(d)
  assert.deepEqual(items,furnitureLayout(coast()))
  assert.ok(items.some(p=>p.kind==='scooter'))
  assert.ok(items.some(p=>p.kind==='cart'))
  assert.ok(items.some(p=>p.kind==='parasol'))
  for(const {x,z} of items){
    assert.ok(d.land(x,z)&&!d.occupied(x,z))
    assert.ok(Math.abs(z)>4)
    assert.ok(furnitureOccupied(d,x,z,.15))
  }
  const inland=furnitureLayout({...coast(),land:()=>true})
  assert.ok(!inland.some(p=>p.kind==='parasol'||p.kind==='boat'))
  assert.equal(furnitureLayout({...coast(),occupied:()=>true}).length,0)
})

test('Blender furniture stays within budget, reacts to water and rewinds without accumulating drift',async t=>{
  t.mock.method(globalThis,'fetch',async (path:string)=>{
    assert.match(path,/^\/street\/props\/[a-z-]+\.glb$/)
    const data=await readFile(new URL('../public'+path,import.meta.url))
    return new Response(Uint8Array.from(data))
  })
  const d=coast(),layer=await createProps(d)
  const group=d.root.children[0]
  const meshes=group.children as T.InstancedMesh[]
  assert.ok(meshes.length<=18)
  assert.ok(meshes.reduce((total,m)=>total+m.count*m.geometry.index!.count/3,0)<=250000)
  const matrices=()=>meshes.map(m=>Array.from(m.instanceMatrix.array))
  const dry=matrices()
  layer.update(2)
  const wet=matrices()
  assert.notDeepEqual(wet,dry)
  assert.ok(wet.every(row=>row.every(Number.isFinite)))
  layer.update(0)
  assert.deepEqual(matrices(),dry)
  layer.update(2)
  assert.deepEqual(matrices(),wet)
  layer.dispose();layer.dispose()
  assert.equal(d.root.children.length,0)
  await assert.rejects(createProps({...d,signal:AbortSignal.abort()}),{name:'AbortError'})
})
