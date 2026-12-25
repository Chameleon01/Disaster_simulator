import type { Replay, Station } from './data'

const radians = Math.PI / 180
const semiMajorKm = 6378.137
const flattening = 1 / 298.257223563
const semiMinorKm = semiMajorKm * (1 - flattening)

// Vincenty's inverse solution on the WGS 84 ellipsoid. The replay only spans a
// few degrees, so none of the candidate pairs can be close to antipodal.
function distanceKm(lon: number, lat: number, targetLon: number, targetLat: number) {
  const u = Math.atan((1 - flattening) * Math.tan(lat * radians))
  const v = Math.atan((1 - flattening) * Math.tan(targetLat * radians))
  const sinU = Math.sin(u), cosU = Math.cos(u)
  const sinV = Math.sin(v), cosV = Math.cos(v)
  const longitude = (targetLon - lon) * radians
  let lambda = longitude
  for (let iteration = 0; iteration < 16; iteration++) {
    const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda)
    const sinSigma = Math.hypot(cosV * sinLambda, cosU * sinV - sinU * cosV * cosLambda)
    if (sinSigma === 0) return 0
    const cosSigma = sinU * sinV + cosU * cosV * cosLambda
    const sigma = Math.atan2(sinSigma, cosSigma)
    const sinAlpha = cosU * cosV * sinLambda / sinSigma
    const cosAlpha2 = Math.max(0, 1 - sinAlpha ** 2)
    const cosMid = cosAlpha2 === 0 ? 0 : cosSigma - 2 * sinU * sinV / cosAlpha2
    const c = flattening / 16 * cosAlpha2 * (4 + flattening * (4 - 3 * cosAlpha2))
    const next = longitude + (1 - c) * flattening * sinAlpha
      * (sigma + c * sinSigma * (cosMid + c * cosSigma * (2 * cosMid ** 2 - 1)))
    if (Math.abs(next - lambda) < 1e-13) {
      const k = cosAlpha2 * (semiMajorKm ** 2 - semiMinorKm ** 2) / semiMinorKm ** 2
      const a = 1 + k / 16384 * (4096 + k * (-768 + k * (320 - 175 * k)))
      const b = k / 1024 * (256 + k * (-128 + k * (74 - 47 * k)))
      const correction = b * sinSigma * (cosMid + b / 4 * (
        cosSigma * (2 * cosMid ** 2 - 1) - b / 6 * cosMid * (4 * sinSigma ** 2 - 3) * (4 * cosMid ** 2 - 3)
      ))
      return semiMinorKm * a * (sigma - correction)
    }
    lambda = next
  }
  return Infinity
}

function wetTrace(replay: Replay, index: number, depthM: number) {
  const { width, height } = replay.meta.grid
  const { dryValue, scaleM, timesS } = replay.meta.eta
  const stride = width * height
  const values: number[] = []
  for (let frame = 0; frame < timesS.length; frame++) {
    const sample = replay.eta[frame * stride + index]
    const etaM = sample * scaleM
    if (!Number.isFinite(etaM) || sample === dryValue || sample === -32768 || sample === 32767 || depthM + etaM <= 0) {
      return null
    }
    values.push(etaM)
  }
  return values.length > 0 ? values : null
}

/** Pick a continuously wet offshore pixel center and preserve its native 45 s samples. */
export function offshore(replay: Replay, lon: number, lat: number, maxRadiusKm = 8): Station | null {
  const { west, east, south, north, width, height } = replay.meta.grid
  if (![lon, lat, maxRadiusKm].every(Number.isFinite) || maxRadiusKm < 0
    || lon < west || lon > east || lat < south || lat > north) return null

  const dl = (east - west) / width
  const dp = (north - south) / height
  // A conservative rectangle prunes the candidate set before ellipsoidal distance checks.
  const latPad = maxRadiusKm / 110
  const lonPad = latPad / Math.cos(Math.max(Math.abs(south), Math.abs(north)) * radians)
  const firstCol = Math.max(0, Math.floor((lon - lonPad - west) / dl))
  const lastCol = Math.min(width - 1, Math.floor((lon + lonPad - west) / dl))
  const firstRow = Math.max(0, Math.floor((north - lat - latPad) / dp))
  const lastRow = Math.min(height - 1, Math.floor((north - lat + latPad) / dp))

  let nearest: Station | null = null
  let nearestKm = maxRadiusKm
  for (let row = firstRow; row <= lastRow; row++) {
    const latitude = north - (row + .5) * dp
    for (let col = firstCol; col <= lastCol; col++) {
      const index = row * width + col
      const depthM = -replay.elevation[index] * replay.meta.topography.scaleM
      // The H77 display excludes still-water depths of 5 m or less.
      if (!(depthM > 5 && depthM <= 11_500)) continue
      const longitude = west + (col + .5) * dl
      const km = distanceKm(lon, lat, longitude, latitude)
      if (km > nearestKm || (nearest && km === nearestKm)) continue
      const etaM = wetTrace(replay, index, depthM)
      if (!etaM) continue
      const times = replay.meta.eta.timesS
      const peakM = Math.max(...etaM)
      // Report the first saved departure of at least 5 cm from t=0, in either
      // direction. Use the integer signal so quantization doesn't shift crossing times.
      const stride = width * height
      const initial = replay.eta[index]
      const arrival = times.findIndex((_, frame) =>
        Math.abs(replay.eta[frame * stride + index] - initial) * replay.meta.eta.scaleM >= .05)
      nearest = {
        id: `ocean-${row}-${col}`, name: 'Sonda virtuale in mare',
        latitude, longitude, depthM, etaM, peakM, peakS: times[etaM.indexOf(peakM)],
        arrivalS: arrival < 0 ? null : times[arrival],
      }
      nearestKm = km
    }
  }
  return nearest
}

const sectors = [
  ['northwest', 'Costa nord-occidentale', 116.1, -8.285],
  ['north', 'Costa settentrionale', 116.34, -8.205],
  ['northeast', 'Costa nord-orientale', 116.53, -8.256],
  ['east-north', 'Costa orientale, settore nord', 116.72, -8.44],
  ['east', 'Costa orientale, settore centrale', 116.72, -8.61],
  ['southeast', 'Costa sud-orientale', 116.62, -8.92],
  ['south', 'Costa meridionale', 116.35, -8.985],
  ['southwest', 'Costa sud-occidentale', 116.08, -8.943],
  ['west-south', 'Costa occidentale, settore sud', 115.94, -8.70],
  ['west', 'Costa occidentale, settore centrale', 116.01, -8.56],
] as const

export function islandStations(replay: Replay): Station[] {
  const cells = new Set<string>()
  const stations: Station[] = []
  for (const [sector, name, lon, lat] of sectors) {
    const station = offshore(replay, lon, lat)
    if (!station || cells.has(station.id)) continue
    cells.add(station.id)
    stations.push({ ...station, id: `lombok-${sector}`, name })
  }
  return stations
}
