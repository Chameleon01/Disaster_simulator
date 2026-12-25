import test from 'node:test'
import assert from 'node:assert/strict'
import {createMotion} from '../src/street/motion'
import {createStreet,streetBaseUrl} from '../src/street/index'

const free=(x:number,z:number,dx:number,dz:number):[number,number]=>[x+dx,z+dz]
test('street replay directories stay on this origin and never redirect static artwork',async()=>{
  assert.equal(streetBaseUrl(),'/street/coupled')
  assert.equal(streetBaseUrl('/street'),'/street')
  assert.equal(streetBaseUrl('/api/simulations/a0431/'),'/api/simulations/a0431')
  assert.equal(streetBaseUrl('/presets/case-2.7'),'/presets/case-2.7')
  for(const path of ['//host/path','https://example.org','/a/../b','/a/./b','/a/%2f/b','/a?x','/a#x','relative','/a\\b','/','/a//b','']){
    await assert.rejects(createStreet(path),/Percorso/)
  }
})

test('same distance over a second at 30, 60 and 144 Hz, including diagonal sprint and release',()=>{
  function travel(fps:number,right:number,ahead:number){
    const {advance}=createMotion(free)
    let x=0,z=4
    for(let i=0;i<fps;i++)({x,z}=advance(x,z,right,ahead,.43,true,1/fps))
    const end=Math.hypot(x,z-4)
    for(let i=0;i<fps/6;i++)({x,z}=advance(x,z,0,0,.43,true,1/fps))
    return [end,Math.hypot(x,z-4)-end]
  }
  const baseline=travel(60,1,0)
  for(const fps of [30,60,144]){
    const diagonal=travel(fps,1,1)
    assert.ok(Math.abs(diagonal[0]-baseline[0])<1e-10)
    assert.ok(Math.abs(diagonal[1]-baseline[1])<1e-10)
  }
  assert.ok(baseline[0]>4.9&&baseline[0]<5)
  assert.ok(baseline[1]>.27&&baseline[1]<.31)
})
test('stick intensity, inertia through camera turns and an immediate stop on lost focus',()=>{
  const {advance,stop}=createMotion(free)
  const tick=1/60
  const first=advance(0,0,.5,0,0,false,tick)
  const second=advance(first.x,0,.5,0,0,false,tick)
  assert.ok(first.distance>0&&second.distance>first.distance&&second.pace<.5)
  const turn=advance(second.x,0,0,0,Math.PI,false,tick)
  const brake=advance(turn.x,0,0,0,Math.PI,false,tick)
  assert.ok(turn.x>second.x&&brake.distance>0&&brake.distance<turn.distance)
  stop()
  assert.deepEqual(advance(turn.x,0,0,0,0,false,tick),{x:turn.x,z:0,distance:0,pace:0})
})
test('contact cancels blocked motion, allows sliding and keeps the street bounds',()=>{
  const {advance}=createMotion((x,z,_dx,dz)=>[x,z+dz])
  const slide=advance(1,0,1,1,0,false,.1)
  assert.equal(slide.x,1)
  assert.ok(slide.z<0)
  const run=createMotion(free)
  const wall=run.advance(95.99,0,1,0,0,true,.1)
  assert.equal(wall.x,96)
  assert.equal(run.advance(96,0,0,0,0,true,.1).distance,0)
  assert.ok(run.advance(96,0,-1,0,0,true,.016).x<96)
})
