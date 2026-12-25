import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

type Site = { x: number; z: number; variant: number };
type Kind = 'aggregate' | 'masonry' | 'tiles' | 'timber' | 'concrete';

type Piece = {
  site: number;
  kind: Kind;
  x: number;
  z: number;
  sourceX: number;
  sourceZ: number;
  stack: number;
  scale: number;
  heading: number;
  roll: number;
  pitch: number;
  drop: number;
  delay: number;
  spin: number;
};

const kinds: Kind[] = ['aggregate', 'masonry', 'tiles', 'timber', 'concrete'];
const fragments: Kind[] = ['masonry', 'tiles', 'masonry', 'timber', 'concrete', 'tiles'];

function piecesByShop(sites: Site[]) {
  const pieces: Piece[] = [];
  sites.forEach((site, index) => {
    let seed = ((site.variant + 1) * 863 + Math.round(site.x * 100) * 181) >>> 0;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    function place(kind: Kind, x: number, z: number, stack: number, scale: number, heap = false) {
      const drop = heap ? .28 + random() * .27 : 1.7 + random() * 3.1;
      pieces.push({
        site: index, kind, x: site.x + x, z: site.z + z,
        sourceX: site.x + x * .76,
        sourceZ: site.z + Math.min(-.18, z * .83),
        stack, scale, drop,
        heading: random() * Math.PI * 2, roll: (random() - .5) * .28, pitch: (random() - .5) * .21,
        delay: heap ? random() * .17 : .10 + random() * .66,
        spin: (random() - .5) * (heap ? .8 : 4.6),
      });
    }
    // Low heaps provide continuous contact with the paving beneath larger broken sections.
    const heaps = [[-1.3,-4.5],[1.25,-4.1],[-.72,-2.45],[1.16,-1.97]].map(([x,z]) => {
      const cx = x + (random() - .5) * .6, cz = z + (random() - .5) * .64;
      const scale = .94 + random() * .25;
      place('aggregate', cx, cz, 0, scale, true);
      return { x: cx, z: cz, scale };
    });
    for (const [i, heap] of heaps.entries()) {
      const x = heap.x + (random() - .5) * .26;
      const z = heap.z + (random() - .5) * .25;
      const base = .32 * heap.scale;
      place('masonry', x, z, base, .91 + random() * .15);
      if (i < 2) place(i ? 'timber' : 'tiles', x + .15, z, base + .35, .86 + random() * .2);
    }
    for (let i = 0; i < 13; i++) {
      const x = (random() - .5) * 5.1;
      const z = -1.05 - random() * 4.9;
      const height = Math.max(0, ...heaps.map(heap =>
        .33 * heap.scale * (1 - Math.hypot(x - heap.x,z - heap.z) / (.71 * heap.scale))));
      place(fragments[(i + site.variant) % fragments.length], x, z, height, .66 + random() * .45);
    }
    for (let i = 0; i < 10; i++) {
      const x = (random() - .5) * 7.9;
      const z = .81 - random() * 2.3;
      place(fragments[(i * 5 + site.variant) % fragments.length], x, z, 0, .25 + random() * .44);
    }
  });
  return pieces;
}

/** Illustrative debris fall and settling, evaluated directly from each shop's failure time. */
export async function addRubble(
  row: THREE.Group,
  sites: Site[],
): Promise<(t: number, onsets: readonly (number | null)[]) => void> {
  const rubble = new THREE.Group();
  rubble.name = 'Fractured masonry, roof tiles and timber';
  const loader = new GLTFLoader();
  const { scene } = await loader.loadAsync(`${import.meta.env.BASE_URL}street/collapse/rubble.glb`);
  scene.updateMatrixWorld(true);
  const pieces = piecesByShop(sites);
  const batches = kinds.map(kind => {
    const model = scene.getObjectByName(kind);
    if (!model) throw Error(`Missing rubble model ${kind}`);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    const corners: THREE.Vector3[] = [];
    for (const x of [bounds.min.x,bounds.max.x]) for (const y of [bounds.min.y,bounds.max.y]) {
      for (const z of [bounds.min.z,bounds.max.z]) corners.push(new THREE.Vector3(x,y,z).sub(center));
    }
    const group = pieces.filter(piece => piece.kind === kind);
    const parts: { mesh: THREE.InstancedMesh; offset: THREE.Matrix4 }[] = [];
    const shift = new THREE.Matrix4().makeTranslation(-center.x,-center.y,-center.z);
    model.traverse(source => {
      if (!(source instanceof THREE.Mesh)) return;
      const mesh = new THREE.InstancedMesh(source.geometry,source.material,group.length);
      mesh.name = `${kind} / ${source.name}`;
      mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      parts.push({ mesh, offset: shift.clone().multiply(source.matrixWorld) });
      rubble.add(mesh);
    });
    return { group, parts, corners };
  });
  rubble.visible = false;
  row.add(rubble);

  const orientation = new THREE.Quaternion();
  const angles = new THREE.Euler(0,0,0,'YXZ');
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const support = new THREE.Vector3();
  const transform = new THREE.Matrix4();
  const instance = new THREE.Matrix4();
  const previousOnsets = Array<number | null>(sites.length).fill(null);
  let previousTime = NaN;
  return (t,onsets) => {
    if (t === previousTime && previousOnsets.every((value,i) => value === (onsets[i] ?? null))) return;
    previousTime = t;
    let any = false;
    for (const { group, parts, corners } of batches) {
      let count = 0;
      for (const piece of group) {
        const onset = onsets[piece.site];
        if (onset == null || !Number.isFinite(onset)) continue;
        const age = t - onset - piece.delay;
        if (age < 0) continue;
        const contact = Math.sqrt(2 * piece.drop / 9.81);
        const progress = Math.max(0,Math.min(1,age / contact));
        const air = 1 - progress;
        const flight = Math.max(0,piece.drop - 4.905 * age * age);
        const impact = age - contact;
        const rebound = impact > 0 && impact < .31
          ? Math.max(0,(piece.kind === 'aggregate' ? .38 : 1.16) * impact - 4.905 * impact * impact)
          : 0;
        // Rotation tails off before contact so each fragment settles onto its laid-down shape.
        orientation.setFromEuler(angles.set(piece.pitch + piece.spin * age * air,
          piece.heading - piece.spin * air * .87, piece.roll + piece.spin * air * .52));
        let bottom = Infinity;
        for (const corner of corners) bottom = Math.min(bottom,support.copy(corner).applyQuaternion(orientation).y);
        position.set(THREE.MathUtils.lerp(piece.sourceX,piece.x,progress),
          piece.stack - bottom * piece.scale + flight + rebound,
          THREE.MathUtils.lerp(piece.sourceZ,piece.z,progress));
        transform.compose(position,orientation,scale.setScalar(piece.scale));
        for (const { mesh, offset } of parts) mesh.setMatrixAt(count,instance.multiplyMatrices(transform,offset));
        count++;
      }
      for (const { mesh } of parts) {
        mesh.count = count;
        if (count) mesh.instanceMatrix.needsUpdate = true;
      }
      any ||= count > 0;
    }
    rubble.visible = any;
    previousOnsets.forEach((_,i) => { previousOnsets[i] = onsets[i] ?? null; });
  };
}
