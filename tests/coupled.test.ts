import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hydraulics } from '../src/street/hydraulics.ts'
import { assess, factors, sites, sampleDt } from '../src/structures/response.ts'

const width = 513
const height = 457
const depthFrames = 242
const velocityWidth = 257
const legacyVelocityRows = 129
const coupledVelocityRows = 139
const frameCount = 241
const depthSamples = width * height * depthFrames
const velocitySamples = (rows: number) => velocityWidth * rows * 2 * frameCount
const legacy = new URL('../public/street/', import.meta.url)
const coupled = process.env.COUPLED_REPLAY_DIR
  ? pathToFileURL(`${resolve(process.env.COUPLED_REPLAY_DIR)}${sep}`)
  : new URL('../public/street/coupled/', import.meta.url)

function field(directory: URL, stem: 'bore' | 'flow', samples: number) {
  const bytes = gunzipSync(readFileSync(new URL(`${stem}.i16.gz`, directory)))
  assert.equal(bytes.byteLength, samples * Int16Array.BYTES_PER_ELEMENT, `${stem} sample count`)
  return new Int16Array(bytes.buffer, bytes.byteOffset, samples)
}

function replay(directory: URL, rows: number) {
  return hydraulics(field(directory, 'bore', depthSamples), field(directory, 'flow', velocitySamples(rows)))
}

function summary() {
  return JSON.parse(readFileSync(new URL('summary.json', coupled), 'utf8')) as {
    coupling: { resistance: number; onsets: (number | null)[]; openings: (number | null)[] }
  }
}

test('hydraulics loads both legacy and coupled velocity row layouts', () => {
  const old = replay(legacy, legacyVelocityRows)
  const extended = replay(coupled, coupledVelocityRows)
  assert.equal(old.velocityRows, legacyVelocityRows)
  assert.equal(old.velocityMinZ, -8)
  assert.equal(extended.velocityRows, coupledVelocityRows)
  assert.equal(extended.velocityMinZ, -18)
  assert.equal(extended.flowAt.velocityMinZ, -18)
  assert.equal(old.flowAt.velocityMinZ, -8)
  assert.equal(old.flowAt(0, -12, 30).vx, 0, 'legacy data has no velocity below z=-8 m')
  assert.equal(old.flowAt(0, -12, 30).vz, 0, 'legacy data has no velocity below z=-8 m')
  for (const z of [-18, -12, -8, 120]) {
    const sample = extended.flowAt(0, z, 30)
    assert.ok(Number.isFinite(sample.h) && Number.isFinite(sample.vx) && Number.isFinite(sample.vz), `valid extended sample at z=${z}`)
  }
})

test('TypeScript structural onsets match the coupled C++ summary', () => {
  const data = summary()
  assert.equal(data.coupling.onsets.length, sites.length)
  assert.equal(data.coupling.openings.length, sites.length)
  const { flowAt } = replay(coupled, coupledVelocityRows)
  const computed = assess(flowAt)
  const run = factors.indexOf(data.coupling.resistance as typeof factors[number])
  assert.notEqual(run, -1, `unknown coupling resistance ${data.coupling.resistance}`)
  for (let id = 0; id < sites.length; id++) {
    const expected = data.coupling.onsets[id]
    const opening = data.coupling.openings[id]
    const actual = computed[id].runs[run].onset
    assert.equal(actual === null, expected === null, `lot ${id} onset presence`)
    assert.equal(opening === null, expected === null, `lot ${id} opening presence`)
    if (actual !== null && expected !== null && opening !== null) {
      assert.ok(Math.abs(actual - expected) <= 1e-6, `lot ${id}: TS ${actual}, C++ ${expected}`)
      assert.equal(opening % sampleDt, 0)
      assert.ok(opening >= expected && opening - expected < sampleDt, `lot ${id} opens at the first 0.25 s step at or after its onset`)
    }
  }
})

test('lot interiors stay dry before opening; collapsed lots pass water and velocity', () => {
  const data = summary()
  const { flowAt } = replay(coupled, coupledVelocityRows)
  const collapsed: number[] = []
  for (let id = 0; id < sites.length; id++) {
    const site = sites[id]
    const opening = data.coupling.openings[id]
    if (opening === null) {
      for (let frame = 0; frame < frameCount; frame++) {
        const sample = flowAt(site.x, -12, frame * sampleDt)
        assert.equal(sample.h, 0, `intact lot ${id} remains dry at frame ${frame}`)
      }
      continue
    }

    collapsed.push(id)
    const firstOpenFrame = Math.ceil(opening / sampleDt - 1e-10)
    for (let frame = 0; frame <= firstOpenFrame; frame++) {
      const sample = flowAt(site.x, -12, frame * sampleDt)
      assert.equal(sample.h, 0, `lot ${id} receives no water before opening at frame ${frame}`)
      assert.equal(sample.vx, 0, `lot ${id} has no x velocity before opening at frame ${frame}`)
      assert.equal(sample.vz, 0, `lot ${id} has no z velocity before opening at frame ${frame}`)
    }

    // A custom wave may stop immediately after a late failure. Only the
    // distributed nominal case promises through-flow at every open site.
    if (process.env.COUPLED_REPLAY_DIR) continue
    let through = false
    for (let frame = firstOpenFrame + 1; frame < frameCount; frame++) {
      through = [-9, -12, -15].every(z => {
        const sample = flowAt(Math.round(site.x), z, frame * sampleDt)
        return sample.h >= .05 && sample.vz < 0
      })
      if (through) break
    }
    assert.ok(through, `lot ${id} carries water inland from front to rear`)
  }
  if (!process.env.COUPLED_REPLAY_DIR) assert.equal(collapsed.length, 14)
})
