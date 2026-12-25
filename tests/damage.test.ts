import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createStoreDamage, splitShopGeometry, type StreetFlow } from '../src/street/buildingDamage.ts';

const dry: StreetFlow = () => ({ h: 0, vx: 0, vz: 0 });

function pose(mesh: THREE.InstancedMesh, index: number) {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return matrix.elements;
}

async function storefront(name: string, variant: number) {
  const bytes = readFileSync(new URL(`../public/street/buildings/${name}.glb`, import.meta.url));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(buffer, '');
  scene.updateMatrixWorld(true);
  return scene.children.flatMap(source => source instanceof THREE.Mesh ? splitShopGeometry(source, variant) : []);
}

test('only the selected fabric strips of the authored canopy become movable', async () => {
  const [fabric, timber] = await Promise.all([storefront('kopi', 1), storefront('surf', 2)]);
  const clothPieces = fabric.filter(part => part.kind === 'canvas');
  assert.equal(clothPieces.length, 1);
  const cloth = clothPieces[0];
  assert.ok(cloth.geometry.index!.count > 100, 'several outer fabric strips move together');
  assert.deepEqual(cloth.pivot.toArray(), [0, 2.97, -.42], 'the strips stay anchored along the back of the canopy');
  assert.ok(fabric.some(part => part.kind === 'fixed'));
  assert.ok(timber.every(part => part.kind !== 'canvas'));
});

test('damage is local and the facade retains the highest wet mark during retreat', () => {
  const sites = [{ x: -10, z: -8.1, variant: 1 }, { x: 10, z: -8.1, variant: 1 }];
  const damage = createStoreDamage(new THREE.Group(), sites);
  const geometry = new THREE.BoxGeometry(.56, 1.06, .13).translate(3.61, .68, .315);
  const material = new THREE.MeshStandardMaterial();
  const menus = new THREE.InstancedMesh(geometry, material, sites.length);
  const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, sites.length);
  sites.forEach(({ x, z }, i) => menus.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, z)));
  const initial = sites.map((_, i) => pose(menus, i));
  damage.fixtures.push({
    kind: 'menu', mesh: menus, shops: [0, 1], model: new THREE.Matrix4(), pivot: new THREE.Vector3(3.61, .64, .315),
  });
  damage.stain(wall, [0, 1]);
  const wetness = wall.geometry.getAttribute('shopWetness');
  const flow: StreetFlow = (x, _z, t) => {
    if (t < 10 || t >= 15) return dry(x, _z, t);
    return x < 0 ? { h: 1.3, vx: 2, vz: -3 } : { h: .6, vx: 0, vz: 0 };
  };

  damage.damage(30, flow);
  const damaged = pose(menus, 0);
  assert.notDeepEqual(damaged, initial[0]);
  const transform = new THREE.Matrix4().fromArray(damaged);
  const center = new THREE.Vector3(3.61, .68, .315).applyMatrix4(transform);
  assert.ok(center.x > sites[0].x + 3.61, 'the current pushes the menu along the frontage');
  const positions = geometry.getAttribute('position');
  const point = new THREE.Vector3();
  const lowest = Math.min(...Array.from({ length: positions.count }, (_, index) => (
    point.fromBufferAttribute(positions, index).applyMatrix4(transform).y
  )));
  assert.ok(Math.abs(lowest - .148) < 1e-6, 'the fallen menu rests on the shop threshold');
  assert.deepEqual(pose(menus, 1), initial[1], 'still water leaves the second menu upright');
  assert.equal(wetness.getX(0), Math.fround(1.3));
  assert.equal(wetness.getX(1), Math.fround(.6));
  assert.equal(wetness.getY(0), 0);
  assert.equal(wetness.getY(1), 0);

  damage.damage(0, flow);
  assert.deepEqual(pose(menus, 0), initial[0]);
  assert.equal(wetness.getX(0), 0);
  damage.damage(30, flow);
  assert.deepEqual(pose(menus, 0), damaged);
});

test('market debris follows signed flow, settles and replays identically after seeking', () => {
  const row = new THREE.Group();
  const damage = createStoreDamage(row, [{ x: 0, z: -8.1, variant: 3 }, { x: 20, z: -8.1, variant: 0 }]);
  const crates = row.getObjectByName('Broken market crates') as THREE.InstancedMesh;
  const fruit = row.getObjectByName('Spilled market produce') as THREE.InstancedMesh;
  assert.equal(crates.count, 2);
  assert.equal(fruit.count, 4);
  const flow: StreetFlow = (_x, _z, t) => ({
    h: t >= 10 && t < 18 ? 1.35 : 0,
    vx: 1.2,
    vz: t < 12 ? -4 : 2.1,
  });

  damage.damage(12, flow);
  assert.ok(crates.visible);
  const surge = pose(crates, 0);
  damage.damage(17, flow);
  const retreat = pose(crates, 0);
  assert.ok(retreat[12] > surge[12] + 2);
  assert.ok(retreat[14] > surge[14] + 3, 'the retreat carries the crate seaward');
  damage.damage(25, flow);
  const settled = pose(crates, 0);
  assert.ok(settled[13] < retreat[13] - .8, 'the crate drops to grade as water dries');
  damage.damage(60, flow);
  assert.deepEqual(pose(crates, 0), settled);

  damage.damage(2, flow);
  assert.equal(crates.visible, false);
  damage.damage(60, flow);
  assert.deepEqual(pose(crates, 0), settled);
  damage.damage(60, dry);
  assert.equal(crates.visible, false);
});
