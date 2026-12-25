import { clamp, formatTime, sample, signed, type Replay, type Station } from './data'
import type { Earth } from './earth'
import { loadCoast, type CoastReplay } from './coast'
import { islandStations, offshore } from './oceanProbes'
import './coastalUI.css'

type Entry = {
  base: Station
  fine?: Station
  times: number[]
  cell: string
  featured?: boolean
}

const width = 286
const height = 74
const middle = height / 2

function cellKey(replay: Replay, station: Station) {
  const { west, east, north, south, width, height } = replay.meta.grid
  const row = Math.floor((north - station.latitude) * height / (north - south))
  const col = Math.floor((station.longitude - west) * width / (east - west))
  return `${row}:${col}`
}

function chartLine(values: number[], times: number[], end: number, amplitude: number) {
  return values.map((value, index) =>
    `${(width * times[index] / end).toFixed(2)} ${(middle - (middle - 4) * value / amplitude).toFixed(2)}`).join(' ')
}

export function createCoastalUI(replay: Replay, historical: boolean, seek: (t: number) => void, notify: (text: string) => void) {
  const app = document.querySelector<HTMLElement>('#app')!
  const root = document.createElement('div')
  root.id = 'coastal-ui'
  root.hidden = true
  root.innerHTML = `
    <div class="coastal-pins" role="group" aria-label="Sonde virtuali al largo di Lombok"></div>
    <section class="coastal-card glass" aria-labelledby="coastal-title" hidden>
      <button class="coastal-close" type="button" aria-label="Chiudi la sonda" title="Chiudi">×</button>
      <h2 id="coastal-title"></h2>
      <p data-caption></p>
      <div class="coastal-chart">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
          <path class="coastal-grid" d="M0 4H286 M0 37H286 M0 70H286 M95.33 4V70 M190.67 4V70"/>
          <polyline class="coastal-base" data-base-line />
          <polyline class="coastal-fine" data-fine-line />
          <line class="coastal-cursor" data-cursor y1="4" y2="70"/>
        </svg>
        <input type="range" min="0" max="4500" value="0" aria-label="Tempo nel grafico costiero">
      </div>
      <div class="coastal-axis" aria-hidden="true"><span>0</span><span>25 min</span><span>50 min</span><span>75 min</span></div>
      <table>
        <thead><tr><th scope="col">Griglia</th><th scope="col">Livello η</th><th scope="col">Arrivo</th><th scope="col">Massimo nei 75 min</th></tr></thead>
        <tbody>
          <tr><th scope="row" class="coastal-base">60″</th><td data-base-value></td><td data-base-arrival></td><td><button type="button" data-base-peak></button></td></tr>
          <tr data-fine><th scope="row" class="coastal-fine">30″</th><td data-fine-value></td><td data-fine-arrival></td><td><button type="button" data-fine-peak></button></td></tr>
        </tbody>
      </table>
      <p class="coastal-method" data-method></p>
      <label class="coastal-select">Sonda <select aria-label="Scegli una sonda al largo di Lombok"></select></label>
    </section>`
  app.append(root)

  const element = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)!
  const pins = element('.coastal-pins')
  const card = element('.coastal-card')
  const select = element<HTMLSelectElement>('select')
  const chartInput = element<HTMLInputElement>('input')
  const caption = element('[data-caption]')
  const fine = element('[data-fine]')
  const baseLine = element('[data-base-line]')
  const fineLine = element('[data-fine-line]')
  const cursor = element('[data-cursor]')
  const baseValue = element('[data-base-value]')
  const fineValue = element('[data-fine-value]')
  const basePeak = element<HTMLButtonElement>('[data-base-peak]')
  const finePeak = element<HTMLButtonElement>('[data-fine-peak]')
  const fallback = islandStations(replay).map(base => ({ base, times: replay.meta.eta.timesS, cell: cellKey(replay, base) }))
  let list: Entry[] = fallback
  let selected: Entry | null = null
  let extra: Entry | null = null
  let active = false
  let requestedComparison = false
  let previousTime = NaN
  let renderedTime = 0
  const markers = new Map<Entry, HTMLButtonElement>()

  function entries() {
    return extra ? [...list, extra] : list
  }

  function synchronizePins() {
    const rows = entries()
    for (const [entry, button] of markers) {
      if (!rows.includes(entry)) {
        button.remove()
        markers.delete(entry)
      }
    }
    for (const entry of rows) {
      if (markers.has(entry)) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'coastal-pin'
      button.dataset.id = entry.base.id
      button.setAttribute('aria-label', `${entry.base.name}, sonda al largo`)
      button.title = entry.base.name
      button.hidden = true
      button.onclick = () => { if (selected === entry) close(); else open(entry) }
      pins.append(button)
      markers.set(entry, button)
    }
    const options = rows.map(({ base }) => new Option(base.name, base.id))
    select.replaceChildren(...options)
    syncSelected()
  }

  function syncSelected() {
    for (const [entry, button] of markers) button.setAttribute('aria-pressed', String(entry === selected))
    if (selected) select.value = selected.base.id
    card.hidden = !selected
  }

  function close() {
    const focusWasInside = card.contains(document.activeElement)
    const pin = selected && selected !== extra ? markers.get(selected) : undefined
    selected = null
    if (extra) {
      extra = null
      synchronizePins()
    } else syncSelected()
    if (focusWasInside) {
      const target = pin && !pin.hidden ? pin : app.querySelector<HTMLElement>('#world')
      target?.focus({ preventScroll: true })
    }
  }

  function readout(t: number) {
    renderedTime = t
    if (!selected || t === previousTime) return
    previousTime = t
    const { base, fine: detailed, times } = selected
    const end = times[times.length - 1]
    const clamped = clamp(t, 0, end)
    baseValue.textContent = signed(sample(clamped, times, base.etaM), 3) + ' m'
    if (detailed) fineValue.textContent = signed(sample(clamped, times, detailed.etaM), 3) + ' m'
    const x = String(width * clamped / end)
    cursor.setAttribute('x1', x)
    cursor.setAttribute('x2', x)
    const step = times[1] - times[0]
    chartInput.valueAsNumber = Math.round(clamped / step) * step
    chartInput.setAttribute('aria-valuetext', formatTime(chartInput.valueAsNumber))
  }

  function open(entry: Entry) {
    const { base, fine: detailed, times } = entry
    selected = entry
    if (extra && entry !== extra) {
      extra = null
      synchronizePins()
    } else syncSelected()
    element('#coastal-title').textContent = base.name
    const depth = base.depthM.toLocaleString('it-IT', { maximumFractionDigits: 1 })
    const fineDepth = detailed?.depthM.toLocaleString('it-IT', { maximumFractionDigits: 1 })
    caption.textContent = detailed && fineDepth !== depth
      ? `Al largo · Fondali 60″ e 30″ · ${depth} m / ${fineDepth} m`
      : `Sonda al largo · Fondale ${depth} m`
    caption.title = `${Math.abs(base.latitude).toFixed(4)}° ${base.latitude < 0 ? 'S' : 'N'} · ${Math.abs(base.longitude).toFixed(4)}° ${base.longitude < 0 ? 'O' : 'E'}`
    fine.hidden = !detailed
    const arrivalLabel = (time: number | null) => time === null ? 'soglia non raggiunta' : formatTime(time)
    element('[data-base-arrival]').textContent = arrivalLabel(base.arrivalS)
    if (detailed) element('[data-fine-arrival]').textContent = arrivalLabel(detailed.arrivalS)
    basePeak.textContent = signed(base.peakM, 3) + ' m ↗'
    basePeak.setAttribute('aria-label', `Vai al massimo nei 75 minuti della griglia 60″ a ${formatTime(base.peakS)}`)
    if (detailed) {
      finePeak.textContent = signed(detailed.peakM, 3) + ' m ↗'
      finePeak.setAttribute('aria-label', `Vai al massimo nei 75 minuti della griglia 30″ a ${formatTime(detailed.peakS)}`)
    }
    element('[data-method]').textContent = detailed
      ? 'Arrivo a 5 cm, persistente per 30 s.'
      : 'Arrivo al primo scostamento di almeno 5 cm dal livello iniziale.'
    const end = times[times.length - 1]
    const amplitude = Math.max(.05, ...base.etaM.map(Math.abs), ...(detailed?.etaM.map(Math.abs) ?? []))
    baseLine.setAttribute('points', chartLine(base.etaM, times, end, amplitude))
    fineLine.setAttribute('points', detailed ? chartLine(detailed.etaM, times, end, amplitude) : '')
    chartInput.max = String(end)
    chartInput.step = String(times[1] - times[0])
    previousTime = NaN
    readout(renderedTime)
  }

  function useComparison(comparison: CoastReplay) {
    const unique = new Set<string>()
    const compared = comparison.stations.flatMap(({ base, fine, featured }) => {
      const cell = cellKey(replay, base)
      if (unique.has(cell)) return []
      unique.add(cell)
      return [{ base, fine, featured, times: comparison.timesS, cell }]
    })
    if (!compared.length) return
    list = [...compared, ...fallback.filter(entry => !unique.has(entry.cell)).slice(0, Math.max(0, 10 - compared.length))]
    if (!active) return
    if (selected) {
      const retained = list.find(entry => entry.base.id === selected?.base.id || entry.cell === selected?.cell)
      if (retained) {
        extra = null
        open(retained)
      } else extra = selected
    }
    synchronizePins()
  }

  function activate() {
    if (active) return
    active = true
    synchronizePins()
    if (historical && !requestedComparison) {
      requestedComparison = true
      void loadCoast().then(useComparison).catch(() => {
        if (active) notify('Confronto tra griglie non disponibile. Sonde della griglia base attive.')
      })
    }
  }

  function deactivate() {
    active = false
    selected = null
    extra = null
    root.hidden = true
    card.hidden = true
    for (const button of markers.values()) button.remove()
    select.replaceChildren()
    markers.clear()
  }

  function pick(lon: number, lat: number) {
    if (!active) return false
    const base = offshore(replay, lon, lat)
    if (!base) {
      notify('Nessuna cella marina adatta entro 8 km.')
      return false
    }
    const cell = cellKey(replay, base)
    const matched = entries().find(entry => entry.cell === cell)
    if (matched) {
      open(matched)
    } else {
      extra = { base, cell, times: replay.meta.eta.timesS }
      synchronizePins()
      open(extra)
    }
    return true
  }

  function update(earth: Earth, t: number, visible: boolean) {
    root.hidden = !active || !visible
    if (root.hidden) return
    const used: Array<[number, number]> = []
    const ordered = [...entries()].sort((a, b) => Number(b === selected) - Number(a === selected)
      || Number(!!b.featured) - Number(!!a.featured))
    for (const entry of ordered) {
      const { longitude, latitude } = entry.base
      const button = markers.get(entry)!
      const p = earth.project(longitude, latitude, .03)
      if (!p.visible || p.x < 15 || p.x > innerWidth - 15 || p.y < 70 || p.y > innerHeight - 100) {
        button.hidden = true
        continue
      }
      // Offset near neighbors slightly so each target remains independently clickable.
      const offset = [[0, 0], [0, -17], [0, 17], [-17, 0], [17, 0], [-17, -17], [17, 17]]
        .find(([dx, dy]) => used.every(([x, y]) => Math.hypot(p.x + dx - x, p.y + dy - y) >= 20))
      if (!offset) {
        button.hidden = true
        continue
      }
      const [dx, dy] = offset
      used.push([p.x + dx, p.y + dy])
      button.style.transform = `translate(${p.x + dx}px,${p.y + dy}px) translate(-50%,-50%)`
      button.classList.toggle('coastal-offset', dx !== 0 || dy !== 0)
      button.style.setProperty('--stem-length', Math.hypot(dx, dy) + 'px')
      button.style.setProperty('--stem-angle', Math.atan2(-dy, -dx) + 'rad')
      button.hidden = false
    }
    readout(t)
  }

  element<HTMLButtonElement>('.coastal-close').onclick = close
  basePeak.onclick = () => { if (selected) seek(selected.base.peakS) }
  finePeak.onclick = () => { if (selected?.fine) seek(selected.fine.peakS) }
  chartInput.oninput = () => seek(chartInput.valueAsNumber)
  chartInput.onkeydown = event => { if (event.key === 'Home' || event.key === 'End') event.stopPropagation() }
  select.onchange = () => {
    const next = entries().find(entry => entry.base.id === select.value)
    if (next) open(next)
  }
  select.onkeydown = event => {
    if (/^(Arrow|Home|End|Page)/.test(event.key)) event.stopPropagation()
  }

  return { pick, update, close, activate, deactivate, isOpen: () => selected !== null, isActive: () => active }
}
