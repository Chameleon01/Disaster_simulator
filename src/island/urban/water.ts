import * as T from 'three'
import type { UrbanGrid } from './types'
import vertexShader from './water.vert?raw'
import fragmentShader from './water.frag?raw'

import {shoreTint,turbulence} from './texture'
import {bindTownDepth,clearDepth} from './hydro/depth'
import {createHydroSpray} from './hydro/spray'

const tileCells = 96
const maxDisplacement = 26

type WaterTile = {
  mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  west: number
  south: number
  east: number
  north: number
}

function tileGeometry(
  nx: number, ny: number, x0: number, y0: number, x1: number, y1: number,
  point: (u: number, v: number) => T.Vector3,
) {
  // The extra vertices sample the rendered terrain between cell centres.
  // The wet support and all physics remain on the original grid.
  const subdivisions = 2
  const width = (x1 - x0)*subdivisions + 1, height = (y1 - y0)*subdivisions + 1
  const positions = new Float32Array(width * height * 3)
  const uv = new Float32Array(width * height * 2)
  const indices = new Uint16Array((width - 1) * (height - 1) * 6)
  let index = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // The first and last vertices extend the outermost cells to the domain boundary.
      const u = T.MathUtils.clamp((x0 + x/subdivisions - .5) / nx, 0, 1)
      const v = T.MathUtils.clamp((y0 + y/subdivisions - .5) / ny, 0, 1)
      const i = y * width + x, p = point(u, v)
      positions[i * 3] = p.x
      positions[i * 3 + 1] = p.y
      positions[i * 3 + 2] = p.z
      uv[i * 2] = u
      uv[i * 2 + 1] = v
      if (x === 0 || y === 0) continue
      const sw = i - width - 1, se = i - width, nw = i - 1
      indices[index++] = sw
      indices[index++] = se
      indices[index++] = i
      indices[index++] = sw
      indices[index++] = i
      indices[index++] = nw
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  geometry.computeBoundingBox()
  geometry.boundingBox!.max.y += maxDisplacement
  geometry.boundingBox!.getBoundingSphere(geometry.boundingSphere = new T.Sphere())
  return geometry
}

function hasWater(tile: WaterTile, nx: number, a: ArrayLike<number>, b: ArrayLike<number>) {
  for (let row = tile.south; row <= tile.north; row++) {
    for (let col = tile.west; col <= tile.east; col++) {
      const red = 4 * (row * nx + col)
      if (a[red] || b[red]) return true
    }
  }
  return false
}

export function createUrbanWater(grid: UrbanGrid, scene: T.Object3D, point: (u: number, v: number) => T.Vector3) {
  const { id, nx, ny } = grid
  const uniforms = {
    ripples: { value:turbulence() },
    shore: { value:null as T.DataTexture|null },
    frameA: { value: null as T.DataTexture | null },
    frameB: { value: null as T.DataTexture | null },
    fraction: { value: 0 },
    replayTime: { value: 0 },
    gridSize: { value: new T.Vector2(nx, ny) },
  }
  const material = new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const surface = new T.Group()
  surface.name = `Urban water · ${id}`
  const tiles: WaterTile[] = []
  for (let y = 0; y <= ny; y += tileCells) {
    for (let x = 0; x <= nx; x += tileCells) {
      const x1 = Math.min(x + tileCells, nx + 1), y1 = Math.min(y + tileCells, ny + 1)
      const mesh = new T.Mesh(tileGeometry(nx, ny, x, y, x1, y1, point), material)
      mesh.visible = false
      mesh.renderOrder = 1
      surface.add(mesh)
      tiles.push({
        mesh, west: Math.max(0, x - 1), south: Math.max(0, y - 1),
        east: Math.min(nx - 1, x1 - 1), north: Math.min(ny - 1, y1 - 1),
      })
    }
  }
  scene.add(surface)
  const mist = createHydroSpray(surface,grid,point)
  let versionA = -1, versionB = -1
  return {
    update(a: T.DataTexture, b: T.DataTexture, f: number, t: number) {
      uniforms.shore.value??=shoreTint(a.image.data,nx,ny)
      // A streaming caller can reuse texture objects with new bytes.
      if (uniforms.frameA.value !== a || uniforms.frameB.value !== b || versionA !== a.version || versionB !== b.version) {
        for (const tile of tiles) tile.mesh.visible = hasWater(tile, nx, a.image.data, b.image.data)
        versionA = a.version
        versionB = b.version
        uniforms.frameA.value = a
        uniforms.frameB.value = b
      }
      bindTownDepth(grid,a,b,f)
      if (t!==uniforms.replayTime.value || uniforms.fraction.value!==f) {
        mist.setViewportHeight(innerHeight)
        mist.update(a,b,f,t)
      }
      uniforms.fraction.value = f
      uniforms.replayTime.value = t
    },
    dispose() {
      clearDepth()
      mist.dispose()
      surface.removeFromParent()
      for (const tile of tiles) tile.mesh.geometry.dispose()
      uniforms.ripples.value.dispose()
      uniforms.shore.value?.dispose()
      material.dispose()
    },
  }
}
