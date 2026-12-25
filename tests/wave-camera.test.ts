import assert from 'node:assert/strict'
import test from 'node:test'
import { waveCamera, waveEnd, waveStart } from '../src/waveCamera'

const duration = waveEnd - waveStart
const clockAt = (fraction: number) => waveStart + duration * fraction

test('la camera resta ferma prima dell’avvio e dopo lo stop della sequenza', () => {
  assert.ok(Number.isFinite(waveStart) && Number.isFinite(waveEnd) && duration > 0)
  for (const portrait of [false, true]) {
    const start = waveCamera(waveStart, portrait)
    const end = waveCamera(waveEnd, portrait)
    assert.deepEqual(waveCamera(clockAt(-.1), portrait), start)
    assert.deepEqual(waveCamera(clockAt(1.1), portrait), end)
    assert.notDeepEqual(start, end)
  }
})

test('la camera attraversa la scena senza salti di posizione, zoom o orientamento', () => {
  const steps = Math.max(320, Math.ceil(duration * 20))
  for (const portrait of [false, true]) {
    const start = waveCamera(waveStart, portrait)
    let previous = start
    for (let frame = 1; frame <= steps; frame++) {
      const t = clockAt(frame / steps)
      const view = waveCamera(t, portrait)
      const metres = Math.hypot((view.lon - previous.lon) * 109995, (view.lat - previous.lat) * 110605)
      assert.ok(metres < 2, `salto di posizione a ${t} s`)
      assert.ok(Math.abs(view.range - previous.range) < 1, `salto di zoom a ${t} s`)
      const yawStep = Math.abs(view.yaw - previous.yaw)
      assert.ok(Math.min(yawStep, 360 - yawStep) < 1, `salto di azimut a ${t} s`)
      assert.ok(Math.abs(view.tilt - previous.tilt) < 1, `salto di inclinazione a ${t} s`)
      previous = view
    }
    assert.ok(Math.hypot(previous.lon - start.lon, previous.lat - start.lat) > 1e-5)
  }
})

test('tornando allo stesso istante si ritrova la stessa inquadratura', () => {
  for (const portrait of [false, true]) {
    const t = clockAt(.43)
    const original = waveCamera(t, portrait)
    waveCamera(waveEnd, portrait)
    waveCamera(waveStart, !portrait)
    waveCamera(clockAt(.17), portrait)
    assert.deepEqual(waveCamera(t, portrait), original)
  }
})

test('tutte le pose campionate sono finite e nei limiti della camera', () => {
  for (const portrait of [false, true]) {
    for (let i = 0; i <= 120; i++) {
      const view = waveCamera(clockAt(i / 120), portrait)
      assert.ok(Object.values(view).every(Number.isFinite))
      assert.ok(view.lon >= -180 && view.lon <= 180)
      assert.ok(view.lat >= -90 && view.lat <= 90)
      assert.ok(view.range >= 1.7 && view.range <= 38_000_000)
      assert.ok(view.yaw >= 0 && view.yaw < 360)
      assert.ok(view.tilt >= 0 && view.tilt <= 90)
    }
  }
})
