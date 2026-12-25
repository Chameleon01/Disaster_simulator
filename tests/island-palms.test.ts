import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {createPalms,palmLocations} from '../src/island/district/palms'
import type {District} from '../src/island/district/types'

function coast(offset=0):District {
  return {
    site:'kuta',bay:true,houses:[],root:new T.Group(),
    roads:[{line:[{x:-235,z:0},{x:235,z:0}],width:8},
      {line:[{x:12-offset,z:-235},{x:12-offset,z:235}],width:5}],
    center:{x:0,z:0},camera:new T.Vector3(10,6,24),target:new T.Vector3(),
    origin:{x:offset,z:0},ground:()=>2,land:(x,z)=>z<28,
    occupied:(x,z,m=0)=>Math.abs(x+offset-30)<=8+m&&Math.abs(z+10)<=5+m,
    sample:()=>({h:0,vx:0,vz:0}),signal:new AbortController().signal
  }
}

test('palm placements respect shoreline, building margins, corners and verges',()=>{
  const d=coast(),points=palmLocations(d)
  assert.ok(points.length>60)
  assert.equal(palmLocations(d),points)
  for(const {x,z} of points){
    assert.ok(d.land(x,z))
    assert.ok(!d.occupied(x,z,1.3))
    assert.ok(Math.abs(z)>=6.5&&Math.abs(x-12)>=5)
  }
  assert.ok(points.some(p=>Math.abs(p.z)<9))
})

test('verge and garden palms retain world coordinates when the district moves',()=>{
  const first=coast(),next=coast(64)
  const nearby=(d:District)=>palmLocations(d)
    .filter(p=>Math.abs(p.x+d.origin.x)<68&&Math.abs(p.z)<58)
    .map(p=>[(p.x+d.origin.x).toFixed(3),p.z.toFixed(3)].join(',')).sort()
  const shared=nearby(first)
  assert.ok(shared.length>12)
  assert.deepEqual(nearby(next),shared)
})

test('an entirely offshore district does not load an asset or attach geometry',async()=>{
  const d=coast()
  d.land=()=>false
  assert.deepEqual(palmLocations(d),[])
  const vegetation=await createPalms(d)
  vegetation.update(12)
  vegetation.dispose()
  assert.equal(d.root.children.length,0)
})

import {palmHistory} from '../src/island/district/palmBend'

test('a palm keeps its first failure direction after withdrawal, seeks and reloads',()=>{
  let reads=0
  const field={scenario:'local',stepS:2,durationS:600,sample:(x:number,_z:number,t:number)=>{
    reads++
    const wet=t>=20&&t<=28
    return {h:wet?5:0,vx:t===22?6:-1,vz:0,marine:x<0,wet,arrivalS:20,z:0,eta:0}
  }}
  const p={x:12,z:0,width:.9,height:1,variation:.5}
  const first=palmHistory(field)
  assert.equal(first(p,22),undefined)
  const hit=first(p,26)
  assert.equal(hit?.x,1)
  assert.equal(first(p,21),undefined)
  assert.equal(first(p,600),hit)
  assert.equal(reads,3)
  assert.deepEqual(palmHistory(field)(p,570),hit)
  assert.equal(first({...p,x:-2},570),undefined)
})
