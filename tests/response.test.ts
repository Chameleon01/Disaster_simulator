import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import type { FlowAt } from '../src/probe.ts'
import { hydraulics } from '../src/street/hydraulics.ts'
import { assess, designs, factors, frames, lineLoad, sites, solve } from '../src/structures/response.ts'

const center = sites[12]
const solid = designs[center.variant].solid
const rho = 1100
const gravity = 9.81

function nearby(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected} (±${tolerance})`)
}

test('dry facades and balanced still-water heads exert no net line load', () => {
  assert.equal(lineLoad(center, 0, () => ({ h: 0, vx: 8, vz: -4 })), 0)
  assert.equal(lineLoad(center, 0, () => ({ h: 2.1, vx: 0, vz: 0 })), 0)
  for (const variant of designs.keys()) {
    const response = solve(new Float64Array(frames), variant)
    assert.equal(response.yieldS, null)
    assert.equal(response.onset, null)
    assert.ok(response.displacement.every(displacement => displacement === 0))
  }
})

test('hydrostatic load integrates pressure over the wetted first storey and reverses with head', () => {
  function head(front: number, rear: number) {
    return lineLoad(center, 0, (_x, z) => ({ h: z > center.z ? front : rear, vx: 0, vz: 0 }))
  }

  const belowStorey = solid * rho * gravity * (2 ** 2 - 1 ** 2) / 2
  const aboveStorey = solid * rho * gravity * (3 * (4.5 - 1.5) - 0.5)
  nearby(head(2, 1), belowStorey, 1e-8, 'depth below storey height')
  nearby(head(4.5, 1), aboveStorey, 1e-8, 'depth above storey height')
  nearby(head(1, 4.5), -aboveStorey, 1e-8, 'reversed head')
})

test('drag scales as the squared normal speed and changes sign with the flow', () => {
  function drag(h: number, vz: number) {
    return lineLoad(center, 0, () => ({ h, vx: 20, vz }))
  }

  const unitDrag = solid * 0.5 * rho * 2 * 1.5
  nearby(drag(1.5, -1), unitDrag, 1e-8, 'toward land')
  nearby(drag(1.5, -2), 4 * unitDrag, 1e-8, 'double speed')
  nearby(drag(1.5, 2), -4 * unitDrag, 1e-8, 'toward sea')
  nearby(drag(4, -1), 2 * unitDrag, 1e-8, 'wetted height capped at first storey')
  assert.equal(drag(1.5, 0), 0)
})

test('line load uses the larger signed resultant when drag and head overlap', () => {
  function combined(vz: number) {
    const flowAt: FlowAt = (_x, z) => ({ h: z > center.z ? 2 : 1, vx: 0, vz })
    return lineLoad(center, 0, flowAt)
  }

  const head = solid * rho * gravity * 1.5
  const drag = -solid * 0.5 * rho * 2 * 2 * 4 ** 2
  nearby(combined(-2), head, 1e-8, 'head dominates drag of same sign')
  nearby(combined(4), drag, 1e-8, 'drag dominates head of opposite sign')
})

test('short and sustained pulses with the same peak yield different structural outcomes', () => {
  const variant = 0
  const peak = designs[variant].capacity * 1000 * 1.1
  const pulse = (duration: number) => Float64Array.from({ length: frames }, (_, i) =>
    i > 0 && i <= duration ? peak : 0)
  const brief = solve(pulse(1), variant)
  const sustained = solve(pulse(4), variant)
  const reversed = solve(pulse(4).map(load => -load), variant)

  assert.ok(brief.yieldS !== null)
  assert.equal(brief.onset, null)
  assert.ok(sustained.yieldS !== null && sustained.onset !== null && sustained.onset > sustained.yieldS)
  assert.equal(sustained.sign, 1)
  assert.equal(reversed.onset, sustained.onset)
  assert.equal(reversed.sign, -1)
  nearby(reversed.displacement.at(-1)!, -sustained.displacement.at(-1)!, 1e-8, 'reversed displacement')
})

function replayGrid(name: 'bore' | 'flow', samples: number) {
  const compressed = readFileSync(new URL(`../public/street/${name}.i16.gz`, import.meta.url))
  const bytes = gunzipSync(compressed, { maxOutputLength: samples * Int16Array.BYTES_PER_ELEMENT })
  assert.equal(bytes.byteLength, samples * Int16Array.BYTES_PER_ELEMENT)
  return new Int16Array(bytes.buffer, bytes.byteOffset, samples)
}

test('all 25 shipped sites respond to capacity changes and converge under timestep refinement', () => {
  const depth = replayGrid('bore', 513 * 457 * (frames + 1))
  const velocity = replayGrid('flow', 257 * 129 * 2 * frames)
  const reports = assess(hydraulics(depth, velocity).flowAt)
  assert.equal(reports.length, 25)
  assert.deepEqual(factors.map((_, j) => reports.filter(site => site.runs[j].onset !== null).length), [17, 14, 13])

  for (const report of reports) {
    assert.equal(report.loads.length, frames)
    assert.ok(report.loads.every(Number.isFinite))
    assert.ok(report.peak > 0)
    let previous = -Infinity
    for (const [j, factor] of factors.entries()) {
      const normal = report.runs[j]
      const finer = solve(report.loads, report.variant, factor, 60)
      const reference = solve(report.loads, report.variant, factor, 120)
      const label = `site ${report.id}, capacity ×${factor}`
      const onset = normal.onset ?? Infinity
      assert.ok(onset >= previous, `${label}: increasing capacity should delay failure for this bore`)
      previous = onset
      for (const [run, eventTolerance, displacementTolerance] of [
        [normal, 0.016, 0.010],
        [finer, 0.009, 0.006],
      ] as const) {
        assert.equal(run.sign, reference.sign, label)
        for (const event of ['onset', 'yieldS'] as const) {
          const expected = reference[event]
          const actual = run[event]
          if (expected === null) {
            assert.equal(actual, null, `${label}: ${event}`)
          } else {
            assert.ok(actual !== null, `${label}: missing ${event}`)
            nearby(actual, expected, eventTolerance, `${label}: ${event}`)
          }
        }
        nearby(Math.max(...run.displacement.map((x, i) => Math.abs(x - reference.displacement[i]))),
          0, displacementTolerance, `${label}: maximum displacement difference`)
      }
    }
  }
})
