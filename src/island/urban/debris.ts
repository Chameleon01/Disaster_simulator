import * as T from 'three'
import type { UrbanGrid } from './types'

const headerBytes = 16
const trackBytes = 20
const keyBytes = 8
const maxTracks = 8000
const noExit = 0xffffffff
const turn = Math.PI * 2
const { clamp, lerp } = T.MathUtils

type Track = {
  release: number
  exit: number
  firstKey: number
  keys: number
  fall: number
  height: number
  kind: number
  style: number
  length: number
  width: number
  phase: number
}

function invalid(detail: string): never {
  throw new Error(`Detriti urbani non validi · ${detail}`)
}

function decode(buffer: ArrayBuffer, expectedDuration: number) {
  const bytes = new DataView(buffer)
  // DBR1 stores times in milliseconds and uses little-endian integers.
  if (bytes.byteLength < headerBytes || bytes.getUint32(0) !== 0x44425231) invalid('intestazione')
  const count = bytes.getUint16(4, true)
  const step = bytes.getUint16(6, true)
  const duration = bytes.getUint32(8, true)
  const samples = bytes.getUint32(12, true)
  const start = headerBytes + count * trackBytes
  if (count > maxTracks || step !== 2000 || duration !== expectedDuration ||
      bytes.byteLength !== start + samples * keyBytes) invalid('dimensioni o durata')

  const tracks: Track[] = []
  let previousRelease = -1, firstSample = 0
  for (let i = 0; i < count; i++) {
    const p = headerBytes + i * trackBytes
    const release = bytes.getUint32(p, true)
    const exit = bytes.getUint32(p + 4, true)
    const offset = bytes.getUint32(p + 8, true)
    const keys = bytes.getUint16(p + 12, true)
    const fall = bytes.getUint16(p + 14, true)
    const height = bytes.getUint16(p + 16, true) * .1
    const kind = bytes.getUint8(p + 18)
    const style = bytes.getUint8(p + 19)
    const firstTick = Math.floor(Math.min(duration, release + fall) / step)
    if (release < previousRelease || release > duration || kind > 1 || offset !== firstSample ||
        keys === 0 || keys > Math.ceil(duration / step) - firstTick + 1 || offset + keys > samples ||
        (exit !== noExit && (exit < release + fall || exit > duration))) invalid('traiettoria')
    previousRelease = release
    firstSample += keys
    const major = (style & 15) / 15, minor = (style >> 4) / 15
    tracks.push({
      release, exit, firstKey: start + offset * keyBytes, keys, fall, height, kind, style,
      length: lerp(.62, kind === 0 ? 1.35 : 1.6, major),
      width: lerp(.62, kind === 0 ? 1.28 : 1.45, minor),
      phase: style * 2.399963,
    })
  }
  if (firstSample !== samples) invalid('campioni in eccesso')
  return { bytes, tracks, step, duration }
}

function roofGeometry() {
  const points: number[] = [], faces: number[] = []
  const westEdge = [-.63, -.75, -.71, -.73, -.66, -.74, -.57, -.7, -.66]
  const eastEdge = [.75, .69, .73, .76, .72, .76, .59, .67, .46]
  for (let row = 0; row < westEdge.length; row++) {
    const z = -.36 + row * .09
    const y = row % 2 ? -.014 : .036
    points.push(westEdge[row], y, z, eastEdge[row], y, z * .93)
    if (row === 0) continue
    const i = row * 2
    faces.push(i - 2, i, i - 1, i - 1, i, i + 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geometry.setIndex(faces)
  const flat = geometry.toNonIndexed()
  flat.computeVertexNormals()
  return flat
}

function plankGeometry() {
  const geometry = new T.BoxGeometry(1.65, .1, .17)
  const points = geometry.getAttribute('position')
  for (let i = 0; i < points.count; i++) {
    const z = points.getZ(i)
    points.setX(i, points.getX(i) + z * .8)
    if (points.getX(i) > 0) points.setZ(i, z * .76)
  }
  geometry.computeVertexNormals()
  return geometry
}

const colors = [
  [0xa85e3c, 0x743a2d, 0x907267, 0x5e696c, 0x9c9a90, 0xb07859],
  [0x7f5839, 0x795338, 0xa47b51, 0x9e8767, 0x8e6947, 0x623d27],
].map(palette => palette.map(hex => new T.Color(hex)))

function createBatches(group: T.Group, tracks: Track[]) {
  return [0, 1].map(kind => {
    const capacity = tracks.reduce((total, track) => total + Number(track.kind === kind), 0)
    const material = new T.MeshBasicMaterial({
      side: kind === 0 ? T.DoubleSide : T.FrontSide,
      toneMapped: false,
    })
    const mesh = new T.InstancedMesh(kind === 0 ? roofGeometry() : plankGeometry(), material, capacity)
    mesh.name = kind === 0 ? 'Frammenti di copertura' : 'Assi di legno'
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    group.add(mesh)
    const styles = new Int16Array(capacity).fill(-1)
    return { mesh, styles, count: 0, colorsChanged: false }
  })
}

export async function loadDebris(
  grid: UrbanGrid, scene: T.Object3D, point: (u: number, v: number) => T.Vector3, signal: AbortSignal,
): Promise<{ update(t: number): void, dispose(): void }> {
  if (!/^[a-z0-9-]+$/.test(grid.id)) invalid('identificativo del sito')
  signal.throwIfAborted()
  const response = await fetch(`/island/urban/${grid.id}/debris.bin.gz`, { signal })
  if (!response.ok) throw new Error(`Detriti urbani · ${grid.id} (${response.status})`)
  let buffer = await response.arrayBuffer()
  signal.throwIfAborted()
  const signature = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength))
  if (signature[0] === 0x1f && signature[1] === 0x8b) {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'), { signal })
    buffer = await new Response(stream).arrayBuffer()
  }
  signal.throwIfAborted()
  const { bytes, tracks, step, duration } = decode(buffer, Math.round(1000 * (grid.frames - 1) * grid.dt))
  const group = new T.Group()
  group.name = `Detriti urbani · ${grid.id}`
  const batches = createBatches(group, tracks)
  scene.add(group)

  const pose = new T.Object3D()
  const tint = new T.Color()
  let previous = NaN, disposed = false
  return {
    update(t) {
      if (disposed || !Number.isFinite(t)) return
      const time = Math.min(1000 * t + 1e-9, duration)
      if (time === previous) return
      previous = time
      const seconds = time * .001
      const tick = Math.floor(time / step)
      for (const batch of batches) {
        batch.count = 0
        batch.colorsChanged = false
      }
      for (const track of tracks) {
        if (track.release > time) break
        if (track.exit <= time) continue
        const contact = track.release + track.fall
        const firstTick = Math.floor(Math.min(duration, contact) / step)
        const index = clamp(tick - firstTick, 0, track.keys - 1)
        const a = track.firstKey + index * keyBytes
        const b = index === track.keys - 1 ? a : a + keyBytes
        const tickTime = (firstTick + index) * step
        const begin = Math.max(contact, tickTime)
        const end = Math.min(tickTime + step, duration, track.exit)
        const fraction = end > begin ? clamp((time - begin) / (end - begin), 0, 1) : 0
        const u = lerp(bytes.getUint16(a, true), bytes.getUint16(b, true), fraction) / 65535
        const v = lerp(bytes.getUint16(a + 2, true), bytes.getUint16(b + 2, true), fraction) / 65535
        const depth = lerp(bytes.getUint8(a + 4), bytes.getUint8(b + 4), fraction) * .1
        const wet = lerp(bytes.getUint8(a + 5), bytes.getUint8(b + 5), fraction) / 255
        const yawA = bytes.getUint16(a + 6, true), yawB = bytes.getUint16(b + 6, true)
        const arc = ((yawB - yawA + 32768) & 65535) - 32768
        const yaw = (yawA + arc * fraction) * (turn / 65536)
        const drop = time < contact ? (time - track.release) / track.fall : 1
        const surface = Math.max(depth, track.height * (1 - drop * drop) + depth * drop * drop)
        const rocking = wet * .075 * drop
        const y = surface + lerp(.055, .135, wet) + rocking * Math.sin(seconds * 3.8 + track.phase)
        pose.position.copy(point(u, v))
        pose.position.y += y
        pose.rotation.set(rocking * Math.cos(seconds * 2.6 + track.phase), yaw,
          rocking * Math.sin(seconds * 2.9 + track.phase), 'YXZ')
        pose.scale.set(track.length, 1, track.width)
        pose.updateMatrix()

        const batch = batches[track.kind]
        const slot = batch.count++
        batch.mesh.setMatrixAt(slot, pose.matrix)
        if (batch.styles[slot] !== track.style) {
          batch.styles[slot] = track.style
          const palette = colors[track.kind]
          tint.copy(palette[track.style % palette.length]).multiplyScalar(lerp(.82, 1.18, track.style / 255))
          batch.mesh.setColorAt(slot, tint)
          batch.colorsChanged = true
        }
      }
      for (const batch of batches) {
        batch.mesh.count = batch.count
        if (batch.count) batch.mesh.instanceMatrix.needsUpdate = true
        if (batch.colorsChanged) batch.mesh.instanceColor!.needsUpdate = true
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      group.removeFromParent()
      for (const { mesh } of batches) {
        mesh.geometry.dispose()
        mesh.material.dispose()
        mesh.dispose()
      }
    },
  }
}
