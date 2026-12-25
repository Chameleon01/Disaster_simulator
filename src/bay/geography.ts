import * as THREE from 'three';
import type { BayFeatures, HeightAt, Surface } from './types';

const surfaceNoise = `
  float surfaceHash(vec2 p) {
    vec3 cell = fract(vec3(p.xyx) * 0.1031);
    cell += dot(cell, cell.yzx + 33.33);
    return fract((cell.x + cell.y) * cell.z);
  }

  float surfaceVariation(vec2 p) {
    vec2 cell = floor(p);
    vec2 blend = fract(p);
    blend = blend * blend * (3.0 - 2.0 * blend);
    return mix(
      mix(surfaceHash(cell), surfaceHash(cell + vec2(1.0, 0.0)), blend.x),
      mix(surfaceHash(cell + vec2(0.0, 1.0)), surfaceHash(cell + 1.0), blend.x),
      blend.y
    );
  }
`;

export function addSky(scene: THREE.Scene) {
  const geometry = new THREE.SphereGeometry(17000, 20, 12);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: (scene.fog as THREE.Fog).color },
      zenith: { value: new THREE.Color('#33576b') },
      ground: { value: new THREE.Color('#4a7888') },
    },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      varying vec3 direction;
      uniform vec3 horizon;
      uniform vec3 zenith;
      uniform vec3 ground;
      void main() {
        vec3 ray = normalize(direction);
        vec3 sky = mix(horizon, zenith, smoothstep(-0.025, 0.35, ray.y));
        sky = mix(sky, ground, smoothstep(0.02, 0.34, -ray.y));
        float glow = pow(max(dot(ray, vec3(-0.76, 0.19, 0.62)), 0.0), 26.0) * 0.07;
        gl_FragColor = vec4(sky + glow * vec3(1.0, 0.88, 0.69), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(geometry, material);
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  sky.name = 'Coastal haze';
  scene.add(sky);
  return {
    move(camera: THREE.Camera) { sky.position.copy(camera.position); },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

export function terrainHeight(data: Surface, relief: Float32Array): HeightAt {
  const [west, south, east, north] = data.extent;
  const [width, height] = data.mesh;
  if (width < 2 || height < 2 || relief.length !== width * height || !relief.every(Number.isFinite)) {
    throw new Error('La griglia altimetrica di Kuta contiene dati mancanti o non validi.');
  }

  return (x, y) => {
    const u = THREE.MathUtils.clamp((x - west) / (east - west), 0, 1) * (width - 1);
    const v = THREE.MathUtils.clamp((north - y) / (north - south), 0, 1) * (height - 1);
    const col = Math.min(Math.floor(u), width - 2);
    const row = Math.min(Math.floor(v), height - 2);
    const i = row * width + col;
    const dx = u - col;
    const dy = v - row;
    // Match the diagonal used by PlaneGeometry so roads and structures hug the actual mesh.
    if (dx + dy <= 1) {
      return relief[i] + dx * (relief[i + 1] - relief[i]) + dy * (relief[i + width] - relief[i]);
    }
    return relief[i + width + 1]
      + (1 - dx) * (relief[i + width] - relief[i + width + 1])
      + (1 - dy) * (relief[i + 1] - relief[i + width + 1]);
  };
}

function surfaceGeometry(data: Surface, relief: Float32Array) {
  const [west, south, east, north] = data.extent;
  const [columns, rows] = data.mesh;
  const geometry = new THREE.PlaneGeometry(east - west, north - south, columns - 1, rows - 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((west + east) / 2, 0, -(south + north) / 2);

  const vertex = geometry.attributes.position;
  for (let i = 0; i < vertex.count; i += 1) vertex.setY(i, relief[i]);
  geometry.computeVertexNormals();
  return geometry;
}

export function addTerrain(scene: THREE.Scene, data: Surface, relief: Float32Array, ground: THREE.Texture) {
  const landGeometry = surfaceGeometry(data, relief);
  const landMaterial = new THREE.MeshStandardMaterial({ map: ground, roughness: 1 });
  landMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec2 groundPosition;',
    ).replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ngroundPosition = position.xz;',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec2 groundPosition;
      ${surfaceNoise}`,
    ).replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      // The observed surface color controls where grass, scrub and sand texture can show.
      vec3 groundColor = diffuseColor.rgb;
      float greenCover = smoothstep(0.008, 0.075, groundColor.g - groundColor.r);
      float paleSoil = smoothstep(0.025, 0.19, groundColor.r - groundColor.b);
      float footprint = length(fwidth(groundPosition));
      vec2 p = groundPosition;
      float thicket = surfaceVariation(p * 0.027);
      float patches = surfaceVariation(p * 0.092 + vec2(thicket * 1.6, -thicket * 2.1));
      float clumps = surfaceVariation(p * 0.31 + vec2(patches, -patches));
      float grain = surfaceHash(floor(p * 3.0));
      float patchDetail = 1.0 - smoothstep(2.5, 14.0, footprint);
      float clumpDetail = 1.0 - smoothstep(0.8, 4.0, footprint);
      float grainDetail = 1.0 - smoothstep(0.12, 0.60, footprint);
      float canopy = smoothstep(0.25, 0.76, patches * 0.79 + mix(0.5, clumps, clumpDetail) * 0.21);
      float shade = (thicket - 0.5) * mix(0.09, 0.28, greenCover)
        + (canopy - 0.5) * patchDetail * mix(0.14, 0.52, greenCover)
        + (clumps - 0.5) * clumpDetail * mix(0.13, 0.41, greenCover)
        + (grain - 0.5) * (0.07 + 0.08 * paleSoil) * grainDetail;
      vec3 dryGrass = vec3(1.15, 1.01, 0.79);
      float dryPatches = thicket * 0.66 + mix(0.5, patches, patchDetail) * 0.34;
      diffuseColor.rgb *= (1.0 + shade) * mix(vec3(1.0), dryGrass, dryPatches * greenCover);`,
    );
  };
  const terrain = new THREE.Mesh(landGeometry, landMaterial);
  terrain.name = 'Copernicus surface';
  scene.add(terrain);

  return () => { landGeometry.dispose(); landMaterial.dispose(); };
}

function localBounds(data: Surface) {
  const [west, south, east, north] = data.extent;
  return new THREE.Vector4(west, -north, east - west, north - south);
}

export function addContext(
  scene: THREE.Scene, data: BayFeatures, relief: Float32Array, ground: THREE.Texture, regionalGround: THREE.Texture,
) {
  const geometry = surfaceGeometry(data.context, relief);
  const material = new THREE.MeshStandardMaterial({ map: regionalGround, roughness: 1 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.localGround = { value: ground };
    shader.uniforms.localBounds = { value: localBounds(data) };
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec2 groundPosition;',
    ).replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ngroundPosition = position.xz;',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nvarying vec2 groundPosition;\nuniform sampler2D localGround;\nuniform vec4 localBounds;',
    ).replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      vec2 uvLocal = (groundPosition - localBounds.xy) / localBounds.zw;
      vec2 outside = max(-uvLocal, uvLocal - 1.0) * localBounds.zw;
      float edgeDistance = max(outside.x, outside.y);
      vec2 localSample = clamp(vec2(uvLocal.x, 1.0 - uvLocal.y), 0.002, 0.998);
      vec3 edgeColor = texture2D(localGround, localSample).rgb;
      diffuseColor.rgb = mix(edgeColor, diffuseColor.rgb, smoothstep(0.0, 170.0, edgeDistance));`,
    );
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Regional Copernicus relief';
  scene.add(mesh);
  return () => { geometry.dispose(); material.dispose(); };
}

export function addSea(scene: THREE.Scene, data: BayFeatures, coast: THREE.Texture, fog: THREE.Fog) {
  const geometry = new THREE.PlaneGeometry(81000, 81000);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -0.09, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      atlas: { value: coast },
      time: { value: 0 },
      localBounds: { value: localBounds(data) },
      haze: { value: fog.color },
      sunlight: { value: new THREE.Vector3(-3400, 3350, 2150).normalize() },
      deepColor: { value: new THREE.Color('#155a73') },
      shelfColor: { value: new THREE.Color('#329e9a') },
      sandColor: { value: new THREE.Color('#a7cdb3') },
      foamColor: { value: new THREE.Color('#e7f2df') },
      skyColor: { value: new THREE.Color('#8fb4c1') },
    },
    vertexShader: `
      varying vec3 pos;
      void main() {
        pos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 pos;
      uniform sampler2D atlas;
      uniform float time;
      uniform vec4 localBounds;
      uniform vec3 haze;
      uniform vec3 sunlight;
      uniform vec3 deepColor;
      uniform vec3 shelfColor;
      uniform vec3 sandColor;
      uniform vec3 foamColor;
      uniform vec3 skyColor;

      ${surfaceNoise}

      void main() {
        vec2 uvLocal = (pos.xz - localBounds.xy) / localBounds.zw;
        vec2 outside = max(-uvLocal, uvLocal - 1.0) * localBounds.zw;
        float edgeDistance = max(outside.x, outside.y);
        vec3 shelf = texture2D(atlas, clamp(vec2(uvLocal.x, 1.0 - uvLocal.y), 0.0, 1.0)).rgb;
        vec3 coast = mix(shelf, vec3(1.0, 1.0, 0.45), smoothstep(0.0, 350.0, edgeDistance));
        vec3 view = normalize(cameraPosition - pos);
        vec2 p = pos.xz;
        float footprint = length(fwidth(p));
        float wind = 0.58 + 0.42 * surfaceVariation(p * 0.012);
        float waveA = dot(p, vec2(0.138, 0.51)) + 9.8 * surfaceVariation(p * 0.019) - time * 1.48;
        float waveB = dot(p, vec2(-0.44, 0.26)) + 10.3 * surfaceVariation(p * 0.029 + 19.0) - time * 1.83;
        float rippleVisibility = 1.0 - smoothstep(1.4, 12.5, footprint);
        float swellVisibility = 1.0 - smoothstep(3.0, 18.0, footprint);
        float smallWave = cos(dot(p, vec2(1.22, 1.74)) - time * 3.4) * rippleVisibility;
        vec3 normal = normalize(vec3(
          (swellVisibility * (0.054 * cos(waveA) - 0.049 * cos(waveB)) + 0.019 * smallWave) * wind,
          1.0,
          (swellVisibility * (0.084 * cos(waveA) + 0.035 * cos(waveB)) + 0.013 * smallWave) * wind
        ));
        // The atlas encodes distance to shore. Mottling represents illustrative sediment and substrate.
        float bank = surfaceVariation(p * vec2(0.008, 0.014));
        float sediment = surfaceVariation(p * 0.034 + bank * 1.6);
        float fine = surfaceVariation(p * 0.105) * rippleVisibility;
        float width = max(0.16, 0.28 + (coast.b - 0.45) * 0.21 + (bank - 0.5) * 0.085);
        float transition = 1.0 - exp(-pow(coast.r / width, 1.25));
        vec3 shallow = mix(shelfColor * vec3(0.75, 0.85, 0.88), shelfColor, smoothstep(0.12, 0.79, sediment));
        vec3 water = mix(shallow, deepColor, transition);
        float edge = coast.g * 70.0;
        float sandBed = exp(-edge * 0.044) * (0.32 + 0.36 * bank + 0.17 * sediment);
        water = mix(water, sandColor, sandBed);
        float surfaceGrain = wind * (cos(waveA) + 0.65 * cos(waveB)) * 0.032 * swellVisibility;
        water *= 0.91 + 0.17 * wind + 0.12 * (sediment - 0.5) * (1.0 - transition) + surfaceGrain;

        float fresnel = pow(1.0 - max(dot(normal, view), 0.0), 4.0);
        vec3 halfWay = normalize(view + sunlight);
        float glint = pow(max(dot(normal, halfWay), 0.0), 104.0) * 0.28;
        float reflection = surfaceVariation(p * 0.0022 + vec2(time * .011, -time * .003));
        water = mix(water, skyColor * (0.73 + 0.22 * reflection), 0.08 + 0.52 * fresnel);
        water += vec3(1.0, 0.91, 0.73) * glint;
        float breaker = 0.5 + 0.5 * sin(edge * 0.66 + time * 1.27 + 3.5 * sediment);
        float foamVisibility = 1.0 - smoothstep(1.2, 7.0, footprint);
        float swash = smoothstep(0.74, 0.96, breaker) * exp(-edge * 0.099) * foamVisibility;
        float shore = 1.0 - smoothstep(1.0, 4.7 + 2.0 * sediment, edge);
        float foam = 0.61 * swash * (0.3 + 0.48 * fine + 0.32 * bank) + 0.23 * shore;
        water = mix(water, foamColor, foam);

        water = mix(water, haze, smoothstep(6000.0, 34000.0, length(cameraPosition - pos)));
        gl_FragColor = vec4(water, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sea = new THREE.Mesh(geometry, material);
  sea.name = 'Illustrative calm sea';
  scene.add(sea);
  return {
    update(dt: number) { material.uniforms.time.value = (material.uniforms.time.value + Math.min(dt, 0.1)) % 3600; },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
