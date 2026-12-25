import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

type PropName =
  | 'scooter-coral' | 'scooter-mint' | 'scooter-gold'
  | 'parasol-blue' | 'parasol-orange' | 'parasol-green' | 'parasol-gold'
  | 'lounger-blue' | 'lounger-orange' | 'beach-table'
  | 'cart-coconut' | 'cart-juice' | 'surf-rack'
  | 'outrigger-blue' | 'outrigger-green';

type Motion = 'boat' | 'lounger' | 'parasol' | 'scooter' | 'cart' | 'rack';
type WaterLevel = (x: number, z: number) => number;
type FlowAt = (x: number, z: number, t: number) => { vx: number; vz: number; h: number };

type Placement = {
  x: number;
  z: number;
  heading: number;
  scale: number;
  sand: boolean;
  lift: number;
  motion?: Motion;
};

type InstancePart = {
  mesh: THREE.InstancedMesh;
  index: number;
  local: THREE.Matrix4;
};

type PropBody = {
  placement: Placement;
  dryY: number;
  dryRotation: THREE.Quaternion;
  support: THREE.Vector3[];
  bounds: THREE.Box3;
  contactRadius: number;
};

type FloatingProp = PropBody & { parts: InstancePart[]; afloat: boolean };

const flotation = {
  boat: { wet: .10, free: .42, draft: .16, driftX: .66, driftZ: .88, pitch: .07, roll: .10 },
  lounger: { wet: .31, free: .91, draft: .14, driftX: .74, driftZ: 2.1, pitch: .48, roll: .19 },
  parasol: { wet: .54, free: 1.39, draft: .21, driftX: .88, driftZ: 2.5, pitch: 1.32, roll: .23 },
};

// Tuning values for illustrative motion. Resistance varies with object size, ballast and footing.
const profiles = {
  boat: { radius: 1.40, wet: .13, draft: .18, drag: 1.8, stability: 30, tip: .08, release: .12, tether: 1.15 },
  lounger: { radius: .46, wet: .16, draft: .19, drag: 2.8, stability: 1.1, tip: .88, release: .22, tether: 0 },
  parasol: { radius: .42, wet: .24, draft: .23, drag: 2.7, stability: 1.8, tip: 1.47, release: .37, tether: 0 },
  scooter: { radius: .68, wet: .38, draft: Infinity, drag: 1.55, stability: 2.6, tip: 1.43, release: .72, tether: 0 },
  cart: { radius: .74, wet: .35, draft: .69, drag: 1.65, stability: 3.2, tip: 1.28, release: .58, tether: 0 },
  rack: { radius: .65, wet: .25, draft: .38, drag: 2.0, stability: 1.7, tip: 1.43, release: .39, tether: 0 },
};

const stepSeconds = .05;
const frames = 1201;
const stride = 7;

// Match the centres in buildings.ts. The Blender variants have wider shells
// than their canopies, so retain the narrow spaces between the canopy posts.
const storefronts = Array.from({ length: 25 }, (_, i) => {
  const x = (i - 12) * 10.2 + Math.sin(i * 4.77) * .34;
  const front = -8 - (.5 + Math.sin(i * 8.13)) * .22;
  return [
    new THREE.Box3(new THREE.Vector3(x - 4.3, -.15, front - 7.8),
      new THREE.Vector3(x + 4.3, 8.4, front + 1.9)),
    new THREE.Box3(new THREE.Vector3(x - 4.82, -.15, front - 7.8),
      new THREE.Vector3(x + 4.82, 6.3, front + .08)),
    new THREE.Box3(new THREE.Vector3(x - 5.02, -.15, front - .2),
      new THREE.Vector3(x + 5.02, .16, front + 1.31)),
  ];
}).flat();

function promenadeObstacles(scene: THREE.Scene) {
  const blocks = [...storefronts];
  const matrix = new THREE.Matrix4();
  const benches = new Map<number, THREE.Box3>();
  scene.traverse(mesh => {
    if (!(mesh instanceof THREE.InstancedMesh)) return;
    const lamp = mesh.name === 'Promenade lamps';
    const bench = mesh.name === 'Promenade benches';
    if (!lamp && !bench) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      if (lamp && matrix.elements[5] < 4) continue;
      const box = bounds.clone().applyMatrix4(matrix.premultiply(mesh.matrixWorld));
      if (box.min.x > 123 || box.max.x < -123 || box.max.z < -9) continue;
      if (bench) {
        const x = matrix.elements[12];
        const group = benches.get(x);
        if (group) group.union(box);
        else benches.set(x, box);
      } else blocks.push(box);
    }
  });
  return [...blocks, ...benches.values()];
}

function collectSupport(scene: THREE.Object3D) {
  const directions: THREE.Vector3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (x || y || z) directions.push(new THREE.Vector3(x, y, z));
  }
  const support = directions.map(() => new THREE.Vector3());
  const best = directions.map(() => -Infinity);
  const p = new THREE.Vector3();
  scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const vertices = object.geometry.getAttribute('position');
    if (!vertices) return;
    for (let i = 0; i < vertices.count; i++) {
      p.set(vertices.getX(i), vertices.getY(i), vertices.getZ(i)).applyMatrix4(object.matrixWorld);
      for (const [j, n] of directions.entries()) {
        const projection = p.dot(n);
        if (projection > best[j]) {
          best[j] = projection;
          support[j].copy(p);
        }
      }
    }
  });
  return support;
}

export function createPropReplay<T extends PropBody>(
  bodies: T[], ground: (x: number, z: number) => number, flowAt: FlowAt, blocks = storefronts,
) {
  const { clamp, lerp, smoothstep } = THREE.MathUtils;
  const mobile = bodies.filter(body => body.placement.motion).sort((a, b) =>
    a.placement.x - b.placement.x || a.placement.z - b.placement.z);
  const states = mobile.map(body => {
    const profile = profiles[body.placement.motion!];
    return {
      body, profile, x: body.placement.x, z: body.placement.z, y: body.dryY,
      vx: 0, vz: 0, vy: 0, yaw: THREE.MathUtils.degToRad(body.placement.heading),
      tilt: 0, sign: 1, movingFor: 0, begun: false, fallen: false, rotation: body.dryRotation.clone(),
      radius: profile.radius * body.placement.scale,
      bounds: body.bounds.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(body.dryRotation)
        .scale(new THREE.Vector3().setScalar(body.placement.scale))),
      path: new Float32Array(frames * stride),
    };
  });
  const fixed = bodies.filter(body => !body.placement.motion).map(({ placement: { x, z }, dryY, contactRadius }) =>
    ({ x, z, y: dryY, radius: contactRadius }));
  const obstacles = [...states, ...fixed];
  const angles = new THREE.Euler(0, 0, 0, 'YXZ');
  const point = new THREE.Vector3();
  const pose = new THREE.Quaternion();
  const candidate = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  const size = new THREE.Vector3();
  const relax = (rate: number) => 1 - Math.exp(-rate * stepSeconds);
  const tolerance = 1e-5;
  let frame = 0;

  function overlap(box: THREE.Box3, x: number, y: number, z: number, block: THREE.Box3) {
    if (box.min.y + y >= block.max.y || box.max.y + y <= block.min.y) return 0;
    return Math.max(0, Math.min(x + box.max.x - block.min.x, block.max.x - x - box.min.x,
      z + box.max.z - block.min.z, block.max.z - z - box.min.z));
  }

  function open(state: typeof states[number], x: number, z: number, bounds: THREE.Box3) {
    for (const block of blocks) {
      const depth = overlap(bounds, x, state.y, z, block);
      if (depth > tolerance && depth > overlap(state.bounds, state.x, state.y, state.z, block) + tolerance) return false;
    }
    for (const other of obstacles) {
      if (other === state || Math.abs(state.y - other.y) > .85) continue;
      const limit = state.radius + other.radius;
      const distance = (x - other.x) ** 2 + (z - other.z) ** 2;
      const previous = (state.x - other.x) ** 2 + (state.z - other.z) ** 2;
      // Some furnishings start in overlapping groups. Let an object leave the group.
      if (distance < limit * limit && distance + tolerance < previous) return false;
    }
    return true;
  }

  function record(index: number) {
    for (const state of states) {
      const { x, y, z, rotation, path } = state;
      const base = index * stride;
      path[base] = x;
      path[base + 1] = y;
      path[base + 2] = z;
      rotation.toArray(path, base + 3);
    }
  }
  record(0);

  function through(target: number) {
    while (frame < target) {
      frame++;
      const t = frame * stepSeconds;
      for (const state of states) {
        const { body, profile, x, z } = state;
        const { scale, lift, motion } = body.placement;
        const flow = flowAt(x, z, t);
        const speed = Math.hypot(flow.vx, flow.vz);
        const wet = smoothstep(flow.h, profile.wet * .45, profile.wet + .42);
        const load = Math.min(1.8, flow.h) * speed * speed;
        const draft = profile.draft * scale;
        const afloat = smoothstep(flow.h, draft, draft + .46);
        const release = profile.release * (state.fallen ? .68 : 1);
        const drive = Math.max(afloat, smoothstep(load, release, release * 1.9));
        if (!state.begun && (drive > 0 || load > profile.stability)) state.begun = true;
        if (!state.begun) continue;
        state.movingFor += stepSeconds;
        if (!state.fallen && !profile.tether && load > profile.stability) {
          state.fallen = true;
          state.sign = flow.vx * Math.cos(state.yaw) - flow.vz * Math.sin(state.yaw) < 0 ? 1 : -1;
        }
        const slip = profile.tether ? .88 : motion === 'scooter' ? (state.fallen ? .34 : .49) : .78;
        const drag = profile.drag * wet * (state.fallen || profile.tether ? 1 : .53);
        const friction = 5 * (1 - drive) + (motion === 'scooter' ? 1.4 : .58) * (1 - afloat);
        const damping = Math.exp(-friction * stepSeconds);
        state.vx = lerp(state.vx, clamp(flow.vx, -6, 6) * slip * drive, relax(drag)) * damping;
        state.vz = lerp(state.vz, clamp(flow.vz, -6, 6) * slip * drive, relax(drag)) * damping;
        if (drive === 0 && Math.hypot(state.vx, state.vz) < .035) state.vx = state.vz = 0;
        let nextX = clamp(x + state.vx * stepSeconds, -120, 120);
        // Keep bulky props on the street, clear of the damaged storefronts.
        let nextZ = clamp(z + state.vz * stepSeconds, -7.85, 116);
        if (profile.tether) {
          const dx = nextX - body.placement.x, dz = nextZ - body.placement.z;
          const distance = Math.hypot(dx, dz);
          if (distance > profile.tether) {
            nextX = body.placement.x + dx / distance * profile.tether;
            nextZ = body.placement.z + dz / distance * profile.tether;
            const outward = Math.max(0, (state.vx * dx + state.vz * dz) / distance);
            state.vx -= outward * dx / distance;
            state.vz -= outward * dz / distance;
          }
        }
        if (wet > .08 && Math.hypot(state.vx, state.vz) > .12) {
          const heading = Math.atan2(state.vx, state.vz);
          const delta = Math.atan2(Math.sin(heading - state.yaw), Math.cos(heading - state.yaw));
          state.yaw += delta * relax(profile.tether ? .40 : .74);
        }
        state.tilt = lerp(state.tilt, state.fallen ? profile.tip : 0, relax(4.8));
        const chop = (Math.sin(t * 5.7 + body.placement.x * .48) + .37 * Math.sin(t * 10.3 + z)) * wet;
        const roll = (motion === 'parasol' ? .25 : 1) * state.tilt * state.sign + chop * .055 * afloat;
        const pitch = (motion === 'parasol' ? .95 : .22) * state.tilt + chop * (profile.tether ? .052 : .09) * afloat;
        pose.setFromEuler(angles.set(pitch, state.yaw, roll));
        pose.slerp(body.dryRotation, 1 - smoothstep(state.movingFor, 0, .36));
        candidate.copy(body.bounds).applyMatrix4(matrix.makeRotationFromQuaternion(pose).scale(size.setScalar(scale)));
        if (!open(state, nextX, nextZ, candidate)) {
          if (!open(state, x, z, candidate)) {
            pose.copy(state.rotation);
            candidate.copy(state.bounds);
          }
          // Keep the tangential component at contact. Either permitted axis
          // can carry the prop around a post or along a shopfront.
          if (!open(state, nextX, nextZ, candidate)) {
            const alongX = nextX !== x && open(state, nextX, z, candidate);
            const alongZ = nextZ !== z && open(state, x, nextZ, candidate);
            if (!alongX || (alongZ && Math.abs(state.vz) > Math.abs(state.vx))) nextX = x;
            else nextZ = z;
            if (!alongZ) nextZ = z;
          }
        }
        if (nextX === x) state.vx = 0;
        if (nextZ === z) state.vz = 0;
        state.x = nextX;
        state.z = nextZ;
        state.rotation.copy(pose);
        state.bounds.copy(candidate);
        let bed = ground(nextX, nextZ);
        for (const p of body.support) {
          point.copy(p).applyQuaternion(pose).multiplyScalar(scale);
          bed = Math.max(bed, ground(nextX + point.x, nextZ + point.z) - point.y);
        }
        bed = lerp(body.dryY, bed + lift, smoothstep(state.movingFor, 0, .24));
        // A floating prop that passes above a low fixture can land on it.
        // Evaluate this from the previous height so contact cannot lift a prop from underneath.
        for (const block of blocks) {
          const top = block.max.y - candidate.min.y;
          if (state.y + .025 < top || top <= bed) continue;
          if (overlap(candidate, nextX, block.max.y - candidate.min.y - .01, nextZ, block) > tolerance) {
            bed = top;
          }
        }
        const localDepth = flowAt(nextX, nextZ, t).h;
        const float = smoothstep(localDepth, draft, draft + .46);
        const floatingY = float > 0 ? ground(nextX, nextZ) + localDepth - draft + chop * .032 : bed;
        const targetY = lerp(bed, Math.max(bed, floatingY), float);
        state.vy = (state.vy + (targetY - state.y) * 28 * stepSeconds) * Math.exp(-7 * stepSeconds);
        state.y = Math.max(bed, state.y + state.vy * stepSeconds);
        if (state.y === bed && state.vy < 0) state.vy = 0;
      }
      record(frame);
    }
  }

  const nextRotation = new THREE.Quaternion();
  return function sample(t: number, position: THREE.Vector3, rotation: THREE.Quaternion, apply: (body: T) => void) {
    const tick = clamp(t / stepSeconds, 0, frames - 1);
    const start = Math.floor(tick);
    const end = Math.min(frames - 1, start + 1);
    const fraction = tick - start;
    through(end);
    for (const { body, path } of states) {
      const a = start * stride, b = end * stride;
      position.set(lerp(path[a], path[b], fraction), lerp(path[a + 1], path[b + 1], fraction),
        lerp(path[a + 2], path[b + 2], fraction));
      rotation.fromArray(path, a + 3).slerp(nextRotation.fromArray(path, b + 3), fraction);
      apply(body);
    }
  };
}

/**
 * Illustrative prop motion based on local water depth. Timeline time is in
 * seconds, and waterLevel returns the absolute world-space elevation in meters.
 */
export async function addProps(
  scene: THREE.Scene,
  ground: (x: number, z: number) => number,
): Promise<(t: number, waterLevel: WaterLevel, flowAt?: FlowAt) => void> {
  const layout = new Map<PropName, Placement[]>();
  function place(
    prop: PropName, x: number, z: number, heading: number,
    { scale = 1, sand = z >= 7, lift = 0, motion }: Partial<Pick<Placement, 'scale' | 'sand' | 'lift' | 'motion'>> = {},
  ) {
    const defaultMotion = prop.startsWith('scooter-') ? 'scooter'
      : prop.startsWith('cart-') ? 'cart' : prop === 'surf-rack' ? 'rack' : undefined;
    const placement: Placement = { x, z, heading, scale, sand, lift, motion: motion ?? defaultMotion };
    const placements = layout.get(prop);
    if (placements) placements.push(placement);
    else layout.set(prop, [placement]);
  }

  place('scooter-mint', -78.4, -4.7, 98);
  place('scooter-coral', -57.8, -4.5, -83);
  place('scooter-coral', -35.2, -4.59, 103);
  place('scooter-gold', -33.15, -4.7, 87);
  place('scooter-mint', -22.4, -4.55, -78);
  place('scooter-gold', -7.2, -4.66, 83);
  place('scooter-coral', -5.27, -4.45, 97);
  place('scooter-mint', 16.6, -4.57, -96);
  place('scooter-coral', 18.68, -4.7, -84);
  place('scooter-gold', 29.4, -4.67, 85);
  place('scooter-mint', 31.46, -4.55, 94);
  place('scooter-gold', 49.2, -4.67, -81);
  place('scooter-mint', 66.1, -4.55, 95);
  place('scooter-coral', 96.3, -4.66, 84);

  place('cart-coconut', -27.2, 9.55, 170);
  place('cart-juice', 26.7, 9.46, 188);
  place('surf-rack', -23.7, 10.7, 192);
  place('surf-rack', 28.92, 11.65, 203);
  place('surf-rack', 8.75, 9.18, 166, { scale: .9 });

  const seating: {
    x: number; z: number; heading: number;
    canopy: 'blue' | 'orange' | 'green' | 'gold';
    fabric: 'blue' | 'orange';
    loose?: boolean;
  }[] = [
    { x: -79, z: 13.6, heading: -14, canopy: 'green', fabric: 'blue' },
    { x: -48.6, z: 10.9, heading: 10, canopy: 'gold', fabric: 'orange' },
    { x: -37.8, z: 12.6, heading: -8, canopy: 'blue', fabric: 'blue' },
    { x: -34.1, z: 14.7, heading: 12, canopy: 'green', fabric: 'blue' },
    { x: -18.7, z: 13.5, heading: 18, canopy: 'orange', fabric: 'orange', loose: true },
    { x: -14.85, z: 15.2, heading: 9, canopy: 'gold', fabric: 'orange' },
    { x: -5, z: 12.4, heading: -12, canopy: 'blue', fabric: 'blue', loose: true },
    { x: 1.9, z: 15.1, heading: 17, canopy: 'orange', fabric: 'orange' },
    { x: 12.9, z: 13.2, heading: -14, canopy: 'green', fabric: 'blue' },
    { x: 16.5, z: 16, heading: 5, canopy: 'blue', fabric: 'blue', loose: true },
    { x: 32.2, z: 13.3, heading: -10, canopy: 'orange', fabric: 'orange' },
    { x: 37, z: 15, heading: 18, canopy: 'gold', fabric: 'orange', loose: true },
    { x: 57.9, z: 13.5, heading: -6, canopy: 'green', fabric: 'blue' },
    { x: 73.4, z: 13.4, heading: 10, canopy: 'blue', fabric: 'blue' },
  ];
  for (const { x, z, heading, canopy, fabric, loose } of seating) {
    const angle = THREE.MathUtils.degToRad(heading);
    function seatOffset(dx: number, dz: number) {
      return [x + Math.cos(angle) * dx + Math.sin(angle) * dz,
              z - Math.sin(angle) * dx + Math.cos(angle) * dz] as const;
    }
    place(`parasol-${canopy}`, x, z, heading + 15, { motion: loose ? 'parasol' : undefined });
    place(`lounger-${fabric}`, ...seatOffset(-.85, .6), heading - 4);
    place(`lounger-${fabric}`, ...seatOffset(.84, .62), heading + 7, { motion: loose ? 'lounger' : undefined });
    place('beach-table', ...seatOffset(0, 1.04), heading + 80);
  }

  place('outrigger-blue', -36.5, 23.3, 88, { lift: -.042, motion: 'boat' });
  place('outrigger-green', -14.3, 23.8, 119, { scale: .93, lift: -.042, motion: 'boat' });
  place('outrigger-blue', 20.9, 23.2, 48, { scale: 1.05, lift: -.042, motion: 'boat' });
  place('outrigger-green', 43.5, 24.3, -59, { lift: -.042, motion: 'boat' });
  place('outrigger-blue', 83.8, 22.1, 114, { scale: .91, lift: -.042 });

  const loader = new GLTFLoader();
  const props = new THREE.Group();
  props.name = 'Kuta waterfront props';
  const floating: FloatingProp[] = [];
  const allBodies: FloatingProp[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const slope = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const partMatrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const wetRotation = new THREE.Quaternion();
  const angles = new THREE.Euler(0, 0, 0, 'YXZ');

  await Promise.all([...layout].map(async ([name, placements]) => {
    const prop = await loader.loadAsync(`${import.meta.env.BASE_URL}street/props/${name}.glb`);
    prop.scene.updateMatrixWorld(true);
    const moves = placements.some(({ motion }) => motion);
    const support = moves ? collectSupport(prop.scene) : [];
    const bounds = new THREE.Box3().setFromObject(prop.scene);
    const { x: width, z: depth } = bounds.getSize(size);
    const contactRadius = name.startsWith('parasol-') ? .18 : Math.max(.24, Math.min(width, depth) * .55);
    const bodies = placements.map((placement): FloatingProp => {
      const { x, z, heading, sand, lift } = placement;
      const dryRotation = new THREE.Quaternion().setFromAxisAngle(up, THREE.MathUtils.degToRad(heading));
      if (sand) {
        const dx = ground(x + .35, z) - ground(x - .35, z);
        const dz = ground(x, z + .35) - ground(x, z - .35);
        normal.set(-dx, .7, -dz).normalize();
        dryRotation.premultiply(slope.setFromUnitVectors(up, normal));
      }
      const body = { placement, dryY: ground(x, z) + lift, dryRotation, parts: [], afloat: false, support, bounds,
        contactRadius: contactRadius * placement.scale };
      if (placement.motion) floating.push(body);
      allBodies.push(body);
      return body;
    });
    prop.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const instances = new THREE.InstancedMesh(object.geometry, object.material, placements.length);
      instances.name = `${name} / ${object.name}`;
      instances.castShadow = true;
      instances.receiveShadow = true;
      if (moves) {
        instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        instances.frustumCulled = false;
      }
      for (const [i, body] of bodies.entries()) {
        const { x, z, scale, motion } = body.placement;
        position.set(x, body.dryY, z);
        size.setScalar(scale);
        matrix.compose(position, body.dryRotation, size).multiply(object.matrixWorld);
        instances.setMatrixAt(i, matrix);
        if (motion) body.parts.push({ mesh: instances, index: i, local: object.matrixWorld });
      }
      instances.instanceMatrix.needsUpdate = true;
      instances.computeBoundingSphere();
      props.add(instances);
    });
  }));
  scene.add(props);

  function applyPose(body: FloatingProp) {
    matrix.compose(position, rotation, size.setScalar(body.placement.scale));
    for (const { mesh, index, local } of body.parts) {
      mesh.setMatrixAt(index, partMatrix.multiplyMatrices(matrix, local));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  let cached: ReturnType<typeof createPropReplay<FloatingProp>> | undefined;
  let sampledFlow: FlowAt | undefined;
  let lastTick: number | undefined;
  return (t, waterLevel, flowAt) => {
    if (flowAt) {
      if (!cached || sampledFlow !== flowAt) {
        scene.updateMatrixWorld(true);
        cached = createPropReplay(allBodies, ground, flowAt, promenadeObstacles(scene));
        sampledFlow = flowAt;
        lastTick = undefined;
      }
      const tick = THREE.MathUtils.clamp(t, 0, (frames - 1) * stepSeconds);
      if (tick === lastTick) return;
      lastTick = tick;
      cached(tick, position, rotation, applyPose);
      return;
    }
    const reset = lastTick !== undefined;
    lastTick = undefined;
    for (const body of floating) {
      const { x, z, heading, scale, lift, motion } = body.placement;
      position.set(x, body.dryY, z);
      rotation.copy(body.dryRotation);
      if (motion !== 'boat' && motion !== 'lounger' && motion !== 'parasol') {
        if (reset) applyPose(body);
        continue;
      }
      const settings = flotation[motion];
      const anchorDepth = waterLevel(x, z) - (body.dryY - lift);
      const freed = THREE.MathUtils.smoothstep(anchorDepth, settings.wet, settings.free);
      if (freed === 0 && !body.afloat && !reset) continue;
      body.afloat = freed > 0;
      if (body.afloat) {
        const phase = t * 1.6 + x * .31 + z * .19;
        const oscillation = Math.sin(phase);
        const cross = Math.sin(phase * .63 + .7);
        const surge = .73 + .27 * cross;
        const driftX = freed * settings.driftX * cross;
        const driftZ = -freed * settings.driftZ * surge;
        const nextX = x + driftX;
        const nextZ = z + driftZ;
        const clearance = waterLevel(nextX, nextZ) - ground(nextX, nextZ);
        const reach = THREE.MathUtils.smoothstep(clearance, 0, settings.free);
        const sampleX = x + reach * driftX;
        const sampleZ = z + reach * driftZ;
        const bed = ground(sampleX, sampleZ);
        const surface = waterLevel(sampleX, sampleZ);
        const float = Math.min(freed, THREE.MathUtils.smoothstep(surface - bed, settings.wet, settings.free));
        const bob = Math.sin(phase * 1.91 + .4) * (motion === 'boat' ? .048 : .072);
        const floatY = Math.max(bed + lift, surface - scale * settings.draft + bob);
        position.set(sampleX, THREE.MathUtils.lerp(bed + lift, floatY, float), sampleZ);
        const pitch = settings.pitch * (motion === 'boat' ? oscillation : .91 + .09 * oscillation);
        const yaw = THREE.MathUtils.degToRad(heading) + cross * (motion === 'boat' ? .16 : .66);
        const roll = settings.roll * Math.sin(phase * 1.23 - .7);
        angles.set(pitch, yaw, roll);
        rotation.slerp(wetRotation.setFromEuler(angles), float);
      }
      applyPose(body);
    }
  };
}
