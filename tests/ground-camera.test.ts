import assert from 'node:assert/strict'
import test from 'node:test'
import { urbanPose } from '../src/groundCamera'

const flat = (height = 10) => () => height
const close = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`)

test('first person keeps the eye over the input and looks about 20 m forward', () => {
  const pose = urbanPose({ lon: 116.28, lat: -8.9, yaw: 0, range: 1.7, pitch: 0, ground: flat() })
  close(pose.eye.lon, 116.28)
  close(pose.eye.lat, -8.9)
  close(pose.eye.altitudeM, 11.7)
  assert.ok(pose.target.lat > pose.eye.lat)
  close(pose.distance, 20)
  close(pose.tilt, 90)
})

test('heading is clockwise from north and positive pitch raises the first person view', () => {
  const north = urbanPose({ lon: 116.28, lat: -8.9, yaw: 0, range: 1.7, pitch: 0, ground: flat() })
  const east = urbanPose({ lon: 116.28, lat: -8.9, yaw: 90, range: 1.7, pitch: 0, ground: flat() })
  assert.ok(east.target.lon > east.eye.lon)
  close(east.target.lat, east.eye.lat)
  const raised = urbanPose({ lon: 116.28, lat: -8.9, yaw: 0, range: 1.7, pitch: 10, ground: flat() })
  assert.ok(raised.target.altitudeM > north.target.altitudeM)
  assert.ok(raised.tilt > north.tilt)
  const lowered = urbanPose({ lon: 116.28, lat: -8.9, yaw: 0, range: 1.7, pitch: -10, ground: flat() })
  assert.ok(lowered.target.altitudeM < north.target.altitudeM)
  assert.ok(lowered.target.altitudeM >= 10.11)
  assert.ok(lowered.tilt < north.tilt)
})

test('cinematic distances keep the site as the target and interpolate the specified camera height and tilt', () => {
  const at18 = urbanPose({ lon: 116, lat: -9, yaw: 90, range: 18, pitch: 0, ground: flat(100) })
  const at45 = urbanPose({ lon: 116, lat: -9, yaw: 90, range: 45, pitch: 0, ground: flat(100) })
  const at48 = urbanPose({ lon: 116, lat: -9, yaw: 90, range: 48, pitch: 0, ground: flat(100) })
  close(at18.distance, 18)
  close(at18.target.lon, 116)
  close(at18.eye.altitudeM - at18.target.altitudeM, 4)
  close(at45.distance, 45)
  close(at45.eye.altitudeM - at45.target.altitudeM, 14)
  close(at48.distance, 48)
  close(90 - at48.tilt, 24.5)
})

test('85 m is the orbit pose with ground target and exact Flight tilt convention', () => {
  const pose = urbanPose({ lon: 116.28, lat: -8.9, yaw: 90, range: 85, pitch: 6, ground: flat(42) })
  close(pose.distance, 85)
  close(pose.target.lon, 116.28)
  close(pose.target.lat, -8.9)
  close(pose.target.altitudeM, 42)
  close(pose.tilt, 48)
  assert.ok(pose.eye.lon < pose.target.lon, 'eastward view places the eye west of the target')
})

test('camera clears local terrain while the water offset at the target fades out by 85 m', () => {
  const pose = urbanPose({
    lon: 116.28, lat: -8.9, yaw: 90, range: 45, pitch: 0,
    ground: (lon, lat) => 2 + (116.28 - lon) * 100_000 + (lat + 8.9) * 100_000,
    water: () => 7,
  })
  close(pose.target.altitudeM, 2 + 5 * (1 - 45 / 85))
  const eyeGround = 2 + (116.28 - pose.eye.lon) * 100_000 + (pose.eye.lat + 8.9) * 100_000
  assert.ok(pose.eye.altitudeM >= eyeGround + 1.7)
})

test('clamps requested range to the supported 1.7–85 m interval and rejects invalid poses', () => {
  const ground = flat()
  close(urbanPose({ lon: 0, lat: 0, yaw: 0, range: 0, pitch: 0, ground }).eye.altitudeM, 11.7)
  close(urbanPose({ lon: 0, lat: 0, yaw: 0, range: 200, pitch: 0, ground }).distance, 85)
  assert.throws(() => urbanPose({ lon: Number.NaN, lat: 0, yaw: 0, range: 10, pitch: 0, ground }))
})

test('orbital pitch is bounded to Flight’s 2–76 degree interval', () => {
  const pose = urbanPose({ lon: 116, lat: -9, yaw: 0, range: 85, pitch: 80, ground: flat() })
  close(pose.tilt, 76)
})
