import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {properties,traceProp,type Kind} from '../src/island/district/transport'
import {createProps} from '../src/island/district/props'
import type {District,DistrictHistory} from '../src/island/district/types'

function site(speed:(t:number)=>number=(t:number)=>t<32?4:0):District{
  const history:DistrictHistory={scenario:'mega',stepS:20,durationS:7200,crestAt:()=>12,
    sample(_x,_z,t){
      const wet=t>=4&&t<32
      return {wet,h:wet?2:0,eta:wet?2:0,vx:wet?speed(t):0,vz:0,z:0,arrivalS:4,marine:false}
    }}
  return {
    root:new T.Group(),site:'mega',bay:false,center:{x:0,z:0},origin:{x:0,z:0},
    target:new T.Vector3(),camera:new T.Vector3(),signal:new AbortController().signal,
    houses:[],roads:[],occupied:()=>false,ground:()=>0,land:()=>false,
    history:()=>history,sample:history.sample,
  }
}
function path(d:District,kind:Kind='parasol'){
  return traceProp(d,{kind,x:0,z:0,phase:.32})
}

test('all prop classes wait for the front and retain their final state after drainage, rewind and direct entry',()=>{
  const d=site()
  for(const kind of Object.keys(properties) as Kind[]){
    const move=path(d,kind)
    assert.equal(move.at(11).travel,0,kind)
    assert.equal(move.at(11).tip,0,kind)
    const wet={...move.at(21.25)},end={...move.at(7200)}
    assert.ok(end.tip>.1,kind)
    if(kind==='lamp')assert.equal(end.travel,0)
    else assert.ok(end.x>5,kind)
    assert.deepEqual(move.at(50),{...end,t:50})
    assert.deepEqual(move.at(21.25),wet)
    assert.equal(move.at(0).tip,0)
    assert.deepEqual(move.at(7200),end)
    assert.deepEqual(path(d,kind).at(7200),end)
  }
})

test('the path honours walls, reversal of the current and dry sand above a submerged seabed',()=>{
  const d=site()
  d.occupied=x=>x>=6
  const blocked=path(d).at(7200)
  assert.ok(blocked.x>2&&blocked.x<6)
  const reverse=path(site(t=>t<20?3:-5),'lounger')
  const turning=reverse.at(20).x
  assert.ok(turning>5&&reverse.at(7200).x<turning)
  const beach=site()
  beach.ground=()=>4
  assert.equal(path(beach).at(7200).travel,0)
  assert.equal(path(beach).at(7200).tip,0)
})

test('a late archive starts at the requested time and does not reuse the previous scenario',()=>{
  const d=site(),full=d.history!
  d.history=()=>null
  const move=path(d)
  assert.equal(move.at(7200).travel,0)
  d.history=full
  assert.ok(move.at(7200).x>5)
  d.history=site(()=>-4).history
  assert.ok(move.at(7200).x< -5)
})

test('a detached shop chair remains tipped and translated in the dry scene after seeking',async()=>{
  const d=site(),layer=await createProps(d)
  const object=new T.Group()
  object.position.y=.24
  layer.attach([{object,id:'test',kind:'chair',onset:Infinity}])
  const snapshot=(t:number)=>{
    layer.update(t)
    object.updateMatrix()
    return object.matrix.toArray()
  }
  const initial=snapshot(0),end=snapshot(7200)
  assert.notDeepEqual(initial,end)
  assert.ok(object.position.x>5)
  assert.deepEqual(snapshot(0),initial)
  assert.deepEqual(snapshot(7200),end)
  layer.dispose()
})
