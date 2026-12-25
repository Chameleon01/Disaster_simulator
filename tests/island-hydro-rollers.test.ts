import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {createRollers, type RollerSample} from '../src/island/urban/rollers/index.ts'

const wet: RollerSample = {x: 3, y: 1.8, z: 5, nx: 0, nz: -1, speed: 3, seed: 35, span: 3, strength: .92}

function layers() {
  const group = new T.Group()
  const rollers = createRollers(group)
  const geometries = group.children.map(child => (child as T.Mesh<T.InstancedBufferGeometry>).geometry)
  const layer = (name: string) => geometries.find(g => g.hasAttribute(name))!
  return {rollers, drops: layer('dropSeed'), mist: layer('releasePoint'), crest: layer('section')}
}

test('droplets and mist share release points, seeds and bounded GPU work', () => {
  const {rollers, drops, mist} = layers()
  const samples = Array.from({length: 400}, (_, i) => ({...wet, x: i * 3, seed: i}))
  rollers.update(samples, 686, 140)
  const sources = drops.getAttribute('sourceA') as T.InterleavedBufferAttribute
  const perSource = (sources.data as T.InstancedInterleavedBuffer).meshPerAttribute
  const count = drops.instanceCount / perSource
  assert.equal(count, 320)
  assert.equal(drops.index!.count, 6)
  assert.ok(drops.instanceCount * 2 <= 38400)
  assert.equal(mist.instanceCount, count * 5)
  for (const i of [0, 1, count - 1]) {
    assert.equal(sources.getX(i), mist.getAttribute('releasePoint').getX(i))
    assert.equal(drops.getAttribute('dropSeed').getX(i), mist.getAttribute('releasePoint').getW(i))
  }
  rollers.update(samples, 686, 350)
  assert.equal(drops.instanceCount, 0)
  assert.ok(mist.instanceCount > 0)
  rollers.update(samples, 686, 580)
  assert.equal(mist.instanceCount, 0)
  rollers.dispose()
})

test('spray is suppressed on exposed banks, and foam tint follows marine or land support', () => {
  const {rollers, drops, crest, mist} = layers()
  rollers.update([{...wet, clearance: .11}, wet, {...wet, clearance: .44}], 696, 100)
  assert.equal(crest.instanceCount, 2)
  assert.equal(crest.getAttribute('section').getY(0), 0)
  assert.equal(crest.getAttribute('section').getY(1), 1)
  assert.ok(crest.getAttribute('motion').getZ(1) < crest.getAttribute('motion').getZ(0))
  rollers.update([{...wet, clearance: 0}], 706, 15)
  assert.equal(drops.instanceCount + mist.instanceCount + crest.instanceCount, 0)
  rollers.dispose()
})
