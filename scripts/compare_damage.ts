import { readFileSync } from 'node:fs'
import { endianness } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { assess, factors, frames, sampleDt, type Report } from '../src/structures/response.ts'
import { cols, hydraulics, rows, velocityCols } from '../src/street/hydraulics.ts'

type Coupling = {
  resistance: number
  onsets: (number | null)[]
  openings: (number | null)[]
}
type Summary = {
  parameters: { amplitude: number; resistance?: number }
  frameCount: number
  frameIntervalSeconds: number
  flowGrid?: { width: number; height: number; minZ: number }
  coupling?: Coupling
  metrics: {
    roadPeakDepthMeters: number
    maximumInlandReachMeters: number
    landBoundaryReached: boolean
  }
}

const historical = fileURLToPath(new URL('../public/street', import.meta.url))
const standard = join(historical, 'coupled')
// The original public files represent the 2.4 m bore with permanently rigid footprints.
const historicalAmplitude = 2.4
const resistanceLabels = ['−25%', 'Base', '+25%']
const decimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 })
const depthDecimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3 })

function fmt(value: number | null) {
  return value === null ? '—' : decimal.format(value)
}

function field(path: string, samples: number) {
  const expected = samples * Int16Array.BYTES_PER_ELEMENT
  const bytes = gunzipSync(readFileSync(path), { maxOutputLength: expected })
  if (bytes.length !== expected) throw new Error(`Dimensione binaria non valida: ${path}`)
  if (endianness() === 'BE') bytes.swap16()
  return new Int16Array(bytes.buffer, bytes.byteOffset, samples)
}

function loadCase(path: string) {
  const original = path === historical
  const summary = original ? undefined : JSON.parse(readFileSync(join(path, 'summary.json'), 'utf8')) as Summary
  const amplitude = original ? historicalAmplitude : summary?.parameters.amplitude
  if (typeof amplitude !== 'number' || !Number.isFinite(amplitude)) throw new Error('Ampiezza dell’onda mancante')
  if (summary && (summary.frameCount !== frames || summary.frameIntervalSeconds !== sampleDt)) {
    throw new Error('Campionamento temporale non compatibile')
  }

  const coupling = summary?.coupling
  if (path === standard && !coupling) throw new Error('Metadati di accoppiamento mancanti')
  const velocityRows = coupling ? 139 : 129
  const grid = summary?.flowGrid
  if ((coupling && !grid) || (grid && (grid.width !== velocityCols || grid.height !== velocityRows
    || grid.minZ !== 121 - velocityRows))) {
    throw new Error('Griglia di velocità incompatibile con il tipo di idraulica')
  }
  const bore = field(join(path, 'bore.i16.gz'), cols * rows * (frames + 1))
  const flow = field(join(path, 'flow.i16.gz'), velocityCols * velocityRows * frames * 2)
  const model = hydraulics(bore, flow)
  const reach = model.gauge((frames - 1) * sampleDt).reach
  const roadPeak = Math.max(...Array.from({ length: frames }, (_, i) => model.flowAt(0, 0, i * sampleDt).h))
  if (summary && (Math.abs(summary.metrics.roadPeakDepthMeters - roadPeak) > .0005
    || summary.metrics.maximumInlandReachMeters !== reach)) {
    throw new Error('Il riepilogo non corrisponde ai campi idraulici')
  }

  const landBoundary = model.edge.some(row => row === 0)
  if (summary && summary.metrics.landBoundaryReached !== landBoundary) {
    throw new Error('Il fronte al bordo terrestre non corrisponde al riepilogo')
  }
  const reports = assess(model.flowAt)
  const resistanceIndex = coupling ? factors.findIndex(factor => factor === coupling.resistance) : 1
  if (coupling) {
    if (resistanceIndex < 0 || summary?.parameters.resistance !== coupling.resistance) {
      throw new Error('Fattore di resistenza incompatibile con l’accoppiamento')
    }
    verifyCoupling(coupling, reports, resistanceIndex)
  }
  const token = relative(process.cwd(), path)
  const label = token.replace(/(^|\/)([a-f\d]{64})$/i, (_, prefix, id) => `${prefix}${id.slice(0, 12)}…`)
  return { label, amplitude, reports, reach, roadPeak, landBoundary, coupling, resistanceIndex }
}

function verifyCoupling(coupling: Coupling, reports: Report[], resistanceIndex: number) {
  if (coupling.onsets.length !== reports.length || coupling.openings.length !== reports.length) {
    throw new Error('Numero di lotti incompatibile con il modello strutturale')
  }
  for (const report of reports) {
    const onset = coupling.onsets[report.id], opening = coupling.openings[report.id]
    const replayOnset = report.runs[resistanceIndex].onset
    if (replayOnset === null && onset === null && opening === null) continue
    if (replayOnset === null || onset === null || opening === null || !Number.isFinite(onset)
      || Math.abs(onset - replayOnset) > 1e-6 || opening % sampleDt !== 0
      || opening < onset || opening - onset >= sampleDt) {
      throw new Error(`Sequenza di cedimento e apertura incompatibile al lotto ${report.id + 1}`)
    }
  }
}

function median(ordered: number[]) {
  if (!ordered.length) return null
  const middle = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2
}

function centralExample(reports: Report[], resistanceIndex: number) {
  const central = reports.filter(report => Math.abs(report.x) <= 30)
  const failed = central.filter(report => report.runs[resistanceIndex].onset !== null)
  return failed.sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0]
    ?? central.sort((a, b) => b.peak - a.peak)[0]
}

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('Uso: node --import tsx scripts/compare_damage.ts [CARTELLA ...]')
  console.log('Include il replay accoppiato public/street/coupled e il riferimento storico a barriera fissa public/street.')
  console.log('Ogni cartella aggiunta richiede summary.json, bore.i16.gz e flow.i16.gz.')
  process.exit(0)
}

const hydraulicRows = []
const coupledRows = []
const fixedRows = []
const centralRows = []
for (const path of new Set([standard, historical, ...args.map(input => resolve(input))])) {
  try {
    const data = loadCase(path)
    const { label, reports, coupling, resistanceIndex } = data
    const modelLabel = coupling ? 'Accoppiato' : 'Barriera fissa · storico'
    const timingSpreads = coupling ? [] : reports.flatMap(report => {
      const onsets = report.runs.map(run => run.onset)
      return onsets.every(onset => onset !== null) ? [Math.max(...onsets) - Math.min(...onsets)] : []
    })
    hydraulicRows.push({
      Caso: label,
      Idraulica: modelLabel,
      'Onda al bordo (m)': fmt(data.amplitude),
      'Picco strada (m)': depthDecimal.format(data.roadPeak),
      'Estensione a 5 cm (m)': fmt(data.reach),
      'Bordo terrestre': data.landBoundary ? 'Raggiunto' : 'Libero',
    })
    if (coupling) {
      const onsets = coupling.onsets.filter(time => time !== null).sort((a, b) => a - b)
      const openings = coupling.openings.filter(time => time !== null).sort((a, b) => a - b)
      coupledRows.push({
        Caso: label, 'Fattore resistenza': fmt(coupling.resistance),
        Ceduti: onsets.length,
        'Primo cedimento (s)': fmt(onsets[0] ?? null),
        'Cedimento mediano (s)': fmt(median(onsets)),
        'Ultimo cedimento (s)': fmt(onsets.at(-1) ?? null),
        'Primo varco (s)': fmt(openings[0] ?? null),
        'Ultimo varco (s)': fmt(openings.at(-1) ?? null),
      })
    } else {
      for (const [index, labelResistance] of resistanceLabels.entries()) {
        const runs = reports.map(report => report.runs[index])
        const onsets = runs.flatMap(run => run.onset === null ? [] : [run.onset]).sort((a, b) => a - b)
        const sensitive = reports.filter(report =>
          (report.runs[index].onset === null) !== (report.runs[1].onset === null)).length
        fixedRows.push({
          Caso: label, Resistenza: labelResistance,
          Snervati: runs.filter(run => run.yieldS !== null).length,
          Ceduti: onsets.length,
          'Esito diverso dalla base (lotti)': index === 1 ? '—' : sensitive,
          'Primo (s)': fmt(onsets[0] ?? null),
          'Mediana (s)': fmt(median(onsets)),
          'Ultimo (s)': fmt(onsets.at(-1) ?? null),
          'Δ tempo max (s)': fmt(index === 1 && timingSpreads.length ? Math.max(...timingSpreads) : null),
        })
      }
    }
    const example = centralExample(reports, resistanceIndex)
    const capacities = coupling ? [coupling.resistance] : factors
    const onsets = coupling ? [coupling.onsets[example.id]] : example.runs.map(run => run.onset)
    centralRows.push({
      Caso: label, Idraulica: modelLabel, Lotto: example.id + 1, Materiale: example.design.frame,
      'Picco carico (kN/m)': fmt(example.peak / 1000), 'Tempo picco (s)': fmt(example.peakS),
      'Resistenza (kN/m)': capacities.map(factor => fmt(example.design.capacity * factor)).join(' / '),
      'Cedimento (s)': onsets.map(fmt).join(' / '),
    })
  } catch (error) {
    console.error(`Caso non disponibile (${relative(process.cwd(), path)}): ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

if (hydraulicRows.length) {
  console.log('Forzante e risultati idraulici')
  console.table(hydraulicRows)
  if (coupledRows.length) {
    console.log('Cedimenti e varchi simulati in ogni replay accoppiato, al fattore ricalcolato')
    console.table(coupledRows)
  }
  if (fixedRows.length) {
    console.log('Analisi strutturale a campo fisso dei riferimenti storici')
    console.table(fixedRows)
    console.log('Δ tempo max = massima differenza fra gli istanti di cedimento per lo stesso lotto che cede a tutti e tre i fattori.')
  }
  console.log('Lotto centrale esemplificativo per ogni onda')
  console.table(centralRows)
  console.log('I casi che raggiungono il bordo terrestre hanno un’estensione limitata dal dominio. Risultati di scenari sintetici.')
}
