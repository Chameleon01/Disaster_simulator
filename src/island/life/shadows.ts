import * as T from 'three'

const vertexShader = /* glsl */ `
  attribute vec4 contact;
  attribute vec2 grade;
  uniform vec2 castDirection;
  uniform float reach;
  varying vec2 footprint;
  varying float strength;

  void main() {
    footprint = vec2(mix(-.39, reach + .31, position.x * .5 + .5), position.z * .40);
    vec2 crossDirection = vec2(-castDirection.y, castDirection.x);
    vec2 offset = castDirection * footprint.x + crossDirection * footprint.y;
    vec3 surface = contact.xyz + vec3(offset.x, dot(grade, offset) + .032, offset.y);
    strength = contact.w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(surface, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform float reach;
  varying vec2 footprint;
  varying float strength;

  void main() {
    vec2 sole = footprint / vec2(.33, .31);
    vec2 projectionOffset = vec2((footprint.x - reach * .43) / (reach * .56 + .18), footprint.y / .37);
    float contact = .48 * (1.0 - smoothstep(.08, 1.0, dot(sole, sole)));
    float penumbra = .28 * (1.0 - smoothstep(.04, 1.0, dot(projectionOffset, projectionOffset)));
    float pixel = max(fwidth(footprint.x), fwidth(footprint.y));
    float resolve = 1.0 - smoothstep(.36, 1.04, pixel);
    float alpha = strength * resolve * (contact + penumbra * (1.0 - contact));
    gl_FragColor = vec4(vec3(.12, .15, .19) * alpha, alpha);
  }
`

// Match the light used by the local island buildings when no real light exists.
const islandSun = new T.Vector3(-.63, .66, -.42)

/** One terrain-aligned batch. Opacity includes the actor's distance and immersion fades. */
export function createShadows(parent: T.Object3D, max: number) {
  if (!Number.isSafeInteger(max) || max < 0) throw new RangeError('Numero di ombre non valido')

  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute([
    -1, 0, -1, 1, 0, -1,
    -1, 0, 1, 1, 0, 1,
  ], 3))
  geometry.setIndex([0, 2, 1, 2, 3, 1])
  const contacts = new T.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(T.DynamicDrawUsage)
  const grades = new T.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('contact', contacts)
  geometry.setAttribute('grade', grades)
  geometry.instanceCount = 0

  const castDirection = {value: new T.Vector2()}
  const reach = {value: 0}
  const material = new T.ShaderMaterial({
    uniforms: {castDirection, reach},
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: T.MultiplyBlending,
    premultipliedAlpha: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -9,
    toneMapped: false,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Ombre di contatto dei pedoni'
  mesh.renderOrder = .5 // Between the roads and the transparent water layers.
  mesh.visible = false
  mesh.frustumCulled = false
  parent.add(mesh)

  const sun = new T.Vector3(), target = new T.Vector3(), inverseWorld = new T.Matrix4()
  let sceneRoot: T.Object3D | undefined, keyLight: T.DirectionalLight | undefined
  let count = 0, disposed = false

  function orient() {
    let root = parent
    while (root.parent) root = root.parent
    if (root !== sceneRoot) {
      sceneRoot = root
      keyLight = undefined
      for (const light of root.children) {
        if (light instanceof T.DirectionalLight && light.visible && light.intensity > (keyLight?.intensity ?? 0)) {
          keyLight = light
        }
      }
    }

    sun.copy(islandSun)
    if (keyLight) {
      parent.updateWorldMatrix(true, false)
      inverseWorld.copy(parent.matrixWorld).invert()
      keyLight.getWorldPosition(sun).sub(keyLight.target.getWorldPosition(target)).transformDirection(inverseWorld)
    }
    const horizontal = Math.hypot(sun.x, sun.z)
    if (horizontal > 1e-6) castDirection.value.set(-sun.x / horizontal, -sun.z / horizontal)
    else castDirection.value.set(1, 0)
    reach.value = T.MathUtils.clamp(.81 * horizontal / Math.max(.45, sun.y), .18, 1.12)
  }

  function begin() {
    count = 0
  }

  function add(x: number, ground: number, z: number, opacity: number, slopeX: number, slopeZ: number) {
    if (disposed || count >= max || opacity <= 0 || !Number.isFinite(x + ground + z + opacity + slopeX + slopeZ)) return
    contacts.setXYZW(count, x, ground, z, Math.min(1, opacity))
    grades.setXY(count, slopeX, slopeZ)
    count++
  }

  function end() {
    if (disposed) return
    geometry.instanceCount = count
    mesh.visible = count > 0
    if (!count) return
    orient()
    for (const attribute of [contacts, grades]) {
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, count * attribute.itemSize)
      attribute.needsUpdate = true
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
  }

  return {begin, add, end, dispose}
}
