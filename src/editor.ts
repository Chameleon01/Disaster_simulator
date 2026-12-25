import { ArrowRight, ChevronDown, LocateFixed, X, createElement } from 'lucide'
import './editor.css'

type Kind = 'ocean' | 'street'
type Mode = 'magnitude' | 'slip'
type Params = Record<string, string | number>

interface EditorOptions {
  map: () => void
  submit: (kind: Kind, params: Params) => void
}

const oceanFields = {
  latitude: { label: 'Latitudine', unit: '°', min: -13, max: -7 },
  longitude: { label: 'Longitudine', unit: '°', min: 114, max: 121 },
  magnitude: { label: 'Magnitudo', unit: 'Mw', min: 6, max: 9.3 },
  slipM: { label: 'Scorrimento', unit: 'm', min: 0.01, max: 50 },
  lengthKm: { label: 'Lunghezza', unit: 'km', min: 10, max: 500 },
  widthKm: { label: 'Larghezza', unit: 'km', min: 5, max: 200 },
  topDepthKm: { label: 'Profondità bordo superiore', unit: 'km', min: 0.5, max: 80 },
  strikeDeg: { label: 'Direzione (strike)', unit: '°', min: 0, max: 360 },
  dipDeg: { label: 'Inclinazione (dip)', unit: '°', min: 5, max: 90 },
  rakeDeg: { label: 'Angolo di scorrimento (rake)', unit: '°', min: -180, max: 180 },
}
const streetFields = {
  amplitude: { label: 'Altezza dell’impulso', unit: 'm', min: 0.5, max: 7, value: 2.4 },
  duration: { label: 'Scala temporale', unit: 's', min: 3, max: 8, value: 5.3 },
  drawdown: { label: 'Abbassamento iniziale', unit: 'm', min: 0, max: 2, value: 1 },
  direction: { label: 'Direzione relativa', unit: '°', min: -25, max: 25, value: 0 },
}
const streetPresets = [
  { label: 'Debole', amplitude: 1 },
  { label: 'Base', amplitude: 2.4 },
  { label: 'Forte', amplitude: 3.5 },
]
type OceanKey = keyof typeof oceanFields
type OceanParams = Record<OceanKey, number> & { mode: Mode }
const presets: Record<string, { params: OceanParams; note: string; link?: string; source?: string }> = {
  h77: {
    params: { longitude: 118.76747, latitude: -11.05531, magnitude: 8.22, lengthKm: 200, widthKm: 70,
      topDepthKm: 1, strikeDeg: 270, dipDeg: 45, rakeDeg: -70, slipM: 3, mode: 'slip' },
    note: 'Piano di faglia della ricostruzione di Sumba del 1977.',
    link: 'https://doi.org/10.1785/0120080324', source: 'Gusman et al.',
  },
  stronger: {
    params: { longitude: 118.4, latitude: -10.9, magnitude: 8.7, lengthKm: 300, widthKm: 100,
      topDepthKm: 4, strikeDeg: 270, dipDeg: 35, rakeDeg: -90, slipM: 1, mode: 'magnitude' },
    note: 'Sorgente ipotetica a sud di Lombok, con un piano più esteso.',
  },
  sumatra: {
    params: { longitude: 117.65, latitude: -10.65, magnitude: 9.1, lengthKm: 400, widthKm: 125,
      topDepthKm: 8, strikeDeg: 270, dipDeg: 22, rakeDeg: 90, slipM: 1, mode: 'magnitude' },
    note: 'Riprende solo la magnitudo del terremoto di Sumatra del 2004. Posizione e geometria sono ipotetiche nel dominio di Lombok.',
    link: 'https://earthquake.usgs.gov/earthquakes/eventpage/official20041226005853450_30/executive', source: 'USGS',
  },
}
const rigidity = 64e9
const decimal = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 })

interface Field {
  label: string
  unit: string
  min: number
  max: number
  value?: number
}

function numberField(name: string, { label, unit, min, max, value }: Field) {
  return `<label class="editor-field"><span>${label}</span><span class="editor-value">
    <input type="number" name="${name}" min="${min}" max="${max}" step="any" inputmode="decimal"
      aria-label="${label} (${unit})"${value === undefined ? '' : ` value="${value}"`}>
    <b aria-hidden="true">${unit}</b>
  </span></label>`
}

function oceanField(key: OceanKey) {
  return numberField(key, oceanFields[key])
}

function within(value: number, { min, max }: Field) {
  return Number.isFinite(value) && value >= min && value <= max
}

export function createEditor(opts: EditorOptions) {
  const panel = document.createElement('section')
  panel.id = 'sourceEditor'
  panel.className = 'glass source-editor'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-labelledby', 'editor-title')
  panel.hidden = true
  panel.innerHTML = `
    <form novalidate>
      <div class="editor-head">
        <div><h2 id="editor-title"></h2><p data-editor-description></p></div>
        <button class="editor-close" type="button" aria-label="Chiudi editor" data-editor-icon="close"></button>
      </div>
      <div class="editor-scroll">
        <fieldset data-editor-kind="ocean">
          <label class="editor-field">
            <span>Scenario di partenza</span>
            <select name="preset">
              <option value="h77">Sumba 1977 · Mw 8,22</option>
              <option value="stronger">Sorgente ipotetica · Mw 8,7</option>
              <option value="sumatra">Mw 9,1 · come Sumatra 2004</option>
              <option value="custom" disabled>Scenario personalizzato</option>
            </select>
          </label>
          <p class="editor-caption" data-editor-reference></p>
          <div class="editor-section">
            <div class="editor-section-head">
              <h3>Centro del piano di faglia</h3>
              <button class="editor-map" type="button" data-editor-icon="map">Scegli sulla mappa</button>
            </div>
            <p class="editor-caption">Coordinate della proiezione in superficie.</p>
            <div class="editor-grid">${oceanField('latitude')}${oceanField('longitude')}</div>
          </div>
          <div class="editor-section">
            <h3>Dimensioni e intensità</h3>
            <div class="editor-grid">${oceanField('lengthKm')}${oceanField('widthKm')}</div>
            <div class="editor-switch" role="group" aria-label="Parametro da impostare">
              <label><input type="radio" name="mode" value="magnitude"><span>Imposta magnitudo</span></label>
              <label><input type="radio" name="mode" value="slip" checked><span>Imposta scorrimento</span></label>
            </div>
            <div class="editor-grid">${oceanField('magnitude')}${oceanField('slipM')}</div>
            <p class="editor-caption" data-editor-derived></p>
          </div>
          <details class="editor-advanced">
            <summary data-editor-icon="chevron">Geometria avanzata</summary>
            <div class="editor-grid">
              ${oceanField('topDepthKm')}${oceanField('strikeDeg')}
              ${oceanField('dipDeg')}${oceanField('rakeDeg')}
            </div>
          </details>
        </fieldset>
        <fieldset data-editor-kind="street" hidden>
          <div class="editor-presets" role="group" aria-label="Impulsi preimpostati">
            ${streetPresets.map(({ label, amplitude }) => `
              <button type="button" data-amplitude="${amplitude}" aria-pressed="false">
                <span>${label}</span><strong>${decimal.format(amplitude)} m</strong>
              </button>`).join('')}
          </div>
          <div class="editor-grid editor-wave-fields">
            ${numberField('amplitude', streetFields.amplitude)}
            ${numberField('duration', streetFields.duration)}
            ${numberField('drawdown', streetFields.drawdown)}
            ${numberField('direction', streetFields.direction)}
          </div>
          <p class="editor-caption">La scala temporale regola la larghezza dell’impulso. La scena dura 60 s. La direzione è relativa all’ingresso dell’onda di riferimento.</p>
        </fieldset>
      </div>
      <div class="editor-actions">
        <p class="editor-limit">Le onde più alte possono raggiungere il bordo della griglia. L’estensione dell’inondazione oltre il bordo è ignota.</p>
        <p class="editor-status" role="status" hidden></p>
        <p class="editor-error" role="alert" hidden></p>
        <button class="editor-submit" type="submit" data-editor-icon="submit"><span>Avvia simulazione</span></button>
      </div>
    </form>`
  document.querySelector('#app')!.append(panel)

  const icons = { close: X, map: LocateFixed, chevron: ChevronDown, submit: ArrowRight }
  panel.querySelectorAll<HTMLElement>('[data-editor-icon]').forEach(element => {
    const name = element.dataset.editorIcon as keyof typeof icons
    const icon = createElement(icons[name], { class: 'lucide', 'aria-hidden': 'true' })
    if (name === 'map') element.prepend(icon)
    else element.append(icon)
  })

  const form = panel.querySelector('form')!
  const title = panel.querySelector<HTMLHeadingElement>('#editor-title')!
  const description = panel.querySelector<HTMLElement>('[data-editor-description]')!
  const ocean = panel.querySelector<HTMLFieldSetElement>('[data-editor-kind=ocean]')!
  const street = panel.querySelector<HTMLFieldSetElement>('[data-editor-kind=street]')!
  const quickPresets = [...street.querySelectorAll<HTMLButtonElement>('[data-amplitude]')]
  const preset = form.elements.namedItem('preset') as HTMLSelectElement
  const reference = panel.querySelector<HTMLElement>('[data-editor-reference]')!
  const derivedHint = panel.querySelector<HTMLElement>('[data-editor-derived]')!
  const closeButton = panel.querySelector<HTMLButtonElement>('.editor-close')!
  const mapButton = panel.querySelector<HTMLButtonElement>('.editor-map')!
  const submitButton = panel.querySelector<HTMLButtonElement>('.editor-submit')!
  const progress = panel.querySelector<HTMLElement>('.editor-status')!
  const alert = panel.querySelector<HTMLElement>('.editor-error')!
  const scroll = panel.querySelector<HTMLElement>('.editor-scroll')!
  const advanced = panel.querySelector<HTMLDetailsElement>('.editor-advanced')!
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement
  const mode = () => (form.elements.namedItem('mode') as RadioNodeList).value as Mode
  const read = (key: string) => field(key).valueAsNumber
  let kind: Kind = 'ocean'
  let pending = false
  let origin: HTMLElement | null = null

  function calculate() {
    const area = read('lengthKm') * read('widthKm') * 1e6
    const moment = rigidity * area
    return mode() === 'magnitude'
      ? 10 ** (1.5 * read('magnitude') + 9.1) / moment
      : (Math.log10(moment * read('slipM')) - 9.1) / 1.5
  }

  function refreshDerived() {
    const fixedMagnitude = mode() === 'magnitude'
    const active = fixedMagnitude ? 'magnitude' : 'slipM'
    const derived = fixedMagnitude ? 'slipM' : 'magnitude'
    field(active).readOnly = false
    field(derived).readOnly = true
    const value = calculate()
    field(derived).value = Number.isFinite(value) ? String(Number(value.toFixed(fixedMagnitude ? 4 : 3))) : ''
    derivedHint.textContent = fixedMagnitude
      ? 'Scorrimento calcolato con rigidità di 64 GPa.'
      : 'Magnitudo calcolata con rigidità di 64 GPa.'
  }

  function applyPreset(name: string) {
    const choice = presets[name]
    if (!choice) return
    const { params, note, link, source } = choice
    for (const [key, value] of Object.entries(params)) {
      if (key === 'mode') (form.elements.namedItem('mode') as RadioNodeList).value = String(value)
      else field(key).value = String(value)
    }
    reference.textContent = note
    if (link && source) {
      const anchor = document.createElement('a')
      anchor.href = link
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.textContent = source
      reference.append(' ', anchor)
    }
    reference.hidden = false
    refreshDerived()
  }

  function customPreset() {
    preset.value = 'custom'
    reference.hidden = true
  }

  function syncStreetPresets() {
    const base = read('duration') === streetFields.duration.value
      && read('drawdown') === streetFields.drawdown.value
      && read('direction') === streetFields.direction.value
    for (const button of quickPresets) {
      button.setAttribute('aria-pressed', String(base && read('amplitude') === Number(button.dataset.amplitude)))
    }
  }

  function clearError() {
    alert.hidden = true
    alert.textContent = ''
    panel.querySelector('[aria-invalid=true]')?.removeAttribute('aria-invalid')
  }

  function busy(status: string | null) {
    pending = status !== null
    progress.textContent = status ?? ''
    progress.hidden = !pending
    ocean.disabled = street.disabled = submitButton.disabled = pending
    submitButton.setAttribute('aria-busy', String(pending))
    if (pending) clearError()
  }

  function error(message: string) {
    busy(null)
    alert.textContent = message
    alert.hidden = !message
  }

  function invalid(name: string, message: string) {
    error(message)
    const input = field(name)
    input.setAttribute('aria-invalid', 'true')
    if (advanced.contains(input)) advanced.open = true
    input.focus()
  }

  function close() {
    if (panel.hidden) return
    panel.hidden = true
    if (origin?.isConnected) origin.focus({ preventScroll: true })
    origin = null
  }

  function open(next: Kind) {
    if (panel.hidden) origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (kind !== next) {
      scroll.scrollTop = 0
      if (!pending) clearError()
    }
    kind = next
    panel.dataset.kind = kind
    ocean.hidden = kind !== 'ocean'
    street.hidden = kind !== 'street'
    title.textContent = kind === 'ocean' ? 'Sorgente del maremoto' : 'Onda a Kuta'
    description.textContent = kind === 'ocean'
      ? 'Imposta una faglia nel dominio regionale.'
      : 'Esperimento indipendente dal replay H77.'
    panel.hidden = false
    closeButton.focus({ preventScroll: true })
  }

  function setPoint(lon: number, lat: number) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return
    field('longitude').value = String(Number(lon.toFixed(5)))
    field('latitude').value = String(Number(lat.toFixed(5)))
    customPreset()
    if (!pending) clearError()
  }

  function restore(target: Kind, params: Params) {
    const fields = target === 'ocean' ? oceanFields : streetFields
    for (const [key, spec] of Object.entries(fields)) {
      const raw = params[key]
      if (raw === undefined || raw === '') continue
      const value = Number(raw)
      if (within(value, spec)) field(key).value = String(value)
    }
    if (target === 'ocean') {
      if (params.mode === 'magnitude' || params.mode === 'slip') {
        (form.elements.namedItem('mode') as RadioNodeList).value = params.mode
      }
      customPreset()
      refreshDerived()
    } else syncStreetPresets()
    if (target === kind && !pending) clearError()
  }

  closeButton.onclick = close
  mapButton.onclick = opts.map
  for (const button of quickPresets) {
    button.onclick = () => restore('street', {
      amplitude: Number(button.dataset.amplitude),
      duration: streetFields.duration.value,
      drawdown: streetFields.drawdown.value,
      direction: streetFields.direction.value,
    })
  }
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  })
  preset.onchange = () => {
    clearError()
    applyPreset(preset.value)
  }
  form.addEventListener('input', event => {
    clearError()
    if (event.target instanceof HTMLInputElement && ocean.contains(event.target)) {
      customPreset()
      refreshDerived()
    } else if (event.target instanceof HTMLInputElement && street.contains(event.target)) syncStreetPresets()
  })
  form.onsubmit = event => {
    event.preventDefault()
    if (pending) return
    clearError()
    const params: Params = {}
    const fixed = mode()
    const derived = fixed === 'magnitude' ? 'slipM' : 'magnitude'
    const fields = kind === 'ocean' ? oceanFields : streetFields
    for (const [key, spec] of Object.entries(fields)) {
      if (kind === 'ocean' && key === derived) continue
      const value = read(key)
      if (!within(value, spec)) {
        invalid(key, `${spec.label}: inserisci un valore tra ${decimal.format(spec.min)} e ${decimal.format(spec.max)} ${spec.unit}.`)
        return
      }
      params[key] = value
    }
    if (kind === 'ocean') {
      const value = calculate()
      if (!within(value, oceanFields[derived])) {
        const message = derived === 'slipM'
          ? 'La magnitudo e l’area scelte implicano uno scorrimento fuori dall’intervallo 0,01–50 m.'
          : 'Lo scorrimento e l’area scelti implicano una magnitudo fuori dall’intervallo 6–9,3 Mw.'
        invalid(fixed === 'magnitude' ? 'magnitude' : 'slipM', message)
        return
      }
      params[derived] = value
      params.mode = fixed
    }
    opts.submit(kind, params)
  }

  applyPreset('h77')
  syncStreetPresets()
  return { open, close, isOpen: () => !panel.hidden, setPoint, restore, busy, error }
}
