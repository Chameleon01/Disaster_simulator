import * as T from 'three'

export type ImpactRange = {
  id: string
  start: number
  end: number
  centerX: number
  centerZ: number
  base: number
  height: number
}

function seedFor(id: string) {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return (hash >>> 0) / 4294967296
}

type ImpactUniforms = ReturnType<typeof registerImpactMesh>
type ImpactMesh = {
  mesh: T.Mesh
  ranges: readonly ImpactRange[]
  uniforms: ImpactUniforms
  events?: ReadonlyMap<string, number>
  replaced?: ReadonlySet<string>
  earliest: number
}

// A scene can gain asynchronously loaded tiles between calls. The registry tracks
// just their building meshes. Disposing a tile also frees its event texture.
const meshes = new Set<ImpactMesh>()

export function registerImpactMesh(mesh: T.Mesh, ranges: readonly ImpactRange[]) {
  const slots = new Float32Array(mesh.geometry.getAttribute('position').count)
  const columns = Math.min(256, Math.max(1, ranges.length))
  const rows = Math.max(1, Math.ceil(ranges.length / columns))
  const texels = new Float32Array(columns * rows * 8)
  ranges.forEach(({ id, start, end, centerX, base, centerZ, height }, slot) => {
    slots.fill(slot, start, end)
    texels.set([centerX, base, centerZ, height, -1, seedFor(id)], slot * 8)
  })
  mesh.geometry.setAttribute('impactSlot', new T.BufferAttribute(slots, 1))
  mesh.geometry.computeBoundingSphere()
  if (mesh.geometry.boundingSphere) mesh.geometry.boundingSphere.radius += 6

  const texture = new T.DataTexture(texels, columns * 2, rows, T.RGBAFormat, T.FloatType)
  texture.needsUpdate = true
  const uniforms = {
    impactTable: { value: texture },
    impactTime: { value: 0 },
    impactEnabled: { value: false },
  }
  const impact = { mesh, ranges, uniforms, earliest: Infinity }
  meshes.add(impact)
  mesh.geometry.addEventListener('dispose', () => {
    meshes.delete(impact)
    texture.dispose()
  })
  return uniforms
}

function isInScene(mesh: T.Object3D, scene: T.Object3D) {
  for (let object: T.Object3D | null = mesh; object; object = object.parent) {
    if (object === scene) return true
  }
  return false
}

// Supply an immutable map snapshot. Only a new snapshot visits building ranges;
// seeking and playback update at most two uniforms per attached mesh.
export function setImpactMap(scene: T.Object3D, events: ReadonlyMap<string, number> | null, t: number, replaced?: ReadonlySet<string>): void {
  for (const impact of meshes) {
    if (!isInScene(impact.mesh, scene)) continue
    const { uniforms } = impact
    if (events && (events !== impact.events || replaced !== impact.replaced)) {
      const texture = uniforms.impactTable.value
      const texels = texture.image.data as Float32Array
      let earliest = Infinity
      let changed = false
      impact.ranges.forEach(({ id }, slot) => {
        const time = events.get(id)
        // A fitted Blender shop carries its own panel animation. Collapse
        // only the underlying low-detail shell to a zero-area triangle.
        const onset = replaced?.has(id) ? -2 : time !== undefined && Number.isFinite(time) && time >= 0 ? Math.fround(time) : -1
        const offset = slot * 8 + 4
        if (texels[offset] !== onset) {
          texels[offset] = onset
          changed = true
        }
        if (onset === -2) earliest = -Infinity
        if (onset >= 0) earliest = Math.min(earliest, onset)
      })
      if (changed) texture.needsUpdate = true
      impact.earliest = earliest
      impact.replaced = replaced
      impact.events = events
    }
    uniforms.impactEnabled.value = !!events && Number.isFinite(t) && t > impact.earliest
    uniforms.impactTime.value = t
  }
}

// All coordinates in the original batched building meshes are in metres. A
// piece has its own horizontal pivot and a ground sample at each of its corners.
export const impactVertex = /* glsl */ `
  attribute float impactSlot;
  attribute vec3 impactPiece;
  uniform sampler2D impactTable;
  uniform float impactTime;
  uniform bool impactEnabled;
  varying float impactDamage;

  float impactHash(vec2 v) {
    vec3 p = fract(vec3(v.xyx) * .1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  vec3 impactPosition(vec3 p, float roof) {
    impactDamage = 0.;
    if (!impactEnabled) return p;
    int width = textureSize(impactTable, 0).x / 2;
    int slot = int(impactSlot);
    ivec2 texel = ivec2(2 * (slot % width), slot / width);
    vec2 event = texelFetch(impactTable, texel + ivec2(1, 0), 0).xy;
    if (event.x < -1.5) return vec3(0.);
    float age = impactTime - event.x;
    if (event.x < 0. || age <= 0.) return p;

    vec4 building = texelFetch(impactTable, texel, 0);
    vec2 relativePiece = impactPiece.xy - building.xz;
    float variation = impactHash(relativePiece + vec2(event.y * 91., roof * 23.));
    float yaw = event.y * 6.2831853;
    vec2 direction = vec2(cos(yaw), sin(yaw));
    vec2 radial = relativePiece + direction * (1.1 + 2. * variation);
    vec2 outward = radial / max(.01, length(radial));
    float up = max(0., p.y - building.y);
    float height = max(1., building.w);
    float duration = 2.3 + .45 * sqrt(height) + 1.25 * event.y;
    float phase = age / duration;
    float buckle = smoothstep(0., .32, phase);
    float separation = smoothstep(.14, .87, phase);
    float delay = .07 + .16 * variation + .10 * roof;
    float fallProgress = clamp((phase - delay) / (.90 - delay), 0., 1.);
    // An accelerating fall that eases as the panels strike the ground.
    float fallen = fallProgress * fallProgress * (3. - 2. * fallProgress);

    vec2 lever = p.xz - impactPiece.xy;
    float turn = (variation - .5) * .85 * separation;
    mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
    vec2 hinge = mix(direction, outward, .69);
    float reach = min(up, 11.) * mix(.26, .13, roof);
    vec2 slip = (spin * lever - lever) * .75;
    slip += hinge * reach * (.62 + .72 * variation);
    slip *= mix(smoothstep(0., .8, up), 1., roof);
    vec2 shift = direction * min(2.4, up * .21) * buckle * (1. - separation) + slip * separation;
    p.xz += shift * min(1., 5. / max(.01, length(shift)));

    float localGround = impactPiece.z;
    float rubble = mix(.15, .61, variation) * min(1.4, up / height * 1.45);
    rubble += dot(lever, hinge) * (.06 + .05 * variation);
    rubble += roof * clamp((p.y - building.y - height * .88) * .18, -.12, .22);
    rubble = .06 + clamp(rubble, 0., 1.45);
    float supported = localGround + rubble;
    // Embedded foundations stay planted, even as the wall folds above them.
    supported = mix(min(p.y, supported), supported, smoothstep(0., .6, up));
    p.y = mix(p.y, min(p.y, supported), fallen);
    impactDamage = max(.36 * buckle, fallen);
    return p;
  }
`
