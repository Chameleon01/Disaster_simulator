import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, Scene } from 'three'
import { createStreetWalking } from '../src/street/walking.ts'

test('visual clearance resolves a moving prop around a stationary camera deterministically', () => {
  const scene = new Scene()
  const prop = new InstancedMesh(new BoxGeometry(1.4, 1.8, 1.4), new MeshBasicMaterial(), 1)
  prop.name = 'lounger-blue / Honey_teak001'
  prop.instanceMatrix.setUsage(DynamicDrawUsage)
  prop.setMatrixAt(0, new Matrix4().makeTranslation(3, .9, 8))
  scene.add(prop)
  const move = createStreetWalking(scene)

  assert.deepEqual(move.clearance(0, 8, .9), [0, 8])
  prop.setMatrixAt(0, new Matrix4().makeTranslation(0, .9, 8))
  const safe = move.clearance(0, 8, .9)
  assert.notDeepEqual(safe, [0, 8])
  assert.deepEqual(move.clearance(0, 8, .9), safe)
})

test('visual clearance ignores furniture below the camera eye height', () => {
  const scene = new Scene()
  const bench = new InstancedMesh(new BoxGeometry(2, .8, 1), new MeshBasicMaterial(), 1)
  bench.name = 'Promenade benches'
  bench.setMatrixAt(0, new Matrix4().makeTranslation(0, .4, 5))
  scene.add(bench)
  const move = createStreetWalking(scene)

  assert.deepEqual(move.clearance(0, 5, 1.2), [0, 5])
})
