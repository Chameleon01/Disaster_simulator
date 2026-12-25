import * as THREE from 'three';
import type { Building, GeoPolygon, HeightAt, Path, Point } from './types';
import { addBuildingShadows, type BuildingShadow } from './facades';
import { impactVertex, registerImpactMesh, type ImpactRange } from '../island/urban/impact';

const walls = [0xe1d5b8, 0xd7c7aa, 0xd2bc99, 0xf1e4c5, 0xbdbba8, 0xd9bb9b, 0xbbb09d, 0xaeb9a5, 0x9eb1a6];
const tiles = [0x9d5942, 0xad684b, 0x814b3b, 0xa16551, 0x784b3d, 0xb87855];
const metal = [0x8f9a96, 0x69787b, 0x686961, 0x9a9b90, 0x775d53, 0x5b7174];
const concrete = [0x9f9685, 0xaba293, 0x868073, 0xb6a991];
const glazing = new THREE.Color('#5a7779');
const eaves = new THREE.Color('#776456');

type Vertex = [number, number, number];

class ColoredMesh {
  private positions: number[] = [];
  private colors: number[] = [];
  private surfaces: number[] = [];
  private pieces: number[] = [];
  readonly impactRanges: ImpactRange[] = [];
  pieceCenter?: readonly [number, number];
  surface?: (x: number, y: number, z: number) => Vertex;

  constructor(private readonly ground?: HeightAt) {}

  get vertexCount() {
    return this.positions.length / 3;
  }

  triangle(a: Vertex, b: Vertex, c: Vertex, shade: THREE.Color) {
    this.positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i += 1) this.colors.push(shade.r, shade.g, shade.b);
    for (const vertex of [a, b, c]) this.surfaces.push(...(this.surface?.(...vertex) ?? [0, 0, 0]));
    if (this.ground) {
      const x = this.pieceCenter?.[0] ?? (a[0] + b[0] + c[0]) / 3;
      const z = this.pieceCenter?.[1] ?? (a[2] + b[2] + c[2]) / 3;
      for (const vertex of [a, b, c]) this.pieces.push(x, z, this.ground(vertex[0], -vertex[2]));
    }
  }

  quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex, shade: THREE.Color) {
    this.triangle(a, b, c, shade);
    this.triangle(a, c, d, shade);
  }

  mesh(name: string, material: THREE.MeshStandardMaterial) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('surface', new THREE.Float32BufferAttribute(this.surfaces, 3));
    if (this.ground) geometry.setAttribute('impactPiece', new THREE.Float32BufferAttribute(this.pieces, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

function planar(point: Point, height: number): Vertex {
  return [point[0], height, -point[1]];
}

function signedArea(ring: Point[]) {
  return ring.reduce((area, [x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return area + x * v - u * y;
  }, 0) * 0.5;
}

function stableSeed(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function renderRoof(mesh: ColoredMesh, polygon: GeoPolygon, altitude: number, color: THREE.Color) {
  const [outline, ...holes] = polygon;
  const contours = polygon.map((ring) => ring.map(([x, n]) => new THREE.Vector2(x, n)));
  const triangles = THREE.ShapeUtils.triangulateShape(contours[0], contours.slice(1));
  const points = [outline, ...holes].flat();
  for (const [i, j, k] of triangles) {
    const a = points[i];
    const b = points[j];
    const c = points[k];
    if (signedArea([a, b, c]) > 0) {
      mesh.triangle(planar(a, altitude), planar(b, altitude), planar(c, altitude), color);
    } else {
      mesh.triangle(planar(a, altitude), planar(c, altitude), planar(b, altitude), color);
    }
  }
}

function detailFacade(
  mesh: ColoredMesh, a: Point, b: Point, length: number, y: number, floors: number, height: number, shade: THREE.Color,
) {
  const dx = (b[0] - a[0]) / length;
  const dn = (b[1] - a[1]) / length;
  const outset = 0.025;
  const rowHeight = Math.min(3.4, height / floors);
  const columns = Math.min(13, Math.round(length / 2.65));
  const windowWidth = Math.min(length / columns * 0.57, 1.32);
  for (let floor = 0; floor < floors; floor += 1) {
    const skirt = y + rowHeight * floor + 0.78;
    const top = skirt + Math.min(rowHeight * 0.41, 1.32);
    for (let column = 0; column < columns; column += 1) {
      const t = length * (column + 0.5) / columns;
      const px = a[0] + dx * t + dn * outset;
      const pn = a[1] + dn * t - dx * outset;
      const left: Point = [px - dx * windowWidth * 0.5, pn - dn * windowWidth * 0.5];
      const right: Point = [px + dx * windowWidth * 0.5, pn + dn * windowWidth * 0.5];
      mesh.quad(planar(left, skirt), planar(right, skirt), planar(right, top), planar(left, top), glazing);
      mesh.quad(planar(left, skirt - 0.12), planar(right, skirt - 0.12), planar(right, skirt), planar(left, skirt), shade);
    }
  }
}

function buildingParts(mesh: ColoredMesh, building: Building, polygon: GeoPolygon, heightAt: HeightAt, shadows: BuildingShadow[]) {
  const [outer, ...holes] = polygon;
  if (outer.length < 3) return;
  const area = Math.abs(signedArea(outer));
  const seed = stableSeed(building.id);
  const wear = 0.92 + ((seed >>> 14) % 21) / 100;
  const wall = new THREE.Color(walls[seed % walls.length]).multiplyScalar(wear);
  const x = outer.reduce((sum, p) => sum + p[0], 0) / outer.length;
  const n = outer.reduce((sum, p) => sum + p[1], 0) / outer.length;

  const baseSamples = outer.map(([px, pn]) => heightAt(px, pn));
  const base = Math.max(0.1, heightAt(x, n), ...baseSamples);
  if (base <= 0.1) return;
  const start = mesh.vertexCount;

  const illustrative = area < 18 ? 2.5 : area > 650 ? 6.3 : 3.05 + (seed % 144) / 100;
  const floors = building.floors && building.floors > 0 ? building.floors : undefined;
  const total = THREE.MathUtils.clamp(building.h || (floors ? floors * 3.15 : illustrative), 2.15, 100);
  const canPitch = outer.length === 4 && holes.length === 0 && building.roof !== 'flat' && area > 19;
  const pitched = canPitch && (building.roof === 'hipped' || building.roof === 'gabled' || seed % 13 > 1);
  const roofRise = pitched ? Math.min(total * 0.36, building.roofHeight || 0.69 + Math.min(2.65, Math.sqrt(area) * 0.067)) : 0.18;
  const spring = base + total - roofRise;
  const outline = signedArea(outer) > 0 ? outer : [...outer].reverse();
  const outlineHoles = holes.map((ring) => signedArea(ring) < 0 ? ring : [...ring].reverse());
  const windowedZone = x > -1640 && x < 2400 && n > -400 && n < 2050;
  const renderWindows = windowedZone && area > 37 && seed % 5 <= 3;
  const facades = [outline, ...outlineHoles];
  const roofType = pitched && (seed >>> 11) % 10 < (area > 340 ? 3 : 7) ? 1 : pitched || area > 130 ? 2 : 3;
  const palette = roofType === 1 ? tiles : roofType === 2 ? metal : concrete;
  const cap = new THREE.Color(palette[(seed >>> 4) % palette.length]).multiplyScalar(wear);
  shadows.push({ outline, height: total - roofRise * 0.57 });

  for (const ring of facades) {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.15) return;
      // Glazing and trim ride with their wall panel.
      mesh.pieceCenter = [(a[0] + b[0]) / 2, -(a[1] + b[1]) / 2];
      const yA = Math.min(base - 0.07, heightAt(...a) - 0.27);
      const yB = Math.min(base - 0.07, heightAt(...b) - 0.27);
      const band = Math.min(spring - 0.3, base + 0.44);
      mesh.quad(planar(a, yA), planar(b, yB), planar(b, band), planar(a, band), wall.clone().multiplyScalar(0.69));
      mesh.quad(planar(a, band), planar(b, band), planar(b, spring), planar(a, spring), wall);

      const showWindows = renderWindows && ring === outline && length >= 3.1 && spring - base >= 2.15;
      if (showWindows) detailFacade(mesh, a, b, length, base, Math.min(4, Math.ceil(floors ?? 1)), spring - base, eaves);
    });
  }
  mesh.pieceCenter = undefined;

  if (pitched) {
    let major = 0;
    let span = 0;
    for (let i = 0; i < outline.length; i += 1) {
      const p = outline[i];
      const q = outline[(i + 1) % outline.length];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length > span) {
        major = i;
        span = length;
      }
    }
    const a = outline[major];
    const b = outline[(major + 1) % outline.length];
    const alongX = (b[0] - a[0]) / span;
    const alongN = (b[1] - a[1]) / span;
    const roofSurface = (px: number, y: number, pz: number): Vertex => [
      (px - x) * alongX + (-pz - n) * alongN,
      (-pz - n) * alongX - (px - x) * alongN + (y - spring) * 0.28,
      roofType,
    ];
    const tip: Point[] = outline.map(([px, pn]) => {
      const along = (px - x) * alongX + (pn - n) * alongN;
      const cross = (pn - n) * alongX - (px - x) * alongN;
      return [x + along * alongX * 0.71 - cross * alongN * 0.07,
        n + along * alongN * 0.71 + cross * alongX * 0.07];
    });
    const eave: Point[] = outline.map(([px, pn]) => {
      const reach = Math.hypot(px - x, pn - n);
      const eaveWidth = Math.min(0.40, reach * 0.033);
      return [px + (px - x) / reach * eaveWidth, pn + (pn - n) / reach * eaveWidth];
    });
    outline.forEach((_, i) => {
      const j = (i + 1) % outline.length;
      mesh.surface = undefined;
      mesh.quad(
        planar(eave[i], spring - 0.03), planar(eave[j], spring - 0.03),
        planar(eave[j], spring + 0.12), planar(eave[i], spring + 0.12), cap.clone().multiplyScalar(0.67),
      );
      mesh.surface = roofSurface;
      mesh.quad(planar(eave[i], spring + 0.12), planar(eave[j], spring + 0.12),
        planar(tip[j], base + total), planar(tip[i], base + total), cap);
    });
    renderRoof(mesh, [tip], base + total, cap);
  } else {
    for (const ring of facades) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        mesh.quad(planar(a, spring), planar(b, spring), planar(b, base + total), planar(a, base + total), cap);
      });
    }
    mesh.surface = (px, _y, pz) => [px - x, pz + n, roofType];
    renderRoof(mesh, facades, base + total, cap);
  }
  mesh.surface = undefined;
  if (mesh.vertexCount > start) {
    mesh.impactRanges.push({ id: building.id, start, end: mesh.vertexCount, centerX: x, centerZ: -n, base, height: total });
  }
}

export function addBuildings(scene: THREE.Scene, buildings: Building[], heightAt: HeightAt) {
  const collection = new ColoredMesh(heightAt);
  const shadows: BuildingShadow[] = [];
  for (const building of buildings) {
    for (const polygon of building.polygons) buildingParts(collection, building, polygon, heightAt, shadows);
  }
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });
  shadeSurfaces(material, `
    vec2 p = surfaceDetail.xy;
    float kind = surfaceDetail.z;
    if (kind > 0.5) {
      vec2 footprint = fwidth(p);
      float tileRows = cos(p.y * 14.3) * (1.0 - smoothstep(0.15, 0.52, footprint.y));
      float ribs = cos(p.x * 11.7) * (1.0 - smoothstep(0.22, 0.65, footprint.x));
      float courses = sin(p.y * 2.1 + sin(p.x * 1.63)) * sin(p.x * 0.94 - p.y * 1.23);
      float seams = smoothstep(0.82, 0.98, cos(p.x * 3.8)) * (1.0 - smoothstep(0.28, 1.25, footprint.x));
      if (kind < 1.5) diffuseColor.rgb *= 1.0 + 0.13 * courses + 0.14 * tileRows;
      else if (kind < 2.5) diffuseColor.rgb *= 1.0 + 0.10 * courses + 0.11 * ribs - 0.14 * seams;
      else diffuseColor.rgb *= 1.0 + 0.08 * courses;
    }
  `);
  const mesh = collection.mesh('Overture building footprints', material);
  if (collection.impactRanges.length) shadeImpact(material, registerImpactMesh(mesh, collection.impactRanges));
  scene.add(mesh);
  const disposeShadows = addBuildingShadows(scene, shadows);
  return () => {
    disposeShadows();
    mesh.geometry.dispose();
    material.dispose();
  };
}

function shadeImpact(material: THREE.MeshStandardMaterial, uniforms: ReturnType<typeof registerImpactMesh>) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/building-impact`;
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${impactVertex}`);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed = impactPosition(transformed, step(.5, surface.z));`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying float impactDamage;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .65 + vec3(.042, .034, .025), .62 * impactDamage);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      if (impactDamage > .001) {
        vec3 face = cross(dFdx(vViewPosition), dFdy(vViewPosition));
        if (dot(face, face) > 1.e-14) normal = normalize(face);
        nonPerturbedNormal = normal;
      }`);
  };
}

function shadeSurfaces(material: THREE.MeshStandardMaterial, shading: string) {
  material.customProgramCacheKey = () => shading;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>',
      '#include <common>\nattribute vec3 surface;\nvarying vec3 surfaceDetail;');
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nsurfaceDetail = surface;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 surfaceDetail;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>\n${shading}`);
  };
}

const ROAD_WIDTH: Record<string, number> = {
  trunk: 11, trunk_link: 6, primary: 11, primary_link: 5.7, secondary: 9, tertiary: 8, residential: 5.7, unclassified: 5.6,
  service: 3.8, living_street: 4.2, track: 3.5, pedestrian: 3, footway: 1.6, path: 1.4, steps: 1.4,
};
const naturalSurfaces = new Set(['unpaved', 'earth', 'ground', 'sand', 'dirt', 'compacted', 'gravel', 'grass']);

function subdivide(line: Point[]) {
  const path: Point[] = [line[0]];
  line.slice(1).forEach((point, i) => {
    const [x, y] = line[i];
    const count = Math.ceil(Math.hypot(point[0] - x, point[1] - y) / 5.2);
    for (let j = 1; j <= count; j += 1) {
      const t = j / count;
      path.push([x + (point[0] - x) * t, y + (point[1] - y) * t]);
    }
  });
  return path;
}

function stripVertex(p: Point, norm: Point, offset: number, heightAt: HeightAt, zOffset: number): Vertex {
  const x = p[0] + norm[0] * offset;
  const n = p[1] + norm[1] * offset;
  return [x, heightAt(x, n) + zOffset, -n];
}

function roadNormal(a: Point, b: Point): Point {
  const dx = b[0] - a[0];
  const dn = b[1] - a[1];
  const length = Math.hypot(dx, dn);
  return length > 0.02 ? [-dn / length, dx / length] : [0, 0];
}

function joinNormal(a: Point, b: Point, fallback: Point): Point {
  const x = a[0] + b[0];
  const y = a[1] + b[1];
  const dot = x * fallback[0] + y * fallback[1];
  const scale = Math.min(1.3, 1 / Math.max(0.65, dot));
  return dot > 0.45 ? [x * scale, y * scale] : fallback;
}

export function addRoads(scene: THREE.Scene, roads: Path[], water: Path[], heightAt: HeightAt) {
  const collection = new ColoredMesh();
  const shoulder = new THREE.Color('#aa9a7c');
  const asphalt = new THREE.Color('#716f68');
  const concreteRoad = new THREE.Color('#a7a297');
  const pathColor = new THREE.Color('#bfa57b');
  const canalColor = new THREE.Color('#476d58');

  for (const record of [...roads, ...water]) {
    if (record.line.length < 2) continue;
    const canal = ['canal', 'drain', 'stream', 'river'].includes(record.type);
    if (record.type === 'water' || record.type === 'riverbank') continue;
    const width = canal ? (record.type === 'river' ? 5.3 : 2.9) : ROAD_WIDTH[record.type] ?? 3.1;
    const dirt = !canal && (naturalSurfaces.has(record.surface ?? '') || (!record.surface && width < 3.6));
    const marked = !canal && !dirt && width >= 8;
    const hardSurface = record.surface === 'concrete' || record.surface === 'paving_stones' || record.surface === 'sett';
    const seed = stableSeed(`${record.line[0][0]},${record.line[0][1]}`);
    const color = (canal ? canalColor : dirt ? pathColor : hardSurface ? concreteRoad : asphalt).clone()
      .multiplyScalar(0.90 + (seed % 23) / 100);
    const kind = canal ? 0 : dirt ? 1 : marked ? 3 : 2;
    const path = subdivide(record.line);
    const normals = path.slice(1).map((p, i) => roadNormal(path[i], p));
    let length = 0;
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1];
      const b = path[i];
      const dx = b[0] - a[0];
      const dn = b[1] - a[1];
      const len = Math.hypot(dx, dn);
      if (len < 0.02 || heightAt(...a) < 0 || heightAt(...b) < 0) continue;
      const normal = normals[i - 1];
      const start = normals[i - 2] ? joinNormal(normals[i - 2], normal, normal) : normal;
      const end = normals[i] ? joinNormal(normal, normals[i], normal) : normal;
      const yOffset = canal ? 0.055 : 0.08;
      const w = width / 2;
      const strip = (left: number, right: number, shade: THREE.Color, materialKind: number) => {
        collection.surface = (x, _y, z) => {
          const ex = x - a[0];
          const north = -z - a[1];
          return [ex * normal[0] + north * normal[1], length + (ex * dx + north * dn) / len, materialKind];
        };
        collection.quad(
          stripVertex(a, start, right, heightAt, yOffset),
          stripVertex(b, end, right, heightAt, yOffset),
          stripVertex(b, end, left, heightAt, yOffset),
          stripVertex(a, start, left, heightAt, yOffset),
          shade,
        );
      };
      if (marked) {
        strip(-w - 0.75, -w, shoulder, 1);
        strip(w, w + 0.75, shoulder, 1);
      }
      strip(-w, w, color, kind);
      length += len;
    }
  }
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.96, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  });
  shadeSurfaces(material, `
    vec2 p = surfaceDetail.xy;
    float kind = surfaceDetail.z;
    float width = max(fwidth(p.x), 0.06);
    if (kind > 0.5) {
      float patches = sin(p.y * 0.63 + sin(p.x * 1.37)) * sin(p.y * 0.24 - p.x * 1.17);
      float trackDistance = (abs(p.x) - 0.84) * 2.5;
      float tread = exp(-trackDistance * trackDistance);
      diffuseColor.rgb *= 1.0 + patches * 0.09 - tread * (kind < 1.5 ? 0.13 : 0.056);
      if (kind > 2.5) {
        float paint = (1.0 - smoothstep(0.04, 0.12 + width * 0.64, abs(p.x)))
          * min(1.0, 0.20 / width);
        float along = mod(p.y, 17.0);
        float dash = smoothstep(0.0, 0.8, along) * (1.0 - smoothstep(8.0, 8.8, along));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.51, 0.47, 0.35), paint * dash);
      }
    }
  `);
  const mesh = collection.mesh('OpenStreetMap road network', material);
  scene.add(mesh);
  return () => {
    mesh.geometry.dispose();
    material.dispose();
  };
}
