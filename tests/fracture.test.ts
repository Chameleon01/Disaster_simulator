import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { splitShopGeometry } from '../src/street/buildingDamage.ts';
import { structureEffects } from '../src/structures/fracture.ts';
import { sites } from '../src/structures/response.ts';

const storefronts = ['warung', 'kopi', 'surf', 'pasar', 'rumah'];
const levelTolerance = .003;
const minimumArea = 20;
const plates = [
  { name: 'ground floor', level: .19, rigidPart: 0 },
  { name: 'slab underside', level: 2.86, rigidPart: 16 },
  { name: 'slab top', level: 2.98, rigidPart: 16 },
];

for (const [variant, name] of storefronts.entries()) {
  test(`${name}: floor stays fixed and slab has its own rigid part`, async () => {
    const bytes = readFileSync(new URL(`../public/street/buildings/${name}.glb`, import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
    scene.updateMatrixWorld(true);

    const structure = structureEffects();
    const site = sites.findIndex(location => location.variant === variant);
    assert.notEqual(site, -1, 'the variant has a location in the shipped street');
    const found = new Map(plates.map(plate => [plate.name, 0]));
    const triangle = new THREE.Triangle();
    const corners = [triangle.a, triangle.b, triangle.c];

    scene.traverse(source => {
      if (!(source instanceof THREE.Mesh)) return;
      for (const { kind, geometry } of splitShopGeometry(source, variant)) {
        if (kind !== 'fixed') continue;
        const mesh = new THREE.InstancedMesh(geometry, source.material, 1);
        structure.register(mesh, variant, [site], source.matrixWorld.clone());

        const index = geometry.index!;
        const positions = geometry.getAttribute('position');
        const parts = geometry.getAttribute('rigidPart');
        for (let offset = 0; offset < index.count; offset += 3) {
          for (const [vertex, point] of corners.entries()) {
            point.fromBufferAttribute(positions, index.getX(offset + vertex)).applyMatrix4(source.matrixWorld);
          }
          if (triangle.getArea() < minimumArea) continue;
          const plate = plates.find(({ level }) => corners.every(point => Math.abs(point.y - level) <= levelTolerance));
          if (!plate) continue;
          found.set(plate.name, (found.get(plate.name) ?? 0) + 1);
          for (let vertex = 0; vertex < 3; vertex++) {
            assert.equal(parts.getX(index.getX(offset + vertex)), plate.rigidPart,
              `${plate.name} at y=${plate.level} m, triangle ${offset / 3}, vertex ${vertex}`);
          }
        }
      }
    });

    for (const plate of plates) {
      assert.ok((found.get(plate.name) ?? 0) >= 2, `expected two large horizontal triangles for the ${plate.name}`);
    }
  });
}
