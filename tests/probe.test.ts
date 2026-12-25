import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { intersectGround, sampleProbe } from '../src/probe.ts'

function ray(origin: [number, number, number], direction: [number, number, number]) {
  return new Ray(new Vector3(...origin), new Vector3(...direction).normalize())
}

test('sampleProbe snaps to the bed, samples 0–60 s, and reports the first arrival and crest', () => {
  let calls = 0
  const probe = sampleProbe((x, z, t) => {
    assert.equal(x, 6.5)
    assert.equal(z, -8)
    assert.equal(t, calls++ / 4)
    const h = t < 10.5 ? .049 : Math.max(.05, 1 - Math.abs(35.75 - t) * .06)
    return { h, vx: 0, vz: -1 }
  }, 6.3, -8.2)
  assert.equal(calls, 241)
  assert.equal(probe.depths.length, 241)
  assert.equal(probe.arrivalS, 10.5)
  assert.equal(probe.peak, 1)
  assert.equal(probe.peakS, 35.75)
  assert.equal(probe.initiallyWet, true)
  assert.equal(probe.velocityAvailable, true)
  assert.equal(probe.x, 6.5)
  assert.equal(probe.z, -8)
})

test('sampleProbe bounds off-grid points and distinguishes inland dry and already flooded points', () => {
  const dry = sampleProbe(() => ({ h: 0, vx: 0, vz: 0 }), -900, -120)
  assert.deepEqual([dry.x, dry.z], [-128, -108])
  assert.equal(dry.arrivalS, null)
  assert.equal(dry.peakS, 0)
  assert.equal(dry.initiallyWet, false)
  assert.equal(dry.velocityAvailable, false)

  const wet = sampleProbe(() => ({ h: 1, vx: 0, vz: 0 }), 300, 121)
  assert.deepEqual([wet.x, wet.z], [128, 120])
  assert.equal(wet.arrivalS, 0)
  assert.equal(wet.initiallyWet, true)
})

test('sampleProbe uses the flow velocity floor when supplied and falls back to the original −8 m', () => {
  const legacy = sampleProbe(() => ({ h: 0, vx: 0, vz: 0 }), 0, -8.5)
  assert.equal(legacy.velocityAvailable, false)

  const coupled = Object.assign(() => ({ h: 0, vx: 0, vz: 0 }), { velocityMinZ: -18 })
  const inside = sampleProbe(coupled, 0, -18)
  const outside = sampleProbe(coupled, 0, -18.5)
  assert.equal(inside.velocityAvailable, true)
  assert.equal(outside.velocityAvailable, false)
})

test('ground picking intersects the road cut, raised hinterland, and domain edges', () => {
  const road = intersectGround(ray([0, 1, 0], [1, -1, 0]))
  assert.ok(road && Math.abs(road.x - 1.115) < 1e-9 && road.z === 0)
  const curb = intersectGround(ray([0, 1, 3.2], [1, -1, 0]))
  assert.ok(curb && Math.abs(curb.x - 1.115) < 1e-9 && curb.z === 3.2)
  const inland = intersectGround(ray([-6, 5, -60], [1, -1, 0]))
  assert.ok(inland && Math.abs(inland.x + 1.99) < 1e-9 && inland.z === -60)
  assert.deepEqual(intersectGround(ray([128, 10, 120], [0, -1, 0])), { x: 128, z: 120 })
  assert.equal(intersectGround(ray([0, 2, 12], [0, 1, 0])), null)
  assert.equal(intersectGround(ray([130, 1, 6], [0, -1, 0])), null)
  assert.equal(intersectGround(ray([0, 1, 121], [0, -1, 0])), null)
})

test('ground picking finds the first beach intersection along a grazing ray', () => {
  const hit = intersectGround(ray([-128, -.088 * 23, 30], [1, 0, 0]))
  assert.ok(hit && hit.z === 30)
  assert.ok(Math.abs(hit.x + 127.734826) < 1e-6, `first beach hit was at x=${hit.x}`)
})
