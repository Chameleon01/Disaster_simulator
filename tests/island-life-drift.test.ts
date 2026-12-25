import assert from 'node:assert/strict'
import test from 'node:test'
import { createDrift } from '../src/island/life/drift.ts'

const path = (_t: number) => ({ x: 0, z: 0, yaw: 0 })
const strong = { h: 1.8, vx: 3, vz: 0 }

function track(flow: (x: number, z: number, t: number) => { h: number; vx: number; vz: number }, solid?: (x: number, z: number, t: number) => boolean) {
  return createDrift({ key: 413, start: 0, step: .1, path, flow, solid, limit: 380 })
}

test('dry samples do not move the walker before a strong impact; the carried state persists', () => {
  const drift = track((_x, _z, t) => t < 1.2 ? { h: 0, vx: 0, vz: 0 } : t < 2 ? strong : { h: 0, vx: 0, vz: 0 })
  assert.equal(drift(.7), null)
  assert.equal(drift(1.1), null)
  const carried = drift(1.8)
  assert.ok(carried, 'a strong sample creates a carried state')
  assert.ok(carried.motion.age >= 0)
  assert.ok(drift(5), 'the state remains after the flow has gone dry')
})

test('a returning current reverses drift direction', () => {
  const drift = track((_x, _z, t) => ({ h: 1.8, vx: t < 3 ? 3 : -3, vz: 0 }))
  const incoming = drift(2)
  const returning = drift(7)
  assert.ok(incoming && returning)
  assert.ok(incoming.x > returning.x, 'the returned current carries the person back')
  assert.ok(incoming.motion.heading * returning.motion.heading < 0, 'heading follows the reversed current')
})

test('solid geometry blocks drift through an obstacle', () => {
  const solid = (x: number) => x > 1
  const drift = track(() => strong, solid)
  for (const t of [1, 2, 4, 8]) {
    const carried = drift(t)
    assert.ok(carried, `carried state remains at t=${t}`)
    assert.ok(carried.x <= 1, `position stays outside the obstacle at t=${t}`)
  }
})

test('incremental playback and direct seek return identical motion', () => {
  const flow = (_x: number, _z: number, t: number) => ({ h: 1.8, vx: t < 3 ? 3 : -3, vz: .2 })
  const incremental = track(flow)
  const direct = track(flow)
  for (const t of [.3, .8, 1.6, 2.2, 3.1, 4.5, 5.2]) incremental(t)
  const replayed = incremental(7.4)
  const jumped = direct(7.4)
  assert.ok(replayed && jumped)
  assert.deepEqual(replayed, jumped)
})
