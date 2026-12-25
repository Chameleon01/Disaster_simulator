import assert from 'node:assert/strict'
import test from 'node:test'
import { createCrowd } from '../src/island/life/crowd.ts'
import type { LifeRoad, LifeSampler, LifeView } from '../src/island/life/types.ts'

const road: LifeRoad = {
  id: 'obstacle-test-road',
  width: 5,
  points: [{ x: 0, z: 0 }, { x: 0, z: 120 }],
}
const view: LifeView = { x: 0, z: 60, range: 55 }
const dry: LifeSampler = () => ({ ground: 0, h: 0, vx: 0, vz: 0 })

// A short rectangular obstruction lies on one pavement beside the straight road.
function occupied(x: number, z: number, margin = 0) {
  return Math.abs(x - 3.2) <= .35 + margin && Math.abs(z - 60) <= 3 + margin
}

function collect(crowd: ReturnType<typeof createCrowd>) {
  const poses = []
  for (let frame = 0; frame <= 80; frame++) {
    poses.push(...crowd(frame * .5, view, dry))
  }
  return poses
}

test('pedestrians steer around a sidewalk obstacle and stay outside its footprint', () => {
  const crowd = createCrowd([road], 726, occupied)
  const baseline = createCrowd([road], 726)
  const poses = collect(crowd)
  assert.ok(poses.length > 0)
  for (const pose of poses) {
    assert.equal(occupied(pose.x, pose.z), false, `pedestrian ${pose.key} is outside the obstacle`)
  }

  let steeredAcrossBlockedSide = false
  for (let frame = 0; frame <= 80; frame++) {
    const t = frame * .5
    const before = baseline(t, view, dry)
    const after = crowd(t, view, dry)
    for (const original of before.filter(pose => occupied(pose.x, pose.z))) {
      const moved = after.find(pose => pose.key === original.key)
      if (moved && !occupied(moved.x, moved.z) && Math.hypot(moved.x - original.x, moved.z - original.z) > .05) {
        steeredAcrossBlockedSide = true
      }
    }
  }
  assert.ok(steeredAcrossBlockedSide, 'a pedestrian on the blocked pavement is steered around the obstacle')
  const nearby = poses.filter(pose => Math.abs(pose.z - 60) < 4)
  assert.ok(nearby.length > 0, 'pedestrians pass the obstructed stretch')
})

test('rewind restores stable pedestrian keys and positions', () => {
  const crowd = createCrowd([road], 726, occupied)
  const original = crowd(24, view, dry)
  assert.ok(original.length > 0)
  crowd(40, view, dry)
  crowd(0, view, dry)
  const rewind = crowd(24, view, dry)
  assert.deepEqual(rewind.map(({ key, x, z }) => ({ key, x, z })),
    original.map(({ key, x, z }) => ({ key, x, z })))
})

test('inserting the same road twice does not duplicate crowd poses', () => {
  const single = createCrowd([road], 726, occupied)
  const duplicate = createCrowd([road, road], 726, occupied)
  for (const t of [0, 12, 24, 40]) {
    const expected = single(t, view, dry)
    const actual = duplicate(t, view, dry)
    assert.deepEqual(actual, expected, `duplicate input leaves frame t=${t} unchanged`)
  }
})
