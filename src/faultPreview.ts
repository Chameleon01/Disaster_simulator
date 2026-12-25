import type { Earth } from './earth'
import './faultPreview.css'

interface FaultGeometry {
  lengthKm: number
  widthKm: number
  strikeDeg: number
  dipDeg: number
}

const earthRadiusKm = 6371
const radians = Math.PI / 180
const coordinate = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function geographicOffset(lon: number, lat: number, east: number, north: number): [number, number] {
  const latitude = lat * radians
  const azimuth = Math.atan2(east, north)
  const arc = Math.hypot(east, north) / earthRadiusKm
  const nextLatitude = Math.asin(
    Math.sin(latitude) * Math.cos(arc) + Math.cos(latitude) * Math.sin(arc) * Math.cos(azimuth),
  )
  const delta = Math.atan2(
    Math.sin(azimuth) * Math.sin(arc) * Math.cos(latitude),
    Math.cos(arc) - Math.sin(latitude) * Math.sin(nextLatitude),
  )
  return [lon + delta / radians, nextLatitude / radians]
}

function corners(lon: number, lat: number, geometry: FaultGeometry) {
  const halfLength = geometry.lengthKm / 2
  const halfWidth = geometry.widthKm * Math.cos(geometry.dipDeg * radians) / 2
  const strike = geometry.strikeDeg * radians
  const sin = Math.sin(strike)
  const cos = Math.cos(strike)
  // The horizontal projection preserves length along strike and foreshortens the down-dip width.
  return [
    [-halfLength, -halfWidth],
    [halfLength, -halfWidth],
    [halfLength, halfWidth],
    [-halfLength, halfWidth],
  ].map(([along, across]) => geographicOffset(
    lon, lat, along * sin + across * cos, along * cos - across * sin,
  ))
}

export function createFaultPreview() {
  const layer = document.createElement('div')
  layer.className = 'fault-preview'
  layer.hidden = true
  layer.setAttribute('aria-hidden', 'true')
  layer.innerHTML = `
    <svg focusable="false">
      <path class="fault-preview-outline"></path>
      <g class="fault-preview-center">
        <circle r="7"></circle>
        <circle r="2"></circle>
      </g>
    </svg>
    <div class="fault-preview-label glass">
      <span></span>
      <strong hidden>Fuori dominio</strong>
    </div>`
  document.querySelector('#app')!.append(layer)
  const outline = layer.querySelector('path')!
  const marker = layer.querySelector('g')!
  const label = layer.querySelector<HTMLElement>('.fault-preview-label')!
  const text = label.querySelector('span')!
  const invalid = label.querySelector('strong')!

  function hide() {
    layer.hidden = true
  }

  function update(earth: Earth, lon: number, lat: number, geometry: FaultGeometry) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      hide()
      return
    }

    const center = earth.project(lon, lat)
    if (!center.visible || !Number.isFinite(center.x) || !Number.isFinite(center.y)) {
      hide()
      return
    }

    const inDomain = lon >= 114 && lon <= 121 && lat >= -13 && lat <= -7
    const points = corners(lon, lat, geometry).map(([x, y]) => earth.project(x, y))
    const visible = points.map(p => p.visible && Number.isFinite(p.x) && Number.isFinite(p.y))
    const complete = visible.every(Boolean)
    const path = complete
      ? points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ') + 'Z'
      : points.map((p, i) => {
        const j = (i + 1) % points.length
        return visible[i] && visible[j] ? `M${p.x} ${p.y}L${points[j].x} ${points[j].y}` : ''
      }).join(' ')
    outline.setAttribute('d', path)
    outline.classList.toggle('complete', complete)
    marker.setAttribute('transform', `translate(${center.x} ${center.y})`)
    label.style.setProperty('--fault-x', `${center.x}px`)
    label.style.top = `${center.y + (center.y < 70 ? 16 : -14)}px`
    label.classList.toggle('fault-preview-above', center.y >= 70)
    text.textContent = `${coordinate.format(Math.abs(lat))}° ${lat < 0 ? 'S' : 'N'} · ${coordinate.format(Math.abs(lon))}° ${lon < 0 ? 'O' : 'E'}`
    invalid.hidden = inDomain
    layer.classList.toggle('fault-preview-invalid', !inDomain)
    layer.hidden = false
  }

  return { update, hide }
}
