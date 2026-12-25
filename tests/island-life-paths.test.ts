import assert from 'node:assert/strict'
import test from 'node:test'
import {makePath,pointAt} from '../src/island/life/paths.ts'

test('path sampling clamps distance and places a positive offset on the right',()=>{
  const path=makePath({points:[{x:0,z:0},{x:0,z:10}],width:4})!
  assert.ok(path)
  assert.equal(pointAt(path,-10,0).z,0)
  assert.equal(pointAt(path,100,0).z,path.length)
  const center=pointAt(path,5,0)
  const right=pointAt(path,5,1.25)
  assert.equal(center.x,0)
  assert.equal(right.x,1.25)
  assert.equal(right.z,center.z)
  assert.equal(right.yaw,0)
})

test('rounded corner keeps a continuous heading with bounded deviation',()=>{
  const path=makePath({points:[{x:0,z:0},{x:0,z:10},{x:10,z:10}],width:3})!
  assert.ok(path)
  let previous=pointAt(path,9.2,0)
  let maxTurn=0
  for(let s=9.3;s<=10.8;s+=.1) {
    const next=pointAt(path,s,0)
    let turn=Math.abs(next.yaw-previous.yaw)
    if(turn>Math.PI) turn=Math.PI*2-turn
    maxTurn=Math.max(maxTurn,turn)
    previous=next
  }
  assert.ok(maxTurn<.35,`heading jumped by ${maxTurn}`)
  for(let s=0;s<=path.length;s+=.1) {
    const p=pointAt(path,s,0)
    assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.z)&&Number.isFinite(p.yaw))
    // The 90 degree bend stays close to its surveyed vertex.
    if(s>8.5&&s<11.5) assert.ok(Math.hypot(p.x,p.z-10)<2.2)
  }
})

test('duplicate and degenerate road points are handled safely',()=>{
  assert.equal(makePath({points:[]}),null)
  assert.equal(makePath({points:[{x:2,z:3},{x:2,z:3},{x:2,z:3}]}),null)
  const path=makePath({points:[{x:0,z:0},{x:0,z:0},{x:0,z:4},{x:NaN,z:2},{x:0,z:9}]})
  assert.ok(path)
  assert.ok(Number.isFinite(path.length)&&path.length>0)
  const p=pointAt(path,Number.NaN,Number.POSITIVE_INFINITY)
  assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.z)&&Number.isFinite(p.yaw))
})
