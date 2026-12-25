import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { hydraulics } from '../src/street/hydraulics.ts'
import { evacuationCue } from '../src/street/people.ts'

const cols = 513
const rows = 457
const cells = cols * rows
const steps = 241
const velocityWidth = 257
const velocityHeight = 129
const velocityStride = velocityWidth * velocityHeight * 2

function loadGrid(name: string, samples: number) {
  const compressed = readFileSync(new URL(`../public/street/${name}.i16.gz`, import.meta.url))
  const bytes = gunzipSync(compressed, { maxOutputLength: samples * Int16Array.BYTES_PER_ELEMENT })
  assert.equal(bytes.byteLength, samples * Int16Array.BYTES_PER_ELEMENT)
  return new Int16Array(bytes.buffer, bytes.byteOffset, samples)
}

const depth = loadGrid('bore', (steps + 1) * cells)
const velocity = loadGrid('flow', steps * velocityStride)
const model = hydraulics(depth, velocity)

test('pedestrian choreography follows beach inundation on the selected replay', () => {
  assert.equal(evacuationCue(depth),9)
  assert.equal(evacuationCue(depth.subarray(4*cells)),8)
  assert.equal(evacuationCue(depth.subarray(0,60*cells)),Infinity)
})

function bilinear(data: Int16Array, base: number, width: number, pitch: number, x: number, y: number) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const a = base + (iy * width + ix) * pitch
  const b = a + width * pitch
  return (data[a] * (1 - fx) + data[a + pitch] * fx) * (1 - fy)
    + (data[b] * (1 - fx) + data[b + pitch] * fx) * fy
}

test('flowAt interpolates in x, z, and time across both grids', () => {
  const x = 5.25
  const z = -7.25
  const t = 36.125
  const frame = t * 4
  const first = Math.floor(frame)
  const fraction = frame - first
  const depthX = 2 * (x + 128)
  const depthZ = (z + 108) * 2
  const flowX = x + 128
  const flowZ = z + 8
  const h0 = bilinear(depth, (first + 1) * cells, cols, 1, depthX, depthZ)
  const h1 = bilinear(depth, (first + 2) * cells, cols, 1, depthX, depthZ)
  const u0 = first * velocityStride
  const u1 = (first + 1) * velocityStride
  const expected = {
    h: (h0 * (1 - fraction) + h1 * fraction) * 0.001,
    vx: (bilinear(velocity, u0, velocityWidth, 2, flowX, flowZ) * (1 - fraction)
      + bilinear(velocity, u1, velocityWidth, 2, flowX, flowZ) * fraction) * 0.01,
    vz: (bilinear(velocity, u0 + 1, velocityWidth, 2, flowX, flowZ) * (1 - fraction)
      + bilinear(velocity, u1 + 1, velocityWidth, 2, flowX, flowZ) * fraction) * 0.01,
  }
  const actual = model.flowAt(x, z, t)
  assert.ok(Math.abs(actual.h - expected.h) < 1e-12, `depth ${actual.h} expected ${expected.h}`)
  assert.ok(Math.abs(actual.vx - expected.vx) < 1e-12, `vx ${actual.vx} expected ${expected.vx}; h=${actual.h}`)
  assert.ok(Math.abs(actual.vz - expected.vz) < 1e-12, `vz ${actual.vz} expected ${expected.vz}; h=${actual.h}`)
})

test('flowAt respects the velocity strip and clamps the replay at its time endpoints', () => {
  const before = model.flowAt(0, 0, -4)
  assert.deepEqual(before, model.flowAt(0, 0, 0))
  assert.deepEqual(model.gauge(-4), model.gauge(0))
  assert.deepEqual(model.flowAt(0, 0, 64), model.flowAt(0, 0, 60))
  assert.deepEqual(model.gauge(64), model.gauge(60))

  // Depth covers the full land mesh, while velocity is only stored for z ∈ [-8, 120].
  for (const z of [-9, 121]) {
    const sample = model.flowAt(0, z, 30)
    assert.equal(sample.vx, 0)
    assert.equal(sample.vz, 0)
    assert.ok(Number.isFinite(sample.h))
  }

  for (const [x, z] of [[-128, -8], [128, -8], [-128, 120], [128, 120]]) {
    const sample = model.flowAt(x, z, 30)
    assert.ok(Number.isFinite(sample.h))
    assert.ok(Number.isFinite(sample.vx))
    assert.ok(Number.isFinite(sample.vz))
  }
  assert.deepEqual(model.flowAt(128.01, 0, 30), { vx: 0, vz: 0, h: model.flowAt(128, 0, 30).h })
})
