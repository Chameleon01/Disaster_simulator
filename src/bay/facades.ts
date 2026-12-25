import * as THREE from 'three';
import type { Point } from './types';

export interface BuildingShadow {
  outline: Point[];
  height: number;
}

export function addBuildingShadows(scene: THREE.Scene, footprints: BuildingShadow[]) {
  const terrain = scene.getObjectByName('Copernicus surface');
  if (!(terrain instanceof THREE.Mesh)) return () => {};
  terrain.geometry.computeBoundingBox();
  const bounds = terrain.geometry.boundingBox!;
  const width = bounds.max.x - bounds.min.x;
  const depth = bounds.max.z - bounds.min.z;

  const canvas = document.createElement('canvas');
  const resolution = 1.75;
  canvas.width = Math.ceil(width / resolution);
  canvas.height = Math.ceil(depth / resolution);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return () => {};
  ctx.setTransform(canvas.width / width, 0, 0, -canvas.height / depth,
    -bounds.min.x * canvas.width / width, -bounds.min.z * canvas.height / depth);

  // Project the eave height away from the bay scene's directional key light.
  const sun = scene.children.find((object): object is THREE.DirectionalLight =>
    object instanceof THREE.DirectionalLight && object.intensity > 1);
  const light = sun?.position ?? new THREE.Vector3(-3400, 3350, 2150);
  const east = -light.x / light.y;
  const north = light.z / light.y;
  ctx.beginPath();
  for (const { outline, height } of footprints) {
    const x = east * height;
    const y = north * height;
    ctx.moveTo(outline[0][0], outline[0][1]);
    for (const [u, v] of outline.slice(1)) ctx.lineTo(u, v);
    ctx.closePath();
    for (let i = 0; i < outline.length; i += 1) {
      const [a, b] = outline[i];
      const [c, d] = outline[(i + 1) % outline.length];
      // Keep all swept edges wound consistently so overlapping shadows form one mask.
      if ((c - a) * y - (d - b) * x > 0) {
        ctx.moveTo(a, b);
        ctx.lineTo(c, d);
        ctx.lineTo(c + x, d + y);
        ctx.lineTo(a + x, b + y);
      } else {
        ctx.moveTo(c, d);
        ctx.lineTo(a, b);
        ctx.lineTo(a + x, b + y);
        ctx.lineTo(c + x, d + y);
      }
      ctx.closePath();
    }
  }
  ctx.fill();
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const coverage = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < coverage.length; i += 1) coverage[i] = data[i * 4 + 3];
  const shadow = new THREE.DataTexture(coverage, canvas.width, canvas.height, THREE.RedFormat);
  canvas.width = canvas.height = 1;
  shadow.generateMipmaps = true;
  shadow.minFilter = THREE.LinearMipmapLinearFilter;
  shadow.magFilter = THREE.LinearFilter;
  shadow.anisotropy = 4;
  shadow.needsUpdate = true;
  const groundBounds = new THREE.Vector4(bounds.min.x, bounds.min.z, width, depth);
  const restore: (() => void)[] = [];
  for (const surface of [terrain, scene.getObjectByName('OpenStreetMap road network')]) {
    if (!(surface instanceof THREE.Mesh) || !(surface.material instanceof THREE.MeshStandardMaterial)) continue;
    const material = surface.material;
    const compile = material.onBeforeCompile;
    const programKey = material.customProgramCacheKey;
    const baseKey = programKey.call(material);
    material.customProgramCacheKey = () => baseKey + '/building-shadow';
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      shader.uniforms.buildingShadow = { value: shadow };
      shader.uniforms.shadowBounds = { value: groundBounds };
      shader.vertexShader = shader.vertexShader.replace('#include <common>',
        '#include <common>\nvarying vec2 shadowPosition;');
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nshadowPosition = position.xz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D buildingShadow;
        uniform vec4 shadowBounds;
        varying vec2 shadowPosition;`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 shadowUv = (shadowPosition - shadowBounds.xy) / shadowBounds.zw;
        float occlusion = texture2D(buildingShadow, vec2(shadowUv.x, 1.0 - shadowUv.y)).r;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.56, 0.61, 0.68), occlusion);`);
    };
    material.needsUpdate = true;
    restore.push(() => {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = programKey;
      material.needsUpdate = true;
    });
  }
  return () => {
    restore.forEach((dispose) => dispose());
    shadow.dispose();
  };
}
