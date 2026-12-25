import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Box3, Mesh, Vector3 } from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'

const assetPath = new URL('../public/street/debris.glb', import.meta.url)
const expected = new Map([
  ['debris_driftwood', [1.15, .10, .19]],
  ['debris_fish_crate', [.55, .25, .37]],
  ['debris_roof_sheet', [.88, .09, .53]],
])

test('street debris GLB has the expected root meshes, dimensions, and materials', async () => {
  const file = await readFile(assetPath)
  const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    new GLTFLoader().parse(data, '', resolve, reject)
  })
  const scene = gltf.scene
  scene.updateMatrixWorld(true)

  assert.equal(gltf.parser.json.asset?.version, '2.0')
  assert.equal(gltf.parser.json.scenes?.[0]?.nodes?.length, 3)

  const roots = scene.children.filter((node) => expected.has(node.name))
  assert.equal(roots.length, expected.size)
  for (const [name, dimensions] of expected) {
    const node = roots.find((item) => item.name === name)
    assert.ok(node, `missing root node ${name}`)
    assert.ok(node instanceof Mesh, `${name} must be a mesh`)
    const bounds = new Box3().setFromObject(node)
    const size = bounds.getSize(new Vector3())
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs([size.x, size.y, size.z][axis]! - dimensions[axis]!) <= .025,
        `${name} axis ${axis}: expected ${dimensions[axis]} m, got ${[size.x, size.y, size.z][axis]}`)
    }
    assert.ok(Array.isArray(node.material) ? node.material.length > 0 : !!node.material,
      `${name} must have a material`)
  }
})
