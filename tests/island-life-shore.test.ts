import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {furnitureLayout, furnitureOccupied} from '../src/island/district/props'
import {districtScale} from '../src/island/district/source'
import type {District} from '../src/island/district/types'
import {makePath, pointAt} from '../src/island/life/paths'
import {shoreRoads} from '../src/island/life/shore'
import {waveCamera, waveDistrict} from '../src/waveCamera'

function coast(): District {
  return {
    root: new T.Group(), site: 'lombok', bay: false, houses: [],
    center: {x: 0, z: 0}, origin: {x: 119, z: 5750}, target: new T.Vector3(), camera: new T.Vector3(),
    roads: [{line: [{x: -145, z: 0}, {x: 145, z: 0}], width: 8}],
    ground: (_x, z) => Math.max(0, (28 - z) * .05), land: (_x, z) => z <= 28, occupied: () => false,
    sample() { throw Error('I percorsi asciutti non dipendono dal tempo del replay') },
    signal: new AbortController().signal,
  }
}

test('beach paths use the actual lounge groups and remain on clear sand along both shoulders', () => {
  const d = coast()
  const roads = shoreRoads(d)
  const loungers = furnitureLayout(d).filter(p => p.kind === 'lounger')
  assert.ok(roads.length > 0)
  assert.equal(new Set(roads.map(r => r.id)).size, roads.length)
  for (const road of roads) {
    assert.equal(road.shore, true)
    const path = makePath(road)!
    assert.ok(path.length >= 20 && path.length <= 32)
    const center = pointAt(path, path.length * .5, 0)
    assert.ok(loungers.some(p => Math.hypot(p.x - center.x, p.z - center.z) < 9))
    for (let i = 0; i <= 64; i++) for (const side of [-1, 0, 1]) {
      const {x, z} = pointAt(path, path.length * i / 64, side)
      assert.ok(d.land(x, z) && d.ground(x, z) >= .13)
      assert.ok(z > 4 && !furnitureOccupied(d, x, z, .25))
    }
  }
  d.target.set(77, 1, 30)
  d.camera.set(100, 48, 29)
  assert.deepEqual(shoreRoads(d), roads)
})

function waveFixture(lon: number, lat: number): District {
  const d = coast(), {east, north} = districtScale(lat)
  d.site = 'mega'
  d.origin = {x: (lon - 116.28) * east, z: (-8.899 - lat) * north}
  d.roads = []
  d.ground = () => 3
  d.land = () => true
  d.occupied = (_x, _z, margin = 0) => margin > 1 // Keep this fixture free of palms.
  return d
}

test('east Kuta reserve routes survive a seek or centre swap and enter the follow-wave shot', () => {
  const build = (lon: number, lat: number, t: number) => {
    const d = waveFixture(lon, lat), {east, north} = districtScale(lat)
    const cue = waveCamera(t)
    d.target.set((cue.lon - lon) * east, 0, (lat - cue.lat) * north)
    return shoreRoads(d).map(r => ({id: r.id, points: r.points.map(p => [
      Number((lon + p.x / east).toFixed(7)), Number((lat - p.z / north).toFixed(7)),
    ])}))
  }
  const {lon, lat} = waveDistrict
  const routes = build(lon, lat, 680)
  assert.deepEqual(routes.map(r => r.id), ['shore:wave-sand', 'shore:wave-backshore'])
  assert.deepEqual(build(lon, lat, 725), routes)
  assert.deepEqual(build(lon + .00017, lat - .00012, 700), routes)

  const distance = (route: typeof routes[number], t: number) => {
    const cue = waveCamera(t), {east, north} = districtScale(cue.lat)
    const [x, y] = route.points[1]
    return Math.hypot((x - cue.lon) * east, (y - cue.lat) * north)
  }
  assert.ok(distance(routes[0], 690) < 88)
  assert.ok(distance(routes[1], 720) < 25)
  assert.equal(waveCamera(720).range, 88)
})

test('wet masks, structures and cancelled districts can exclude beach paths', () => {
  const {lon, lat} = waveDistrict
  assert.deepEqual(shoreRoads({...waveFixture(lon, lat), land: () => false}), [])
  assert.deepEqual(shoreRoads({...waveFixture(lon, lat), occupied: () => true}), [])
  assert.deepEqual(shoreRoads({...coast(), signal: AbortSignal.abort()}), [])
})
