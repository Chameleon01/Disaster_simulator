import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceLogDistance, flightLoadingFloor, interpolateHeading, normalizeHeading, wheelZoomFactor,
} from '../src/flightMath';

const near = 1.67;
const far = 38_000_000;
const dt = 1 / 60;

function approach(start: number, goal: number, floor: number) {
  let distance = start;
  const target = Math.max(goal, floor);
  for (let i = 0; i < 360 && distance !== target; i++) {
    const next = advanceLogDistance(distance, goal, dt, floor);
    assert.ok(next >= Math.min(distance, target) && next <= Math.max(distance, target));
    assert.ok(Math.abs(Math.log(next / distance)) <= 5.2 * dt + 1e-12);
    distance = next;
  }
  return distance;
}

test('flight distance eases across loading gates and resumes towards the same goal', () => {
  const bayGate = flightLoadingFloor(false, false, near);
  const streetGate = flightLoadingFloor(true, false, near);
  assert.equal(flightLoadingFloor(false, true, near), bayGate);
  assert.equal(approach(far, near, bayGate), bayGate);
  assert.equal(approach(bayGate, near, streetGate), streetGate);
  assert.equal(approach(streetGate, near, flightLoadingFloor(true, true, near)), near);
  assert.equal(approach(near, far, near), far);
  assert.equal(approach(near, near, streetGate), streetGate);
});

test('log interpolation stays bounded and settles exactly at near, far and loading limits', () => {
  for (const target of [near, 720, 12500, far]) {
    assert.equal(advanceLogDistance(target * (1 + 1e-10), target, dt, near), target);
    assert.equal(advanceLogDistance(target * (1 - 1e-10), target, dt, near), target);
    assert.equal(advanceLogDistance(target, target, 1000, near), target);
    assert.equal(advanceLogDistance(target * 2, target, 1_000, near), target);
  }
  assert.equal(advanceLogDistance(far, near, 0, near), far);
  assert.equal(advanceLogDistance(far, near, NaN, near), far);
  assert.equal(advanceLogDistance(NaN, near, dt, 720), 720);
});

test('heading interpolation stays on the same short arc after repeated turns', () => {
  const start = 360 * 1000 + 176;
  const end = -360 * 159 - 174;
  assert.equal(normalizeHeading(start, 360), 176);
  assert.equal(interpolateHeading(start, end, -.01, 360), 176);
  assert.equal(interpolateHeading(start, end, .4, 360), -180);
  assert.equal(interpolateHeading(start, end, 1.01, 360), -174);
  let previous = interpolateHeading(start, end, 0, 360);
  for (let i = 1; i <= 100; i++) {
    const next = interpolateHeading(start, end, i / 100, 360);
    assert.ok(Math.abs(normalizeHeading(next - previous, 360) - .1) < 1e-10);
    previous = next;
  }
  assert.equal(interpolateHeading(0, Math.PI, .5), -Math.PI / 2);
  assert.ok(Math.abs(interpolateHeading(1200 * 2 * Math.PI + .15, -.15, .5)) < 1e-12);
});

test('wheel input converts delta units, preserves pinch sensitivity and caps coarse steps', () => {
  const factor = (deltaY: number, deltaMode = 0, ctrlKey = false, viewport = 720) =>
    wheelZoomFactor({ deltaY, deltaMode, ctrlKey }, viewport);
  assert.equal(factor(3, 1), factor(48));
  assert.equal(factor(.1, 2), factor(72));
  assert.ok(factor(10, 0, true) > factor(10));
  assert.ok(factor(-10, 0, true) < factor(-10));
  assert.ok(Math.abs(factor(-10, 0, true) * factor(10, 0, true) - 1) < 1e-12);
  assert.equal(factor(50, 2), Math.exp(.85));
  assert.equal(factor(-1000, 1), Math.exp(-.85));
  assert.equal(factor(0), 1);
  assert.equal(factor(Infinity), 1);
});
