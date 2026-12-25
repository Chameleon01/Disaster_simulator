import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// These are the seven GLBs loaded by src/street/people.ts. Parse only each
// glTF JSON chunk here: the checks concern asset contracts, not GPU rendering.
const characters = ['putu', 'ayu', 'made', 'dewi', 'leo', 'nina', 'amara'] as const
const requiredActions = ['Idle', 'Chat', 'Walk', 'Run']

type GltfJson = {
  asset?: { version?: string }
  scenes?: Array<{ nodes?: number[] }>
  nodes?: Array<{ name?: string; mesh?: number; skin?: number; children?: number[] }>
  skins?: Array<{ joints?: number[]; skeleton?: number; inverseBindMatrices?: number }>
  meshes?: Array<{ primitives?: Array<{ attributes?: Record<string, number>; material?: number }> }>
  materials?: Array<{ name?: string }>
  animations?: Array<{ name?: string; channels?: unknown[]; samplers?: unknown[] }>
}

async function readGlbJson(name: string): Promise<GltfJson> {
  const bytes = await readFile(new URL(`../public/street/people/${name}.glb`, import.meta.url))
  assert.ok(bytes.length >= 20, `${name}: GLB header and JSON chunk are present`)
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF', `${name}: GLB magic`)
  assert.equal(bytes.readUInt32LE(4), 2, `${name}: GLB container version`)
  assert.equal(bytes.readUInt32LE(8), bytes.length, `${name}: declared file length`)

  let offset = 12
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset)
    const type = bytes.readUInt32LE(offset + 4)
    const start = offset + 8
    assert.ok(start + length <= bytes.length, `${name}: chunk stays within file bounds`)
    if (type === 0x4e4f534a) {
      return JSON.parse(bytes.toString('utf8', start, start + length).trim()) as GltfJson
    }
    offset = start + length
  }
  assert.fail(`${name}: missing glTF JSON chunk`)
}

test('street character GLBs keep the runtime skeleton, movement clips, and tint materials', async () => {
  for (const character of characters) {
    const gltf = await readGlbJson(character)
    assert.equal(gltf.asset?.version, '2.0', `${character}: glTF asset version`)
    assert.ok((gltf.scenes?.length ?? 0) > 0, `${character}: scene exists`)
    assert.ok((gltf.nodes?.length ?? 0) > 0, `${character}: node hierarchy exists`)
    assert.ok((gltf.meshes?.length ?? 0) > 0, `${character}: meshes exist`)

    const skins = gltf.skins ?? []
    assert.ok(skins.length > 0, `${character}: rigged skin exists`)
    assert.ok(skins.every(skin => (skin.joints?.length ?? 0) > 0), `${character}: skin has joints`)
    assert.ok((gltf.nodes ?? []).some(node => node.skin !== undefined), `${character}: a mesh node references a skin`)
    const skinnedPrimitives = (gltf.meshes ?? []).flatMap(mesh => mesh.primitives ?? [])
      .filter(primitive => primitive.attributes?.JOINTS_0 !== undefined && primitive.attributes?.WEIGHTS_0 !== undefined)
    assert.ok(skinnedPrimitives.length > 0, `${character}: vertex skin weights and joints exist`)

    const animations = gltf.animations ?? []
    const actionNames = new Set(animations.map(animation => animation.name))
    for (const action of requiredActions) {
      assert.ok(actionNames.has(action), `${character}: required action ${action}`)
      const clip = animations.find(animation => animation.name === action)
      assert.ok((clip?.channels?.length ?? 0) > 0, `${character}: ${action} animates nodes`)
      assert.ok((clip?.samplers?.length ?? 0) > 0, `${character}: ${action} has animation samples`)
    }

    const materialNames = (gltf.materials ?? []).map(material => material.name ?? '')
    // Runtime color overrides use the Skin and Shirt name prefixes. Some
    // characters have no Trousers material, and accessory names vary by rig.
    assert.ok(materialNames.some(name => name.startsWith('Skin')), `${character}: runtime Skin material prefix`)
    assert.ok(materialNames.some(name => name.startsWith('Shirt')), `${character}: runtime Shirt material prefix`)
    for (const primitive of skinnedPrimitives) {
      assert.ok(primitive.material === undefined || primitive.material < materialNames.length,
        `${character}: skinned primitive references an existing material`)
    }
  }
})
