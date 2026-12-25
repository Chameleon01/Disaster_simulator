import test from 'node:test'
import assert from 'node:assert/strict'
import { loadIslandField } from '../src/coast/islandField.ts'

test('mega loader reads outer ocean and per-frame exposed beach arrays', async () => {
  const manifest = {
    schemaVersion: 1, width: 1200, height: 1040,
    bounds: [115.72, -9.095, 116.82, -8.14], stepS: 20, frames: 2, landCount: 1,
    stats: [{ wetAreaKm2: 0, maxDepthM: 0 }, { wetAreaKm2: 1, maxDepthM: 2 }],
    files: {
      sea: { file: 'sea.bin', sha256: 'a'.repeat(64) }, mask: { file: 'mask.bin', sha256: 'b'.repeat(64) },
      indices: { file: 'indices.bin', sha256: 'c'.repeat(64) }, depth: { file: 'depth.bin', sha256: 'd'.repeat(64) },
      outer: { file: 'outer.bin', sha256: 'e'.repeat(64) }, beachIds: { file: 'beachIds.bin', sha256: 'f'.repeat(64) },
      beachDepth: { file: 'beachDepth.bin', sha256: '1'.repeat(64) },
    },
    outerGrid: { width: 320, height: 280, bounds: [112, -13.5, 120, -6.5], stepS: 20, frames: 2, scaleM: .01, sentinel: -32768 },
    beachCount: 1,
  }
  const mask = new Uint8Array(1200 * 1040); mask[0] = 1
  const sea = new Int16Array(2 * 300 * 260)
  const outer = new Int16Array(2 * 320 * 280); outer.fill(-32768); outer[0] = 123
  const indices = new Uint32Array([0])
  const depth = new Uint16Array([100, 200])
  const beachIds = new Uint32Array([1])
  const beachDepth = new Uint16Array([0, 250])
  const raw = new Map<string, Uint8Array>([
    ['/coast/mega/sea.bin', new Uint8Array(sea.buffer)], ['/coast/mega/mask.bin', mask],
    ['/coast/mega/indices.bin', new Uint8Array(indices.buffer)], ['/coast/mega/depth.bin', new Uint8Array(depth.buffer)],
    ['/coast/mega/outer.bin', new Uint8Array(outer.buffer)], ['/coast/mega/beachIds.bin', new Uint8Array(beachIds.buffer)],
    ['/coast/mega/beachDepth.bin', new Uint8Array(beachDepth.buffer)],
  ])
  const oldFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url === '/coast/mega/manifest.json') return new Response(JSON.stringify(manifest), { status: 200 })
    const bytes = raw.get(url)
    return bytes ? new Response(bytes.slice().buffer as ArrayBuffer, { status: 200 }) : new Response('', { status: 404 })
  }
  try {
    const field = await loadIslandField('mega')
    assert.equal(field.outer?.eta[0], 123)
    assert.equal(field.outer?.eta[1], -32768)
    assert.deepEqual([...field.beachIds!], [1])
    assert.deepEqual([...field.beachDepth!], [0, 250])
  } finally { globalThis.fetch = oldFetch }
})
