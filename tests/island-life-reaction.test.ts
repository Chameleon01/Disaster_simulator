import assert from 'node:assert/strict'
import test from 'node:test'
import { createCrowd } from '../src/island/life/crowd.ts'
import type { LifeRoad, LifeSampler, LifeView } from '../src/island/life/types.ts'

const northSouth: LifeRoad = {
  id: 'synthetic-north-south',
  width: 5,
  points: [{ x: 0, z: 0 }, { x: 0, z: 120 }],
}
const eastWest: LifeRoad = {
  id: 'synthetic-east-west',
  width: 4,
  points: [{ x: -60, z: 0 }, { x: 60, z: 0 }],
}
const view: LifeView = { x: 0, z: 60, range: 55 }
const dry: LifeSampler = () => ({ ground: 0, h: 0, vx: 0, vz: 0 })

function samePoses(a: ReturnType<ReturnType<typeof createCrowd>>, b: ReturnType<ReturnType<typeof createCrowd>>) {
  assert.deepEqual(a, b)
}

test('straight roads in both orientations produce finite, grounded poses', () => {
  const northSouthPoses = createCrowd([northSouth], 431)(8, view, dry)
  const eastWestPoses = createCrowd([eastWest], 431)(8, { ...view, x: 0, z: 0 }, dry)
  assert.ok(northSouthPoses.length > 0)
  assert.ok(eastWestPoses.length > 0)
  for (const pose of [...northSouthPoses, ...eastWestPoses]) {
    assert.ok(Number.isFinite(pose.x) && Number.isFinite(pose.z) && Number.isFinite(pose.yaw))
    assert.ok(Number.isFinite(pose.ground) && Number.isFinite(pose.opacity) && Number.isFinite(pose.distance))
    assert.ok(Number.isFinite(pose.walk) && Number.isFinite(pose.run) && Number.isFinite(pose.chat))
  }
})

test('crowd placement and motion are seeded and repeat after a rewind', () => {
  const create = () => createCrowd([northSouth, eastWest], 9127)
  const crowd = create()
  const first = crowd(12, view, dry)
  assert.ok(first.length > 0)
  samePoses(first, create()(12, view, dry))
  crowd(29, view, dry)
  samePoses(first, crowd(12, view, dry))

  const otherSeed = createCrowd([northSouth, eastWest], 9128)(12, view, dry)
  assert.notDeepEqual(otherSeed, first, 'a different seed changes the generated crowd')
})

test('0.18 m depth activates running poses; deep water hides the crowd', () => {
  const crowd = createCrowd([northSouth, eastWest], 9127)
  const wet: LifeSampler = () => ({ ground: 0, h: .18, vx: 0, vz: 0 })
  const poses = crowd(20, view, wet)
  const running = poses.filter(pose => pose.run > .5).length
  assert.ok(running > 0, `expected active runners at 0.18 m, got ${running}`)

  const deep: LifeSampler = () => ({ ground: 0, h: 1.2, vx: 0, vz: 0 })
  assert.deepEqual(crowd(20, view, deep), [], 'deep water removes visible poses')
})

test('high camera altitude culls the crowd', () => {
  const crowd = createCrowd([northSouth, eastWest], 431)
  assert.deepEqual(crowd(8, { ...view, range: 1400 }, dry), [])
})

test('arrival frames trigger sustained runs, then slow to rest without rewinding the walk', () => {
  const road: LifeRoad = { id:'evac', width:6, points:[{x:0,z:0},{x:0,z:50}] }
  const atlas={interval:4, firstWet:()=>20}
  const create=()=>createCrowd([road],42,undefined,atlas)
  const sample:LifeSampler=(x,z)=>({ground:z*.02,h:0})
  const origin={x:0,z:25,range:50}
  const crowd=create()
  const pre=crowd(15,origin,sample)
  assert.ok(pre.length>0 && pre.every(p=>p.run===0))
  const first=crowd(19,origin,sample)
  const later=crowd(19.5,origin,sample)
  let advancing=0
  for(const p of first){
    const q=later.find(q=>q.key===p.key)
    if(q&&p.run>.9&&q.run>.9){
      assert.ok(q.z-p.z>1.1 && q.z-p.z<1.8)
      assert.ok(Math.cos(q.yaw)>.97)
      assert.ok(q.distance>p.distance)
      advancing++
    }
  }
  assert.ok(advancing>0)
  assert.ok(crowd(40,origin,sample).every(p=>p.run===0 && p.walk===0 && p.z<=50))
  assert.deepEqual(first,crowd(19,origin,sample))
  assert.deepEqual(first,create()(19,origin,sample))
  assert.deepEqual(pre,crowd(15,origin,sample))
})

test('the island overview remains populated at 150 m and queries no water above the cut-off',()=>{
  const crowd=createCrowd([northSouth],0)
  const overview=crowd(12,{...view,range:150},dry)
  assert.ok(overview.length>0 && overview.length<=12)
  assert.deepEqual(crowd(0,{...view,range:220},()=>{throw Error('unexpected water query')}),[])
})
