import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { cols, rows } from '../src/street/hydraulics.ts'
import { createWetSurface } from '../src/street/wetSurface.ts'

const hydraulicCells = cols * rows

function syntheticDepth() {
  // The wet surface consumes an initial frame followed by quarter-second frames.
  const depth = new Int16Array(9 * hydraulicCells)
  const atRoad = (frame: number) => (frame + 1) * hydraulicCells + (108 * 2) * cols + 128 * 2
  depth[atRoad(1)] = 300
  // Frame 2 and later are dry, so the stored values can only come from retained state.
  return depth
}

function textureAtRoad(surface: ReturnType<typeof createWetSurface>) {
  const material = new T.MeshStandardMaterial()
  surface.shade(material, 'asphalt')
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>',
  }
  material.onBeforeCompile(shader as never, {} as never)
  const texture = shader.uniforms.streetFloodField.value as T.DataTexture
  const data = texture.image.data as Uint8Array
  // x=0,z=0 is the center road cell in the one-metre cropped field.
  const offset = ((18 * 257) + 128) * 4
  return { data, offset }
}

test('wetness and sediment persist after retreat and are deterministic across seek and reset', () => {
  const surface = createWetSurface()
  surface.setFloodDepths(syntheticDepth())
  const { data, offset } = textureAtRoad(surface)

  surface.setTime(.5)
  const afterRetreat = [...data.slice(offset, offset + 2)]
  assert.ok(afterRetreat[0] > 0, 'the road remains damp after depth returns to zero')
  assert.ok(afterRetreat[1] > 0, 'sediment remains after the water retreats')

  surface.setTime(1)
  const later = [...data.slice(offset, offset + 2)]
  assert.ok(later[0] > 0 && later[1] > 0, 'both effects persist into a later dry sample')

  surface.setTime(.5)
  assert.deepEqual([...data.slice(offset, offset + 2)], afterRetreat, 'seeking back reproduces the same sample')
  surface.setTime(1)
  assert.deepEqual([...data.slice(offset, offset + 2)], later, 'seeking forward reproduces the same sample')

  surface.setFloodDepths(syntheticDepth())
  surface.setTime(.5)
  assert.deepEqual([...data.slice(offset, offset + 2)], afterRetreat, 'reset rebuilds the same retained state')
})
