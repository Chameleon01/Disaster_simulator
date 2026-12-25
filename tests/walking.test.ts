import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, Scene } from 'three'
import { createStreetWalking } from '../src/street/walking.ts'

test('walking stops at a bench and slides along its edge', () => {
  const scene = new Scene()
  const bench = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 1)
  bench.name = 'Promenade benches'
  bench.setMatrixAt(0, new Matrix4().makeScale(2.16, .08, .54).setPosition(0, .5, 6.2))
  scene.add(bench)
  const move = createStreetWalking(scene)

  const [x, z] = move(0, 4.4, 0, 4)
  assert.equal(x, 0)
  assert.ok(z > 5.5 && z < 5.7)

  const [slidX, slidZ] = move(x, z, 1, .5)
  assert.ok(slidX > .9)
  assert.equal(slidZ, z)

  const [freeX, freeZ] = move(slidX, slidZ, 1, 1.2)
  assert.ok(freeX > 1.5)
  assert.ok(freeZ > 6)
})

test('the walking collision follows a floating prop instance', () => {
  const scene = new Scene()
  const lounger = new InstancedMesh(new BoxGeometry(.75, .7, 1.88), new MeshBasicMaterial(), 1)
  lounger.name = 'lounger-blue / Honey_teak001'
  lounger.instanceMatrix.setUsage(DynamicDrawUsage)
  lounger.setMatrixAt(0, new Matrix4().makeTranslation(0, .35, 10))
  scene.add(lounger)
  const move = createStreetWalking(scene)

  assert.ok(move(0, 7, 0, 5)[1] < 9)
  lounger.setMatrixAt(0, new Matrix4().makeTranslation(1.3, .35, 9))
  assert.ok(move(0, 7, 0, 5)[1] > 11.9)
  assert.ok(move(1.3, 7, 0, 5)[1] < 7.9)
})
