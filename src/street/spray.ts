import * as THREE from 'three';

import {cols as WIDTH, rows as HEIGHT, land} from './hydraulics';
const CELLS = WIDTH * HEIGHT;
const LAST_FRAME = 240;
const FPS = 4;
const STATIONS = 125;
const STATION_SPACING = 1.5;
const FIRST_X = -93;
const BANDS = 3;
const BREAKER = 0;
const WET_EDGE = 1;
const REFLECTED = 2;
const TRACK_STRIDE = 3;
const MM = .001;

const FOAM = 0;
const MIST = 1;
const DROP = 2;

const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;

function offset(frame: number, station: number, band: number) {
  return ((frame * STATIONS + station) * BANDS + band) * TRACK_STRIDE;
}

/** Trace the advancing wet edge, incident bore and return bore at each station. */
function traceFronts(data: Int16Array) {
  const tracks = new Float32Array((LAST_FRAME + 1) * STATIONS * BANDS * TRACK_STRIDE);
  for (let frame = 0; frame <= LAST_FRAME; frame++) {
    const current = (frame + 1) * CELLS;
    const earlier = Math.max(0, frame - 1);
    const later = Math.min(LAST_FRAME, frame + 1);
    const before = (earlier + 1) * CELLS;
    const after = (later + 1) * CELLS;
    const inverseStep = FPS / (later - earlier) * MM;
    for (let station = 0; station < STATIONS; station++) {
      const x = FIRST_X + station * STATION_SPACING;
      const col = (x + 128) * 2;
      const lateralFade = 1 - smooth(Math.abs(x), 80, 94);
      let shore = -1;
      let best = 0, bestReturn = 0;
      for (let row = 5; row <= 2 * (land + 96); row++) {
        const cell = row * WIDTH + col;
        if (data[current + cell] < 120) continue;
        const landward = cell - WIDTH;
        const seaward = cell + WIDTH;
        const grade = (data[seaward] + data[current + seaward] -
          data[landward] - data[current + landward]) * MM;
        const rise = (data[after + cell] - data[before + cell]) * inverseStep;
        const z = row * .5 - land;
        const fade = lateralFade * (1 - smooth(z, 87, 96));
        let strength: number;
        let band: number;
        if (shore < 0) {
          shore = row;
          if (data[current + cell - 2 * WIDTH] > 100) continue;
          band = WET_EDGE;
          strength = smooth(grade, .035, .36) * smooth(rise, .22, 1.65) * fade;
        } else {
          // The return bore climbs seaward against incoming water. Height rises in
          // both cases, but the surface slope and the advancing direction flip.
          if (Math.abs(grade) < .08 || rise < .08) continue;
          const returning = grade < 0;
          if (returning) {
            if (z < -7.5 || data[current + landward] < 150 || data[current + seaward] < 150) continue;
          } else if (row < shore + 5) continue;
          band = returning ? REFLECTED : BREAKER;
          strength = smooth(Math.abs(grade), .08, 1) * smooth(rise, .08, 1.9) * fade;
          const score = strength * (1 + .15 * Math.min(Math.abs(grade), 3));
          if (score <= (returning ? bestReturn : best)) continue;
          if (returning) bestReturn = score;
          else best = score;
        }
        if (strength <= .001) continue;
        const key = offset(frame, station, band);
        tracks[key] = z;
        tracks[key + 1] = strength;
        tracks[key + 2] = clamp(rise / Math.max(.10, Math.abs(grade)), 1.3, 10.5);
      }
    }
  }
  return tracks;
}

const foamVertex = `
attribute vec3 center;
attribute vec4 params;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
void main(){
  vUv = position.xy;
  vAlpha = params.z;
  vSeed = params.w;
  vec2 d = position.xy * params.xy;
  float turn = (vSeed - .5) * .92;
  vec2 off = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * d;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(center + vec3(off.x, .012 * d.y, off.y), 1.);
}
`;

const foamFragment = `
uniform float clockTime;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 31.32);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
void main(){
  if(vAlpha < .007) discard;
  vec2 uv = vUv;
  vec2 drift = vec2(0., clockTime * (1.1 + vSeed));
  vec2 p = uv * vec2(4.1, 3.2) + vSeed * 67. + drift;
  float coarse = noise(p);
  float detail = noise(p*3.2 + vec2(coarse * 2.3,0.));
  float cells = noise(p*7.6+vec2(0.,noise(p*.9)*2.8));
  float edge = dot(uv,uv) + (coarse-.5)*.57;
  float body = 1.-smoothstep(.19,.97,edge);
  float lace = smoothstep(.29,.59,coarse*.58 + detail*.42);
  float bubbles = smoothstep(.39,.72,cells) * .32;
  float alpha = vAlpha * body * (lace*.72 + bubbles);
  if(alpha < .012) discard;
  gl_FragColor = vec4(mix(vec3(.60,.77,.77),vec3(.91,.98,.96),detail),alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const sprayVertex = `
uniform float viewportHeight;
attribute vec4 params;
varying float vAlpha;
varying float vKind;
varying float vSeed;
void main(){
  vKind = params.z;
  vSeed = params.w;
  vec4 eye = modelViewMatrix * vec4(position,1.);
  float pixels = params.x * projectionMatrix[1][1] * viewportHeight * .5 / max(.01,-eye.z);
  vAlpha = params.y * smoothstep(.2,1.3,-eye.z) * min(1.,pixels);
  gl_PointSize = clamp(pixels,1.,76.);
  gl_Position = projectionMatrix * eye;
}
`;

const sprayFragment = `
varying float vAlpha;
varying float vKind;
varying float vSeed;
void main(){
  if(vAlpha < .005) discard;
  vec2 p = gl_PointCoord * 2. - 1.;
  float edge = dot(p,p);
  float shape;
  vec3 tint;
  if(vKind < .5){
    vec2 warp = vec2(sin(8.0*p.y+17.*vSeed),sin(7.0*p.x-11.*vSeed));
    edge = dot(p+warp*.11,p+warp*.11);
    shape = pow(max(0.,1.-edge),2.6);
    shape *= .82 + .18*sin(p.x*19.+sin(p.y*15.+vSeed*27.));
    tint = vec3(.69,.87,.87);
  } else {
    p.x += p.y * ((vSeed-.5)*.5);
    shape = 1.-smoothstep(.075,.9,dot(p*vec2(1.38,.86),p*vec2(1.38,.86)));
    tint = mix(vec3(.48,.75,.78),vec3(.95,.99,1.),.56+.44*vSeed);
  }
  if (shape < .014) discard;
  gl_FragColor = vec4(tint,vAlpha*shape);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

type Particle = {
  station: number;
  band: number;
  kind: number;
  seed: number;
  lifetime: number;
  phase: number;
  spread: number;
  size: number;
};

type FlowSample = { h: number; vx: number; vz: number };
type FlowAt = (x: number, z: number, t: number) => FlowSample;

function particles(kinds: number[]) {
  let state = 724913;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const result: Particle[] = [];
  for (let station = 0; station < STATIONS; station++) {
    for (let band = 0; band < BANDS; band++) {
      for (const kind of kinds) {
        const seed = random();
        const phase = random();
        const variation = random();
        const lifetime = kind === FOAM ? .54 + .65 * variation
          : kind === MIST ? .47 + .52 * variation : .26 + .41 * variation;
        const size = kind === FOAM ? .60 + .49 * seed
          : kind === MIST ? .28 + .53 * seed : .020 + .039 * seed;
        result.push({ station, band, kind, seed, lifetime, phase, spread: random() - .5, size });
      }
    }
  }
  return result;
}

/** Draw illustrative spray from the simulated surge fronts, with no accumulated particle state. */
export function addSpray(scene: THREE.Scene, data: Int16Array, flowAt?: FlowAt): (t: number) => void {
  if (data.length !== (LAST_FRAME + 2) * CELLS) throw new Error('Invalid bore spray grid');
  const tracks = traceFronts(data);
  const foamParticles = particles([FOAM, FOAM, FOAM, FOAM]);
  const airParticles = particles([MIST, MIST, MIST, DROP, DROP, DROP, DROP, DROP, DROP, DROP]);
  const foamGeometry = new THREE.InstancedBufferGeometry();
  foamGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, -1,1,0, 1,1,0], 3));
  foamGeometry.setIndex([0,2,1,1,2,3]);
  foamGeometry.instanceCount = foamParticles.length;
  const foamCenters = new THREE.InstancedBufferAttribute(new Float32Array(foamParticles.length * 3), 3);
  const foamParams = new THREE.InstancedBufferAttribute(new Float32Array(foamParticles.length * 4), 4);
  foamGeometry.setAttribute('center', foamCenters.setUsage(THREE.DynamicDrawUsage));
  foamGeometry.setAttribute('params', foamParams.setUsage(THREE.DynamicDrawUsage));
  const foamMaterial = new THREE.ShaderMaterial({
    vertexShader: foamVertex, fragmentShader: foamFragment,
    uniforms: { clockTime: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const foam = new THREE.Mesh(foamGeometry, foamMaterial);
  foam.name = 'Breaking bore foam';
  foam.frustumCulled = false;
  foam.renderOrder = 2;

  const sprayGeometry = new THREE.BufferGeometry();
  const sprayPositions = new THREE.BufferAttribute(new Float32Array(airParticles.length * 3), 3);
  const sprayParams = new THREE.BufferAttribute(new Float32Array(airParticles.length * 4), 4);
  sprayGeometry.setAttribute('position', sprayPositions.setUsage(THREE.DynamicDrawUsage));
  sprayGeometry.setAttribute('params', sprayParams.setUsage(THREE.DynamicDrawUsage));
  const sprayMaterial = new THREE.ShaderMaterial({
    vertexShader: sprayVertex, fragmentShader: sprayFragment,
    uniforms: { viewportHeight: { value: 720 } },
    transparent: true, depthWrite: false,
  });
  const airborne = new THREE.Points(sprayGeometry, sprayMaterial);
  airborne.name = 'Bore spray and mist';
  airborne.frustumCulled = false;
  airborne.renderOrder = 3;
  const viewport = new THREE.Vector4();
  airborne.onBeforeRender = renderer => {
    sprayMaterial.uniforms.viewportHeight.value = renderer.getCurrentViewport(viewport).w;
  };
  foam.visible = airborne.visible = false;
  scene.add(foam, airborne);

  function sample(base: number, x: number, z: number) {
    const col = clamp((x + 128) * 2, 0, WIDTH - 1.001);
    const row = clamp((z + land) * 2, 0, HEIGHT - 1.001);
    const i = Math.floor(col), j = Math.floor(row);
    const u = col - i, v = row - j;
    const cell = base + j * WIDTH + i;
    const a = data[cell] + u * (data[cell + 1] - data[cell]);
    const b = data[cell + WIDTH] + u * (data[cell + WIDTH + 1] - data[cell + WIDTH]);
    return (a + v * (b - a)) * MM;
  }

  function depthAt(frame: number, blend: number, x: number, z: number) {
    const a = sample((frame + 1) * CELLS, x, z);
    const b = sample((frame + 2) * CELLS, x, z);
    return a + (b - a) * blend;
  }

  let lastTime = -1;
  return t => {
    const time = clamp(t, 0, LAST_FRAME / FPS);
    if (time === lastTime) return;
    lastTime = time;
    const tick = time * FPS;
    const frame = Math.min(LAST_FRAME - 1, Math.floor(tick));
    const blend = tick - frame;
    foamMaterial.uniforms.clockTime.value = time;

    function run(list: Particle[], centers: THREE.BufferAttribute, params: THREE.BufferAttribute) {
      let count = 0;
      for (const { station, band, kind, seed, lifetime, phase, spread, size } of list) {
        const cycle = time / lifetime + phase;
        const life = cycle - Math.floor(cycle);
        const age = life * lifetime;
        const birth = time - age;
        if (birth <= 0) continue;
        const birthTick = birth * FPS;
        const k = Math.min(LAST_FRAME - 1, Math.floor(birthTick));
        const mix = birthTick - k;
        const a = offset(k, station, band);
        const b = offset(k + 1, station, band);
        let weightA = tracks[a + 1] * (1 - mix);
        let weightB = tracks[b + 1] * mix;
        if (tracks[a + 1] && tracks[b + 1] && Math.abs(tracks[a] - tracks[b]) > 5) {
          weightA = tracks[a + 1] * (1 - smooth(mix, 0, .5));
          weightB = tracks[b + 1] * smooth(mix, .5, 1);
        }
        const energy = weightA + weightB;
        if (energy < .025) continue;
        const sourceZ = (tracks[a] * weightA + tracks[b] * weightB) / energy;
        const speed = (tracks[a + 2] * weightA + tracks[b + 2] * weightB) / energy;
        const sourceX = FIRST_X + station * STATION_SPACING + spread * STATION_SPACING;
        let vx = 0;
        let vz = 0;
        let turbulence = 0;
        if (flowAt && sourceZ > -8 && sourceZ < 119) {
          const flow = flowAt(sourceX, sourceZ, birth);
          vx = flow.vx;
          vz = flow.vz;
          // Abrupt changes in the solved current mark wakes around walls and corners.
          // Two nearby samples keep this cheap while avoiding a uniform spray curtain.
          const across = flowAt(sourceX + 1, sourceZ, birth);
          const ahead = flowAt(sourceX, sourceZ + 1, birth);
          const shear = Math.max(
            Math.hypot(across.vx - vx, across.vz - vz),
            Math.hypot(ahead.vx - vx, ahead.vz - vz),
          );
          const current = Math.hypot(vx, vz);
          turbulence = clamp(.52 * smooth(current, .28, 1.7) + .88 * smooth(shear, .07, .8), 0, 1.35);
        }
        const returning = band === REFLECTED;
        const burst = returning ? .69 + turbulence * .23 : 1 + turbulence * .62;
        const advance = kind === FOAM ? .61 + .28 * seed : kind === DROP ? .55 + .39 * seed : .49 + .24 * seed;
        const x = sourceX + age * (vx * (kind === FOAM ? .24 : .48) + spread * (kind === MIST ? 2.2 : 1.5));
        const originZ = sourceZ + (returning ? -1 : 1) * (.29 + .49 * seed);
        // The front speed describes a moving discontinuity, not a water parcel.
        const drift = returning ? .57 : flowAt && sourceZ >= -8 ? -.24 : -1;
        const z = originZ + age * (vz * (kind === FOAM ? .24 : .48) + advance * speed * drift);
        const fade = smooth(life, 0, .11) * (1 - smooth(life, .49, 1)) * smooth(z, -land, -land + 3);
        if (fade < .02) continue;
        const water = depthAt(frame, blend, x, z);
        if (water < .025) continue;
        const surface = sample(0, x, z) + water;
        const wetFade = smooth(water, .025, .17);
        if (kind === FOAM) {
          const longitudinal = size * (.38 + .27 * life) * (.36 + .64 * energy);
          // Keep thin foam patches inside the wet area as the beach is inundated.
          const edgeWater = Math.min(depthAt(frame, blend, x, z - longitudinal),
                                     depthAt(frame, blend, x, z + longitudinal));
          const halfDepth = longitudinal * (.29 + .71 * smooth(edgeWater, .015, .16));
          centers.setXYZ(count, x, surface + .079 + .034 * energy, z);
          params.setXYZW(count++, size * (.65 + .48 * life), halfDepth, .54 * fade * wetFade * energy * burst, seed);
        } else {
          const origin = sample(0, sourceX, originZ) + depthAt(k, mix, sourceX, originZ);
          const upward = (kind === MIST ? 1.1 + 1.7 * energy + seed * .65 : 1.8 + 2.1 * energy + seed * 1.2) * (1 + turbulence * .24);
          const y = origin + .14 + upward * age - (kind === DROP ? 6.2 : 2.1) * age * age;
          if (y < surface + .055) continue;
          const opacity = kind === MIST ? .19 : .54;
          const radius = kind === MIST ? size * (.58 + 1.17 * life) : size;
          centers.setXYZ(count, x, y, z);
          params.setXYZW(count++, radius, opacity * fade * wetFade * energy * burst, kind === DROP ? 1 : 0, seed);
        }
      }
      if (count) {
        centers.needsUpdate = true;
        params.needsUpdate = true;
      }
      return count;
    }

    const foamCount = run(foamParticles, foamCenters, foamParams);
    foamGeometry.instanceCount = foamCount;
    foam.visible = foamCount > 0;
    const sprayCount = run(airParticles, sprayPositions, sprayParams);
    sprayGeometry.setDrawRange(0, sprayCount);
    airborne.visible = sprayCount > 0;
  };
}
