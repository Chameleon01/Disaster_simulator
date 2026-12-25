import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer, type ViteDevServer } from 'vite'
import type { Flight as FlightView } from '../src/flight'
import { lookAtStreet, streetSpots } from '../src/urbanNavigation'

let server: ViteDevServer
let Flight: typeof FlightView
const viewport = globalThis as typeof globalThis & { innerWidth: number; innerHeight: number }

before(async () => {
  viewport.innerWidth = 1280
  viewport.innerHeight = 800
  server = await createServer({
    configFile: false, appType: 'custom', logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  const module = await server.ssrLoadModule('/src/flight.ts') as typeof import('../src/flight')
  Flight = module.Flight
})

after(async () => {
  await server?.close()
  Reflect.deleteProperty(viewport, 'innerWidth')
  Reflect.deleteProperty(viewport, 'innerHeight')
})

const separation = (a: { lon: number; lat: number }, b: { lon: number; lat: number }) =>
  Math.hypot((a.lon - b.lon) * 109995, (a.lat - b.lat) * 110605)

test('Mega lifts off before moving from Ampenan to Kuta and reaches street level within two seconds', () => {
  const flight = new Flight()
  flight.urban = true
  flight.urbanBay = false
  flight.islandMinimum = 1.7
  const from = streetSpots.ampenan[0], to = streetSpots.kuta[0]
  const dt = 1 / 60
  lookAtStreet(flight, from, 1.7, true)
  flight.advance(dt, false, false)
  assert.ok(flight.onFoot)
  assert.ok(separation(flight, from) < .05)

  lookAtStreet(flight, to, 1.7)
  assert.ok(flight.inTransit)
  let frames = 0, peakRange = 0, crossed = false
  while (flight.inTransit && frames < 120) {
    flight.advance(dt, false, false)
    frames++
    peakRange = Math.max(peakRange, flight.range)
    const endpointDistance = Math.min(separation(flight, from), separation(flight, to))
    if (flight.nearDistrict) {
      assert.ok(endpointDistance < 5, `street-level detail away from both endpoints at frame ${frames}`)
    }
    if (endpointDistance > 25) {
      crossed = true
      const heightAboveTarget = flight.range * Math.cos(flight.tilt * Math.PI / 180)
      assert.ok(heightAboveTarget > 50, `camera crossed below the roofs at frame ${frames}`)
    }
  }

  assert.ok(crossed && peakRange > 10_000, 'the flight crosses the island above the neighbourhoods')
  assert.equal(flight.inTransit, false)
  assert.ok(frames * dt <= 2)
  assert.equal(flight.range, 1.7)
  assert.ok(flight.onFoot)
  assert.ok(separation(flight, to) < .05)
})
