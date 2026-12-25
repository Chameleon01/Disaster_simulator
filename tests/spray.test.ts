import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import * as THREE from 'three'
import { cols, rows } from '../src/street/hydraulics.ts'
import { addSpray } from '../src/street/spray.ts'

const cells = cols * rows
const samples = 242 * cells
const compressed = readFileSync(new URL('../public/street/bore.i16.gz', import.meta.url))
const bytes = gunzipSync(compressed, { maxOutputLength: samples * Int16Array.BYTES_PER_ELEMENT })
assert.equal(bytes.byteLength, samples * Int16Array.BYTES_PER_ELEMENT)
const bore = new Int16Array(bytes.buffer, bytes.byteOffset, samples)

test('reflected bore activates lane droplets at 31–32 s and remains seek deterministic', () => {
  const scene = new THREE.Scene()
  const update = addSpray(scene, bore)
  const spray = scene.getObjectByName('Bore spray and mist') as THREE.Points

  update(0)
  assert.equal(spray.geometry.drawRange.count, 0, 'no airborne spray is active initially')

  function laneDrops(time: number) {
    update(time)
    const positions = spray.geometry.getAttribute('position')
    const params = spray.geometry.getAttribute('params')
    const drops: Array<[number, number]> = []
    for (let i = 0; i < spray.geometry.drawRange.count; i++) {
      if (params.getZ(i) === 1 && Math.abs(positions.getX(i)) < 10) {
        drops.push([positions.getX(i), positions.getZ(i)])
      }
    }
    return drops
  }

  const at31 = laneDrops(31)
  const at32 = laneDrops(32)
  assert.ok(at31.length > 50, `expected lane droplets at 31 s, found ${at31.length}`)
  assert.ok(at32.length > 50, `expected lane droplets at 32 s, found ${at32.length}`)
  const meanZ = (drops: Array<[number, number]>) => drops.reduce((sum, [, z]) => sum + z, 0) / drops.length
  assert.ok(meanZ(at31) > -2 && meanZ(at31) < 1, `31 s droplets should be near the lane, mean z=${meanZ(at31)}`)
  assert.ok(meanZ(at32) > 1 && meanZ(at32) < 4, `32 s droplets should have moved along the reflected front, mean z=${meanZ(at32)}`)

  update(0)
  assert.equal(spray.geometry.drawRange.count, 0, 'seeking back to the start clears active droplets')
  assert.deepEqual(laneDrops(31), at31, 'seeking back and forward reproduces the 31 s droplets')
  assert.deepEqual(laneDrops(32), at32, 'seeking back and forward reproduces the 32 s droplets')
})
