import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { loadIslandField } from '../src/coast/islandField.ts'

const width = 1200, height = 1040
const pack = (bytes: Uint8Array) => gzipSync(bytes)
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const i16 = (values: number[]) => { const a = new Int16Array(values); return new Uint8Array(a.buffer) }
const u16 = (values: number[]) => { const a = new Uint16Array(values); return new Uint8Array(a.buffer) }
const u32 = (values: number[]) => { const a = new Uint32Array(values); return new Uint8Array(a.buffer) }

function setup(bad: 'none' | 'sea-size' | 'indices' = 'none') {
  const mask = new Uint8Array(width * height)
  mask[123] = 1; mask[999] = 2
  const sea = new Int16Array(3 * (width / 4) * (height / 4)); sea.fill(-32768); sea.set([12, -32768, -35])
  const raw = {
    sea: bad === 'sea-size' ? i16([12]) : new Uint8Array(sea.buffer),
    mask,
    indices: u32(bad === 'indices' ? [999] : [123]),
    depth: u16([0, 450, 200]),
  }
  const files = Object.fromEntries(Object.entries(raw).map(([key, bytes]) => [key, { file: `${key}.gz`, sha256: hash(pack(bytes)) }]))
  const manifest = { schemaVersion: 1, width, height, bounds: [115.72, -9.095, 116.82, -8.14], stepS: 20, frames: 3, landCount: 1,
    stats: [0, 1, 2].map(i => ({ wetAreaKm2: i * 2, maxDepthM: i / 4 })), files }
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 })
    const key = url.split('/').at(-1)!.replace('.gz', '') as keyof typeof raw
    return new Response(pack(raw[key]), { status: 200, headers: { 'Content-Type': 'application/gzip' } })
  }) as typeof fetch
  return () => { globalThis.fetch = originalFetch }
}

test('loads verified gzip assets into typed arrays and preserves frame-major values', async () => {
  const restore = setup()
  try {
    const field = await loadIslandField()
    assert.equal(field.width, width)
    assert.equal(field.height, height)
    assert.deepEqual(field.bounds, [115.72, -9.095, 116.82, -8.14])
    assert.deepEqual([...field.sea.slice(0, 3)], [12, -32768, -35])
    assert.deepEqual([...field.mask.slice(123, 124)], [1])
    assert.deepEqual([...field.indices], [123])
    assert.deepEqual([...field.depth], [0, 450, 200])
    assert.equal(field.stats[2]!.wetAreaKm2, 4)
  } finally { restore() }
})

test('rejects malformed raster sizes and indices outside Lombok land', async () => {
  for (const kind of ['sea-size', 'indices'] as const) {
    const restore = setup(kind)
    try { await assert.rejects(loadIslandField(), /Campo isola non valido/) } finally { restore() }
  }
})
