import type { Station } from '../data'

export type CoastSector = 'N' | 'E' | 'S' | 'W'
type Solution = Station & { troughM: number; troughS: number; arrivalSign: 'positive' | 'negative' | null }
type StationSummary = Pick<Solution, 'depthM' | 'arrivalS' | 'arrivalSign' | 'peakM' | 'peakS' | 'troughM' | 'troughS'>

export type CoastStation = {
  id: string
  name: string
  longitude: number
  latitude: number
  sector: CoastSector
  featured: boolean
  base: Solution
  fine: Solution
  rmseM: number
  arrivalChangeS: number | null
  crestChangeM: number
}
export type CoastReplay = { timesS: number[]; stations: CoastStation[] }

type ComparisonStation = Omit<CoastStation, 'base' | 'fine'> & {
  base: StationSummary
  fine: StationSummary
}
type Comparison = { schemaVersion: 1; scenarioId: 'H77'; seriesSha256: string; stations: ComparisonStation[] }
type Series = { schemaVersion: 1; scenarioId: 'H77'; timesS: number[]; stations: { id: string; base: number[]; fine: number[] }[] }

function fail(message: string): never { throw new Error(`Costa H77: ${message}`) }
const finite = (value: unknown, label: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} deve essere un numero finito`)
  return round(value)
}
const round = (value: number) => Math.round((value + Number.EPSILON) * 1e6) / 1e6
const nullableFinite = (value: unknown, label: string): number | null => value === null ? null : finite(value, label)

function validateStationMeta(s: ComparisonStation, label: string) {
  if (!s || typeof s !== 'object') fail(`${label} mancante`)
  if (typeof s.id !== 'string' || !s.id || typeof s.name !== 'string' || !s.name) fail(`${label}: id o nome mancante`)
  const lon = finite(s.longitude, `${label}.longitude`)
  const lat = finite(s.latitude, `${label}.latitude`)
  if (lon < 114 || lon >= 121 || lat <= -13 || lat > -7) fail(`${label} fuori dalla griglia H77`)
  if (!['N', 'E', 'S', 'W'].includes(s.sector)) fail(`${label}: settore non valido`)
  if (typeof s.featured !== 'boolean') fail(`${label}.featured non valido`)
  if (finite(s.rmseM, `${label}.rmseM`) < 0) fail(`${label} scarto negativo`)
  nullableFinite(s.arrivalChangeS, `${label}.arrivalChangeS`)
  finite(s.crestChangeM, `${label}.crestChangeM`)
  for (const key of ['base', 'fine'] as const) {
    const m = s[key]
    if (!m || typeof m !== 'object') fail(`${label}.${key} mancante`)
    if (!(finite(m.depthM, `${label}.${key}.depthM`) > 5)) fail(`${label}.${key} non è in acqua profonda (>5 m)`)
    for (const t of [m.peakS, m.troughS, m.arrivalS]) {
      if (t !== null && (!Number.isInteger(t) || t < 0 || t > 4500 || t % 5)) fail(`${label} tempo fuori griglia`)
    }
    if ((m.arrivalS === null) !== (m.arrivalSign === null) || (m.arrivalS ?? 0) > 4470)
      fail(`${label} arrivo incompatibile con la soglia persistente`)
    for (const field of ['peakM', 'peakS', 'troughM', 'troughS'] as const) finite(m[field], `${label}.${key}.${field}`)
    if (!['positive', 'negative', null].includes(m.arrivalSign)) fail(`${label}.${key}.arrivalSign non valido`)
  }
}

export function assembleCoast(comparison: Comparison, series: Series): CoastReplay {
  if (comparison?.schemaVersion !== 1 || comparison.scenarioId !== 'H77') fail('manifesto comparison non compatibile')
  if (series?.schemaVersion !== 1 || series.scenarioId !== 'H77') fail('manifesto series non compatibile')
  if (!Array.isArray(comparison.stations) || !comparison.stations.length || !Array.isArray(series.stations)) fail('elenco sonde mancante')
  if (typeof comparison.seriesSha256 !== 'string' || !/^[a-f\d]{64}$/i.test(comparison.seriesSha256)) fail('hash SHA-256 non valido')
  const times = series.timesS
  if (!Array.isArray(times) || times.length !== 901 || times.some((t, i) => !Number.isFinite(t) || t !== i * 5)) fail('tempi attesi da 0 a 4500 s a intervalli di 5 s')
  const byId = new Map<string, Series['stations'][number]>()
  for (const row of series.stations) {
    if (!row || typeof row.id !== 'string' || !row.id || byId.has(row.id)) fail('id duplicato o non valido nelle serie')
    byId.set(row.id, row)
  }
  const ids = new Set<string>()
  const stations = comparison.stations.map((meta, index): CoastStation => {
    validateStationMeta(meta, `sonda ${index + 1}`)
    if (ids.has(meta.id)) fail(`id duplicato ${meta.id}`)
    ids.add(meta.id)
    const row = byId.get(meta.id)
    if (!row) fail(`serie assente per ${meta.id}`)
    const values = (input: unknown, label: string) => {
      if (!Array.isArray(input) || input.length !== times.length) fail(`${label}: copertura temporale incompleta`)
      return input.map((v, i) => finite(v, `${label}[${i}]`))
    }
    const make = (key: 'base' | 'fine'): CoastStation['base'] => {
      const info = meta[key]
      return {
        id: meta.id, name: meta.name, longitude: meta.longitude, latitude: meta.latitude,
        depthM: round(info.depthM), etaM: values(row[key], `${meta.id}.${key}`), arrivalS: info.arrivalS === null ? null : round(info.arrivalS),
        peakM: round(info.peakM), peakS: round(info.peakS), troughM: round(info.troughM), troughS: round(info.troughS), arrivalSign: info.arrivalSign,
      }
    }
    return { id: meta.id, name: meta.name, longitude: meta.longitude, latitude: meta.latitude, sector: meta.sector, featured: meta.featured,
      base: make('base'), fine: make('fine'), rmseM: round(meta.rmseM), arrivalChangeS: nullableFinite(meta.arrivalChangeS, `${meta.id}.arrivalChangeS`), crestChangeM: round(meta.crestChangeM) }
  })
  if (byId.size !== ids.size || [...byId.keys()].some(id => !ids.has(id))) fail('la copertura delle sonde comparison/series non coincide')
  return { timesS: times.map(round), stations }
}

async function readJson<T>(url: string): Promise<{ value: T; bytes: ArrayBuffer }> {
  const response = await fetch(url)
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) fail(`risorsa non disponibile: ${url}`)
  const bytes = await response.arrayBuffer()
  try { return { value: JSON.parse(new TextDecoder().decode(bytes)) as T, bytes } }
  catch { return fail(`JSON non valido: ${url}`) }
}

export async function loadCoast(): Promise<CoastReplay> {
  const [comparison, series] = await Promise.all([
    readJson<Comparison>('/coast/comparison.json'), readJson<Series>('/coast/series.json'),
  ])
  if (globalThis.isSecureContext && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', series.bytes)
    const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
    if (hash.toLowerCase() !== comparison.value.seriesSha256.toLowerCase()) fail('hash SHA-256 di series non coincide')
  }
  return assembleCoast(comparison.value, series.value)
}
