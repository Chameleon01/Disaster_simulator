import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import {
  bracket, formatTime, get, loadH77, sample, scenarios, signed, unpack, verifyElevation, verifyTrace,
  type Manifest, type Station, type Terrain, type Traces,
} from '../src/data.ts'

function file(path: string) {
  return readFileSync(new URL(`../public${path}`, import.meta.url))
}

function json<T>(path: string): T {
  return JSON.parse(file(path).toString('utf8')) as T
}

function signedGrid(bytes: Buffer) {
  const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(raw.byteLength % 2, 0)
  const cells = new Int16Array(raw.byteLength / 2)
  for (let i = 0; i < cells.length; i++) cells[i] = raw.getInt16(i * 2, true)
  return cells
}

function close(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected} (±${tolerance})`)
}

type H77 = Manifest & {
  grid: { rowOrder: string; cellRegistration: string }
  eta: { dtype: string; layout: string; minM: number; maxM: number }
  probes: { stepS: number; arrivalThresholdM: number; arrivalPersistenceS: number }
  source: {
    eventId: number; originUtc: string; reference: string
    fault: {
      strikeDeg: number; dipDeg: number; rakeDeg: number; dipAzimuthDeg: number
      lengthKm: number; widthKm: number; slipM: number; rigidityGPa: number; momentNm: number
      cornersLonLatDepthM: [number, number, number][]; southeastTopCorner: [number, number]
    }
  }
}
type H77Traces = Omit<Traces, 'stations'> & {
  stations: (Station & { replayRow: number; replayColumn: number; arrivalSign: string | null })[]
}

const h77 = json<H77>(scenarios.h77.path)
const probes = json<H77Traces>(h77.probes.url)

test('H77 stores signed, time-major ocean frames and wet offshore station cells', () => {
  const { grid, eta } = h77
  const cells = grid.width * grid.height
  const values = signedGrid(gunzipSync(file(eta.url)))
  const elevation = signedGrid(gunzipSync(file(h77.topography.url)))
  assert.deepEqual([grid.width, grid.height, grid.rowOrder, grid.cellRegistration],
    [420, 360, 'north-to-south', 'pixel'])
  assert.deepEqual([eta.dtype, eta.layout, eta.dryValue], ['int16-le', 'time-major,row-major', -32768])
  assert.deepEqual(eta.timesS, Array.from({ length: 101 }, (_, i) => 45 * i))
  assert.equal(values.length, cells * eta.timesS.length)
  verifyElevation(elevation, grid.width, grid.height, -11500, 9000)

  const indices = probes.stations.map(station => {
    const row = Math.floor((grid.north - station.latitude) * grid.height / (grid.north - grid.south))
    const col = Math.floor((station.longitude - grid.west) * grid.width / (grid.east - grid.west))
    assert.deepEqual([row, col], [station.replayRow, station.replayColumn], station.id)
    const index = row * grid.width + col
    assert.ok(elevation[index] < -5, station.id)
    close(-elevation[index], station.depthM, 0.5, station.id)
    return index
  })

  let low = Infinity, high = -Infinity
  for (const [frame, time] of eta.timesS.entries()) {
    const offset = frame * cells
    let masked = 0
    for (let k = 0; k < cells; k++) {
      const value = values[offset + k]
      if (value === eta.dryValue) masked++
      else {
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
    }
    assert.ok(masked > 0 && masked < cells, `${time} s must have both masked and wet cells`)
    const nativeIndex = time / h77.probes.stepS
    assert.equal(probes.timesS[nativeIndex], time)
    for (const [i, station] of probes.stations.entries()) {
      const value = values[offset + indices[i]]
      assert.notEqual(value, eta.dryValue, station.id)
      close(value * eta.scaleM, station.etaM[nativeIndex], eta.scaleM / 2 + 0.000001, `${station.id} at ${time} s`)
    }
  }
  assert.ok(low < 0 && high > 0)
  close(low * eta.scaleM, eta.minM, eta.scaleM / 2, 'lowest wet elevation')
  close(high * eta.scaleM, eta.maxM, eta.scaleM / 2, 'highest wet elevation')

  const initialAt = (lon: number, lat: number) => {
    const index = Math.floor((grid.north - lat) * 60) * grid.width + Math.floor((lon - grid.west) * 60)
    assert.notEqual(values[index], eta.dryValue)
    return values[index] * eta.scaleM
  }
  assert.ok(initialAt(118.77, -10.95) < 0)
  assert.ok(initialAt(118.77, -11.65) > 0)
})

test('H77 metadata identifies the Sumba event and preserves north-dipping source geometry', () => {
  const { source } = h77
  const { fault } = source
  assert.equal(source.eventId, 2092)
  assert.equal(source.originUtc, '1977-08-19T06:08:54.450Z')
  assert.deepEqual(source.epicenter, [118.378, -11.164])
  assert.equal(source.reference, 'https://doi.org/10.1785/0120080324')
  assert.deepEqual([fault.strikeDeg, fault.dipDeg, fault.rakeDeg, fault.dipAzimuthDeg], [270, 45, -70, 0])
  assert.deepEqual([fault.lengthKm, fault.widthKm, fault.slipM], [200, 70, 3])
  assert.deepEqual(source.faultPolygon, fault.cornersLonLatDepthM.map(([lon, lat]) => [lon, lat]))
  const [southwest, northwest, northeast, southeast] = fault.cornersLonLatDepthM
  assert.ok(northwest[1] > southwest[1] && northeast[1] > southeast[1])
  assert.ok(northwest[2] > southwest[2] && northeast[2] > southeast[2])
  close(southeast[0], fault.southeastTopCorner[0], 1e-9, 'southeast longitude')
  close(southeast[1], fault.southeastTopCorner[1], 1e-9, 'southeast latitude')
  assert.equal(fault.momentNm, fault.rigidityGPa * 1e9 * fault.lengthKm * fault.widthKm * 1e6 * fault.slipM)
})

test('H77 probe samples, arrivals, and crests remain consistent when seeking', () => {
  const { timesS, stations } = probes
  const { arrivalThresholdM, arrivalPersistenceS, stepS } = h77.probes
  verifyTrace(probes)
  assert.equal(stepS, 5)
  assert.deepEqual(timesS, Array.from({ length: 901 }, (_, i) => 5 * i))
  assert.deepEqual(stations.map(({ id }) => id), ['kuta', 'seger', 'awang'])
  const frameTimes = h77.eta.timesS
  assert.deepEqual(bracket(frameTimes, 1650), { i: 36, j: 37, f: 2 / 3 })
  assert.deepEqual(bracket(frameTimes, 1620), { i: 36, j: 37, f: 0 })
  assert.deepEqual(bracket(frameTimes, -1), { i: 0, j: 1, f: 0 })
  assert.deepEqual(bracket(frameTimes, 4501), { i: 99, j: 100, f: 1 })
  for (const { id, etaM, arrivalS, arrivalSign, peakM, peakS } of stations) {
    assert.equal(Math.max(...etaM), peakM, id)
    assert.equal(sample(peakS, timesS, etaM), peakM, id)
    assert.equal(sample(1650, timesS, etaM), etaM[330], id)
    close(sample(1652.5, timesS, etaM), (etaM[330] + etaM[331]) / 2, 1e-12, id)
    assert.equal(sample(-1, timesS, etaM), etaM[0], id)
    assert.equal(sample(4501, timesS, etaM), etaM.at(-1), id)
    const window = arrivalPersistenceS / stepS + 1
    const first = etaM.findIndex((value, i) => i + window <= etaM.length &&
      etaM.slice(i, i + window).every(v => Math.sign(value - etaM[0]) * (v - etaM[0]) >= arrivalThresholdM))
    assert.equal(arrivalS, first === -1 ? null : timesS[first], id)
    assert.equal(arrivalSign, first === -1 ? null : etaM[first] > etaM[0] ? 'positive' : 'negative', id)
  }
  assert.equal(formatTime(1650), '00:27:30')
  assert.equal(formatTime(13.7, true), '13,7 s')
  assert.equal(signed(-0.123), '−0,12')
  assert.equal(signed(0.123), '+0,12')
  assert.equal(signed(-0.001), '0,00')

  const malformed = [
    { ...probes, timesS: [0, 0, ...timesS.slice(2)] },
    { ...probes, stations: stations.slice(1) },
    { ...probes, stations: [{ ...stations[0], etaM: [NaN, ...stations[0].etaM.slice(1)] }, ...stations.slice(1)] },
  ]
  for (const traces of malformed) assert.throws(() => verifyTrace(traces), /Serie temporali incomplete/)
})

test('local terrain validation rejects truncated and out-of-range elevations', () => {
  const path = '/terrain/lombok/'
  const { elevation: { file: name, width, height, min, max } } = json<Terrain>(`${path}metadata.json`)
  const values = signedGrid(file(`${path}${name}`))
  verifyElevation(values, width, height, min, max)
  assert.throws(() => verifyElevation(values.subarray(1), width, height, min, max), /Dimensioni/)
  values[0] = -32768
  assert.throws(() => verifyElevation(values, width, height, min, max), /Dettaglio disattivato/)
  assert.throws(() => verifyElevation(new Int16Array([0, 1]), 2, 1, min, max), /Dettaglio disattivato/)
})

test('the H77 loader handles compressed and server-decoded files and rejects corrupt payloads', async t => {
  const manifest = file(scenarios.h77.path)
  const eta = file(h77.eta.url)
  const elevation = gunzipSync(file(h77.topography.url))
  const traces = file(h77.probes.url)
  const responses = new Map([
    [scenarios.h77.path, manifest], [h77.eta.url, eta], [h77.topography.url, elevation], [h77.probes.url, traces],
  ])
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    const bytes = responses.get(path)
    const body = bytes ? Uint8Array.from(bytes) : '<html>Fallback</html>'
    const type = bytes ? 'application/octet-stream' : 'text/html'
    return new Response(body, { headers: { 'Content-Type': type } })
  })
  const replay = await loadH77()
  assert.deepEqual(replay.meta, h77)
  assert.deepEqual(replay.traces, probes)
  assert.equal(replay.eta.length, h77.grid.width * h77.grid.height * h77.eta.timesS.length)
  assert.ok(replay.eta.includes(h77.eta.dryValue))
  assert.deepEqual(replay.elevation, signedGrid(elevation))
  await assert.rejects(get('/not-an-asset'), /Risorsa non disponibile/)
  responses.set(h77.eta.url, Buffer.of(0, 0))
  await assert.rejects(loadH77(), /Campo oceanico incompleto/)
  responses.set(h77.topography.url, Buffer.of(0, 0))
  await assert.rejects(loadH77(), /Dimensioni o intervallo altimetrico/)
  const values = await unpack(h77.eta.url)
  assert.deepEqual(values, Int16Array.of(0))
})

type Monai = {
  timesS: number[]
  grid: { width: number; height: number; stepM: number; frameStepS: number; scaleM: number }
  layout: string
  stations: { id: string; x: number; y: number; etaM: number[]; observedM: number[]; rmseM: number; peakS: number; peakM: number }[]
}

test('Monai stores the surveyed bed followed by nonnegative depth frames and matching gauges', () => {
  const { grid, timesS, stations, layout } = json<Monai>(scenarios.monai.path)
  const { width, height, stepM, frameStepS, scaleM } = grid
  assert.deepEqual([width, height, stepM, frameStepS, scaleM], [393, 244, 0.014, 0.1, 0.00001])
  assert.equal(layout, 'Int16 LE, bed then 226 depths, increasing Y then X (fast)')
  assert.deepEqual(timesS, Array.from({ length: 451 }, (_, i) => i / 20))
  const cells = width * height
  const frameCount = 226
  const values = signedGrid(gunzipSync(file('/lab/monai.bin.gz')))
  assert.equal(values.length, cells * (frameCount + 1))
  const bed = values.subarray(0, cells)
  const initialDepth = values.subarray(cells, 2 * cells)
  const bathymetry = readFileSync(new URL('../lab/MonaiValley_Bathymetry.txt', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1)
  assert.equal(bathymetry.length, cells)
  for (const [i, line] of bathymetry.entries()) {
    const [x, y, surveyedDepth] = line.trim().split(/\s+/).map(Number)
    const row = i % height, col = Math.floor(i / height)
    const cell = row * width + col
    close(x, col * stepM, 1e-9, 'bathymetry x')
    close(y, row * stepM, 1e-9, 'bathymetry y')
    close(bed[cell] * scaleM, -surveyedDepth, scaleM / 2 + 1e-10, 'bed elevation')
    assert.equal(initialDepth[cell], Math.max(0, -bed[cell]))
  }
  assert.ok(values.subarray(cells).every(h => h >= 0))
  assert.ok(values.subarray(cells * frameCount).some((h, i) => h !== initialDepth[i]))

  assert.deepEqual(stations.map(({ id, x, y }) => [id, x, y]),
    [['g1', 4.522, 1.19], ['g2', 4.522, 1.694], ['g3', 4.522, 2.198]])
  for (const { id, x, y, etaM, observedM, rmseM, peakS, peakM } of stations) {
    const cell = Math.round(y / stepM) * width + Math.round(x / stepM)
    assert.ok(bed[cell] < 0, id)
    assert.equal(etaM.length, timesS.length, id)
    assert.equal(observedM.length, timesS.length, id)
    close(sample(peakS, timesS, etaM), Math.max(...etaM), 1e-12, id)
    assert.equal(peakM, Math.max(...etaM), id)
    let squaredError = 0
    for (let i = 0; i < timesS.length; i++) {
      squaredError += (observedM[i] - etaM[i]) ** 2
      if (i % 2 === 0) {
        const depth = values[(i / 2 + 1) * cells + cell]
        close((bed[cell] + depth) * scaleM, etaM[i], scaleM + 1e-7, `${id} at ${timesS[i]} s`)
      }
    }
    close(Math.sqrt(squaredError / timesS.length), rmseM, 1e-12, id)
    assert.ok(rmseM > 0 && rmseM < 0.005, id)
    close(sample(13.725, timesS, etaM), (etaM[274] + etaM[275]) / 2, 1e-12, id)
  }
})
