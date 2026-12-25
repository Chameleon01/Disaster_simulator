import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { registerImpactMesh, setImpactMap, type ImpactRange } from '../src/island/urban/impact'

function buildingMesh(indexed: boolean, ids: readonly string[]) {
  const geometry = new T.BufferGeometry()
  const count = ids.length * 3
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3))
  if (indexed) geometry.setIndex(Array.from({ length: count }, (_, i) => i))
  const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial())
  const ranges: ImpactRange[] = ids.map((id, i) => ({
    id, start: i * 3, end: (i + 1) * 3, centerX: 0, centerZ: 0, base: 1, height: 3,
  }))
  const uniforms = registerImpactMesh(mesh, ranges)
  const times = () => ids.map((_, slot) => uniforms.impactTable.value.image.data[slot * 8 + 4])
  return { mesh, uniforms, times }
}

test('building onset applies to both geometry layouts, with a stable GPU snapshot while seeking', () => {
  const scene = new T.Scene()
  const tile = new T.Group()
  scene.add(tile)
  const island = buildingMesh(true, ['17', '19'])
  const bay = buildingMesh(false, ['original-id', 'original-id', 'unaffected'])
  tile.add(island.mesh)
  scene.add(bay.mesh)
  const events = new Map([['17', 21], ['original-id', 0]])
  setImpactMap(scene, events, 22)
  assert.deepEqual(island.times(), [21, -1])
  assert.deepEqual(bay.times(), [0, 0, -1])
  assert.deepEqual(Array.from(island.mesh.geometry.getAttribute('impactSlot').array), [0, 0, 0, 1, 1, 1])
  assert.equal(island.uniforms.impactEnabled.value, true)
  assert.equal(bay.uniforms.impactEnabled.value, true)
  const snapshotRevision = island.uniforms.impactTable.value.version

  setImpactMap(scene, events, 7)
  assert.equal(island.uniforms.impactEnabled.value, false)
  assert.equal(bay.uniforms.impactEnabled.value, true)
  assert.equal(island.uniforms.impactTime.value, 7)
  assert.equal(island.uniforms.impactTable.value.version, snapshotRevision)

  setImpactMap(scene, null, 50)
  assert.equal(island.uniforms.impactEnabled.value, false)
  assert.equal(bay.uniforms.impactEnabled.value, false)
  setImpactMap(scene, new Map([['19', 25]]), 26)
  assert.deepEqual(island.times(), [-1, 25])
  assert.deepEqual(bay.times(), [-1, -1, -1])
  assert.equal(island.uniforms.impactEnabled.value, true)
  assert.equal(bay.uniforms.impactEnabled.value, false)

  for (const { mesh } of [island, bay]) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})

test('a late tile adopts the same event snapshot when attached to the active scene', () => {
  const scene = new T.Scene()
  const other = new T.Scene()
  const group = new T.Group()
  const events = new Map([['late', 5]])
  setImpactMap(scene, events, 8)

  const { mesh, uniforms, times } = buildingMesh(true, ['late'])
  group.add(mesh)
  other.add(group)
  setImpactMap(scene, events, 8)
  assert.deepEqual(times(), [-1])
  assert.equal(uniforms.impactEnabled.value, false)

  scene.add(group)
  setImpactMap(scene, events, 8)
  assert.deepEqual(times(), [5])
  assert.equal(uniforms.impactEnabled.value, true)

  let disposed = false
  uniforms.impactTable.value.addEventListener('dispose', () => { disposed = true })
  mesh.geometry.dispose()
  mesh.material.dispose()
  setImpactMap(scene, events, 2)
  assert.equal(disposed, true)
  assert.equal(uniforms.impactTime.value, 8)
})
