import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import test from 'node:test'
import { loadIslandField } from '../src/coast/islandField'

const root = '/coast/island/'
const read = (path: string) => readFileSync(new URL('../public' + path, import.meta.url))

test('the published regional replay and drag raster agree with the validated dry-land grid', async t => {
  const m = JSON.parse(read(root + 'manifest.json').toString())
  const validation = JSON.parse(read(root + 'validation.json').toString()).results.nominal
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(url.startsWith(root))
    return new Response(new Uint8Array(read(url)))
  })
  const field = await loadIslandField()
  assert.equal(field.frames, 121)
  assert.equal(field.stepS, 20)
  assert.equal(field.indices.length, validation.sampledWetCells)
  const cell = m.grid.dxM * m.grid.dyM / 1e6
  let high = 0
  for (let i = 0; i < field.frames; i++) {
    const n = field.indices.length
    let wet = 0, max = 0
    for (const h of field.depth.subarray(i * n, (i + 1) * n)) {
      if (h === 0) continue
      assert.ok(h >= 5)
      wet++
      max = Math.max(h, max)
    }
    high = Math.max(high, wet * cell)
    assert.ok(Math.abs(wet * cell - field.stats[i].wetAreaKm2) <= 1e-6)
    assert.ok(Math.abs(max / 100 - field.stats[i].maxDepthM) <= .0051)
  }
  assert.deepEqual(field.stats[0], {wetAreaKm2: 0, maxDepthM: 0})
  assert.ok(Math.abs(high - validation.island.maxSimultaneousSampleKm2) < 1e-4)
  for (const sector of ['N','E','S','W']) {
    const {firstWetSampleS, maxSimultaneousSampleKm2, finalWetKm2} = validation.sectors[sector]
    assert.ok(firstWetSampleS > 0 && firstWetSampleS < 2400)
    assert.ok(maxSimultaneousSampleKm2 > finalWetKm2)
  }
  const bytes = read(root + m.files.load.file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), m.files.load.sha256)
  const loads = gunzipSync(bytes)
  assert.equal(loads.length, 2 * field.mask.length)
  let count = 0, first = Infinity
  for (let i = 0; i < field.mask.length; i++) {
    const time = loads.readUInt16LE(2 * i)
    if (time === 65535) continue
    assert.equal(field.mask[i], 1)
    assert.ok(time > 0 && time <= 2400)
    first = Math.min(first, time)
    count++
  }
  assert.equal(first, validation.island.firstLoadS)
  assert.equal(count, validation.island.loadCells)
})
