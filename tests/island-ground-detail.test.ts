import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as T from 'three'
import type {District} from '../src/island/district/types'
import {groundGeometry,addAccessAprons} from '../src/island/district/ground'
import {groundMoisture} from '../src/island/district/ground/wet'

function fixture():District{
  return {
    root:new T.Group(),bay:false,site:'lombok',center:{x:0,z:0},origin:{x:0,z:0},
    camera:new T.Vector3(),target:new T.Vector3(),signal:new AbortController().signal,
    houses:[],roads:[{width:7,line:[{x:-220,z:0},{x:0,z:0},{x:27,z:0}]}],
    ground:(x,z)=>.2+.03*x+.06*z,land:(x,z)=>z<12,occupied:()=>false,
    sample:()=>({h:0,vx:0,vz:0}),
  }
}

test('district pavement and crossings follow grade and leave all sea cells clear',()=>{
  const d=fixture()
  d.roads.push({width:4,line:[{x:0,z:-80},{x:0,z:0},{x:0,z:30}]})
  const surfaces=groundGeometry(d)
  const heights={soil:[.025,.025],road:[.105,.117],walk:[.21,.21],curb:[0,.21]}
  for(const key of Object.keys(surfaces) as (keyof typeof surfaces)[]){
    const s=surfaces[key]
    assert.ok(s.faces.length>=6)
    for(const vertex of s.faces){
      const i=vertex*3,x=s.xyz[i],z=s.xyz[i+2]
      assert.ok(d.land(x,z))
      const height=s.xyz[i+1]-d.ground(x,z)
      assert.ok(height>=heights[key][0]-1e-6&&height<=heights[key][1]+1e-6)
    }
    assert.ok(s.uv.every(Number.isFinite)&&s.detail.every(Number.isFinite))
  }
  assert.ok(surfaces.road.detail.some((v,i)=>i%4===3&&v<0))
  d.land=()=>false
  for(const s of Object.values(groundGeometry(d)))assert.equal(s.faces.length,0)
})

test('asphalt coordinates follow the mapped street across changes of local origin',()=>{
  const d=fixture()
  const first=groundGeometry(d).road
  d.origin.x-=35;d.origin.z+=9
  for(const p of d.roads[0].line){p.x+=35;p.z-=9}
  const next=groundGeometry(d).road
  // The street ends inside both patches, while its start is outside.
  assert.deepEqual(first.uv.slice(-24),next.uv.slice(-24))
  assert.deepEqual(first.detail.slice(-48),next.detail.slice(-48))
})

test('short aligned service entrances get paving only on empty ground',()=>{
  const hallway=()=>{
    const d=fixture()
    d.roads=[
      {width:4,line:[{x:-7.11,z:.78},{x:4.11,z:-.44},{x:4.11,z:17.12}]},
      {width:3,line:[{x:12.91,z:.44},{x:21.49,z:2.56},{x:29.3,z:5.34}]},
    ]
    return d
  }
  const d=hallway()
  addAccessAprons(d)
  assert.equal(d.roads.length,3)
  assert.ok(groundGeometry(d).walk.detail.some((v,i)=>i%4===2&&v===-3))
  addAccessAprons(d)
  assert.equal(d.roads.length,3)
  const wall=hallway()
  wall.occupied=x=>x>7&&x<9
  addAccessAprons(wall)
  assert.equal(wall.roads.length,2)
  const creek=hallway()
  creek.land=(x,z)=>x<7||x>9||z<0
  addAccessAprons(creek)
  assert.equal(creek.roads.length,2)
})

test('surface moisture rewinds, expires and follows replacement histories, excluding marine depth',()=>{
  const d=fixture()
  let queries=0
  const field={scenario:'mega',durationS:7200,stepS:20,sample(x:number,z:number,t:number){
    queries++
    const marine=x<0,wet=marine||t>=200&&t<211
    return {h:wet?1:0,eta:wet?1:0,vx:0,vz:0,arrivalS:200,marine,z,wet}
  }}
  d.history=()=>field
  const m=groundMoisture(d,8,2)
  const pixels=()=>Array.from(m.texture.image.data)
  m.update(200)
  assert.deepEqual(pixels(),[0,0,255,255,0,0,255,255])
  m.update(220)
  const after=pixels()
  assert.equal(after[2],0)
  assert.ok(after[3]>0&&after[3]<255)
  queries=0
  m.update(221)
  assert.equal(queries,4)
  m.update(380)
  assert.ok(pixels().every(v=>v===0))
  m.update(220)
  assert.deepEqual(pixels(),after)
  d.history=()=>({...field,sample:(x,z)=>field.sample(x,z,0)})
  m.update(220)
  assert.ok(pixels().every(v=>v===0))
  m.dispose()
})

test('the visible front gates fresh moisture and old stamps, with one crest query per point and source',()=>{
  const d=fixture()
  let queries=0
  const field={scenario:'mega',durationS:7200,stepS:20,
    crestAt(x:number){queries++;return x<0?693:697},
    sample(){return {h:1,eta:1,vx:0,vz:0,arrivalS:660,marine:false,z:0,wet:true}},
  }
  d.history=()=>field
  const m=groundMoisture(d,8,2)
  const pixels=()=>Array.from(m.texture.image.data)
  m.update(690)
  assert.ok(pixels().every(v=>v===0))
  m.update(695)
  assert.deepEqual(pixels(),[255,0,0,0,255,0,0,0])
  m.update(700)
  assert.ok(pixels().every(v=>v===255))
  m.update(690)
  assert.ok(pixels().every(v=>v===0))
  assert.equal(queries,4)
  const other={...field,crestAt(){queries++;return -1}}
  d.history=()=>other
  m.update(690)
  assert.deepEqual(pixels(),[255,252,255,252,255,252,255,252])
  assert.equal(queries,8)
  m.dispose()
})
