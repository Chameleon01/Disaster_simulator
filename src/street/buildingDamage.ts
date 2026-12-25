import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type StreetFlow = (x: number, z: number, t: number) => { vx: number; vz: number; h: number };
type Kind = 'fixed' | 'sign' | 'menu' | 'glass' | 'stock' | 'canvas';
type MovingKind = Exclude<Kind, 'fixed'>;
type LoadedFixture = Exclude<MovingKind, 'glass'>;
type GroundedFixture = 'menu' | 'stock';
type Site = { x: number; z: number; variant: number };
type Split = { kind: Kind; geometry: THREE.BufferGeometry; pivot: THREE.Vector3 };

const widths = [9.1, 9.5, 8.7, 8.55, 9.45];
const menuX = [.38, .38, .34, -.41, .39];
const menuZ = [.315, .315, .741, 1.24, 1.05];
const canvasSide = [0, 1, 0, -1, 1];
const canvasColor = [0, 0xb94c36, 0, 0xea9b4a, 0x385963];
const interval = .25;
const frames = 241;
const duration = (frames - 1) * interval;
const { clamp, lerp, smoothstep } = THREE.MathUtils;

function canopyCloth(y: number, z: number) {
  const span = (z + .42) / 2.17;
  const panel = 2.97 - .57 * span - .085 * Math.sin(Math.PI * span);
  return (span >= -.002 && span <= 1.002 && Math.abs(y - panel) < .004) ||
    (Math.abs(z - 1.76) < .003 && y >= 2.155 && y <= 2.403);
}

/** The Blender export batches triangles by finish. Isolate authored fixtures by their model dimensions. */
export function splitShopGeometry(source: THREE.Mesh, variant: number): Split[] {
  const geometry = source.geometry;
  const positions = geometry.getAttribute('position');
  const indices = geometry.index;
  if (!indices || /^(stucco|stone|Amber)/.test((source.material as THREE.Material).name)) {
    return [{ kind: 'fixed', geometry, pivot: new THREE.Vector3() }];
  }
  const width = widths[variant];
  const finish = (source.material as THREE.Material).name;
  const sign = new THREE.Vector3(0, 3.21, -.31);
  const menu = new THREE.Vector3(menuX[variant] * width, .64, menuZ[variant]);
  const stock = new THREE.Vector3(-width * .26, .50, variant === 2 ? .58 : .44);
  const glass = new THREE.Vector3(width * .32, 1.70, -1.52);
  const canvas = new THREE.Vector3(0, 2.97, -.42);
  const pivots = { fixed: new THREE.Vector3(), sign, menu, stock, glass, canvas };
  const parts: Record<Kind, number[]> = { fixed: [], sign: [], menu: [], stock: [], glass: [], canvas: [] };
  const cloth = canvasSide[variant] && finish.startsWith('Mineral');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const center = new THREE.Vector3();
  for (let i = 0; i < indices.count; i += 3) {
    const ai = indices.getX(i), bi = indices.getX(i + 1), ci = indices.getX(i + 2);
    a.fromBufferAttribute(positions, ai);
    b.fromBufferAttribute(positions, bi);
    c.fromBufferAttribute(positions, ci);
    center.copy(a).add(b).add(c).multiplyScalar(1 / 3).applyMatrix4(source.matrixWorld);
    const { x, y, z } = center;
    let kind: Kind = 'fixed';
    if (Math.abs(x) < width * .37 && Math.abs(y - sign.y) < .34 && Math.abs(z - sign.z) < .142) kind = 'sign';
    else if (Math.abs(x - menu.x) < .315 && y > .14 && y < 1.21 && z > menu.z - .41 && z < menu.z + .069) kind = 'menu';
    else if (variant === 3 && finish.startsWith('Glass') && Math.abs(x - glass.x) < .58 && Math.abs(y - glass.y) < .78 && Math.abs(z - glass.z) < .027) kind = 'glass';
    else if ((variant === 3 || (variant === 2 && finish.startsWith('Pigmented'))) && Math.abs(x - stock.x) < 1.06 &&
             z > .025 && z < 1.01 && y > .125 && y < (variant === 2 ? 2.23 : .96)) kind = 'stock';
    else if (cloth && x * canvasSide[variant] > width * .20 && y > 2.15 && y < 2.98 && z > -.43 && z < 1.77) {
      // Only the outer strips of cloth move. Their poles, braces and front rail stay fixed.
      a.applyMatrix4(source.matrixWorld);
      b.applyMatrix4(source.matrixWorld);
      c.applyMatrix4(source.matrixWorld);
      const seam = width * (variant === 3 ? .208 : .230) - .003;
      if ([a, b, c].every(point => point.x * canvasSide[variant] >= seam && canopyCloth(point.y, point.z))) kind = 'canvas';
    }
    parts[kind].push(ai, bi, ci);
  }
  return (Object.keys(parts) as Kind[]).flatMap(kind => {
    if (!parts[kind].length) return [];
    const split = new THREE.BufferGeometry();
    for (const [attribute, data] of Object.entries(geometry.attributes)) split.setAttribute(attribute, data);
    split.setIndex(parts[kind]);
    return [{ kind, geometry: split, pivot: pivots[kind] }];
  });
}

type Fixture = { mesh: THREE.InstancedMesh; kind: MovingKind; shops: number[]; model: THREE.Matrix4; pivot: THREE.Vector3 };
type StainSurface = { shops: number[]; wetness: THREE.InstancedBufferAttribute };
type Hit = { time: number; x: number; z: number };

// Depth and drag proxies for illustrative fixture response, tuned against this replay.
const loading = {
  menu: { depth: .10, resistance: 1.8 },
  stock: { depth: .26, resistance: 3.3 },
  canvas: { depth: 2.12, resistance: 5.6 },
  sign: { depth: 2.73, resistance: 4.5 },
};
const loadedFixtures = Object.keys(loading) as LoadedFixture[];
const fixtureKinds: MovingKind[] = [...loadedFixtures, 'glass'];

function sampleFixture(site: Site, kind: LoadedFixture) {
  const width = widths[site.variant];
  switch (kind) {
    case 'menu': return [site.x + menuX[site.variant] * width, Math.max(-7.8, site.z + menuZ[site.variant] + .35)];
    case 'stock': return [site.x - width * .26, site.z + .88];
    case 'canvas': return [site.x + width * .33 * canvasSide[site.variant], site.z + 1.70];
    case 'sign': return [site.x, site.z + 1.25];
  }
}

function tornScrap() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -.31, .016, -.11, -.24, .007, .09, -.10, .022, .15, .08, .052, .08,
    .28, .026, .13, .33, .029, -.075, .11, .005, -.12, -.03, .045, -.10, -.01, .029, .009,
  ], 3));
  geometry.setIndex([0, 1, 8, 1, 2, 8, 2, 3, 8, 3, 4, 8, 4, 5, 8, 5, 6, 8, 6, 7, 8, 7, 0, 8]);
  geometry.computeVertexNormals();
  return geometry;
}

function brokenCrate() {
  const parts = [new THREE.BoxGeometry(.42, .035, .29).translate(0, .017, 0)];
  for (const side of [-1, 1]) {
    for (const y of [.072, .152]) {
      parts.push(new THREE.BoxGeometry(.42, .044, .023).translate(0, y, side * .135));
    }
    parts.push(new THREE.BoxGeometry(.023, .075, .266).translate(side * .198, .095, 0));
    for (const end of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(.034, .205, .034).translate(side * .178, .097, end * .113));
    }
  }
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

function shatteredDisplay() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -.55, -.74, 0, -.55, -.30, 0, -.27, -.74, .004,
    -.26, -.74, 0, -.36, -.53, .008, -.10, -.74, 0,
    .11, -.74, 0, .17, -.53, .008, .29, -.74, 0,
    .29, -.74, 0, .40, -.46, .006, .54, -.74, 0,
    .54, -.73, 0, .39, -.49, .004, .54, -.38, 0,
    -.55, .73, 0, -.55, .29, 0, -.32, .73, .01,
    .55, .73, 0, .46, .57, .01, .25, .73, 0,
  ], 3));
  geometry.computeVertexNormals();
  return geometry;
}

const debrisTypes = {
  scrap: { name: 'Torn shop fabric and packaging', depth: .045, settling: .29, lift: .009 },
  crate: { name: 'Broken market crates', depth: .16, settling: .16, lift: .012 },
  fruit: { name: 'Spilled market produce', depth: .11, settling: .12, lift: .085 },
};
type DebrisKind = keyof typeof debrisTypes;
const debrisKinds = Object.keys(debrisTypes) as DebrisKind[];
const debrisStride = 5;
const fruitColors = [0xc88744, 0x889146, 0xb3a463, 0xa15b3f];

function grade(x: number, z: number) {
  if (z <= 7) return Math.abs(z) <= 3.2 ? -.115 : 0;
  const bars = .28 * Math.sin(.115 * x + .09 * z) + .10 * Math.sin(.24 * x - .26 * z) + .085 * Math.cos(.55 * x - .69 * z);
  return -(z - 7) * .088 + Math.min(1, (z - 7) * .16) * bars;
}

export function createStoreDamage(row: THREE.Group, sites: Site[]) {
  const fixtures: Fixture[] = [];
  const stains: StainSurface[] = [];
  const glassGeometry = shatteredDisplay();
  const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x879f9d, metalness: .32, roughness: .18, side: THREE.DoubleSide });
  const displays = sites.flatMap((site, shop) => {
    if (site.variant !== 3) return [];
    const mesh = new THREE.Mesh(glassGeometry, glassMaterial);
    mesh.name = 'Broken display glass';
    mesh.position.set(site.x + widths[site.variant] * .32, 1.7, site.z - 1.509);
    mesh.visible = false;
    row.add(mesh);
    return [{ mesh, shop }];
  });
  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const secondary = new THREE.Matrix4();
  const rotation = new THREE.Euler();
  const orient = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const contactSteps = 8;
  const contactVertices = new WeakMap<Fixture, Float32Array>();
  const footing = sites.map(() => ({
    menu: new Float32Array(contactSteps + 1),
    stock: new Float32Array(contactSteps + 1),
  }));
  const track = new Float32Array(sites.length * frames * 2);
  const offsets = sites.map((_, index) => index * frames * 2);
  const arrivals = sites.map(() => Object.fromEntries(
    fixtureKinds.map(kind => [kind, { time: Infinity, x: 0, z: 0 } satisfies Hit]),
  ) as Record<MovingKind, Hit>);
  const pieceCount = { scrap: 0, crate: 0, fruit: 0 };
  const pieces = sites.flatMap((site, shop) => {
    function fragments(kind: DebrisKind, source: LoadedFixture, count: number, colors: number[]) {
      const [x, z] = sampleFixture(site, source);
      return Array.from({ length: count }, (_, i) => {
        const index = pieceCount[kind]++;
        const seed = index * 2.39996 + shop * 1.3247;
        return {
          shop, seed, kind, source, index,
          x: x + Math.sin(seed * 1.31) * (source === 'canvas' ? .72 : .38),
          z: Math.max(-6.14, z + .62 + Math.cos(seed * 1.66) * .29),
          color: colors[i % colors.length],
          size: .67 + .50 * Math.abs(Math.sin(seed)),
          start: Infinity,
          path: new Float32Array(frames * debrisStride),
        };
      });
    }
    return [
      ...fragments('scrap', 'menu', 1 + (shop % 3 === 0 ? 1 : 0), [0x8a785c, 0xa69b7c]),
      ...fragments('scrap', 'canvas', canvasSide[site.variant] ? 2 : 0, [canvasColor[site.variant], 0xc1ad87]),
      ...fragments('crate', 'stock', site.variant === 3 ? 2 : 0, [0x79513a, 0x967251]),
      ...fragments('fruit', 'stock', site.variant === 3 ? 4 : 0, fruitColors),
    ];
  });
  const debrisGeometry = {
    scrap: tornScrap,
    crate: brokenCrate,
    fruit: () => new THREE.IcosahedronGeometry(.087, 1),
  };
  const debris = debrisKinds.flatMap(kind => {
    if (!pieceCount[kind]) return [];
    const spec = debrisTypes[kind];
    const material = new THREE.MeshStandardMaterial({
      roughness: kind === 'fruit' ? .48 : .88,
      side: kind === 'scrap' ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.InstancedMesh(debrisGeometry[kind](), material, pieceCount[kind]);
    mesh.name = spec.name;
    mesh.castShadow = kind !== 'fruit';
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    row.add(mesh);
    const items = pieces.filter(piece => piece.kind === kind);
    for (const piece of items) {
      color.setHex(piece.color).multiplyScalar(.84 + .16 * Math.cos(piece.seed));
      mesh.setColorAt(piece.index, color);
    }
    return [{ mesh, items }];
  });
  let previousFlow: StreetFlow | undefined;
  let previousTime = NaN;
  let dry = true;

  function stain(mesh: THREE.InstancedMesh, shops: number[]) {
    const material = (mesh.material as THREE.MeshStandardMaterial).clone();
    mesh.material = material;
    const wetness = new THREE.InstancedBufferAttribute(new Float32Array(shops.length * 2), 2);
    mesh.geometry.setAttribute('shopWetness', wetness);
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 shopWetness; varying vec2 watermarks; varying vec3 stainPosition;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n  watermarks = shopWetness; stainPosition = (instanceMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 watermarks; varying vec3 stainPosition;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float rivulets = sin(stainPosition.x * 8.7 + stainPosition.z * 3.6)
                         * sin(stainPosition.x * 19.5 - stainPosition.z * 6.1 + stainPosition.y * 1.9);
          float grit = sin(stainPosition.x * 47.0 + stainPosition.y * 37.0 - stainPosition.z * 23.0);
          float edge = watermarks.x + rivulets * .042 + grit * .009;
          float wetted = smoothstep(.08, .5, watermarks.x);
          float exposed = smoothstep(watermarks.y - .025, watermarks.y + .17, stainPosition.y);
          float below = 1.0 - smoothstep(edge - .085, edge + .018, stainPosition.y);
          float rim = 1.0 - smoothstep(.009, .068, abs(stainPosition.y - edge));
          float mud = (.12 + .15 * exp(-max(stainPosition.y, 0.0) * 1.4)) * (1.0 + .45 * rivulets + .10 * grit);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.52, .43, .33),
            wetted * exposed * (below * mud + rim * .44));
        `);
    };
    material.customProgramCacheKey = () => 'storefront-watermarks';
    stains.push({ shops, wetness });
  }

  function topple(kind: GroundedFixture, hit: Hit, fall: number) {
    const stock = kind === 'stock';
    const angle = (stock ? .57 : 1.26) * fall;
    position.x += (stock ? .44 : .62) * hit.x * fall;
    position.z += Math.max(-.19, hit.z * .43) * fall;
    position.y -= (stock ? .17 : .38) * fall;
    rotation.set(hit.z * angle, hit.x * fall * .30, -hit.x * angle);
  }

  function verticesFor(fixture: Fixture) {
    const previous = contactVertices.get(fixture);
    if (previous) return previous;
    const geometry = fixture.mesh.geometry;
    const vertices = geometry.getAttribute('position');
    const indices = geometry.index;
    const seen = new Uint8Array(vertices.count);
    const points: number[] = [];
    const count = indices?.count ?? vertices.count;
    for (let i = 0; i < count; i++) {
      const index = indices ? indices.getX(i) : i;
      if (seen[index]) continue;
      seen[index] = 1;
      vertex.fromBufferAttribute(vertices, index).applyMatrix4(fixture.model).sub(fixture.pivot);
      points.push(vertex.x, vertex.y, vertex.z);
    }
    const coordinates = new Float32Array(points);
    contactVertices.set(fixture, coordinates);
    return coordinates;
  }

  function bakeFooting() {
    for (const supports of footing) {
      supports.menu.fill(0);
      supports.stock.fill(0);
    }
    scale.setScalar(1);
    for (const fixture of fixtures) {
      const { kind, pivot, shops } = fixture;
      if (kind !== 'menu' && kind !== 'stock') continue;
      for (const shop of shops) {
        const hit = arrivals[shop][kind];
        if (hit.time === Infinity) continue;
        const points = verticesFor(fixture);
        const support = footing[shop][kind];
        const halfDeck = widths[sites[shop].variant] * .48;
        for (let step = 1; step <= contactSteps; step++) {
          position.copy(pivot);
          topple(kind, hit, step / contactSteps);
          const m = matrix.compose(position, orient.setFromEuler(rotation), scale).elements;
          // Merge support from all finish batches so they keep the same pose.
          let raise = support[step];
          for (let i = 0; i < points.length; i += 3) {
            const x = points[i], y = points[i + 1], z = points[i + 2];
            const height = m[1] * x + m[5] * y + m[9] * z + m[13];
            if (height + raise >= .148) continue;
            const across = m[0] * x + m[4] * y + m[8] * z + m[12];
            const forward = m[2] * x + m[6] * y + m[10] * z + m[14];
            const floor = forward < 1.12 && Math.abs(across) < halfDeck ? .148 : 0;
            raise = Math.max(raise, floor - height);
          }
          support[step] = raise;
        }
      }
    }
  }

  function bake(flowAt: StreetFlow) {
    for (let i = 0; i < sites.length; i++) {
      const site = sites[i];
      const impacted = arrivals[i];
      for (const kind of fixtureKinds) impacted[kind].time = Infinity;
      const sitesAtRisk = loadedFixtures.flatMap(kind => {
        if (kind === 'canvas' && !canvasSide[site.variant]) return [];
        if (kind === 'stock' && site.variant !== 2 && site.variant !== 3) return [];
        const [x, z] = sampleFixture(site, kind);
        const variation = Math.sin(i * 3.91 + loading[kind].depth * 7);
        return [{
          kind, x, z, exposure: 0,
          depth: loading[kind].depth + .08 * variation,
          resistance: loading[kind].resistance * (1 + .20 * variation),
        }];
      });
      let peak = 0;
      for (let frame = 0; frame < frames; frame++) {
        const t = frame * interval;
        const { h } = flowAt(site.x, site.z + 1.25, t);
        const at = offsets[i] + frame * 2;
        track[at] = h;
        track[at + 1] = peak = Math.max(peak, h);
        for (const sample of sitesAtRisk) {
          const hit = impacted[sample.kind];
          if (hit.time !== Infinity) continue;
          const water = flowAt(sample.x, sample.z, t);
          const speed = Math.hypot(water.vx, water.vz);
          const load = Math.min(water.h, .95) * speed ** 2;
          const immersion = water.h - sample.depth;
          const standingWater = sample.kind === 'sign' ? .65 * immersion : 0;
          const forcing = immersion >= 0 ? load / sample.resistance + standingWater - .62 : -.95;
          sample.exposure = Math.max(0, sample.exposure + forcing * interval);
          if (sample.exposure >= .22) {
            hit.time = t;
            hit.x = speed > 0 ? water.vx / speed : 0;
            hit.z = speed > 0 ? water.vz / speed : 0;
          }
        }
        if (site.variant === 3 && impacted.glass.time === Infinity) {
          const glass = flowAt(site.x, -6, t);
          const level = .96 + (1 + Math.sin(i * 3.91)) * .15;
          const intensity = glass.h + .17 * Math.min(3, Math.hypot(glass.vx, glass.vz));
          if (glass.h > level * .62 && intensity > level) impacted.glass.time = t;
        }
      }
    }
    bakeFooting();
    for (const piece of pieces) {
      const { seed, shop, kind, source, size, path } = piece;
      const { depth, settling, lift } = debrisTypes[kind];
      piece.start = arrivals[shop][source].time + (1 + Math.sin(seed)) * .47;
      if (piece.start > duration) continue;
      const firstFrame = Math.floor(piece.start / interval);
      let x = piece.x, z = piece.z, yaw = seed, wetFor = 0;
      const frontage = -6.25 + .24 * size;
      z = Math.max(frontage, z);
      let water = flowAt(x, z, firstFrame * interval);
      for (let frame = firstFrame; frame < frames; frame++) {
        const t = frame * interval;
        // Saturated fabric and damaged containers lose mobility in shallow water.
        const draft = depth + settling * (.94 + .12 * Math.sin(seed)) * smoothstep(wetFor, 4, 19);
        if (frame > firstFrame) {
          water = flowAt(x, z, t);
          const elapsed = Math.min(interval, t - piece.start);
          const drift = smoothstep(water.h, draft * .95, draft + .16) * elapsed;
          const nextX = clamp(x + clamp(water.vx, -6, 6) * .68 * drift, -126, 126);
          const nextZ = clamp(z + clamp(water.vz, -6, 6) * .73 * drift, frontage, 116);
          yaw += ((nextX - x) * Math.cos(seed) - (nextZ - z) * Math.sin(seed)) * .52;
          x = nextX;
          z = nextZ;
          water = flowAt(x, z, t);
          wetFor += elapsed * smoothstep(water.h, depth, depth + .12);
        }
        const afloat = smoothstep(water.h, draft, draft + .16);
        const bed = grade(x, z);
        const k = frame * debrisStride;
        path[k] = x;
        path[k + 1] = bed + lerp(size * lift, Math.max(size * lift, water.h - draft * .56), afloat);
        path[k + 2] = z;
        path[k + 3] = yaw;
        path[k + 4] = afloat;
      }
    }
  }

  function damage(time: number, flowAt: StreetFlow) {
    if (previousFlow !== flowAt) {
      previousFlow = flowAt;
      bake(flowAt);
      previousTime = NaN;
    }
    const t = clamp(time, 0, duration);
    if (t === previousTime) return;
    previousTime = t;
    const frame = Math.min(frames - 2, Math.floor(t / interval));
    const fraction = t / interval - frame;
    const hasChanges = arrivals.some((hits, shop) => {
      const k = offsets[shop] + frame * 2;
      return lerp(track[k + 1], track[k + 3], fraction) > .08 || fixtureKinds.some(kind => t >= hits[kind].time);
    });
    if (!hasChanges && dry) return;
    dry = !hasChanges;

    for (const surface of stains) {
      surface.shops.forEach((shop, index) => {
        const k = offsets[shop] + frame * 2;
        surface.wetness.setXY(index, lerp(track[k + 1], track[k + 3], fraction), lerp(track[k], track[k + 2], fraction));
      });
      surface.wetness.needsUpdate = true;
    }
    for (const fixture of fixtures) {
      fixture.shops.forEach((shop, index) => {
        const site = sites[shop];
        const { kind, pivot } = fixture;
        const hit = arrivals[shop][kind];
        const age = t - hit.time;
        const fallTime = kind === 'sign' || kind === 'canvas' ? .86 : kind === 'glass' ? .48 : .53;
        const fall = smoothstep(age, 0, fallTime);
        let anchorX = pivot.x;
        position.set(site.x + pivot.x, pivot.y, site.z + pivot.z);
        rotation.set(0, 0, 0);
        scale.setScalar(1);
        if (kind === 'sign') {
          // One bracket holds the board as it rotates down and away from the facade.
          const side = Math.abs(hit.x) < .15 ? (shop % 2 ? 1 : -1) : Math.sign(hit.x);
          anchorX += side * widths[site.variant] * .31;
          position.x += anchorX - pivot.x;
          rotation.z = side * fall * (.21 + (shop % 3) * .022);
          rotation.y = side * fall * .09;
        } else if (kind === 'canvas') {
          rotation.x = fall * (.82 + .14 * Math.abs(hit.x));
        } else if (kind === 'glass') {
          scale.setScalar(1 - fall);
        } else {
          topple(kind, hit, fall);
          const sample = fall * contactSteps;
          const step = Math.min(Math.floor(sample), contactSteps - 1);
          const support = footing[shop][kind];
          position.y += lerp(support[step], support[step + 1], sample - step);
        }
        orient.setFromEuler(rotation);
        secondary.makeTranslation(-anchorX, -pivot.y, -pivot.z);
        matrix.compose(position, orient, scale).multiply(secondary).multiply(fixture.model);
        fixture.mesh.setMatrixAt(index, matrix);
      });
      fixture.mesh.instanceMatrix.needsUpdate = true;
    }

    for (const { mesh, shop } of displays) mesh.visible = t > arrivals[shop].glass.time + .15;
    for (const { mesh, items } of debris) {
      mesh.visible = items.some(piece => t > piece.start);
      if (!mesh.visible) continue;
      for (const { index, path, seed, size, start } of items) {
        const age = t - start;
        if (age <= 0) {
          mesh.setMatrixAt(index, matrix.makeScale(0, 0, 0));
          continue;
        }
        const k = frame * debrisStride;
        const at = (channel: number) => lerp(path[k + channel], path[k + debrisStride + channel], fraction);
        const afloat = at(4);
        const bob = afloat * .026 * Math.sin(age * 3.6 + seed);
        position.set(at(0), at(1) + bob, at(2));
        rotation.set(0, at(3), 0);
        if (afloat > 0) {
          rotation.x = .14 * Math.sin(seed + age * 2) * afloat;
          rotation.z = .17 * Math.cos(seed - age * 1.5) * afloat;
        }
        orient.setFromEuler(rotation);
        scale.setScalar(smoothstep(age, 0, .31) * size);
        mesh.setMatrixAt(index, matrix.compose(position, orient, scale));
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  return { fixtures, stain, damage };
}
