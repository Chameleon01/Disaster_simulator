import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import * as T from 'three'
import { loadDebris } from '../src/island/urban/debris.ts'
import type { UrbanGrid } from '../src/island/urban/types.ts'

const grid: UrbanGrid = {
  id: 'test-island', nx: 12, ny: 8, dx: 10, dy: 10,
  bounds: [0, 0, 120, 80], dt: 4, frames: 3,
}
const point = (u: number, v: number) => new T.Vector3(u * 120, 1, -v * 80)

function file() {
  const bytes = Buffer.alloc(16 + 2 * 20 + 4 * 8)
  bytes.write('DBR1')
  bytes.writeUInt16LE(2, 4)
  bytes.writeUInt16LE(2000, 6)
  bytes.writeUInt32LE(8000, 8)
  bytes.writeUInt32LE(4, 12)
  // First fragment falls from a roof, drifts east and exits. The second stays dry.
  bytes.writeUInt32LE(1250, 16)
  bytes.writeUInt32LE(5500, 20)
  bytes.writeUInt16LE(3, 28)
  bytes.writeUInt16LE(500, 30)
  bytes.writeUInt16LE(40, 32)
  bytes.writeUInt32LE(3000, 36)
  bytes.writeUInt32LE(0xffffffff, 40)
  bytes.writeUInt32LE(3, 44)
  bytes.writeUInt16LE(1, 48)
  bytes.writeUInt8(1, 54)
  for (const [i, u] of [0.1, 0.2, 0.6, 0.25].entries()) {
    const offset = 56 + i * 8
    bytes.writeUInt16LE(Math.round(65535 * u), offset)
    bytes.writeUInt16LE(32768, offset + 2)
    bytes.writeUInt16LE(i < 3 ? 0xff07 : 0, offset + 4)
    bytes.writeUInt16LE(i ? 512 : 65024, offset + 6)
  }
  return bytes
}

test('debris appear at the release time, float along the track and rewind deterministically', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/island/urban/test-island/debris.bin.gz')
    return new Response(new Uint8Array(gzipSync(file())))
  })
  const scene = new T.Group()
  scene.scale.setScalar(.001)
  const debris = await loadDebris(grid, scene, point, new AbortController().signal)
  const [roof, board] = scene.children[0].children as T.InstancedMesh[]
  const matrix = new T.Matrix4()
  const roofPose = () => {
    roof.getMatrixAt(0, matrix)
    return matrix.elements.slice()
  }

  debris.update(1.249)
  assert.equal(roof.count, 0)
  debris.update(1.25)
  assert.equal(roof.count, 1)
  const released = roofPose()
  assert.ok(released[13] > 5)
  debris.update(3)
  const moving = roofPose()
  assert.ok(Math.abs(moving[12] - 48) < .01)
  assert.ok(moving[13] > 1.7 && moving[13] < 2)
  assert.equal(board.count, 1)
  board.getMatrixAt(0, matrix)
  assert.ok(Math.abs(matrix.elements[13] - 1.055) < .001)
  debris.update(6)
  assert.equal(roof.count, 0)
  assert.equal(board.count, 1)
  debris.update(3)
  assert.equal(roof.count, 1)
  assert.deepEqual(roofPose(), moving)
  debris.dispose()
  debris.dispose()
  assert.equal(scene.children.length, 0)
})

test('debris does not add scene resources on invalid data or abort', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    const bytes = file()
    bytes.writeUInt32LE(12000, 8)
    return new Response(new Uint8Array(bytes))
  })
  const root = new T.Group()
  const controller = new AbortController()
  await assert.rejects(loadDebris(grid, root, point, controller.signal), /dimensioni o durata/)
  const pending = loadDebris(grid, root, point, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(root.children.length, 0)
})
