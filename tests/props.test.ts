import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { createPropReplay } from '../src/street/props.ts';

const ground = () => 0;
const up = new Vector3(0, 1, 0);

function prop(motion: 'scooter' | 'boat' | 'lounger', x: number, z: number) {
  const bounds = new Box3(new Vector3(-.22, 0, -.8), new Vector3(.22, 1.15, .8));
  const support = [];
  for (const px of [bounds.min.x, bounds.max.x]) {
    for (const py of [bounds.min.y, bounds.max.y]) {
      for (const pz of [bounds.min.z, bounds.max.z]) support.push(new Vector3(px, py, pz));
    }
  }
  return {
    placement: { motion, x, z, heading: 0, scale: 1, sand: false, lift: 0 },
    dryY: 0, dryRotation: new Quaternion(), bounds, support, contactRadius: .5,
  };
}

function samples(replay: ReturnType<typeof createPropReplay>) {
  return (t: number) => {
    const position = new Vector3();
    const rotation = new Quaternion();
    const poses: { position: Vector3; rotation: Quaternion }[] = [];
    replay(t, position, rotation, () => poses.push({ position: position.clone(), rotation: rotation.clone() }));
    return poses;
  };
}

test('a swamped scooter slides, stays on its side on the pavement, and rewinds', () => {
  const parked = prop('scooter', 1, 2);
  const flow = (_x: number, _z: number, t: number) => {
    if (t < 1) return { h: 0, vx: 0, vz: 0 };
    if (t < 5) return { h: 2, vx: 5, vz: -2 };
    return { h: .08, vx: -.4, vz: .3 };
  };
  const sample = samples(createPropReplay([parked], ground, flow, []));
  const first = sample(2.373);
  const [settled] = sample(30);
  assert.ok(settled.position.x > 3 && settled.position.z < 1);
  assert.ok(up.clone().applyQuaternion(settled.rotation).y < .2, 'the scooter has toppled');
  const lowest = Math.min(...parked.support.map(p => p.clone().applyQuaternion(settled.rotation).y));
  assert.ok(Math.abs(settled.position.y + lowest) < .001, 'the fallen model rests on its lowest support');
  assert.deepEqual(sample(60), [settled], 'the weak return flow leaves it where it settles');
  assert.deepEqual(sample(0), [{ position: new Vector3(1, 0, 2), rotation: parked.dryRotation }]);
  assert.deepEqual(sample(2.373), first);
  const direct = samples(createPropReplay([parked], ground, flow, []));
  assert.deepEqual(direct(2.373), first);
});

test('a scooter can slide along a façade and continue through a clear side', () => {
  const parked = prop('scooter', -2, -4);
  const wall = new Box3(new Vector3(-3.8, 0, -12), new Vector3(2.5, 6, -6));
  const sample = samples(createPropReplay([parked], ground, () => ({ h: 1.7, vx: 4, vz: -5 }), [wall]));
  let farthestByWall = -Infinity;
  for (let t = 0; t <= 12; t += .025) {
    const [{ position, rotation }] = sample(t);
    const box = parked.bounds.clone().applyMatrix4(new Matrix4().makeRotationFromQuaternion(rotation)).translate(position);
    if (box.min.x < wall.max.x) {
      assert.ok(box.min.z > wall.max.z - .007, `model clears the wall at ${t.toFixed(3)} s`);
      farthestByWall = Math.max(farthestByWall, position.x);
    }
  }
  const [{ position }] = sample(12);
  assert.ok(farthestByWall > 1, 'the scooter travels along the wall');
  assert.ok(position.x > wall.max.x && position.z < wall.max.z, 'the scooter clears the wall at its side');
});

test('the boat remains within its mooring and settles as the water retreats', () => {
  const boat = prop('boat', 0, 19);
  const sample = samples(createPropReplay([boat], ground, (_x, _z, t) =>
    t < 10 ? { h: 2, vx: 6, vz: -6 } : { h: 0, vx: 0, vz: 0 }, []));
  const [afloat] = sample(8);
  assert.ok(afloat.position.y > 1.4, 'the moored boat rises with the water');
  const [settled] = sample(40);
  assert.ok(Math.hypot(settled.position.x, settled.position.z - 19) <= 1.151);
  assert.ok(settled.position.y < .001);
  assert.deepEqual(sample(60), [settled]);
});
