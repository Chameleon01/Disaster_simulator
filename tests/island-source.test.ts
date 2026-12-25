import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import test from 'node:test'
import * as T from 'three'
import type {BayView} from '../src/bay'
import type {Earth} from '../src/earth'
import {collectDistrict,districtScale} from '../src/island/district/source'
import {position} from '../src/island/projection'

const controller=new AbortController()
const earth={groundMeters:()=>3} as unknown as Earth
const ampenan={lon:116.0743,lat:-8.57085}
const reference={lon:116.28,lat:-8.899}
const data=(file:string)=>readFileSync(new URL('../public'+file,import.meta.url))

test('bay district stays in metres, joins roads, clips long crossings and indexes true footprint edges',async()=>{
  const bay={
    heightAt:(x:number,n:number)=>1+n/10,
    onLand:(x:number,n:number)=>n>0,
    features:{
      roads:[
        {type:'residential',line:[[-20,2],[0,2]]},
        {type:'residential',line:[[23,2],[0,2]]},
        {type:'primary',line:[[50,-350],[50,480]]},
      ],
      buildings:[{id:'r1',h:6,roof:'hipped',polygons:[[[[4,4],[12,4],[12,14],[4,14]]]]}],
    },
  } as unknown as BayView
  const district=await collectDistrict('kuta',earth,bay,reference,controller.signal,()=>90)
  assert.equal(district.houses.length,1)
  const h=district.houses[0]
  assert.deepEqual([h.x,h.z,h.base,h.height,h.pitched,h.onset],[8,-9,2.4,6,true,90])
  assert.ok(district.occupied(8,-10))
  assert.ok(!district.occupied(2,-8))
  assert.ok(district.occupied(2,-8,2))
  assert.ok(!district.occupied(2,-2,2))
  assert.ok(district.land(0,-1))
  assert.ok(!district.land(0,1))
  assert.equal(district.ground(0,-7),1.7)
  assert.equal(district.roads.length,2)
  assert.deepEqual(district.roads[0].line.map(p=>p.x),[-20,0,23])
  assert.equal(district.roads[1].width,11)
  assert.ok(Math.abs(district.roads[1].line[0].z-235)<1e-8)
  assert.ok(Math.abs(district.roads[1].line[1].z+235)<1e-8)
  const off={lon:116.2801,lat:-8.8988}
  const moved=await collectDistrict('kuta',earth,bay,off,controller.signal,()=>90)
  assert.equal(moved.houses[0].x+moved.origin.x,8)
  assert.equal(moved.houses[0].z+moved.origin.z,-9)
  assert.equal(moved.root.parent,null)
  assert.equal(moved.root.position.x,moved.origin.x)
})

test('Ampenan at both scales shares road geometry and resolves regional indices in original wire order',async t=>{
  const records=new Map<string,number[][]>()
  t.mock.method(globalThis,'fetch',async(file:string)=>{
    const buf=data(file)
    if(file.startsWith('/island/blocks/')&&file.endsWith('.gz'))
      records.set(file.split('/').at(-1)!.split('.')[0],JSON.parse(gunzipSync(buf).toString()).houses)
    return new Response(Uint8Array.from(buf))
  })
  const whole=await collectDistrict('mega',earth,undefined,ampenan,controller.signal,(id,block,index)=>{
    assert.ok(block&&index!==undefined)
    assert.equal(String(records.get(block)![index][0]),id)
    return 73
  })
  assert.ok(whole.roads.length>5&&whole.houses.length>90)
  const subset=await collectDistrict('ampenan',earth,undefined,ampenan,controller.signal,()=>100)
  const byId=new Map(subset.houses.map(h=>[h.id,h]))
  const {east,north}=districtScale(ampenan.lat)
  whole.root.updateMatrixWorld()
  let matched=0
  for(const h of whole.houses){
    const other=byId.get(h.id)
    if(!other)continue
    assert.equal(h.onset,73)
    assert.equal(other.onset,100)
    const world=new T.Vector3(h.x,3,h.z).applyMatrix4(whole.root.matrixWorld)
    const desired=position(ampenan.lon+h.x/east,ampenan.lat-h.z/north,.003)
    assert.ok(world.distanceTo(desired)<.00002, JSON.stringify([h.x,h.z,world,desired]))
    if(Math.hypot(h.x-other.x,h.z-other.z)<.3)matched++
  }
  assert.ok(matched>90)
  assert.ok(subset.roads.some(r=>r.width>=4))
  assert.equal(whole.root.parent,null)
})

test('district loading respects cancellation before fetching data',async t=>{
  const spy=t.mock.method(globalThis,'fetch',async()=>{throw Error('unreachable')})
  const request=new AbortController()
  request.abort()
  await assert.rejects(collectDistrict('lombok',earth,undefined,ampenan,request.signal,()=>Infinity),{name:'AbortError'})
  assert.equal(spy.mock.callCount(),0)
})
