export type IslandFieldStats = { wetAreaKm2: number; maxDepthM: number }
export type IslandField = {
  width: number
  height: number
  bounds: [number, number, number, number]
  stepS: number
  frames: number
  sea: Int16Array
  mask: Uint8Array
  indices: Uint32Array
  depth: Uint16Array
  stats: IslandFieldStats[]
  outer?: { width: number; height: number; bounds: [number, number, number, number]; stepS: number; frames: number; scaleM: number; sentinel: number; eta: Int16Array }
  beachIds?: Uint32Array
  beachDepth?: Uint16Array
  elevation?: Uint16Array
  arrival?: Uint16Array
  fineIds?: Uint32Array
  fineEta?: Int16Array
  beachBed?: Uint16Array
  landFlow?: Int8Array
  seaFlow?: Int8Array
  beachCount?: number
}

type FileRef = { file: string; sha256: string }
type Manifest = {
  schemaVersion: number; width: number; height: number; bounds: number[]; stepS: number; frames: number
  landCount: number; stats: IslandFieldStats[]
  files: { sea: FileRef; mask: FileRef; indices: FileRef; depth: FileRef; outer?: FileRef; beachIds?: FileRef; beachDepth?: FileRef; beachBed?: FileRef; landFlow?: FileRef; seaFlow?: FileRef; elevation?:FileRef; arrival?:FileRef; fineIds?:FileRef; fineEta?:FileRef }
  outerGrid?: { width: number; height: number; bounds: number[]; stepS: number; frames: number; scaleM: number; sentinel: number }
  beachCount?: number
}

function fail(message: string): never { throw new Error(`Campo isola non valido: ${message}`) }
const integer = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function validateManifest(value: unknown): Manifest {
  if (!value || typeof value !== 'object') fail('manifesto assente o non leggibile')
  const m = value as Partial<Manifest>
  if (m.schemaVersion !== 1) fail('schema non supportato')
  if (!integer(m.width, 1) || !integer(m.height, 1) || !integer(m.frames, 1) || !integer(m.landCount)) fail('dimensioni non valide')
  if (!finite(m.stepS) || m.stepS <= 0) fail('passo temporale non valido')
  const bounds = m.bounds
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(finite) || !(bounds[0]! < bounds[2]! && bounds[1]! < bounds[3]!)) fail('bounds non validi')
  if (m.width !== 1200 || m.height !== 1040 || bounds[0] !== 115.72 || bounds[1] !== -9.095 || bounds[2] !== 116.82 || bounds[3] !== -8.14) fail('griglia o bounds inattesi')
  if (!Array.isArray(m.stats) || m.stats.length !== m.frames || !m.stats.every(s => s && finite(s.wetAreaKm2) && s.wetAreaKm2 >= 0 && finite(s.maxDepthM) && s.maxDepthM >= 0)) fail('statistiche incomplete o non valide')
  if (!m.files || !['sea', 'mask', 'indices', 'depth'].every(k => {
    const f = (m.files as Record<string, unknown>)[k] as Partial<FileRef> | undefined
    return !!f && typeof f.file === 'string' && f.file.length > 0 && /^[a-f\d]{64}$/i.test(f.sha256 ?? '')
  })) fail('riferimenti ai file non validi')
  if (m.landCount > m.width * m.height) fail('landCount oltre la griglia')
  const files = m.files as Manifest['files'] | undefined
  if (files?.outer || m.outerGrid || files?.beachIds || files?.beachDepth || m.beachCount !== undefined) {
    const g = m.outerGrid
    if (!g || !integer(g.width, 1) || !integer(g.height, 1) || !integer(g.frames, 1) || !finite(g.stepS) || g.stepS <= 0 || !finite(g.scaleM) || !finite(g.sentinel) || !Array.isArray(g.bounds) || g.bounds.length !== 4 || !g.bounds.every(finite) || !(g.bounds[0]! < g.bounds[2]! && g.bounds[1]! < g.bounds[3]!)) fail('outerGrid non valido')
    if (g.width !== 320 || g.height !== 280 || g.frames !== m.frames || g.stepS !== 20 || g.scaleM !== .01 || g.sentinel !== -32768 || g.bounds.join(',') !== '112,-13.5,120,-6.5') fail('outerGrid inatteso')
    if (!files?.outer || !files.beachIds || !files.beachDepth || !integer(m.beachCount) || m.beachCount > m.width * m.height) fail('riferimenti outer/battigia non validi')
  }
  return m as Manifest
}

async function getBytes(url: string, expectedHash: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) fail(`impossibile leggere ${url} (${response.status})`)
  let bytes = new Uint8Array(await response.arrayBuffer())
  const hasGzipHeader = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
  if (hasGzipHeader) {
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const actual = [...digest].map(b => b.toString(16).padStart(2, '0')).join('')
      if (actual.toLowerCase() !== expectedHash.toLowerCase()) fail(`SHA-256 errato per ${url}`)
    }
    if (typeof DecompressionStream === 'undefined') fail(`gzip non supportato per ${url}`)
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  }
  // Fetch implementations commonly decode Content-Encoding:gzip before exposing the body.
  // Hashing is only meaningful for the compressed bytes when those bytes are still available.
  return bytes
}

function view<T extends Int8Array | Int16Array | Uint8Array | Uint32Array | Uint16Array>(bytes: Uint8Array, Type: { new(buffer: ArrayBuffer): T; BYTES_PER_ELEMENT: number }, count: number, label: string): T {
  const expected = count * Type.BYTES_PER_ELEMENT
  if (bytes.byteLength !== expected) fail(`${label}: lunghezza ${bytes.byteLength}, attesa ${expected}`)
  const aligned = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer : bytes.slice().buffer
  return new Type(aligned)
}

export async function loadIslandField(scenario: 'island' | 'mega' = 'island'): Promise<IslandField> {
  const root = '/coast/' + scenario + '/'
  const response = await fetch(root + 'manifest.json')
  if (!response.ok) fail(`manifesto non disponibile (${response.status})`)
  let raw: unknown
  try { raw = await response.json() } catch { fail('manifesto JSON malformato') }
  const m = validateManifest(raw)
  const surface = [m.files.elevation, m.files.arrival, m.files.fineIds, m.files.fineEta]
  if (surface.some(Boolean) && !surface.every(f => f && /^[a-z0-9.-]+$/.test(f.file) && /^[a-f0-9]{64}$/i.test(f.sha256))) fail('asset della superficie incompleti')
  const [seaB, maskB, indicesB, depthB, outerB, beachIdsB, beachDepthB, beachBedB, seaFlowB, landFlowB, elevationB, arrivalB, fineIdsB, fineEtaB] = await Promise.all([
    getBytes(root + m.files.sea.file, m.files.sea.sha256),
    getBytes(root + m.files.mask.file, m.files.mask.sha256),
    getBytes(root + m.files.indices.file, m.files.indices.sha256),
    getBytes(root + m.files.depth.file, m.files.depth.sha256),
    m.files.outer ? getBytes(root + m.files.outer.file, m.files.outer.sha256) : Promise.resolve(null),
    m.files.beachIds ? getBytes(root + m.files.beachIds.file, m.files.beachIds.sha256) : Promise.resolve(null),
    m.files.beachDepth ? getBytes(root + m.files.beachDepth.file, m.files.beachDepth.sha256) : Promise.resolve(null),
    m.files.beachBed ? getBytes(root + m.files.beachBed.file, m.files.beachBed.sha256) : null,
    m.files.seaFlow ? getBytes(root + m.files.seaFlow.file, m.files.seaFlow.sha256) : null,
    m.files.landFlow ? getBytes(root + m.files.landFlow.file, m.files.landFlow.sha256) : null,
    ...surface.map(f => f ? getBytes(root + f.file, f.sha256) : null),
  ])
  const sea = view(seaB, Int16Array, m.frames * (m.width / 4) * (m.height / 4), 'sea')
  const mask = view(maskB, Uint8Array, m.width * m.height, 'mask')
  if (mask.some(v => v > 2)) fail('valore mask fuori intervallo')
  if (indicesB.byteLength % 4 !== 0) fail('indices: lunghezza non multipla di 4')
  const indices = view(indicesB, Uint32Array, indicesB.byteLength / 4, 'indices')
  if (indices.length !== m.landCount) fail('indices non coincide con landCount')
  let previous = -1
  for (const index of indices) {
    if (index >= mask.length || index <= previous || mask[index] !== 1) fail('indices non ordinati, duplicati o non corrispondenti alla terra Lombok')
    previous = index
  }
  const depth = view(depthB, Uint16Array, m.frames * m.landCount, 'depth')
  let outer: IslandField['outer'], beachIds: Uint32Array | undefined, beachDepth: Uint16Array | undefined
  if (m.outerGrid) {
    if (!outerB || !beachIdsB || !beachDepthB || !integer(m.beachCount)) fail('asset battigia o outer assente')
    const g = m.outerGrid
    outer = { width: g.width, height: g.height, bounds: g.bounds as [number, number, number, number], stepS: g.stepS, frames: g.frames, scaleM: g.scaleM, sentinel: g.sentinel, eta: view(outerB, Int16Array, g.frames * g.width * g.height, 'outer') }
    beachIds = view(beachIdsB, Uint32Array, m.beachCount, 'beachIds')
    let prev = -1
    for (const i of beachIds) { if (i >= m.width * m.height || i <= prev || mask[i] !== 0) fail('beachIds non ordinati o non marini'); prev = i }
    beachDepth = view(beachDepthB, Uint16Array, m.frames * m.beachCount, 'beachDepth')
  }
  const beachBed = beachBedB && beachIds ? view(beachBedB, Uint16Array, beachIds.length, 'beachBed') : undefined
  const seaFlow = seaFlowB ? view(seaFlowB, Int8Array, sea.length * 2, 'seaFlow') : undefined
  const landFlow = landFlowB ? view(landFlowB, Int8Array, m.landCount * 2 * m.frames, 'landFlow') : undefined
  const elevation = elevationB ? view(elevationB, Uint16Array, mask.length, 'elevation') : undefined
  const arrival = arrivalB ? view(arrivalB, Uint16Array, mask.length, 'arrival') : undefined
  const fineIds = fineIdsB ? view(fineIdsB, Uint32Array, fineIdsB.length / 4, 'fineIds') : undefined
  const fineEta = fineEtaB && fineIds ? view(fineEtaB, Int16Array, fineIds.length * m.frames, 'fineEta') : undefined
  if (fineIds?.some((id, i) => mask[id] !== 0 || i > 0 && id <= fineIds[i-1])) fail('fascia marina non valida')
  return { landFlow, elevation, arrival, fineIds, fineEta, beachBed, seaFlow, width: m.width, height: m.height, bounds: m.bounds as IslandField['bounds'], stepS: m.stepS, frames: m.frames, sea, mask, indices, depth, stats: m.stats, outer, beachIds, beachDepth, beachCount: m.beachCount }
}
