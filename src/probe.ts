import type { Ray } from 'three'

export type FlowAt = ((x: number, z: number, t: number) => { h: number; vx: number; vz: number }) & {
  velocityMinZ?: number
}

const minX = -128
const maxX = 128
const minZ = -108
const maxZ = 120
const beachStart = 7
const fullSandBars = beachStart + 1 / .16

function snap(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value * 2) / 2)) + 0
}

export function sampleProbe(flowAt: FlowAt, x: number, z: number) {
  x = snap(x, minX, maxX)
  z = snap(z, minZ, maxZ)
  const depths = Array.from({ length: 241 }, (_, frame) => flowAt(x, z, frame / 4).h)
  const peak = Math.max(...depths)
  const arrival = depths.findIndex(depth => depth >= .05)
  return {
    depths, peak, peakS: depths.indexOf(peak) / 4,
    arrivalS: arrival < 0 ? null : arrival / 4,
    initiallyWet: depths[0] > 0, velocityAvailable: z >= (flowAt.velocityMinZ ?? -8), x, z,
  }
}

// Keep this analytic relief aligned with relief() in street/bore.cpp.
function beach(x: number, z: number) {
  const bar = .28 * Math.sin(.115 * x + .09 * z)
    + .10 * Math.sin(.24 * x - .26 * z) + .085 * Math.cos(.55 * x - .69 * z)
  const seaward = z - beachStart
  return -.088 * seaward + Math.min(1, .16 * seaward) * bar
}

type Interval = [start: number, end: number]

function clip([start, end]: Interval, origin: number, direction: number, min: number, max: number): Interval | null {
  if (direction === 0) return origin >= min && origin <= max ? [start, end] : null
  const a = (min - origin) / direction
  const b = (max - origin) / direction
  start = Math.max(start, Math.min(a, b))
  end = Math.min(end, Math.max(a, b))
  return start <= end ? [start, end] : null
}

function firstRoot(
  residual: (t: number) => number, lo: number, hi: number,
  left: number, right: number, curvature: number,
): number | null {
  if (left === 0) return lo
  const width = hi - lo
  const crosses = (left < 0 && right >= 0) || (left > 0 && right <= 0)
  // The chord error is bounded by max |f''| * width² / 8. Searching the
  // left interval first catches close pairs of intersections at grazing angles.
  if (!crosses && Math.min(Math.abs(left), Math.abs(right)) > curvature * width * width / 8) return null
  if (width < 1e-6 || curvature === 0) {
    if (crosses) return lo + width * left / (left - right)
    if (Math.abs(left) < 1e-10) return lo
    if (Math.abs(right) < 1e-10) return hi
    return null
  }
  const mid = (lo + hi) / 2
  const middle = residual(mid)
  return firstRoot(residual, lo, mid, left, middle, curvature)
    ?? firstRoot(residual, mid, hi, middle, right, curvature)
}

export function intersectGround(ray: Ray): { x: number; z: number } | null {
  const length = ray.direction.length()
  if (!length || !Number.isFinite(length)) return null
  const { x, y, z } = ray.origin
  const dx = ray.direction.x / length
  const dy = ray.direction.y / length
  const dz = ray.direction.z / length

  let domain = clip([0, Infinity], x, dx, minX, maxX)
  if (domain) domain = clip(domain, z, dz, minZ, maxZ)
  // The offshore floor stays above -11 m, and the inland slope below 3 m.
  if (domain) domain = clip(domain, y, dy, -11, 3)
  if (!domain) return null

  let first = Infinity
  // Solve the planar/slope portions separately to avoid bisecting the road cut's jumps.
  for (const [near, far, slope, intercept] of [
    [minZ, -30, -.033, -.99], [-30, -3.2, 0, 0],
    [-3.2, 3.2, 0, -.115], [3.2, beachStart, 0, 0],
  ]) {
    const section = clip(domain, z, dz, near, far)
    if (!section) continue
    const rate = dy - slope * dz
    const separation = y - slope * z - intercept
    let hit = rate === 0 ? (separation === 0 ? section[0] : Infinity) : -separation / rate
    if (hit < section[0] || hit > section[1]) continue
    const hitZ = z + dz * hit
    if (slope === 0 && intercept === 0 && Math.abs(hitZ) <= 3.2) {
      if (rate !== 0 || dz === 0 || hit >= section[1]) continue
      // A horizontal ray on the pavement may enter it across the curb.
      hit = Math.min(section[1], hit + 1e-8)
    }
    first = Math.min(first, hit)
  }

  const omega1 = Math.abs(.115 * dx + .09 * dz)
  const omega2 = Math.abs(.24 * dx - .26 * dz)
  const omega3 = Math.abs(.55 * dx - .69 * dz)
  const barSlope = .28 * omega1 + .10 * omega2 + .085 * omega3
  const barCurvature = .28 * omega1 ** 2 + .10 * omega2 ** 2 + .085 * omega3 ** 2
  const residual = (t: number) => y + dy * t - beach(x + dx * t, z + dz * t)
  for (const [near, far, envelopeSlope] of [
    [beachStart, fullSandBars, .16], [fullSandBars, maxZ, 0],
  ]) {
    const section = clip([domain[0], Math.min(first, domain[1])], z, dz, near, far)
    if (!section) continue
    const [lo, hi] = section
    const curvature = barCurvature + 2 * envelopeSlope * Math.abs(dz) * barSlope
    const hit = firstRoot(residual, lo, hi, residual(lo), residual(hi), curvature)
    if (hit !== null) first = hit
  }
  if (!Number.isFinite(first)) return null
  return {
    x: Math.max(minX, Math.min(maxX, x + dx * first)),
    z: Math.max(minZ, Math.min(maxZ, z + dz * first)),
  }
}
