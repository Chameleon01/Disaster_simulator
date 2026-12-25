import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import phases from '../src/coast/megaPhases.json'
import {
  lookAtStreet, nearestStreet, streetPosition, streetSpots, timeAtStreet,
  type StreetSpot,
} from '../src/urbanNavigation'

const cities = ['ampenan', 'kuta', 'labuhan', 'lembar', 'tanjung'] as const
const urban = new URL('../public/island/urban/', import.meta.url)
const eastPerDegree = 109995, northPerDegree = 110605
type Grid = { bounds: [number, number, number, number]; dt: number; frames: number }

test('i punti strada coprono le cinque aree con coordinate e tempi locali plausibili', async () => {
  assert.deepEqual(Object.keys(streetSpots).sort(), [...cities])
  for (const city of cities) {
    const { grid } = JSON.parse(await readFile(new URL(`${city}/manifest.json`, urban), 'utf8')) as { grid: Grid }
    const [west, south, east, north] = grid.bounds
    const duration = grid.dt * (grid.frames - 1)
    assert.equal(streetSpots[city].length, 3, city)
    for (const spot of streetSpots[city]) {
      assert.ok(spot.yaw >= 0 && spot.yaw < 360, city)
      assert.ok(spot.tDry >= 18 && spot.tDry <= 300, city)
      assert.ok(spot.t > spot.tDry && spot.t - spot.tDry < 9 && spot.t <= duration, city)
      if (city === 'kuta') {
        assert.ok(spot.x !== undefined && spot.north !== undefined)
        assert.ok(spot.x > west && spot.x < east)
        assert.ok(spot.north > south && spot.north < north)
      } else {
        assert.ok(spot.lon > west && spot.lon < east, city)
        assert.ok(spot.lat > south && spot.lat < north, city)
      }
    }
  }
})

test('la selezione geografica riconosce Kuta e Ampenan nei pressi della costa', () => {
  assert.equal(nearestStreet(116.2797, -8.893), 'kuta')
  assert.equal(nearestStreet(116.0743, -8.57085), 'ampenan')
  for (const city of cities) {
    for (const { lon, lat } of streetSpots[city]) {
      assert.equal(nearestStreet(lon, lat), city)
    }
  }
})

test('le coordinate metriche della baia e quelle WGS84 di Kuta indicano lo stesso tratto di strada', () => {
  for (const spot of streetSpots.kuta) {
    assert.ok(spot.x !== undefined && spot.north !== undefined)
    const [bayLon, bayLat] = streetPosition(spot, true)
    assert.ok(Math.abs((bayLon - 116.28) * eastPerDegree - spot.x) < 1e-6)
    assert.ok(Math.abs((bayLat + 8.899) * northPerDegree - spot.north) < 1e-6)
    const projectionGapM = Math.hypot((bayLon - spot.lon) * eastPerDegree, (bayLat - spot.lat) * northPerDegree)
    assert.ok(projectionGapM < 3)
    assert.deepEqual(streetPosition(spot, false), [spot.lon, spot.lat])
  }
  const ampenan = streetSpots.ampenan[0]
  assert.deepEqual(streetPosition(ampenan, true), [ampenan.lon, ampenan.lat])
})

test('l’inquadratura inoltra punto, azimut e distanza nel sistema della scena', () => {
  type View = Parameters<typeof lookAtStreet>[0]
  type Args = Parameters<View['streetView']>
  const calls: Args[] = []
  const adapter = { urbanBay: true, streetView: (...args: Args) => { calls.push(args) } }
  const view = adapter as unknown as View
  const kuta = streetSpots.kuta[0]
  lookAtStreet(view, kuta, 48, true)
  adapter.urbanBay = false
  lookAtStreet(view, kuta, 1.7)
  assert.deepEqual(calls, [
    [...streetPosition(kuta, true), kuta.yaw, 48, true],
    [kuta.lon, kuta.lat, kuta.yaw, 1.7, false],
  ])
})

test('il replay di strada parte prima dell’arrivo locale, la prova mega usa il proprio orologio', () => {
  for (const city of cities) {
    for (const spot of streetSpots[city]) {
      const lead = spot.tDry - timeAtStreet(spot, false)
      assert.ok(lead >= 18 && lead < 19, city)
    }
  }
  for (const city of ['kuta', 'ampenan'] as const) {
    const spot = streetSpots[city][0]
    assert.equal(timeAtStreet(spot, true), phases.sites[city].arrival - 45)
  }
  const early: StreetSpot = { ...streetSpots.kuta[0], tDry: 12.4 }
  assert.equal(timeAtStreet(early, false), 0)
  assert.equal(timeAtStreet({ ...early, lon: Number.NaN }, true), 0)
})
