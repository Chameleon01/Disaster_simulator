import {furnitureLayout, furnitureOccupied} from '../district/props'
import {palmLocations} from '../district/palms'
import {districtScale} from '../district/source'
import type {District, XZ} from '../district/types'
import {waveDistrict} from '../../waveCamera'
import {makePath, pointAt} from './paths'
import type {LifeRoad} from './types'

const routeWidth = 1.5
const clearance = 1.15
const distances = [3, -3, 4.7, -4.6, 6.1]
const waveDistances = [0, .95, -.95, 1.9, -1.9, 3.1]
const lengths = [28, 24, 20.5]
const distance = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z)
type Anchor = XZ & {yaw: number, id: string, offsets: readonly number[]}

// The two dry strips crossed by the east Kuta camera. Keep them independent
// of the current target and of which loungers are closest to the camera.
function waveAnchors(d: District): Anchor[] {
  if (d.site !== 'mega' || d.bay) return []
  const {north} = districtScale(0)
  const latitude = -8.899 - d.origin.z / north
  const {east} = districtScale(latitude)
  const x = (waveDistrict.lon - 116.28) * east - d.origin.x
  return [
    {x, z: (latitude - (-8.908143)) * north, yaw: .06, id: 'shore:wave-sand', offsets: waveDistances},
    {x, z: (latitude - (-8.907632)) * north, yaw: -.09, id: 'shore:wave-backshore', offsets: waveDistances},
  ].filter(p => distance(p, d.center) < 145)
}

function traffic(d: District) {
  const strips: {a: XZ, dx: number, dz: number, radius: number, square: number}[] = []
  for (const {line, width} of d.roads) {
    if (width < 3) continue
    const radius = width * .5 + .65
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b.x - a.x, dz = b.z - a.z
      const square = dx * dx + dz * dz
      if (square > 1e-4) strips.push({a, dx, dz, radius, square})
    }
  }
  return (x: number, z: number) => strips.some(({a, dx, dz, radius, square}) => {
    const u = x - a.x, v = z - a.z
    if (u < Math.min(0, dx) - radius || u > Math.max(0, dx) + radius ||
        v < Math.min(0, dz) - radius || v > Math.max(0, dz) + radius) return false
    const t = Math.max(0, Math.min(1, (u * dx + v * dz) / square))
    return (u - t * dx) ** 2 + (v - t * dz) ** 2 < radius * radius
  })
}

function clearLane(road: LifeRoad, free: (x: number, z: number) => boolean) {
  const path = makePath(road)
  if (!path || path.length < 20 || path.length > 32) return false
  const steps = Math.ceil(path.length / .8)
  for (let i = 0; i <= steps; i++) {
    const along = i * path.length / steps
    for (const off of [-clearance, 0, clearance]) {
      const {x, z} = pointAt(path, along, off)
      if (!free(x, z)) return false
    }
  }
  return true
}

/** Scenic beach footpaths seeded by the rendered lounger groups in the district. */
export function shoreRoads(d: District): LifeRoad[] {
  if (d.signal.aborted) return []
  const props = furnitureLayout(d)
  const loungers = props.filter(p => p.kind === 'lounger')
  const tables = props.filter(p => p.kind === 'table' && loungers.some(l => distance(l, p) < 1.4))
  tables.sort((a, b) => a.x - b.x || a.z - b.z)
  const anchors = waveAnchors(d)
  for (const {x, z, yaw} of tables) {
    const wx = Math.round((x + d.origin.x) * 2), wz = Math.round((z + d.origin.z) * 2)
    anchors.push({x, z, yaw, id: `shore:${wx},${wz}`, offsets: distances})
  }
  if (!anchors.length) return []

  const traversesRoad = traffic(d), palms = palmLocations(d)
  const roads: LifeRoad[] = [], centres: XZ[] = []
  for (const anchor of anchors) {
    if (centres.some(p => distance(p, anchor) < 17)) continue
    const {x, z, yaw, id, offsets} = anchor
    const nx = Math.sin(yaw), nz = Math.cos(yaw)
    const wx = Math.round((x + d.origin.x) * 2), wz = Math.round((z + d.origin.z) * 2)
    const highest = Math.min(7, d.ground(x, z) + 2.8)
    const free = (px: number, pz: number) => {
      if (!d.land(px, pz) || d.occupied(px, pz, .52) || furnitureOccupied(d, px, pz, .4) ||
          traversesRoad(px, pz) || palms.some(p => (p.x - px) ** 2 + (p.z - pz) ** 2 < .72 ** 2)) return false
      const y = d.ground(px, pz)
      return y >= .13 && y <= highest && Math.hypot(
        d.ground(px + .65, pz) - d.ground(px - .65, pz),
        d.ground(px, pz + .65) - d.ground(px, pz - .65),
      ) < .36
    }
    function route(): LifeRoad | undefined {
      const bend = (wx ^ wz) & 1 ? 1 : -1
      for (const setback of offsets) {
        for (const length of lengths) {
          const point = (along: number, landward: number) => ({
            x: x + nz * along - nx * landward,
            z: z - nx * along - nz * landward,
          })
          const road: LifeRoad = {id, shore: true, width: routeWidth, points: [
            point(-length * .5, setback + .85 * bend),
            point(length * .06, setback),
            point(length * .5, setback + .48 * bend),
          ]}
          if (clearLane(road, free)) return road
        }
      }
    }
    const road = route()
    if (road) {
      centres.push(anchor)
      roads.push(road)
    }
  }
  return roads
}
