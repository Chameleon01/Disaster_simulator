import * as THREE from 'three';

export type BodyMotion = {
  age: number;
  speed: number;
  heading: number;
  water: number;
  lift: number;
  spin: number;
  wet: number;
};

export type BodyPose = {
  reset(): void;
  apply(motion?: BodyMotion, impactYaw?: number): void;
};

const euler = new THREE.Euler();
const offsetEuler = new THREE.Euler();
const rotation = new THREE.Quaternion();
const point = new THREE.Vector3();

function finite(value: number, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function cycleSeed(seed: number) {
  let value = seed >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function wrapAngle(angle: number) {
  return THREE.MathUtils.euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI;
}

/** Applies deterministic post-impact body motion after the animation mixer. */
export function createBodyMotion(
  pivot: THREE.Group,
  rig: THREE.Object3D,
  groundBounds: THREE.Box3,
  unitScale: number,
  seed: number,
): BodyPose {
  const scale = Math.max(.001, Math.abs(unitScale));
  const center = groundBounds.getCenter(new THREE.Vector3());
  const corners: THREE.Vector3[] = [];
  for (const x of [groundBounds.min.x, groundBounds.max.x]) {
    for (const y of [groundBounds.min.y, groundBounds.max.y]) {
      for (const z of [groundBounds.min.z, groundBounds.max.z]) {
        corners.push(new THREE.Vector3(x - center.x, y - center.y, z - center.z));
      }
    }
  }
  const bones = new Map<string, THREE.Bone>();
  rig.traverse(object => {
    if (object instanceof THREE.Bone) bones.set(object.name.toLowerCase(), object);
  });
  const side = cycleSeed(seed) < .5 ? -1 : 1;
  const phase = cycleSeed(seed ^ 0xa511e9b3) * Math.PI * 2;
  const previous = new Map<THREE.Bone, THREE.Quaternion>();
  const tempRotation = new THREE.Quaternion();
  let hasAppliedBonePose = false;

  pivot.position.copy(center);
  pivot.rotation.set(0, 0, 0);

  const reset = () => {
    if (hasAppliedBonePose) {
      for (const [bone, saved] of previous) bone.quaternion.copy(saved);
      hasAppliedBonePose = false;
    }
    pivot.position.copy(center);
    pivot.rotation.set(0, 0, 0);
  };

  const apply = (input?: BodyMotion, impactYaw = 0) => {
    if (!input) {
      pivot.position.copy(center);
      pivot.rotation.set(0, 0, 0);
      return;
    }

    const age = Math.max(0, finite(input.age));
    const speed = THREE.MathUtils.clamp(finite(input.speed), 0, 12);
    const water = THREE.MathUtils.clamp(finite(input.water), 0, 100);
    const lift = THREE.MathUtils.clamp(finite(input.lift), 0, 2.5);
    const wet = THREE.MathUtils.clamp(finite(input.wet), 0, 1);
    const force = THREE.MathUtils.smoothstep(speed, .12, 2.5);
    const brace = Math.exp(-age * 1.15);
    const fall = THREE.MathUtils.smoothstep(age, .02, .52);
    const float = THREE.MathUtils.smoothstep(water, .06, .42);
    const bob = Math.sin(age * 2.55 + phase) * (.025 + .055 * float) * Math.exp(-age * .20);
    const tumble = Math.sin(age * 4.1 + phase) * force * Math.exp(-age * .82);
    const flowTurn = wrapAngle(finite(input.heading) - finite(impactYaw));
    const flowBlend = THREE.MathUtils.smoothstep(age, 0, .35);
    const spin = finite(input.spin);
    const pitch = fall * (1.20 + .12 * float) + tumble * .13;
    const roll = side * fall * (.32 + .18 * force) + tumble * .18;
    const yaw = flowTurn * flowBlend + spin + Math.sin(age * 1.6 + phase) * .08 * brace;

    euler.set(pitch, yaw, roll, 'YXZ');
    rotation.setFromEuler(euler);
    let lowest = Infinity;
    for (const corner of corners) {
      point.copy(corner).applyQuaternion(rotation);
      lowest = Math.min(lowest, point.y);
    }
    const floorClearance = Math.max(.20 + .65 * (1 - fall), -lowest * scale + .02);
    const waterSurface = water + .04 + .05 * float;
    const centerHeight = Math.max(floorClearance, waterSurface) + lift + bob;
    pivot.position.set(center.x, centerHeight / scale, center.z);
    pivot.rotation.copy(euler);

    const sway = Math.sin(age * 3.1 + phase) * (.12 + .13 * force) * Math.exp(-age * .65);
    const guard = brace * (.44 + .22 * force) + .08 * wet;
    const armUp = fall * (.18 + .12 * force) + guard;
    const elbow = .24 + .78 * brace + .25 * wet;
    const add = (name: string, x: number, y: number, z: number) => {
      const bone = bones.get(name);
      if (!bone) return;
      let saved = previous.get(bone);
      if (!saved) {
        saved = new THREE.Quaternion();
        previous.set(bone, saved);
      }
      saved.copy(bone.quaternion);
      tempRotation.setFromEuler(offsetEuler.set(x, y, z, 'XYZ'));
      bone.quaternion.multiply(tempRotation).normalize();
      hasAppliedBonePose = true;
    };

    // Catching the fall: elbows bend toward the head, then arms stay open enough
    // to read above the water while the body rolls and drifts.
    add('spine_01', -.12 * brace + sway * .10, 0, sway * .08);
    add('spine_02', -.18 * brace + sway * .16, 0, -side * .08 * fall);
    add('spine_03', -.12 * brace + sway * .14, 0, side * .06 * fall);
    add('neck_01', .16 * brace - sway * .12, 0, -side * .08 * fall);
    add('head', .10 * brace - sway * .10, 0, side * .07 * fall);
    add('upperarm_l', .08 + armUp, 0, side * (.80 + .30 * brace));
    add('upperarm_r', .08 + armUp, 0, -side * (.80 + .30 * brace));
    add('lowerarm_l', -elbow, .08 * side, side * .12);
    add('lowerarm_r', -elbow, -.08 * side, -side * .12);
    add('hand_l', -.12 * brace, 0, side * .12);
    add('hand_r', -.12 * brace, 0, -side * .12);
    add('thigh_l', -.12 + sway * .16 + .20 * fall, 0, side * (.10 + .16 * fall));
    add('thigh_r', -.12 - sway * .16 - .12 * fall, 0, -side * (.10 + .16 * fall));
    add('calf_l', .18 + .48 * fall + .08 * sway, 0, 0);
    add('calf_r', .18 + .38 * fall - .08 * sway, 0, 0);
    add('foot_l', -.10 * fall + sway * .12, 0, 0);
    add('foot_r', -.10 * fall - sway * .12, 0, 0);
  };

  return { reset, apply };
}
