import assert from 'node:assert/strict'
import test from 'node:test'
import { assembleCoast } from '../src/coast/index.ts'

const timesS = Array.from({ length: 901 }, (_, i) => i * 5)
const metadata = {
  id: 'coast-north', name: 'Nord offshore', longitude: 116.21, latitude: -8.1,
  sector: 'N' as const, featured: true, rmseM: .12345678, arrivalChangeS: null, crestChangeM: -.2,
  base: { depthM: 120, arrivalS: 40, arrivalSign: 'positive' as const, peakM: 1.2, peakS: 80, troughM: -.4, troughS: 35 },
  fine: { depthM: 120.5, arrivalS: 35, arrivalSign: 'negative' as const, peakM: 1.4, peakS: 75, troughM: -.5, troughS: 30 },
}
const comparison = { schemaVersion: 1 as const, scenarioId: 'H77' as const, seriesSha256: 'a'.repeat(64), stations: [metadata] }
const series = { schemaVersion: 1 as const, scenarioId: 'H77' as const, timesS,
  stations: [{ id: metadata.id, base: timesS.map(t => t / 1000), fine: timesS.map(t => -t / 1000) }] }

test('assembleCoast joins by id, adds full Station shape and rounds values to six decimals', () => {
  const got = assembleCoast(comparison, series)
  assert.deepEqual(got.timesS, timesS)
  assert.equal(got.stations.length, 1)
  const s = got.stations[0]!
  assert.equal(s.rmseM, .123457)
  assert.equal(s.arrivalChangeS, null)
  assert.deepEqual(s.base, { id: metadata.id, name: metadata.name, longitude: metadata.longitude, latitude: metadata.latitude,
    depthM: 120, etaM: series.stations[0]!.base, arrivalS: 40, peakM: 1.2, peakS: 80, troughM: -.4, troughS: 35, arrivalSign: 'positive' })
  assert.equal(s.fine.etaM[900], -4.5)
})

test('rejects invalid time grids, dry stations, incomplete data and nonfinite samples', () => {
  assert.throws(() => assembleCoast(comparison, { ...series, timesS: timesS.slice(1) }), /tempi attesi/)
  assert.throws(() => assembleCoast({ ...comparison, stations: [{ ...metadata, base: { ...metadata.base, depthM: 5 } }] }, series), /acqua profonda/)
  assert.throws(() => assembleCoast(comparison, { ...series, stations: [{ ...series.stations[0]!, fine: timesS.slice(0, -1) }] }), /copertura temporale incompleta/)
  const broken = [...series.stations[0]!.base]; broken[123] = Number.NaN
  assert.throws(() => assembleCoast(comparison, { ...series, stations: [{ ...series.stations[0]!, base: broken }] }), /numero finito/)
})

test('rejects missing or extra ids, invalid metadata and unsupported schemas', () => {
  assert.throws(() => assembleCoast(comparison, { ...series, stations: [] }), /serie assente/)
  assert.throws(() => assembleCoast(comparison, { ...series, stations: [...series.stations, { ...series.stations[0]!, id: 'extra' }] }), /copertura.*non coincide/)
  assert.throws(() => assembleCoast({ ...comparison, schemaVersion: 2 as 1 }, series), /non compatibile/)
  assert.throws(() => assembleCoast({ ...comparison, stations: [{ ...metadata, sector: 'Q' as 'N' }] }, series), /settore non valido/)
})
