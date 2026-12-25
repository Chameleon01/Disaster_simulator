import { Box3, MathUtils, Ray, Vector3, type PerspectiveCamera } from 'three'
import { intersectGround } from '../probe'
import type { StructuralModel } from './fracture'
import { factors, sampleSeries, type Report } from './response'
import './panel.css'

const seconds = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 })
const loads = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function timeLabel(t: number) {
  return seconds.format(t) + ' s'
}

function loadLabel(knPerMetre: number) {
  return loads.format(knPerMetre) + ' kN/m'
}

export function createStructurePanel(
  focus: (report: Report, time: number) => void,
  onResistance?: (index: number, report: Report) => void,
) {
  const app = document.querySelector<HTMLElement>('#app')!
  const panel = document.createElement('section')
  panel.id = 'structure-panel'
  panel.className = 'glass'
  panel.hidden = true
  panel.setAttribute('aria-labelledby', 'structure-title')
  panel.innerHTML = `
    <h2 id="structure-title">Risposta degli edifici</h2>
    <button type="button" class="structure-close" aria-label="Chiudi l’analisi strutturale" title="Chiudi">×</button>
    <p data-waiting hidden>Caricamento dell’analisi…</p>
    <div data-summary hidden>
      <label class="structure-shop">Edificio <select aria-label="Scegli un edificio"></select></label>
      <div class="structure-status">
        <span data-material></span>
        <strong data-state></strong>
      </div>
      <div class="structure-factors" role="group" aria-label="Resistenza ipotizzata">
        <span>Resistenza</span>
        <button type="button" data-factor="0" aria-label="Resistenza ridotta del 25%">−25%</button>
        <button type="button" data-factor="1" aria-label="Resistenza di base">Base</button>
        <button type="button" data-factor="2" aria-label="Resistenza aumentata del 25%">+25%</button>
      </div>
      <p class="structure-feedback" data-feedback role="status" aria-live="polite" hidden></p>
      <div class="structure-loads">
        <span>Carico attuale<strong data-current-load>—</strong></span>
        <span>Picco<strong data-peak></strong></span>
        <span title="Resistenza ipotizzata">Resistenza<strong data-capacity></strong></span>
      </div>
      <div class="structure-load-bar" aria-hidden="true"><i></i><b></b></div>
      <button type="button" class="structure-replay" data-replay></button>
      <p class="structure-note">Materiali e resistenze ipotetici. Cambiare resistenza richiede il ricalcolo di acqua e strutture. Il movimento dei frammenti è illustrativo.</p>
    </div>`
  const marker = document.createElement('div')
  marker.className = 'structure-marker'
  marker.hidden = true
  marker.setAttribute('aria-hidden', 'true')
  marker.innerHTML = `<span>Lotto <b></b></span>
    <svg width="13" height="8" viewBox="0 0 13 8" fill="none">
      <path d="M1.5 1.5 6.5 6.5 11.5 1.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
  app.append(panel, marker)

  const element = <E extends Element = HTMLElement>(selector: string) => panel.querySelector<E>(selector)!
  const waiting = element('[data-waiting]')
  const summary = element('[data-summary]')
  const select = element<HTMLSelectElement>('select')
  const material = element('[data-material]')
  const state = element('[data-state]')
  const factorButtons = [...panel.querySelectorAll<HTMLButtonElement>('[data-factor]')]
  const feedback = element<HTMLElement>('[data-feedback]')
  const currentLoad = element('[data-current-load]')
  const peak = element('[data-peak]')
  const capacity = element('[data-capacity]')
  const bar = element('.structure-load-bar')
  const replay = element<HTMLButtonElement>('[data-replay]')
  const bounds = new Box3()
  const hitPoint = new Vector3()
  const viewPoint = new Vector3()
  const projected = new Vector3()
  const groundRay = new Ray(new Vector3(), new Vector3(0, -1, 0))
  const markerNumber = marker.querySelector('b')!
  const overlays = [panel, ...app.querySelectorAll<HTMLElement>('header, .heading, .maptools, #transport')]
  let lastMarkerX = NaN
  let lastMarkerY = NaN
  let model: StructuralModel | undefined
  let report: Report | undefined
  let reports: Report[] | undefined
  let time = 0
  let pendingDefault = false
  let previousReport: Report | undefined
  let previousFactor = -1
  let previousFallen = false
  let busyState = false

  function hideMarker() {
    if (!marker.hidden) marker.hidden = true
  }

  function updateMarker(camera?: PerspectiveCamera) {
    if (!camera || !report || !model || panel.hidden) return hideMarker()
    camera.getWorldPosition(viewPoint)
    // Within the analytic terrain domain, test the ground below the camera's 8 m clearance plane.
    if (viewPoint.y <= 11) {
      const { x, y, z } = viewPoint
      groundRay.origin.set(x, y - 8.000001, z)
      const overTerrain = Math.abs(x) <= 128 && z >= -108 && z <= 120
      if (overTerrain ? !intersectGround(groundRay) : y <= 8) return hideMarker()
    }
    const run = report.runs[model.resistance]
    const rise = report.variant === 2 ? 2.45 : 1.76
    const ridge = report.design.eave + rise + .23
    const age = run.onset === null ? 0 : Math.max(0, time - run.onset - .42)
    // Follow the ridge through the roof release and descent, then track its resting debris envelope.
    const restingRidge = 1.3 + .74 * rise
    const fallTime = Math.sqrt(2 * (ridge - restingRidge) / 9.81)
    const drift = .82 * MathUtils.smoothstep(age, 0, fallTime)
    const roof = Math.max(restingRidge, ridge - 4.905 * age * age)
    const sway = sampleSeries(run.displacement, time)
    projected.set(report.x, roof + .45, report.z - 3.6 - sway - run.sign * drift).project(camera)
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y) || Math.abs(projected.z) >= 1) {
      return hideMarker()
    }
    const rect = app.getBoundingClientRect()
    const x = Math.round((projected.x + 1) * rect.width / 2)
    const y = Math.round((1 - projected.y) * rect.height / 2)
    const halfWidth = 30, height = 29, gutter = 4
    if (x < halfWidth + gutter || x > rect.width - halfWidth - gutter
      || y < height + gutter || y > rect.height - gutter) return hideMarker()
    for (const overlay of overlays) {
      const obstacle = overlay.getBoundingClientRect()
      if (overlay === panel && (obstacle.height === 0 || obstacle.width === 0)) return hideMarker()
      if (obstacle.width && obstacle.height
        && rect.left + x + halfWidth + gutter > obstacle.left
        && rect.left + x - halfWidth - gutter < obstacle.right
        && rect.top + y + gutter > obstacle.top
        && rect.top + y - height - gutter < obstacle.bottom) return hideMarker()
    }
    const lot = String(report.id + 1)
    if (markerNumber.textContent !== lot) markerNumber.textContent = lot
    if (lastMarkerX !== x || lastMarkerY !== y) {
      marker.style.transform = `translate3d(${x}px, ${y}px, 0)`
      lastMarkerX = x
      lastMarkerY = y
    }
    if (marker.hidden) marker.hidden = false
  }

  function showReport() {
    if (waiting.hidden !== !!report) waiting.hidden = !!report
    if (summary.hidden !== !report) summary.hidden = !report
    if (!report || !model) return
    const factor = model.resistance
    const onset = report.runs[factor].onset
    const fallen = onset !== null && time >= onset
    const live = fallen ? '—' : loadLabel(Math.round(sampleSeries(report.loads, time) / 100) / 10 || 0)
    if (currentLoad.textContent !== live) currentLoad.textContent = live
    if (report === previousReport && factor === previousFactor && fallen === previousFallen) return
    previousReport = report
    previousFactor = factor
    previousFallen = fallen
    const maxLoad = report.peak / 1000
    const rated = report.design.capacity * factors[factor]
    const axis = Math.max(maxLoad, rated) * 1.08
    select.value = String(report.id)
    select.title = `${report.design.name} · Lotto ${report.id + 1}`
    material.textContent = report.design.frame
    state.textContent = onset === null ? 'Nessun cedimento in 60 s'
      : fallen ? `Ceduto a ${timeLabel(onset)}` : `Cedimento a ${timeLabel(onset)}`
    state.classList.toggle('structure-fallen', fallen)
    peak.textContent = loadLabel(maxLoad)
    capacity.textContent = loadLabel(rated)
    bar.style.setProperty('--load', 100 * maxLoad / axis + '%')
    bar.style.setProperty('--capacity', 100 * rated / axis + '%')
    for (const [index, button] of factorButtons.entries()) {
      button.setAttribute('aria-pressed', String(index === factor))
    }
    replay.textContent = onset === null ? `Vai al picco · ${timeLabel(report.peakS)} ↗` : 'Rivedi il cedimento ↗'
  }

  function replaySelected() {
    if (!report || !model) return
    const onset = report.runs[model.resistance].onset
    focus(report, onset === null ? report.peakS : Math.max(0, onset - 2))
  }

  function selectDefault() {
    if (!model?.reports.length) return
    const factor = model.resistance
    const central = model.reports.filter(item => Math.abs(item.x) <= 30)
    const candidates = central.length ? central : model.reports
    const failing = candidates.filter(item => item.runs[factor].onset !== null)
    report = failing.length
      ? failing.sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0]
      : [...candidates].sort((a, b) => b.peak - a.peak)[0]
    pendingDefault = false
    showReport()
    replaySelected()
  }

  function open() {
    panel.hidden = false
    pendingDefault = true
    selectDefault()
    if (pendingDefault) showReport()
  }

  function openLot(id: number) {
    if (!Number.isFinite(id)) return
    const lot = model?.reports.find(item => item.id === id)
    if (!lot) return
    panel.hidden = false
    report = lot
    pendingDefault = false
    showReport()
    replaySelected()
  }

  function busy(message: string | null) {
    busyState = message !== null
    feedback.hidden = !message
    feedback.classList.toggle('structure-error', false)
    feedback.textContent = message ?? ''
    for (const button of factorButtons) button.disabled = busyState
  }

  function error(message: string) {
    busyState = false
    feedback.hidden = false
    feedback.classList.add('structure-error')
    feedback.textContent = message
    for (const button of factorButtons) button.disabled = false
  }

  function close() {
    const focused = panel.contains(document.activeElement)
    panel.hidden = true
    hideMarker()
    pendingDefault = false
    report = undefined
    if (focused) app.querySelector<HTMLElement>('#damage')?.focus({ preventScroll: true })
  }

  function update(next: StructuralModel, t: number, camera?: PerspectiveCamera) {
    model = next
    time = t
    if (reports !== next.reports) {
      reports = next.reports
      select.replaceChildren(...reports.map(item => new Option(
        `${item.design.name} · Lotto ${item.id + 1}`, String(item.id),
      )))
      if (report) report = reports.find(item => item.id === report?.id)
      previousReport = undefined
    }
    if (panel.hidden) return hideMarker()
    if (pendingDefault) selectDefault()
    showReport()
    updateMarker(camera)
  }

  function pick(ray: Ray) {
    if (!model?.reports.length) return false
    let nearest: Report | undefined
    let distance = Infinity
    for (const item of model.reports) {
      const halfWidth = item.design.width / 2
      const onset = item.runs[model.resistance].onset
      const standing = item.design.eave + 1.2
      const rubble = Math.max(1.5, item.design.eave * .36)
      const settled = onset === null ? 0 : Math.max(0, Math.min(1, (time - onset) / .9))
      bounds.min.set(item.x - halfWidth, 0, item.z - 7.3)
      bounds.max.set(item.x + halfWidth, standing + (rubble - standing) * settled, item.z + .45)
      if (!ray.intersectBox(bounds, hitPoint)) continue
      const distanceSquared = hitPoint.distanceToSquared(ray.origin)
      if (distanceSquared < distance) {
        nearest = item
        distance = distanceSquared
      }
    }
    if (!nearest) return false
    report = nearest
    pendingDefault = false
    panel.hidden = false
    showReport()
    return true
  }

  element<HTMLButtonElement>('.structure-close').onclick = close
  select.onchange = () => {
    report = model?.reports.find(item => item.id === Number(select.value))
    showReport()
  }
  select.onkeydown = event => {
    if (/^(Arrow|Home|End|Page)/.test(event.key)) event.stopPropagation()
  }
  factorButtons.forEach((button, index) => {
    button.onclick = () => {
      if (busyState || !model || !report || index === model.resistance) return
      if (onResistance) onResistance(index, report)
      else {
        model.resistance = index
        showReport()
      }
    }
  })
  replay.onclick = replaySelected

  return { update, pick, open, openLot, close, busy, error, isOpen: () => !panel.hidden }
}
