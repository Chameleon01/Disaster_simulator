import { Vector3, type PerspectiveCamera, type Ray } from 'three'
import { intersectGround, sampleProbe, type FlowAt } from './probe'
import './localInspect.css'

const seconds = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 })
const metres = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const speed = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const chartWidth = 260
const chartTop = 5
const chartBottom = 58
const duration = 60

function timeLabel(t: number) {
  return seconds.format(t) + ' s'
}

function depthLabel(depth: number) {
  return metres.format(depth) + ' m'
}

function groundHeight(x: number, z: number) {
  // Match the relief used by street/bore.cpp and probe ground picking.
  if (z < -30) return (-30 - z) * .033
  if (z <= 7) return Math.abs(z) <= 3.2 ? -.115 : 0
  const bar = .28 * Math.sin(.115 * x + .09 * z)
    + .10 * Math.sin(.24 * x - .26 * z) + .085 * Math.cos(.55 * x - .69 * z)
  return -(z - 7) * .088 + Math.min(1, (z - 7) * .16) * bar
}

function write(node: Element, text: string) {
  if (node.textContent !== text) node.textContent = text
}

export function createLocalInspector(seek: (t: number) => void, notify: (text: string) => void) {
  const app = document.querySelector<HTMLElement>('#app')!
  const section = document.createElement('section')
  section.id = 'local-inspect'
  section.className = 'glass'
  section.hidden = true
  section.setAttribute('aria-labelledby', 'local-inspect-title')
  section.innerHTML = `
    <div class="local-inspect-head">
      <h2 id="local-inspect-title">Acqua nel punto</h2>
      <button type="button" class="local-inspect-close" aria-label="Chiudi la misura" title="Chiudi">×</button>
    </div>
    <div class="local-inspect-current">
      <div><span>Profondità</span><strong data-depth>0,00 m</strong></div>
      <div data-current><span>Corrente</span><strong data-speed>0,0 m/s</strong></div>
    </div>
    <div class="local-inspect-chart">
      <svg viewBox="0 0 ${chartWidth} 60" preserveAspectRatio="none" aria-hidden="true">
        <path class="local-inspect-grid" d="M0 5H260M0 31.5H260M0 58H260 M130 5V58"/>
        <path class="local-inspect-fill" data-area />
        <polyline class="local-inspect-trace" data-trace />
        <line class="local-inspect-cursor" data-cursor x1="0" x2="0" y1="5" y2="58"/>
        <circle class="local-inspect-dot" data-dot r="3" cx="0" cy="58"/>
      </svg>
      <input type="range" min="0" max="60" step="0.25" value="0" aria-label="Tempo nel grafico della profondità">
    </div>
    <div class="local-inspect-axis" aria-hidden="true"><span>0 s</span><span>30 s</span><span>60 s</span></div>
    <div class="local-inspect-events">
      <div><small>Arrivo · 5 cm</small><strong data-arrival></strong></div>
      <button type="button" data-peak title="Vai al picco di profondità">
        <small data-peak-time>Picco</small><strong data-peak-value></strong>
      </button>
    </div>`

  const pin = document.createElement('div')
  pin.className = 'local-inspect-pin'
  pin.setAttribute('aria-hidden', 'true')
  pin.hidden = true
  app.append(pin, section)

  const element = <E extends Element = HTMLElement>(selector: string) => section.querySelector<E>(selector)!
  const depthValue = element('[data-depth]')
  const current = element('[data-current]')
  const speedValue = element('[data-speed]')
  const arrival = element('[data-arrival]')
  const peak = element<HTMLButtonElement>('[data-peak]')
  const peakTime = element('[data-peak-time]')
  const peakValue = element('[data-peak-value]')
  const area = element('[data-area]')
  const trace = element('[data-trace]')
  const cursor = element('[data-cursor]')
  const dot = element('[data-dot]')
  const slider = element<HTMLInputElement>('input')
  const surface = new Vector3()
  const projected = new Vector3()
  let probe: ReturnType<typeof sampleProbe> | null = null
  let previousTime = NaN
  let ceiling = .25

  function chartY(depth: number) {
    return chartBottom - Math.max(0, Math.min(1, depth / ceiling)) * (chartBottom - chartTop)
  }

  function close() {
    const wasFocused = section.contains(document.activeElement)
    probe = null
    section.hidden = true
    pin.hidden = true
    if (wasFocused) app.querySelector<HTMLElement>('#world')?.focus({ preventScroll: true })
  }

  element<HTMLButtonElement>('.local-inspect-close').onclick = close
  peak.onclick = () => { if (probe && probe.peak > 0) seek(probe.peakS) }
  slider.oninput = () => seek(slider.valueAsNumber)
  slider.onkeydown = event => {
    if (event.key === 'Home' || event.key === 'End') event.stopPropagation()
  }

  function pick(ray: Ray, flowAt: FlowAt) {
    const hit = intersectGround(ray)
    if (!hit) {
      notify('Scegli un punto sul terreno visibile.')
      return false
    }
    probe = sampleProbe(flowAt, hit.x, hit.z)
    const { x, z, depths, peak: peakDepth, peakS, initiallyWet, arrivalS, velocityAvailable } = probe
    surface.set(x, groundHeight(x, z) + .025, z)
    previousTime = NaN
    ceiling = Math.max(.25, peakDepth * 1.08)
    const points = depths.map((depth, i) => `${(chartWidth * i / (depths.length - 1)).toFixed(2)} ${chartY(depth).toFixed(2)}`)
    trace.setAttribute('points', points.join(' '))
    area.setAttribute('d', `M0 ${chartBottom}L${points.join(' L')}L${chartWidth} ${chartBottom}Z`)
    write(arrival, initiallyWet ? 'Già bagnato' : arrivalS === null ? 'Sotto soglia' : timeLabel(arrivalS))
    write(peakTime, peakDepth > 0 ? `Picco · ${timeLabel(peakS)} ↗` : 'Picco')
    write(peakValue, depthLabel(peakDepth))
    peak.disabled = peakDepth <= 0
    peak.setAttribute('aria-label', `Picco di ${depthLabel(peakDepth)} a ${timeLabel(peakS)}. Vai al picco.`)
    current.hidden = !velocityAvailable
    section.hidden = false
    return true
  }

  function update(camera: PerspectiveCamera, t: number, flowAt: FlowAt) {
    if (!probe) return
    const time = Math.max(0, Math.min(duration, t))
    if (time !== previousTime) {
      previousTime = time
      const { h, vx, vz } = flowAt(probe.x, probe.z, time)
      const label = depthLabel(h)
      write(pin, label)
      write(depthValue, label)
      if (probe.velocityAvailable) write(speedValue, speed.format(Math.hypot(vx, vz)) + ' m/s')
      const x = String(chartWidth * time / duration)
      cursor.setAttribute('x1', x)
      cursor.setAttribute('x2', x)
      dot.setAttribute('cx', x)
      dot.setAttribute('cy', String(chartY(h)))
      const nearest = Math.round(time * 4) / 4
      if (slider.valueAsNumber !== nearest) slider.valueAsNumber = nearest
      slider.setAttribute('aria-valuetext', `${timeLabel(nearest)}, profondità ${label}`)
    }
    camera.updateMatrixWorld()
    projected.copy(surface).project(camera)
    pin.hidden = !(Math.abs(projected.x) < .94 && Math.abs(projected.y) < .89 && projected.z > -1 && projected.z < 1)
    if (!pin.hidden) {
      const x = 50 * (projected.x + 1)
      const y = 50 * (1 - projected.y)
      pin.style.left = x + '%'
      pin.style.top = y + '%'
    }
  }

  return { pick, update, close, isOpen: () => probe !== null }
}
