import test from 'node:test'
import assert from 'node:assert/strict'
import { UrbanClock, urbanTicks } from '../src/urbanClock'

test('selezione mantiene orari e rate indipendenti per sito e consente override istantaneo', () => {
  const clock = new UrbanClock()
  clock.select('lombok', 2400, 480, 2)
  clock.seek(900)
  clock.select('kuta', 1800, 300, 3)
  clock.seek(600)
  clock.select('lombok', 2400, 480, 9)
  assert.equal(clock.time, 900)
  assert.equal(clock.rate, 2)
  clock.select('lombok', 2400, 480, 9, 1200)
  assert.equal(clock.time, 1200)
  assert.equal(clock.rate, 2)
  clock.select('kuta', 1800, 300, 3)
  assert.equal(clock.time, 600)
  assert.equal(clock.rate, 3)
})

test('la riproduzione aspetta ready, avanza al rate e si ferma al termine', () => {
  const clock = new UrbanClock()
  clock.select('ampenan', 600, 120, 2)
  clock.toggle(true)
  assert.equal(clock.advance(30, false), 120)
  assert.equal(clock.advance(30, true), 180)
  clock.seek(590)
  assert.equal(clock.advance(20, true), 600)
  assert.equal(clock.playing, false)
  clock.toggle(true)
  assert.equal(clock.time, 0)
  assert.equal(clock.playing, true)
})

test('pausa, reset e seek rispettano il dominio del replay', () => {
  const clock = new UrbanClock()
  clock.select('lembar', 100, 20, 1)
  clock.toggle(true)
  clock.advance(10, true)
  clock.toggle(false)
  assert.equal(clock.time, 30)
  assert.equal(clock.advance(10, true), 30)
  clock.seek(-1)
  assert.equal(clock.time, 0)
  clock.seek(101)
  assert.equal(clock.time, 100)
  clock.reset()
  assert.equal(clock.time, 0)
  assert.equal(clock.playing, false)
})

test('rifiuta parametri non validi', () => {
  const clock = new UrbanClock()
  assert.throws(() => clock.select('', 100, 0, 1))
  assert.throws(() => clock.select('x', 0, 0, 1))
  assert.throws(() => clock.select('x', 100, 101, 1))
  assert.throws(() => clock.select('x', 100, 0, 0))
  assert.throws(() => clock.select('x', 100, 0, 1, Number.NaN))
  clock.select('x', 100, 0, 1)
  assert.throws(() => clock.seek(Number.POSITIVE_INFINITY))
  assert.throws(() => clock.advance(-1, true))
})

test('urbanTicks termina al valore richiesto con quattro fino a otto segmenti', () => {
  for (const end of [600, 1800, 2400, 4500]) {
    const ticks = urbanTicks(end)
    assert.equal(ticks[0], 0)
    assert.equal(ticks.at(-1), end)
    assert.ok(ticks.length - 1 >= 4 && ticks.length - 1 <= 8)
    assert.ok(ticks.every((tick, i) => i === 0 || tick > ticks[i - 1]))
  }
  assert.deepEqual(urbanTicks(600), [0, 100, 200, 300, 400, 500, 600])
  assert.deepEqual(urbanTicks(480), [0, 120, 240, 360, 480])
  assert.deepEqual(urbanTicks(2400), [0, 600, 1200, 1800, 2400])
})
