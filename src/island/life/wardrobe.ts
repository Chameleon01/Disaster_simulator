import * as THREE from 'three';

type Wetness = { value: number };

const installed = new WeakSet<THREE.Material>();

function hash(seed: number) {
  let value = seed >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 4294967295;
}

function role(name: string) {
  if (/shirt|top|blouse/i.test(name)) return 1;
  if (/trouser|skirt|short/i.test(name)) return 2;
  if (/shoe|footwear|sole|leather|sandal/i.test(name)) return 3;
  if (/skin|face|body/i.test(name)) return 4;
  if (/hair|brow|lash/i.test(name)) return 5;
  return 0;
}

/** Add restrained fabric variation and persistent wet-weather response to one cloned actor material. */
export function wardrobe(material: THREE.Material, seed: number, wet: Wetness): void {
  if (!(material instanceof THREE.MeshStandardMaterial) || installed.has(material)) return;
  installed.add(material);

  const compile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey;
  const variant = role(material.name);
  const uniforms = {
    wardrobeWet: wet,
    wardrobeSeed: { value: hash(seed) * 6.28318530718 },
    wardrobeRole: { value: variant },
  };

  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWardrobePosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWardrobePosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWardrobePosition;
        uniform float wardrobeWet;
        uniform float wardrobeSeed;
        uniform float wardrobeRole;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wardrobeMoisture = clamp(wardrobeWet, 0.0, 1.0);
        float wardrobeFabric = step(0.5, wardrobeRole) * (1.0 - step(2.5, wardrobeRole));
        float wardrobeLeather = step(2.5, wardrobeRole) * (1.0 - step(3.5, wardrobeRole));
        float wardrobeSoftNoise = sin(vWardrobePosition.x * 4.7 + wardrobeSeed)
                                * sin(vWardrobePosition.y * 3.9 - vWardrobePosition.z * 2.6 + wardrobeSeed * 1.71);
        float wardrobeDryVariation = wardrobeFabric * wardrobeSoftNoise * 0.022;
        float wardrobeLowEdge = smoothstep(0.28, 1.15, 1.55 - vWardrobePosition.y);
        float wardrobeClothWet = wardrobeMoisture * (0.58 + 0.42 * wardrobeLowEdge);
        diffuseColor.rgb *= 1.0 + wardrobeDryVariation;
        diffuseColor.rgb *= 1.0 - wardrobeClothWet * (0.24 * wardrobeFabric + 0.12 * wardrobeLeather);
        diffuseColor.rgb *= 1.0 - wardrobeMoisture * (0.10 * wardrobeLowEdge * wardrobeFabric);
        diffuseColor.rgb *= 1.0 - wardrobeMoisture * 0.085 * step(3.5, wardrobeRole);
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float wardrobeSurfaceWet = wardrobeMoisture * (0.62 * wardrobeFabric + 0.34 * wardrobeLeather
                                 + 0.12 * step(3.5, wardrobeRole));
        roughnessFactor = mix(roughnessFactor, max(0.38, roughnessFactor * 0.68), wardrobeSurfaceWet);
      `);
  };
  material.customProgramCacheKey = function () {
    return `${cacheKey.call(this)}|island-wardrobe-v1`;
  };
  material.needsUpdate = true;
}
