import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { createRollers, type RollerSample } from '../src/island/urban/rollers/index.ts'

const sample = (overrides: Partial<RollerSample> = {}): RollerSample => ({
  x: 0, y: 1, z: 0, nx: 0, nz: 1,
  strength: 1, speed: 2, span: 8, seed: 7,
  ...overrides,
})

function instancedMeshes(group: T.Group) {
  return group.children.filter((object): object is T.Mesh<T.InstancedBufferGeometry> =>
    object instanceof T.Mesh && object.geometry instanceof T.InstancedBufferGeometry)
}

function instanceCount(group: T.Group) {
  return instancedMeshes(group).reduce((sum, mesh) => sum + mesh.geometry.instanceCount, 0)
}

function state(group: T.Group) {
  return instancedMeshes(group).map(mesh => ({
    count: mesh.geometry.instanceCount,
    uniforms: (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map(material => {
      const shader = material as T.ShaderMaterial
      return Object.fromEntries(Object.entries(shader.uniforms ?? {}).flatMap(([name, uniform]) => {
        const value = uniform.value
        if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return [[name, value]]
        if (value && typeof value.toArray === 'function') return [[name, value.toArray()]]
        if (Array.isArray(value)) return [[name, [...value]]]
        return []
      }))
    }),
    position: mesh.position.toArray(),
    quaternion: mesh.quaternion.toArray(),
    attributes: Object.fromEntries(Object.entries(mesh.geometry.attributes).map(([name, attribute]) => {
      const item = attribute as T.BufferAttribute | T.InterleavedBufferAttribute
      return [name, Array.from(item.array as ArrayLike<number>)]
    })),
  }))
}

function expectEmpty(rollers: ReturnType<typeof createRollers>, group: T.Group, samples: readonly RollerSample[], rangeM = 400) {
  rollers.update(samples, 12, rangeM)
  assert.equal(instanceCount(group), 0)
}

test('valid samples produce at least three visible instances', () => {
  const group = new T.Group()
  const rollers = createRollers(group)
  rollers.update([
    sample({ x: -3, z: 2, seed: 11 }),
    sample({ x: 0, z: 4, seed: 12 }),
    sample({ x: 3, z: 6, seed: 13 }),
  ], 12, 50)
  const meshes = instancedMeshes(group)
  assert.ok(meshes.length > 0, 'instanced meshes are attached to the group')
  assert.ok(instanceCount(group) >= 3, 'at least three roller instances are visible')
  assert.ok(meshes.every(mesh => mesh.geometry.getAttribute('position') !== undefined))
  rollers.dispose()
})

test('empty, invalid, weak and distant samples are culled', () => {
  const group = new T.Group()
  const rollers = createRollers(group)
  expectEmpty(rollers, group, [])
  expectEmpty(rollers, group, [sample({ speed: 0 })])
  expectEmpty(rollers, group, [sample({ clearance: .18 })], 25)
  expectEmpty(rollers, group, [sample({ clearance: NaN })], 25)
  expectEmpty(rollers, group, [sample({ nx:0, nz:0 })])
  expectEmpty(rollers, group, [sample({ speed: -1 })])
  expectEmpty(rollers, group, [sample({ strength: 0 })])
  expectEmpty(rollers, group, [sample()], 2000.01)

  const fields: (keyof RollerSample)[] = ['x', 'y', 'z', 'nx', 'nz', 'strength', 'speed', 'span', 'seed']
  for (const field of fields) {
    expectEmpty(rollers, group, [sample({ [field]: Number.NaN })])
    expectEmpty(rollers, group, [sample({ [field]: Number.POSITIVE_INFINITY })])
  }
  rollers.dispose()
})

test('seeking back to the same time restores identical visible geometry', () => {
  const group = new T.Group()
  const rollers = createRollers(group)
  const samples = [sample({ x: -2, seed: 2 }), sample({ x: 1, z: 5, seed: 9 }), sample({ x: 4, z: 8, seed: 17 })]
  rollers.update(samples, 12, 50)
  const first = state(group)
  assert.ok(instanceCount(group) >= 3)
  rollers.update(samples, 39, 50)
  rollers.update(samples, 0, 50)
  rollers.update(samples, 12, 50)
  assert.deepEqual(state(group), first)
  rollers.dispose()
})

test('dispose releases geometry and materials and later updates are no-ops', () => {
  const group = new T.Group()
  const rollers = createRollers(group)
  rollers.update([sample(), sample({ x: 2, z: 5, seed: 8 }), sample({ x: -2, z: 7, seed: 9 })], 8, 500)
  const meshes = instancedMeshes(group)
  assert.ok(meshes.length > 0)
  const geometries = new Set(meshes.map(mesh => mesh.geometry))
  const materials = new Set(meshes.flatMap(mesh => Array.isArray(mesh.material) ? mesh.material : [mesh.material]))
  const geometryDisposed = new Set<T.BufferGeometry>()
  const materialDisposed = new Set<T.Material>()
  for (const geometry of geometries) geometry.addEventListener('dispose', () => geometryDisposed.add(geometry))
  for (const material of materials) material.addEventListener('dispose', () => materialDisposed.add(material))

  rollers.dispose()
  assert.equal(geometryDisposed.size, geometries.size)
  assert.equal(materialDisposed.size, materials.size)
  const afterDispose = state(group)
  rollers.update([sample({ x: 9, seed: 19 })], 90, 100)
  assert.deepEqual(state(group), afterDispose, 'disposed rollers ignore later updates')
})
