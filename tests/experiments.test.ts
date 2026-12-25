import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Ray, Vector3 } from 'three'
import type { Manifest, Traces } from '../src/data.ts'
import { loadExperiment, mapPoint, resultURL, type LocalSummary } from '../src/experiments.ts'

const radius = 6371
const radians = Math.PI / 180
const center = new Vector3(0, -radius, 0)
const oceanId = 'a'.repeat(64)
const streetId = 'b'.repeat(64)
const oldId = 'c'.repeat(64)
const ocean = `/api/simulations/${oceanId}`
const street = `/api/simulations/${streetId}`

function geoRay(longitude: number, latitude: number) {
  // Build the outward unit vector in an unrotated frame, then tilt the whole
  // frame so the reference latitude is directly above the sphere's center.
  const angle = (longitude - 116.32) * radians
  const elevation = latitude * radians
  const up = new Vector3(
    Math.cos(elevation) * Math.sin(angle),
    Math.cos(elevation) * Math.cos(angle),
    -Math.sin(elevation),
  ).applyAxisAngle(new Vector3(1, 0, 0), -8.8 * radians)
  const point = center.clone().addScaledVector(up, radius)
  const camera = point.clone().addScaledVector(up, 420).add(new Vector3(180, 0, 60))
  return new Ray(camera, point.clone().sub(camera).normalize())
}

test('mapPoint inverts the Earth basis for offset rays at the domain corners and interior', () => {
  for (const [lon, lat] of [[116.32, -8.8], [114, -13], [114, -7],
    [121, -13], [121, -7], [118.76747, -11.05531]]) {
    const point = mapPoint(geoRay(lon, lat))
    assert.ok(point)
    assert.ok(Math.abs(point[0] - lon) < 1e-10, `longitude at ${lon}, ${lat}`)
    assert.ok(Math.abs(point[1] - lat) < 1e-10, `latitude at ${lon}, ${lat}`)
  }
})

test('mapPoint returns null when the sphere is outside or behind the ray', () => {
  const camera = new Vector3(0, 420, 0)
  assert.equal(mapPoint(new Ray(camera, new Vector3(1, 0, 0))), null)
  assert.equal(mapPoint(new Ray(camera, new Vector3(0, 1, 0))), null)
})

test('resultURL switches views and replaces only the matching experiment ID', () => {
  const previous = { ocean: `/api/simulations/${oldId}`, street, warning: '' }
  const reachedOcean = new URLSearchParams(resultURL('ocean', oceanId, previous))
  assert.deepEqual(Object.fromEntries(reachedOcean), { ocean: oceanId, street: streetId, view: 'source', t: '0', play: '1' })

  const reachedStreet = new URLSearchParams(resultURL('street', streetId, { ...previous, ocean }))
  assert.deepEqual(Object.fromEntries(reachedStreet), { ocean: oceanId, street: streetId, view: 'street', impact: '1' })
  assert.deepEqual(Object.fromEntries(new URLSearchParams(resultURL('street', streetId, { warning: '' }))),
    { street: streetId, view: 'street', impact: '1' })
})

const localSummary: LocalSummary = {
  parameters: { amplitude: 2.4, duration: 5.3, direction: 0, drawdown: 1 },
  metrics: { roadPeakDepthMeters: 2.9, medianInlandReachMeters: 95.5, maximumInlandReachMeters: 108,
    landBoundaryReached: false, landBoundaryArrivalSeconds: null },
}
const fault = {
  momentMagnitude: 8.2, mode: 'slip', requestedDipDeg: 45, lengthKm: 200, widthKm: 70,
  topDepthKm: 1, strikeDeg: 270, dipDeg: 45, rakeDeg: -70, slipM: 3,
}
const timesS = [0, 45]
const traces: Traces = { timesS, stations: Array.from({ length: 3 }, (_, i) => ({
  id: `s${i}`, name: `Sonda ${i}`, longitude: 116 + i, latitude: -9, depthM: 10,
  etaM: [0, i], arrivalS: 45, peakS: 45, peakM: i,
})) }

function fixture(prefix: string, generated: boolean) {
  const geo = {
    epicenter: [118.76747, -11.05531],
    faultPolygon: [[118, -11], [119, -11], [119, -10], [118, -10]],
  } satisfies Manifest['source']
  const manifest = {
    grid: { west: 114, east: 121, south: -13, north: -7, width: 2, height: 1 },
    eta: { url: prefix + '/eta', scaleM: 0.001, dryValue: -32768, timesS },
    topography: { url: prefix + '/elevation', scaleM: 1 },
    probes: { url: prefix + '/probes' },
    source: generated ? { ...geo, fault } : geo,
  }
  return new Map<string, () => Response>([
    [generated ? prefix + '/manifest.json' : '/sim/h77.json', () => Response.json(manifest)],
    [manifest.eta.url, () => new Response(new Int16Array([0, -32768, 12, -32768]).buffer)],
    [manifest.topography.url, () => new Response(new Int16Array([-10, 10]).buffer)],
    [manifest.probes.url, () => Response.json(traces)],
  ])
}

function mockBrowser(t: TestContext, assets: Map<string, () => Response>) {
  const requested: string[] = []
  const rewritten: string[] = []
  const history = Object.getOwnPropertyDescriptor(globalThis, 'history')
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: { replaceState: (_state: unknown, _title: string, url: string) => rewritten.push(url) },
  })
  t.after(() => {
    if (history) Object.defineProperty(globalThis, 'history', history)
    else Reflect.deleteProperty(globalThis, 'history')
  })
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requested.push(url)
    return assets.get(url)?.() ?? new Response(null, { status: 404 })
  })
  t.mock.method(console, 'warn', () => {})
  return { requested, rewritten }
}

test('valid query IDs load independent ocean and Kuta assets', async t => {
  const assets = fixture(ocean, true)
  assets.set(street + '/summary.json', () => Response.json(localSummary))
  const { requested, rewritten } = mockBrowser(t, assets)
  const query = new URLSearchParams({ ocean: oceanId, street: streetId, view: 'source' })
  const { experiment, replay } = await loadExperiment(query)
  assert.deepEqual(experiment, { ocean, street, local: localSummary, fault, warning: '' })
  assert.deepEqual(Array.from(replay.eta), [0, -32768, 12, -32768])
  assert.deepEqual(Array.from(replay.elevation), [-10, 10])
  assert.deepEqual(replay.traces, traces)
  assert.deepEqual([...requested].sort(), [...assets.keys()].sort())
  assert.deepEqual(rewritten, [])
})

test('malformed query IDs are removed without requesting experiment resources', async t => {
  const assets = fixture('/sim/base', false)
  const { requested, rewritten } = mockBrowser(t, assets)
  const query = new URLSearchParams({ ocean: oceanId.toUpperCase(), street: 'short', view: 'island', t: '25' })
  const { experiment, replay } = await loadExperiment(query)
  assert.equal(experiment.ocean, undefined)
  assert.equal(experiment.street, undefined)
  assert.match(experiment.warning, /caso base per il mare e Kuta/)
  assert.equal(replay.meta.topography.url, '/sim/base/elevation')
  assert.deepEqual([...requested].sort(), [...assets.keys()].sort())
  assert.deepEqual(rewritten, ['?view=island&t=25'])
})

test('unavailable regional result restores the default ocean and preserves the valid Kuta query', async t => {
  const assets = fixture('/sim/base', false)
  assets.set(street + '/summary.json', () => Response.json(localSummary))
  const { requested, rewritten } = mockBrowser(t, assets)
  const query = new URLSearchParams({ ocean: oceanId, street: streetId, view: 'street' })
  const { experiment, replay } = await loadExperiment(query)
  assert.equal(experiment.ocean, undefined)
  assert.equal(experiment.street, street)
  assert.deepEqual(experiment.local, localSummary)
  assert.match(experiment.warning, /caso base per il mare\.$/)
  assert.equal(replay.meta.topography.url, '/sim/base/elevation')
  assert.ok(requested.includes(ocean + '/manifest.json'))
  assert.deepEqual(rewritten, [`?street=${streetId}&view=street`])
})
