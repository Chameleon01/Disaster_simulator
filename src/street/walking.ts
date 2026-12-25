import {
  Box3, DynamicDrawUsage, InstancedMesh, Matrix4, Object3D, Vector3,
} from 'three'

const playerRadius = .24
const maxStep = .16

type Footprint = {
  x: number
  z: number
  axisX: number
  axisZ: number
  halfWidth: number
  halfDepth: number
  minY: number
  maxY: number
}

type MovingFootprint = {
  mesh: InstancedMesh
  index: number
  bounds: Box3
  footprint: Footprint
}

type WalkingMove = ((x: number, z: number, dx: number, dz: number) => [number, number]) & {
  clearance: (x: number, z: number, y: number) => [number, number]
}

function locate(footprint: Footprint, bounds: Box3, matrix: Matrix4) {
  const m = matrix.elements
  const x = (bounds.max.x + bounds.min.x) * .5
  const y = (bounds.max.y + bounds.min.y) * .5
  const z = (bounds.max.z + bounds.min.z) * .5
  const w = (bounds.max.x - bounds.min.x) * .5
  const h = (bounds.max.y - bounds.min.y) * .5
  const d = (bounds.max.z - bounds.min.z) * .5
  const centerY = m[13] + m[1] * x + m[5] * y + m[9] * z
  const extentY = Math.abs(m[1]) * w + Math.abs(m[5]) * h + Math.abs(m[9]) * d
  footprint.minY = centerY - extentY
  footprint.maxY = centerY + extentY
  const length = Math.hypot(m[0], m[2])
  const u = length > 1e-6 ? m[0] / length : 1
  const v = length > 1e-6 ? m[2] / length : 0
  footprint.x = m[12] + m[0] * x + m[4] * y + m[8] * z
  footprint.z = m[14] + m[2] * x + m[6] * y + m[10] * z
  footprint.axisX = u
  footprint.axisZ = v
  // Project the oriented box onto the ground, including tilt on the sand or in the water.
  footprint.halfWidth = playerRadius + length * w
    + Math.abs(u * m[4] + v * m[6]) * h + Math.abs(u * m[8] + v * m[10]) * d
  footprint.halfDepth = playerRadius
    + Math.abs(u * m[6] - v * m[4]) * h + Math.abs(u * m[10] - v * m[8]) * d
}

function contains(footprint: Footprint, x: number, z: number) {
  const { axisX: u, axisZ: v, halfWidth, halfDepth } = footprint
  const dx = x - footprint.x
  const dz = z - footprint.z
  if (Math.abs(dx) > halfWidth + halfDepth || Math.abs(dz) > halfWidth + halfDepth) return false
  return Math.abs(u * dx + v * dz) < halfWidth && Math.abs(u * dz - v * dx) < halfDepth
}

function isSolidProp(name: string) {
  const [prop, part] = name.split(' / ')
  if (!part) return false
  // Each asset uses a representative structural mesh for its footprint.
  // Canopies extend overhead, so use the parasol pole.
  if (prop.startsWith('scooter-')) return part.startsWith('Tyre_rubber')
  if (prop.startsWith('parasol-')) return part.startsWith('Teak_end_grain')
  if (prop.startsWith('outrigger-')) return part.startsWith('Honey_teak') || part.startsWith('Sun-worn_bamboo')
  return (prop.startsWith('cart-') || prop.startsWith('lounger-')
    || prop === 'beach-table' || prop === 'surf-rack') && part.startsWith('Honey_teak')
}

function trunkBounds(mesh: InstancedMesh) {
  const bounds = new Box3()
  const points = mesh.geometry.getAttribute('position')
  const point = new Vector3()
  for (let i = 0; i < points.count; i++) {
    point.fromBufferAttribute(points, i)
    if (point.y >= -.1 && point.y <= 1.6) bounds.expandByPoint(point)
  }
  return bounds
}

/** Index street furniture once and read the animated prop transforms when walking. */
export function createStreetWalking(scene: Object3D) {
  const footprints: Footprint[] = []
  const moving: MovingFootprint[] = []
  const matrix = new Matrix4()

  scene.updateMatrixWorld(true)
  scene.traverse((mesh) => {
    if (!(mesh instanceof InstancedMesh) || mesh.count === 0) return
    const trunk = mesh.name.startsWith('Coconut_bark_LOD')
    const lamp = mesh.name === 'Promenade lamps'
    const bench = mesh.name === 'Promenade benches'
    if (!trunk && !lamp && !bench && !isSolidProp(mesh.name)) return
    const animated = !trunk && mesh.instanceMatrix.usage === DynamicDrawUsage
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    const bounds = trunk ? trunkBounds(mesh) : mesh.geometry.boundingBox!
    if (bounds.isEmpty()) return
    for (let index = 0; index < mesh.count; index++) {
      mesh.getMatrixAt(index, matrix)
      matrix.premultiply(mesh.matrixWorld)
      // The fixture batch also contains overhead light heads and bench supports.
      // Tall, narrow instances are the actual posts.
      if (lamp && matrix.elements[5] < 4) continue
      const footprint = { x: 0, z: 0, axisX: 1, axisZ: 0, halfWidth: 0, halfDepth: 0, minY: 0, maxY: 0 }
      locate(footprint, bounds, matrix)
      footprints.push(footprint)
      if (animated) moving.push({ mesh, index, bounds, footprint })
    }
  })

  function refreshMoving() {
    for (const { mesh, index, bounds, footprint } of moving) {
      mesh.getMatrixAt(index, matrix)
      locate(footprint, bounds, matrix.premultiply(mesh.matrixWorld))
    }
  }

  const move: WalkingMove = (x, z, dx, dz) => {
    const distance = Math.hypot(dx, dz)
    if (distance === 0) return [x, z]
    refreshMoving()

    // Keep steps smaller than the narrowest expanded obstacle. Try the open
    // axis at contact, and let a drifting object move over the player and clear.
    const steps = Math.ceil(distance / maxStep)
    const stepX = dx / steps
    const stepZ = dz / steps
    function open(nextX: number, nextZ: number) {
      return !footprints.some(footprint =>
        contains(footprint, nextX, nextZ) && !contains(footprint, x, z))
    }
    for (let i = 0; i < steps; i++) {
      if (open(x + stepX, z + stepZ)) {
        x += stepX
        z += stepZ
      } else {
        if (stepX && open(x + stepX, z)) x += stepX
        if (stepZ && open(x, z + stepZ)) z += stepZ
      }
    }
    return [x, z]
  }
  // Resolve overlap from the absolute camera position. No history is kept, so
  // paused frames and timeline scrubbing cannot accumulate camera drift.
  move.clearance = (x: number, z: number, y: number): [number, number] => {
    refreshMoving()
    let safeX = x
    let safeZ = z
    for (let pass = 0; pass < 16; pass++) {
      let best: { footprint: Footprint; widthAxis: boolean; sign: number; penetration: number } | undefined
      for (const footprint of footprints) {
        // The camera is a point for visual clearance: props below eye level or
        // above it cannot intersect the rendered viewpoint.
        if (y < footprint.minY || y > footprint.maxY) continue
        const dx = safeX - footprint.x
        const dz = safeZ - footprint.z
        const along = footprint.axisX * dx + footprint.axisZ * dz
        const across = footprint.axisX * dz - footprint.axisZ * dx
        const widthPenetration = footprint.halfWidth - Math.abs(along)
        const depthPenetration = footprint.halfDepth - Math.abs(across)
        if (widthPenetration <= 0 || depthPenetration <= 0) continue
        const widthAxis = widthPenetration <= depthPenetration
        const penetration = widthAxis ? widthPenetration : depthPenetration
        if (!best || penetration < best.penetration) best = {
          footprint, widthAxis,
          sign: widthAxis ? (along < 0 ? -1 : 1) : (across < 0 ? -1 : 1), penetration,
        }
      }
      if (!best) break
      const { footprint, widthAxis, sign, penetration } = best
      const amount = penetration + .025
      if (widthAxis) {
        safeX += footprint.axisX * sign * amount
        safeZ += footprint.axisZ * sign * amount
      } else {
        safeX += -footprint.axisZ * sign * amount
        safeZ += footprint.axisX * sign * amount
      }
    }
    return [safeX, safeZ]
  }
  return move
}
