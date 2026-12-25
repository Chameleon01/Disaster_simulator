import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { wardrobe } from './wardrobe';
import { createBodyMotion, type BodyMotion } from './body';

type ClipName = 'Idle' | 'Chat' | 'Walk' | 'Run';
const clipNames: readonly ClipName[] = ['Idle', 'Chat', 'Walk', 'Run'];
const rigBounds = new WeakMap<THREE.Object3D, { minY: number; height: number; box: THREE.Box3 }>();
const shirtPalette = [
  '#C65E43', '#D17B4D', '#E0AD68', '#E5CFA9', '#63827A', '#397983', '#7299A0', '#A6BDB2',
  '#D4A095', '#B65D54', '#E1B83F', '#657657', '#83934E', '#8B6E94', '#52758A', '#F0D9C0',
];
const fixedSkinnedBounds = new THREE.Sphere(new THREE.Vector3(0, .90, 0), 1.18);

function randomSource(seed: number, model: string) {
  let state = seed >>> 0;
  for (let i = 0; i < model.length; i++) state = Math.imul(state ^ model.charCodeAt(i), 16777619) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function actionAt(action: THREE.AnimationAction, time: number, weight: number) {
  const duration = action.getClip().duration;
  action.time = duration > 0 ? THREE.MathUtils.euclideanModulo(time, duration) : 0;
  action.enabled = weight > 0.0001;
  action.setEffectiveWeight(weight);
}

export function createActor(template: GLTF, model: string, seed: number) {
  const random = randomSource(seed, model);
  const hierarchy = clone(template.scene);
  // Float bone textures cannot retain centimetres at Earth-radius offsets in km.
  // Animate the one skin in model space and apply the global transform only once,
  // through Three's double-precision model-view multiplication.
  const rig = new THREE.Group();
  const roots: THREE.Bone[] = [];
  hierarchy.traverse(o => {
    if (o instanceof THREE.Bone && !(o.parent instanceof THREE.Bone)) roots.push(o);
  });
  for (const bone of roots) rig.attach(bone);
  const root = new THREE.Group();
  root.name = `Island actor ${model}`;

  let sourceBounds = rigBounds.get(template.scene);
  if (!sourceBounds) {
    template.scene.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(template.scene);
    sourceBounds = { minY: bounds.min.y, height: Math.max(0.1, bounds.max.y - bounds.min.y), box: bounds.clone() };
    rigBounds.set(template.scene, sourceBounds);
  }
  const sourceHeight = sourceBounds.height;
  const targetHeight = 1.57 + random() * .20;
  root.scale.setScalar(targetHeight / sourceHeight);
  hierarchy.position.y -= sourceBounds.minY;

  const groundBounds = sourceBounds.box.clone();
  groundBounds.min.y = 0;
  groundBounds.max.y = sourceHeight;
  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'Actor body pivot';
  const center = groundBounds.getCenter(new THREE.Vector3());
  bodyPivot.position.copy(center);
  hierarchy.position.sub(center);
  bodyPivot.add(hierarchy);
  root.add(bodyPivot);
  const body = createBodyMotion(bodyPivot, rig, groundBounds, root.scale.x, seed);

  const shirtColor = new THREE.Color(shirtPalette[Math.floor(random() * shirtPalette.length)]);
  const trouserHue = .07 + random() * .22;

  const coverage = { value: 1 };
  const wet = { value: 0 };
  let skin: THREE.Skeleton | undefined;
  const ownedMaterials = new Set<THREE.Material>();
  hierarchy.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    if (object instanceof THREE.SkinnedMesh) {
      object.boundingSphere = fixedSkinnedBounds.clone();
      object.bindMode = THREE.DetachedBindMode;
      // SkeletonUtils clones once per primitive even for a single shared skin.
      skin ??= object.skeleton;
      if (skin.bones.length === object.skeleton.bones.length &&
          skin.bones.every((bone, i) => bone === object.skeleton.bones[i])) object.skeleton = skin;
    }
    const sourceMaterials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
    const materials = sourceMaterials.map(source => {
      const material = source.clone();
      ownedMaterials.add(material);
      if (material instanceof THREE.MeshStandardMaterial && /^Shirt/i.test(material.name)) {
        material.color.copy(shirtColor);
        if (material.map) material.color.lerp(new THREE.Color('#ffffff'), .30);
      } else if (material instanceof THREE.MeshStandardMaterial && /^Trousers/i.test(material.name)) {
        material.color.offsetHSL((random() - .5) * .05 + trouserHue - .16, (random() - .5) * .08, (random() - .5) * .10);
      }
      // All layers of an actor use the same coverage at each screen pixel.
      // Keeping depth writes avoids exposing skin through clothing during a fade.
      material.onBeforeCompile = shader => {
        shader.uniforms.actorCoverage = coverage;
        shader.fragmentShader = 'uniform float actorCoverage;\n' + shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>', `
          #include <clipping_planes_fragment>
          if (actorCoverage < 1.0) {
            float cut = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
            if (cut >= actorCoverage) discard;
          }`);
      };
      wardrobe(material, seed, wet);
      return material;
    });
    object.material = Array.isArray(object.material) ? materials : materials[0];
  });

  const mixer = new THREE.AnimationMixer(rig);
  const clips = new Map<ClipName, THREE.AnimationClip>();
  for (const name of clipNames) {
    const clip = THREE.AnimationClip.findByName(template.animations, name);
    if (clip) clips.set(name, clip);
  }
  const idleClip = clips.get('Idle');
  if (!idleClip || !clips.has('Chat') || !clips.has('Walk') || !clips.has('Run')) {
    throw new Error(`Actor rig ${model} must contain Idle, Chat, Walk and Run clips`);
  }
  const idleDuration = idleClip.duration;
  const chatDuration = clips.get('Chat')!.duration;
  const walkDuration = clips.get('Walk')!.duration;
  const runDuration = clips.get('Run')!.duration;
  const actions = Object.fromEntries(clipNames.map(name => {
    const action = mixer.clipAction(clips.get(name)!);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = false;
    action.play();
    return [name, action];
  })) as Record<ClipName, THREE.AnimationAction>;

  const walkStride = 1.30 + random() * .12;
  const runStride = 2.50 + random() * .20;
  const phase = random();
  let disposed = false;

  function pose(t: number, distance: number, walk: number, run: number, chat: number, opacity: number, motion?: BodyMotion) {
    if (disposed) return;
    body.reset();
    const weights = [walk, run, chat].map(value => THREE.MathUtils.clamp(Number.isFinite(value) ? value : 0, 0, 1));
    const total = weights.reduce((sum, value) => sum + value, 0);
    const factor = total > 1 ? 1 / total : 1;
    const walkWeight = weights[0] * factor;
    const runWeight = weights[1] * factor;
    const chatWeight = weights[2] * factor;
    const idleWeight = Math.max(0, 1 - walkWeight - runWeight - chatWeight);
    const safeT = Number.isFinite(t) ? t : 0;
    const safeDistance = Number.isFinite(distance) ? distance : 0;
    const stridePhase = (stride: number, duration: number) => (safeDistance / stride + phase) * duration;

    actionAt(actions.Idle, safeT * .91 + phase * idleDuration, idleWeight);
    actionAt(actions.Chat, safeT * .83 + phase * chatDuration, chatWeight);
    actionAt(actions.Walk, stridePhase(walkStride, walkDuration), walkWeight);
    actionAt(actions.Run, stridePhase(runStride, runDuration), runWeight);
    mixer.update(0);

    const wetness = motion?.wet ?? 0;
    wet.value = THREE.MathUtils.clamp(Number.isFinite(wetness) ? wetness : 0, 0, 1);
    body.apply(motion, root.rotation.y);
    rig.updateMatrixWorld(true);
    coverage.value = THREE.MathUtils.clamp(Number.isFinite(opacity) ? opacity : 1, 0, 1);
    root.visible = coverage.value > .001;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
    root.removeFromParent();
    const skeletons = new Set<THREE.Skeleton>();
    hierarchy.traverse(object => {
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
    });
    for (const skeleton of skeletons) skeleton.dispose();
    for (const material of ownedMaterials) material.dispose();
    ownedMaterials.clear();
  }

  return { root, pose, dispose };
}
