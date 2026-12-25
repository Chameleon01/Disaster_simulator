import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { assembleCoast } from '../src/coast/index.ts'

const read = (path: string) => readFileSync(new URL('../public/' + path, import.meta.url))
const hash = (path: string) => createHash('sha256').update(read(path)).digest('hex')
const summary = JSON.parse(read('coast/comparison.json').toString())
const series = JSON.parse(read('coast/series.json').toString())
const replay = JSON.parse(read('sim/h77.json').toString())

test('three GeoClaw solutions share 24 offshore locations and a full 75-minute window', () => {
  assert.equal(hash('coast/series.json'), summary.seriesSha256)
  assert.equal(hash('sim/h77.json'), summary.referenceSha256)
  assert.equal(summary.referenceRunId, replay.run_id)
  const result = assembleCoast(summary, series)
  assert.equal(result.stations.length, 24)
  const featured = result.stations.filter(s => s.featured)
  assert.equal(featured.length, 10)
  assert.deepEqual(new Set(featured.map(s => s.sector)), new Set(['N','E','S','W']))
  for (const key of ['base', 'fine', 'bathy']) {
    assert.ok(summary.runs[key].maxCflFromLog <= .95)
    for (const row of summary.stations) {
      const values: number[] = series.stations.find((s: {id: string}) => s.id === row.id)[key]
      assert.equal(values.length, 901)
      assert.ok(values.every(Number.isFinite))
      const info = row[key]
      assert.ok(info.minSupportHM > 5 && info.depthM > 5)
      assert.equal(Math.max(...values), info.peakM)
      assert.equal(Math.min(...values), info.troughM)
      assert.equal(values.indexOf(info.peakM) * 5, info.peakS)
      assert.equal(values.indexOf(info.troughM) * 5, info.troughS)
      // Integer micrometres avoid a false miss at exactly 5 cm.
      const departure = values.map(v => Math.round((v - values[0]) * 1e6))
      const first = departure.findIndex((d, i) => i + 6 < values.length
        && departure.slice(i, i + 7).every(v => v * Math.sign(d) >= 50000))
      assert.equal(info.arrivalS, first === -1 ? null : first * 5)
      assert.equal(info.arrivalSign, first === -1 ? null : departure[first] > 0 ? 'positive' : 'negative')
    }
  }
})

test('all 2424 base samples coincide with wet H77 pixels within half a quantum', () => {
  const field = gunzipSync(read('sim/h77-eta.i16.gz'))
  const bed = gunzipSync(read('sim/h77-elevation.i16.gz'))
  const {width, height, west, north} = replay.grid
  assert.equal(hash('sim/h77-eta.i16.gz'), replay.eta.sha256)
  const {stations} = assembleCoast(summary, series)
  const pixels = new Set<number>()
  for (const s of stations) {
    const row = Math.floor((north - s.latitude) * 60)
    const col = Math.floor((s.longitude - west) * 60)
    const cell = row * width + col
    pixels.add(cell)
    assert.ok(Math.abs(bed.readInt16LE(cell * 2) + s.base.depthM) <= .501)
    for (let i = 0; i < replay.eta.timesS.length; i++) {
      const raw = field.readInt16LE((i * width * height + cell) * 2)
      assert.notEqual(raw, replay.eta.dryValue)
      const eta = s.base.etaM[replay.eta.timesS[i] / 5]
      assert.ok(Math.abs(raw * replay.eta.scaleM - eta) <= .002501, s.id)
    }
    const rmse = Math.sqrt(s.fine.etaM.reduce((sum, v, i) => sum + (v - s.base.etaM[i]) ** 2, 0) / 901)
    assert.ok(Math.abs(s.rmseM - rmse) <= 5.01e-7)
    assert.ok(Math.abs(s.crestChangeM - (s.fine.peakM - s.base.peakM)) < 1e-6)
    assert.equal(s.arrivalChangeS, s.fine.arrivalS === null || s.base.arrivalS === null
      ? null : s.fine.arrivalS - s.base.arrivalS)
  }
  assert.equal(pixels.size, 24)
})
