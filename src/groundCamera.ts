const DEG = Math.PI / 180
const WGS84_A = 6378137
const WGS84_E2 = 6.69437999014e-3
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

export type UrbanPoseInput = {
  lon: number
  lat: number
  yaw: number
  range: number
  pitch: number
  ground: (lon: number, lat: number) => number
  water?: (lon: number, lat: number) => number
}

type LocalPose = {
  eyeE: number
  eyeN: number
  eyeH: number
  targetE: number
  targetN: number
  targetH: number
}

function surface(input: UrbanPoseInput, lon: number, lat: number): number {
  const terrain = input.ground(lon, lat)
  const water = input.water?.(lon, lat)
  return Math.max(Number.isFinite(terrain) ? terrain : 0, Number.isFinite(water) ? water! : -Infinity)
}

function targetSurface(input: UrbanPoseInput, lon: number, lat: number, waterWeight = 1): number {
  const terrain = input.ground(lon, lat)
  const ground = Number.isFinite(terrain) ? terrain : 0
  const water = input.water?.(lon, lat)
  const waterOffset = Number.isFinite(water) ? Math.max(0, water! - ground) : 0
  return ground + waterOffset * waterWeight
}

function toGeo(lon: number, lat: number, east: number, north: number): [number, number] {
  const phi = lat * DEG
  const sin = Math.sin(phi)
  const denom = 1 - WGS84_E2 * sin * sin
  const meridian = WGS84_A * (1 - WGS84_E2) / denom ** 1.5
  const prime = WGS84_A / Math.sqrt(denom)
  return [lon + east / (prime * Math.max(1e-6, Math.cos(phi))) / DEG,
    clamp(lat + north / meridian / DEG, -89.999999, 89.999999)]
}

function point(input: UrbanPoseInput, east: number, north: number, height: number) {
  const [lon, lat] = toGeo(input.lon, input.lat, east, north)
  return { lon, lat, altitudeM: height }
}

function orbit(input: UrbanPoseInput, range: number, tilt: number, yaw: number): LocalPose {
  const h = range * Math.cos(tilt * DEG)
  const horizontal = range * Math.sin(tilt * DEG)
  const waterWeight = 1 - range / 85
  const targetH = targetSurface(input, input.lon, input.lat, waterWeight)
  return {
    targetE: 0, targetN: 0, targetH,
    eyeE: -horizontal * Math.sin(yaw * DEG),
    eyeN: -horizontal * Math.cos(yaw * DEG),
    eyeH: targetH + h,
  }
}

function firstPerson(input: UrbanPoseInput, yaw: number, pitch: number): LocalPose {
  const eyeH = surface(input, input.lon, input.lat) + 1.7
  const forward = 20
  const targetE = forward * Math.sin(yaw * DEG)
  const targetN = forward * Math.cos(yaw * DEG)
  const targetPoint = point(input, targetE, targetN, 0)
  const targetGround = surface(input, targetPoint.lon, targetPoint.lat)
  const targetH = Math.max(targetGround + .11, eyeH + forward * Math.tan(pitch * DEG))
  return { eyeE: 0, eyeN: 0, eyeH, targetE, targetN, targetH }
}

function poseDistance(p: LocalPose): number {
  return Math.hypot(p.eyeE - p.targetE, p.eyeN - p.targetN, p.eyeH - p.targetH)
}

function safeEye(input: UrbanPoseInput, p: LocalPose): LocalPose {
  const eyePoint = point(input, p.eyeE, p.eyeN, p.eyeH)
  const minimum = surface(input, eyePoint.lon, eyePoint.lat) + 1.7
  if (p.eyeH >= minimum) return p
  return { ...p, eyeH: minimum }
}

/** Camera pose over WGS84 coordinates. `tilt` follows the orbit convention: 0 is overhead, 90 is level. */
export function urbanPose(input: UrbanPoseInput): {
  eye: { lon: number; lat: number; altitudeM: number }
  target: { lon: number; lat: number; altitudeM: number }
  tilt: number
  distance: number
} {
  const values = [input.lon, input.lat, input.yaw, input.range, input.pitch]
  if (!values.every(Number.isFinite)) throw new TypeError('Coordinate e assetto devono essere finiti')
  if (typeof input.ground !== 'function') throw new TypeError('ground deve essere una funzione')
  const lon = input.lon
  const lat = clamp(input.lat, -89.999999, 89.999999)
  const yaw = ((input.yaw % 360) + 360) % 360
  const range = clamp(input.range, 1.7, 85)
  const pitch = clamp(input.pitch, -80, 80)
  const site = { ...input, lon, lat }
  let p: LocalPose

  if (range <= 1.7) {
    p = firstPerson(site, yaw, pitch)
  } else if (range < 18) {
    const near = firstPerson(site, yaw, pitch)
    const targetTilt = Math.acos(4 / 18) / DEG
    const far = orbit(site, 18, targetTilt + pitch, yaw)
    const f = (range - 1.7) / (18 - 1.7)
    p = {
      eyeE: near.eyeE + (far.eyeE - near.eyeE) * f,
      eyeN: near.eyeN + (far.eyeN - near.eyeN) * f,
      eyeH: near.eyeH + (far.eyeH - near.eyeH) * f,
      targetE: near.targetE + (far.targetE - near.targetE) * f,
      targetN: near.targetN + (far.targetN - near.targetN) * f,
      targetH: near.targetH + (far.targetH - near.targetH) * f,
    }
  } else {
    let tilt: number
    if (range <= 45) {
      const f = (range - 18) / (45 - 18)
      const low = Math.acos(4 / 18) / DEG
      const high = Math.acos(14 / 45) / DEG
      tilt = low + (high - low) * f + pitch
    } else if (range <= 48) {
      const f = (range - 45) / 3
      tilt = Math.acos(14 / 45) / DEG + (65.5 - Math.acos(14 / 45) / DEG) * f + pitch
    } else {
      const f = (range - 48) / (85 - 48)
      tilt = 65.5 + (42 - 65.5) * f + pitch
    }
    p = orbit(site, range, clamp(tilt, 2, range >= 85 ? 76 : 110), yaw)
  }

  p = safeEye(site, p)
  const eye = point(site, p.eyeE, p.eyeN, p.eyeH)
  const target = point(site, p.targetE, p.targetN, p.targetH)
  const horizontal = Math.hypot(p.eyeE - p.targetE, p.eyeN - p.targetN)
  const vertical = p.eyeH - p.targetH
  return {
    eye,
    target,
    tilt: Math.atan2(horizontal, vertical) / DEG,
    distance: poseDistance(p),
  }
}
