import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import type { Manifest, Replay, Station, Traces } from '../src/data.ts'
import { islandStations, offshore } from '../src/oceanProbes.ts'

function file(path: string) {
  return readFileSync(new URL(`../public${path}`, import.meta.url))
}

function raster(path: string) {
  const bytes = gunzipSync(file(path))
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
}

const meta = JSON.parse(file('/sim/h77.json').toString()) as Manifest
const replay: Replay = {
  meta, eta: raster(meta.eta.url), elevation: raster(meta.topography.url),
  traces: JSON.parse(file(meta.probes.url).toString()) as Traces,
}
const { grid, eta } = meta
const stride = grid.width * grid.height

function cell(station: Station) {
  const col = Math.floor((station.longitude - grid.west) / (grid.east - grid.west) * grid.width)
  const row = Math.floor((grid.north - station.latitude) / (grid.north - grid.south) * grid.height)
  assert.ok(col >= 0 && col < grid.width && row >= 0 && row < grid.height)
  return { index: row * grid.width + col, row, col }
}

function checkTrace(station: Station) {
  const { index, row, col } = cell(station)
  const longitude = grid.west + (col + .5) * (grid.east - grid.west) / grid.width
  const latitude = grid.north - (row + .5) * (grid.north - grid.south) / grid.height
  assert.ok(Math.abs(station.longitude - longitude) < 1e-10 && Math.abs(station.latitude - latitude) < 1e-10)
  assert.equal(station.depthM, -replay.elevation[index] * meta.topography.scaleM)
  assert.ok(station.depthM > 5)
  assert.equal(station.etaM.length, eta.timesS.length)
  let first: number | null = null
  const initial = replay.eta[index]
  for (const [frame, time] of eta.timesS.entries()) {
    const value = replay.eta[frame * stride + index]
    assert.equal(time, frame * 45)
    assert.notEqual(value, eta.dryValue)
    assert.equal(station.etaM[frame], value * eta.scaleM)
    assert.ok(station.depthM + station.etaM[frame] > 0)
    if (first === null && Math.abs(value - initial) * eta.scaleM >= .05) first = time
  }
  assert.equal(station.arrivalS, first)
  assert.equal(station.peakM, Math.max(...station.etaM))
  assert.equal(station.peakS, eta.timesS[station.etaM.indexOf(station.peakM)])
}

test('offshore picks the nearest wet H77 pixel to a shore click while enforcing the radius and bounds', () => {
  const probe = offshore(replay, 116.27, -8.88)
  assert.ok(probe)
  assert.equal(probe.id, 'ocean-115-136')
  checkTrace(probe)
  assert.ok(probe.etaM.some(value => value < 0))
  assert.ok(probe.etaM.some(value => value > 0))
  assert.equal(offshore(replay, 116.27, -8.88, 5), null)
  assert.equal(offshore(replay, 116.27, -8.88, 5.02)?.id, probe.id)
  assert.equal(offshore(replay, 116.30, -8.55), null)
  assert.equal(offshore(replay, grid.west - .001, -9), null)
  assert.equal(offshore(replay, 116.27, grid.north + .001), null)
  assert.equal(offshore(replay, NaN, -8.88), null)
})

test('offshore skips cells that become masked, go dry, or fall in the excluded shallow strip', () => {
  const x = 116.27, y = -8.88
  const probe = offshore(replay, x, y)
  assert.ok(probe)
  const { index } = cell(probe)
  const timeIndex = stride * 80 + index
  const savedValue = replay.eta[timeIndex]
  const savedElevation = replay.elevation[index]
  try {
    replay.eta[timeIndex] = eta.dryValue
    assert.equal(offshore(replay, x, y)?.id, 'ocean-115-135')
    replay.elevation[index] = -6
    replay.eta[timeIndex] = -1201
    assert.equal(offshore(replay, x, y)?.id, 'ocean-115-135')
    replay.eta[timeIndex] = savedValue
    replay.elevation[index] = -5
    assert.equal(offshore(replay, x, y)?.id, 'ocean-115-135')
  } finally {
    replay.eta[timeIndex] = savedValue
    replay.elevation[index] = savedElevation
  }
})

test('islandStations adds ten independent virtual gauges around the four coasts of Lombok', () => {
  const stations = islandStations(replay)
  assert.equal(stations.length, 10)
  const occupied = new Set(replay.traces.stations.map(probe => cell(probe).index))
  for (const station of stations) {
    const { index } = cell(station)
    assert.ok(!occupied.has(index), station.name)
    occupied.add(index)
    checkTrace(station)
  }
  assert.equal(new Set(stations.map(station => station.id)).size, stations.length)
  assert.equal(new Set(stations.map(station => station.name)).size, stations.length)
  assert.ok(stations.some(station => station.latitude > -8.25))
  assert.ok(stations.some(station => station.latitude < -8.95))
  assert.ok(stations.some(station => station.longitude < 116))
  assert.ok(stations.some(station => station.longitude > 116.70))
  assert.ok(stations.some(station => station.arrivalS === null))
})
