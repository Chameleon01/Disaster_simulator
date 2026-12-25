import assert from 'node:assert/strict'
import test from 'node:test'
import {createCrowd} from '../src/island/life/crowd.ts'
import type {LifeHistory,LifeRoad,LifeSample} from '../src/island/life/types.ts'

const beach:LifeRoad={id:'two-walkers',shore:true,width:1.5,points:[{x:-14,z:0},{x:14,z:0}]}
const origin={x:0,z:0,range:58}
const datum=(x:number,z:number,t:number):LifeSample=>({ground:.21,...flow(x,z,t)})
function flow(x:number,z:number,t:number){
  if(t<10||t>18)return {h:0,vx:0,vz:0}
  return {h:1.6,vx:.05,vz:t<16?-3:2}
}
const history:LifeHistory={step:4,flow,surface:datum}
function prepare(){
  return createCrowd([beach],12,undefined,{interval:4,firstWet:()=>10},history)
}
test('a wave catches beach walkers, carries them, strands them and rewinds identically',()=>{
  const show=prepare(),before=show(6,origin,datum)
  assert.ok(before.length>=2&&before.every(p=>!p.motion))
  const launch=show(10.35,origin,datum)
  assert.ok(launch.length&&launch.every(p=>p.motion&&p.motion.lift>0&&p.motion.wet>0))
  const moving=show(15,origin,datum)
  assert.ok(moving.every(p=>p.z< -8&&p.motion&&p.motion.speed>2&&p.opacity>0))
  const receding=show(18,origin,datum)
  assert.ok(receding.length&&receding.every(p=>p.motion&&p.motion.speed>1&&Math.cos(p.motion.heading)>.9))
  const end=show(480,origin,datum)
  assert.ok(end.length&&end.every(p=>p.motion&&p.motion.water===0&&p.z< -7&&p.motion.speed<.01))
  assert.deepEqual(show(6,origin,datum),before)
  assert.deepEqual(show(15,origin,datum),moving)
  assert.deepEqual(prepare()(480,origin,datum),end)
})
