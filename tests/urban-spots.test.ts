import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import points from '../src/urbanSpots.json'

type ReplayManifest = {
  grid: {
    id: string
    bounds: [number, number, number, number]
    crs: string
    dt: number
    frames: number
  }
  events: [string, number][]
}

const sites = ['ampenan', 'kuta', 'labuhan', 'lembar', 'tanjung'] as const
const urban = new URL('../public/island/urban/', import.meta.url)

test('i punti pubblicati coprono esattamente le cinque simulazioni urbane locali', () => {
  assert.deepEqual(Object.keys(points).sort(), [...sites])
  for (const site of sites) assert.equal(points[site].length, 3, site)
})

for (const site of sites) {
  test(`${site}: i punti appartengono al dominio urbano e agli eventi del replay locale`, async () => {
    const manifest = JSON.parse(await readFile(new URL(`${site}/manifest.json`, urban), 'utf8')) as ReplayManifest
    const { grid, events } = manifest
    assert.equal(grid.id, site)
    assert.equal(grid.crs, site === 'kuta' ? 'bay' : 'lonlat')
    const duration = grid.dt * (grid.frames - 1)
    assert.equal(duration, 480)

    const [x0, y0, x1, y1] = grid.bounds
    // Kuta stores the bounds in local metres. The camera and this plausibility
    // check use the same local conversion from geographic coordinates.
    const [west, south, east, north] = site === 'kuta'
      ? [116.28 + x0 / 109995, -8.899 + y0 / 110605, 116.28 + x1 / 109995, -8.899 + y1 / 110605]
      : [x0, y0, x1, y1]
    const eventTimes = new Set(events.map(([, time]) => time))
    let previous = -Infinity
    for (const point of points[site]) {
      assert.deepEqual(Object.keys(point).sort(), ['lat', 'lon', 't'])
      assert.ok(point.lon > west && point.lon < east, `longitudine ${point.lon}`)
      assert.ok(point.lat > south && point.lat < north, `latitudine ${point.lat}`)
      assert.ok(point.t >= 0 && point.t <= duration, `tempo ${point.t}`)
      assert.ok(eventTimes.has(point.t), `cedimento locale a ${point.t} s`)
      assert.ok(previous < point.t, 'ordine cronologico')
      previous = point.t
    }
  })
}
