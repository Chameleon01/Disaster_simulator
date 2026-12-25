import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { hydraulics } from '../src/street/hydraulics.ts'

const width = 513
const height = 457
const cells = width * height
const frames = 241
const framesPerSecond = 4
const visibleDepthMm = 18
const flowWidth = 257
const flowHeight = 129

function loadGrid(name: string, samples: number) {
  const compressed = readFileSync(new URL(`../public/street/${name}.i16.gz`, import.meta.url))
  const expectedBytes = samples * Int16Array.BYTES_PER_ELEMENT
  const bytes = gunzipSync(compressed, { maxOutputLength: expectedBytes })
  assert.equal(bytes.byteLength, expectedBytes, `${name} has the expected number of int16 samples`)
  return new Int16Array(bytes.buffer, bytes.byteOffset, samples)
}

const bore = loadGrid('bore', (frames + 1) * cells)
const flow = loadGrid('flow', frames * flowWidth * flowHeight * 2)

function cell(x: number, z: number) {
  return (z + 108) * 2 * width + (x + 128) * 2
}

function depth(frame: number, index: number) {
  return bore[(frame + 1) * cells + index]
}

function flowCell(frame: number, x: number, z: number) {
  return 2 * ((frame * flowHeight + z + 8) * flowWidth + x + 128)
}

function trace(x: number, z: number) {
  const index = cell(x, z)
  return Array.from({ length: frames }, (_, frame) => depth(frame, index))
}

function firstWet(water: number[]) {
  const frame = water.findIndex(mm => mm >= visibleDepthMm)
  assert.ok(frame >= 0, 'the bore reaches this sample')
  return frame / framesPerSecond
}

test('the bore starts from equilibrium, advances inland, and recedes', () => {
  assert.equal(bore[cell(0, 0)], -115, 'road cut is stored in millimetres')
  assert.equal(bore[cell(0, 5)], 0, 'sidewalk sits at grade')
  assert.ok(bore[cell(0, 100)] < -7000, 'the seaward bed lies below the road')

  for (let index = 0; index < cells; index++) {
    const initial = depth(0, index)
    if (initial !== Math.max(0, -2300 - bore[index])) {
      assert.fail(`Initial water depth disagrees with the −2.3 m level at cell ${index}`)
    }
  }

  const arrivals = [30, 10, 0, -5].map(z => {
    const water = trace(0, z)
    assert.equal(water[0], 0, `Transect at z=${z} m begins dry`)
    return firstWet(water)
  })
  assert.ok(arrivals.every((time, i) => i === 0 || time > arrivals[i - 1]), 'the front advances inland')
  assert.ok(arrivals[2] >= 25 && arrivals[2] < 27, 'water reaches the road around 26 s')

  const sea = trace(0, 100)
  const drawdown = sea.findIndex(mm => mm < sea[0] - 500)
  const offshoreCrest = sea.findIndex(mm => mm > sea[0] + 2000)
  assert.ok(drawdown > 0 && offshoreCrest > drawdown, 'offshore drawdown precedes the crest')

  const road = trace(0, 0)
  const peak = Math.max(...road)
  const peakTime = road.indexOf(peak) / framesPerSecond
  assert.equal(peak, 2953, 'the center road peaks at 2.953 m')
  assert.ok(peakTime > arrivals[2] && peakTime < 36, 'the road crests after arrival')
  assert.ok(road[frames - 1] < peak * .15, 'the road shallows substantially by the final frame')
})

test('water fills the open alley while storefronts remain impermeable', () => {
  for (const [x, z] of [[0, -10], [10, -8], [10, -10]]) {
    assert.ok(trace(x, z).every(mm => mm === 0), `The footprint at (${x}, ${z}) stays dry`)
  }

  const alley = [trace(5, -8), trace(5, -10), trace(5, -25), trace(5, -60)]
  const arrivals = alley.map(firstWet)
  assert.ok(arrivals.every((time, i) => i === 0 || time > arrivals[i - 1]), 'water crosses the alley into the area behind the shops')
  assert.ok(Math.max(...alley[1]) > 1500, 'the alley floods to over 1.5 m at the storefront transect')
  assert.ok(Math.max(...alley[3]) > 100, 'water reaches the inland slope')
})

test('inundation stays within the grid and reaches 108 m from the initial shoreline', () => {
  const shoreline = new Int16Array(width).fill(height)
  const inland = new Int16Array(width).fill(height)
  for (let frame = 0; frame < frames; frame++) {
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const mm = depth(frame, row * width + col)
        if (mm < 0 || mm >= 25_000) assert.fail(`Invalid depth ${mm} at frame ${frame}, cell (${col}, ${row})`)
        if (frame === 0 && mm > 0 && row < shoreline[col]) shoreline[col] = row
        if (mm >= 50 && row < inland[col]) inland[col] = row
      }
    }
  }

  const extent = Array.from(shoreline, (row, col) => {
    assert.ok(row < height && inland[col] < height, 'each transect spans both the shoreline and inundation')
    assert.ok(inland[col] > 0, 'the 5 cm inundation front stays inside the land boundary')
    return (row - inland[col]) * .5
  }).sort((a, b) => a - b)
  assert.equal(extent[extent.length - 1], 108)
  assert.equal(extent[Math.floor(extent.length / 2)], 95.5, 'median inland extent in metres')
})

test('the signed flow grid shows inland surge and seaward recession', () => {
  let maxSpeedSquared = 0
  const roadFlow: number[] = []
  for (let frame = 0; frame < frames; frame++) {
    for (let row = 0; row < flowHeight; row++) {
      for (let col = 0; col < flowWidth; col++) {
        const x = col - 128
        const z = row - 8
        const offset = flowCell(frame, x, z)
        const vx = flow[offset]
        const vz = flow[offset + 1]
        const speedSquared = vx * vx + vz * vz
        maxSpeedSquared = Math.max(maxSpeedSquared, speedSquared)
        if (speedSquared && (frame === 0 || depth(frame, cell(x, z)) < visibleDepthMm)) {
          assert.fail(`Nonzero flow in the initial state or dry cell at frame ${frame}, cell (${col}, ${row})`)
        }
      }
    }
    const shop = flowCell(frame, 10, -8)
    assert.equal(flow[shop], 0, 'no alongshore flow inside the shop footprint')
    assert.equal(flow[shop + 1], 0, 'no cross-shore flow inside the shop footprint')
    roadFlow.push(flow[flowCell(frame, 0, 0) + 1])
  }
  const maxSpeed = Math.sqrt(maxSpeedSquared) * .01
  assert.ok(maxSpeed > 9 && maxSpeed < 10, 'peak sampled speed is about 9 m/s')
  assert.ok(roadFlow.some(vz => vz < -500), 'the incoming bore moves inland')
  assert.ok(roadFlow.slice(30 * framesPerSecond).some(vz => vz > 50), 'the later flow returns seaward')
})

test('the browser sampler interpolates flow and retains maximum reach when seeking', () => {
  const model = hydraulics(bore, flow)
  const frame = 26 * framesPerSecond
  function halfway(first: number, second: number, factor: number) {
    return (first + second) * .5 * factor
  }
  const a = flowCell(frame, 0, 0)
  const b = flowCell(frame + 1, 0, 0)
  const sampled = model.flowAt(0, 0, 26.125)
  const near = (actual: number, expected: number) => {
    assert.ok(Math.abs(actual - expected) < 1e-10, `Expected ${actual} to equal ${expected}`)
  }
  near(sampled.h, halfway(depth(frame, cell(0, 0)), depth(frame + 1, cell(0, 0)), .001))
  near(sampled.vx, halfway(flow[a], flow[b], .01))
  near(sampled.vz, halfway(flow[a + 1], flow[b + 1], .01))
  near(model.gauge(26.125).speed, Math.hypot(sampled.vx, sampled.vz))

  const alley = model.flowAt(5, -14, 36)
  assert.ok(alley.h > .1, 'depth is available past the seaward velocity grid')
  assert.deepEqual([alley.vx, alley.vz], [0, 0])
  assert.equal(model.gauge(60).reach, 108, 'maximum reach is retained after retreat')
  assert.deepEqual(model.gauge(0), { depth: 0, speed: 0, reach: 0 })
  near(model.gauge(60).depth, .294)

  for (const x of [-128, 128]) {
    const boundary = model.flowAt(x, 120, 60)
    const offset = flowCell(frames - 1, x, 120)
    assert.ok(Math.abs(boundary.h - depth(frames - 1, cell(x, 120)) * .001) < .001)
    assert.ok(Math.abs(boundary.vx - flow[offset] * .01) < .01)
    assert.ok(Math.abs(boundary.vz - flow[offset + 1] * .01) < .01)
  }
})
