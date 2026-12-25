import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createStreetTracks} from '../src/street/people.ts'

const dry=()=>({h:0,vx:0,vz:0})
const pulse=(_x:number,_z:number,t:number)=>t>=24&&t<29?{h:1.35,vx:.4,vz:-3}:dry()
test('dry routes have reproducible individual departures and bounded acceleration',()=>{
  const times=(seed:number)=>createStreetTracks(9,dry,seed).map(actor=>actor.runAt)
  assert.deepEqual(times(33),times(33))
  assert.notDeepEqual(times(33),times(34))
  const actors=createStreetTracks(9,dry)
  assert.equal(actors.length,34)
  assert.ok(new Set(times(0)).size>=20)
  for(const {runAt,route,carried} of actors){
    const a=route(runAt),b=route(runAt+.12),c=route(runAt+.24)
    assert.ok(Math.hypot(b.x-a.x,b.z-a.z)<.05)
    assert.ok(Math.hypot(c.x-b.x,c.z-b.z)>Math.hypot(b.x-a.x,b.z-a.z))
    assert.equal(carried(60),null)
    assert.equal(route(60).run,0)
    assert.deepEqual(route(60),route(59))
  }
  assert.ok(createStreetTracks(Infinity,dry).every(a=>a.route(60).run===0))
})

test('street paths use the same seed and cue after direct seeks, playback and drawdown',()=>{
  const actors=createStreetTracks(9,pulse,42)
  const read=(t:number)=>actors.map(a=>a.carried(t))
  assert.ok(read(23.9).every(a=>!a))
  const struck=read(24.25)
  assert.ok(struck.some(a=>a&&a.motion.lift>0&&a.z> -7))
  for(let i=1;i<=215;i++)read(24.25+i*.1)
  const after=read(60)
  assert.ok(after.some(a=>a&&a.motion.water===0&&a.motion.wet>0))
  assert.deepEqual(read(24.25),struck)
  assert.deepEqual(after,createStreetTracks(9,pulse,42).map(a=>a.carried(60)))
  assert.ok(read(0).every(a=>!a))
})
