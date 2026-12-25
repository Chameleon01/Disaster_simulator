import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { clamp, readJson, unpack, verifyTrace, type Traces } from './data'

export const LAB_VERTICAL_SCALE = 5
const seaColor = 0x061623
const bedCut = -0.79
const gaugesLift = 0.095
const wetThreshold = 0.001

type LabGrid = {
  width: number
  height: number
  stepM: number
  frameStepS: number
  scaleM: number
}
type LabMetadata = Traces & { grid: LabGrid }

const terrainVertex = /* glsl */ `
varying vec3 p;
varying vec3 n;
void main() {
  p = position;
  n = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}
`

const terrainFragment = /* glsl */ `
varying vec3 p;
varying vec3 n;
uniform float verticalScale;

float hash(vec2 a) {
  return fract(sin(dot(a, vec2(127.1, 311.7))) * 43758.5453);
}
float grain(vec2 a) {
  vec2 cell = floor(a), f = fract(a);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(hash(cell), hash(cell + vec2(1, 0)), f.x),
    mix(hash(cell + vec2(0, 1)), hash(cell + 1.), f.x), f.y
  );
}
float lines(float h, float interval) {
  float band = h / interval;
  float d = abs(fract(band + .5) - .5);
  float pixel = max(fwidth(band), .009);
  return (1. - smoothstep(pixel * .45, pixel * 1.5, d)) * (1. - smoothstep(.24, .65, pixel));
}
void main() {
  vec3 normal = normalize(n);
  float h = p.y / verticalScale;
  float fine = grain(p.xz * 72.);
  float coarse = grain(p.xz * 8.4);
  float steepness = 1. - normal.y;
  vec3 dark = vec3(.155, .092, .049);
  vec3 sand = vec3(.61, .405, .205);
  vec3 sunbleached = vec3(.78, .63, .42);
  vec3 rock = mix(dark, sand, smoothstep(-.075, .13, h + (coarse - .5) * .038));
  rock = mix(rock, sunbleached, smoothstep(-.011, .022, h) * (1. - smoothstep(.025, .080, h)) * .38);
  rock *= (fine * .17 + .92) * (coarse * .17 + .92);
  float key = max(dot(normal, normalize(vec3(-.58, .86, .48))), 0.);
  float rim = max(dot(normal, normalize(vec3(.8, .25, -.75))), 0.);
  float shade = .49 + .58 * key + .15 * rim;
  vec3 color = rock * shade + vec3(.04, .035, .032) * rim;
  float contour = max(.54 * lines(h, .010), lines(h, .050));
  color = mix(color, color * .56 + .014, contour * (.35 + steepness * .15));
  #ifdef CUTAWAY
    float layer = grain(vec2(p.x + p.z, p.y * 2.4) * 6.);
    float beds = lines(p.y + .016 * layer, .092);
    color = mix(vec3(.055, .035, .031), vec3(.275, .164, .083), smoothstep(-.8, .23, p.y));
    color *= .83 + .27 * key + .20 * coarse;
    color = mix(color, vec3(.34, .23, .13) * shade, beds * .26);
  #endif
  gl_FragColor = vec4(color, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const waterVertex = /* glsl */ `
uniform sampler2D bed;
uniform sampler2D depthA;
uniform sampler2D depthB;
uniform vec2 cell;
uniform float blend;
uniform float verticalScale;
attribute float layer;
varying vec2 gridUV;
varying vec3 p;
varying vec3 wallNormal;

float placedDepth(vec2 v) {
  return mix(texture2D(depthA, v).r, texture2D(depthB, v).r, blend);
}
void main() {
  gridUV = uv;
  wallNormal = normal;
  float h = placedDepth(uv);
  float z = texture2D(bed, uv).r;
  p = vec3(position.x, (z + h * layer) * verticalScale + .002, position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
}
`

const waterFragment = /* glsl */ `
uniform sampler2D bed;
uniform sampler2D depthA;
uniform sampler2D depthB;
uniform vec2 cell;
uniform float blend;
uniform float verticalScale;
uniform float stepM;
uniform float time;
uniform float wetThreshold;
varying vec2 gridUV;
varying vec3 p;
varying vec3 wallNormal;

float depth(vec2 v) {
  return mix(texture2D(depthA, v).r, texture2D(depthB, v).r, blend);
}
float eta(vec2 v) {
  return texture2D(bed, v).r + depth(v);
}
void main() {
  float h = depth(gridUV);
  if (h < wetThreshold) discard;
  float bottom = texture2D(bed, gridUV).r;
  float waterLevel = bottom + h;
  float dx = (eta(gridUV + vec2(cell.x, 0.)) - eta(gridUV - vec2(cell.x, 0.))) * .5 / stepM;
  float dz = (eta(gridUV + vec2(0., cell.y)) - eta(gridUV - vec2(0., cell.y))) * .5 / stepM;
  float slope = sqrt(dx * dx + dz * dz);
  vec2 wavelet = vec2(
    sin(p.x * 97. + p.z * 32. - time * 2.5) + .38 * sin(p.x * 157. - p.z * 128. + time * 1.6),
    sin(p.x * 83. - p.z * 112. - time * 1.9) + .45 * sin(p.x * 192. + p.z * 40.)
  );
  float micro = clamp(1. - length(fwidth(p.xz)) * 36., 0., 1.);
  vec3 n = normalize(vec3(-dx * verticalScale + wavelet.x * .023 * micro, 1., -dz * verticalScale + wavelet.y * .023 * micro));
  #ifdef WALL
    n = normalize(wallNormal);
  #endif
  vec3 eye = normalize(cameraPosition - p);
  vec3 key = normalize(vec3(-.51, .82, .66));
  float fresnel = pow(1. - abs(dot(eye, n)), 3.5);
  float shine = pow(max(dot(n, normalize(eye + key)), 0.), 45.);
  float depthTint = 1. - exp(-11. * h);
  vec3 shallow = vec3(.046, .55, .40);
  vec3 deep = vec3(.006, .17, .27);
  vec3 color = mix(shallow, deep, depthTint);
  float positive = smoothstep(.003, .037, waterLevel);
  color += vec3(.006, .098, .081) * positive + vec3(.016, .09, .14) * fresnel;
  color += shine * vec3(.18, .25, .26) * (.45 + slope * 1.5);
  float front = smoothstep(wetThreshold, .0037, h) * (1. - smoothstep(.0045, .012, h));
  front *= mix(.45, 1., smoothstep(-.002, .014, bottom + waterLevel * .4));
  float crest = smoothstep(.035, .14, slope) * positive * (1. - smoothstep(.018, .07, h));
  float lace = .67 + .22 * sin(p.x * 133. + 6. * sin(p.z * 76.)) + .10 * sin(p.z * 141. + p.x * 12.);
  float foam = clamp(max(front * .79, crest) * mix(1., lace, micro * .65), 0., .96);
  float alpha = (.28 + depthTint * .46 + fresnel * .12) * smoothstep(wetThreshold, .0034, h);
  #ifdef WALL
    float strip = 1. - smoothstep(.002, .012, (waterLevel - p.y / verticalScale));
    float z = max(0., waterLevel - p.y / verticalScale);
    color = mix(vec3(.005, .10, .17), color, .50 + strip * .5);
    alpha = .31 + .23 * fresnel + strip * .35 - min(z * .6, .12);
    foam *= strip;
  #endif
  gl_FragColor = vec4(mix(color, vec3(.69, .94, .92), foam), clamp(alpha + foam * .42, 0., .98));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function gridGeometry(grid: LabGrid, bed: Int16Array) {
  const { width, height, stepM, scaleM } = grid
  const xHalf = (width - 1) * stepM / 2, zHalf = (height - 1) * stepM / 2
  const n = width * height
  const position = new Float32Array(n * 3)
  const uv = new Float32Array(n * 2)
  const layer = new Float32Array(n).fill(1)
  const indices = new Uint32Array((width - 1) * (height - 1) * 6)
  let next = 0
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const k = row * width + col
    position.set([col * stepM - xHalf, bed[k] * scaleM * LAB_VERTICAL_SCALE, row * stepM - zHalf], k * 3)
    uv.set([(col + .5) / width, (row + .5) / height], k * 2)
    if (col + 1 < width && row + 1 < height) {
      indices.set([k, k + width, k + 1, k + 1, k + width, k + width + 1], next)
      next += 6
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setAttribute('layer', new THREE.BufferAttribute(layer, 1))
  geo.setIndex(new THREE.BufferAttribute(indices, 1))
  geo.computeVertexNormals()
  return { geo, xHalf, zHalf }
}

function cutawayGeometry(grid: LabGrid, bed: Int16Array, xHalf: number, zHalf: number, water: boolean) {
  const { width, height, stepM, scaleM } = grid
  const edges = [
    { count: width, at: (i: number) => [i, 0], normal: [0, 0, -1] },
    { count: height, at: (i: number) => [width - 1, i], normal: [1, 0, 0] },
    { count: width, at: (i: number) => [width - 1 - i, height - 1], normal: [0, 0, 1] },
    { count: height, at: (i: number) => [0, height - 1 - i], normal: [-1, 0, 0] },
  ]
  const positions: number[] = [], uvs: number[] = [], layers: number[] = [], normals: number[] = [], indices: number[] = []
  for (const edge of edges) {
    const offset = positions.length / 3
    for (let i = 0; i < edge.count; i++) {
      const [col, row] = edge.at(i)
      const x = col * stepM - xHalf, z = row * stepM - zHalf
      const top = LAB_VERTICAL_SCALE * scaleM * bed[row * width + col]
      positions.push(x, water ? top : bedCut, z, x, top, z)
      for (let j = 0; j < 2; j++) {
        uvs.push((col + .5) / width, (row + .5) / height)
        layers.push(j)
        normals.push(...edge.normal)
      }
      if (i > 0) {
        const k = offset + i * 2
        indices.push(k - 2, k - 1, k, k, k - 1, k + 1)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setAttribute('layer', new THREE.Float32BufferAttribute(layers, 1))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  g.setIndex(indices)
  return g
}

function makeTexture(width: number, height: number) {
  const values = new Uint16Array(width * height)
  const texture = new THREE.DataTexture(values, width, height, THREE.RedFormat, THREE.HalfFloatType)
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return { texture, values }
}

function fillTexture(target: ReturnType<typeof makeTexture>, source: Int16Array, offset: number, scaleM: number) {
  for (let i = 0; i < target.values.length; i++) target.values[i] = THREE.DataUtils.toHalfFloat(source[offset + i] * scaleM)
  target.texture.needsUpdate = true
}

function addStage(scene: THREE.Scene, xHalf: number, zHalf: number) {
  const stage = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShaderMaterial({
    uniforms: {
      base: { value: new THREE.Color(seaColor) },
      tankHalf: { value: new THREE.Vector2(xHalf, zHalf) },
    },
    vertexShader: /* glsl */ `varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: /* glsl */ `
      uniform vec3 base;
      uniform vec2 tankHalf;
      varying vec2 p;
      void main() {
        float glow = exp(-dot(p * vec2(.13,.17),p * vec2(.13,.17)));
        float distanceToTank = length(max(abs(p + vec2(.17,.27)) - tankHalf, vec2(0.)));
        float shadow = exp(-distanceToTank * 2.8) * .77;
        vec2 grid = abs(fract(p / .5 + .5) - .5) / max(fwidth(p / .5),vec2(.001));
        float stripe = (1. - smoothstep(.05,.65, min(grid.x,grid.y))) * glow;
        vec3 color = base + vec3(.005,.017,.021) * glow * (1. - shadow) + vec3(.003,.011,.014) * stripe * (1. - shadow);
        color *= 1. - shadow * .65;
        gl_FragColor = vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }))
  stage.rotation.x = -Math.PI / 2
  stage.position.y = bedCut - .174
  scene.add(stage)

  const plinth = new THREE.Mesh(
    new RoundedBoxGeometry(xHalf * 2 + .13, .145, zHalf * 2 + .13, 3, .034),
    new THREE.MeshStandardMaterial({ color: 0x1b3542, roughness: .73, metalness: .31 }),
  )
  plinth.position.y = bedCut - .068
  scene.add(plinth)
  const lower = new THREE.Mesh(
    new RoundedBoxGeometry(xHalf * 2 + .03, .06, zHalf * 2 + .03, 2, .024),
    new THREE.MeshStandardMaterial({ color: 0x0c222c, roughness: .63, metalness: .3 }),
  )
  lower.position.y = bedCut - .139
  scene.add(lower)

  const trim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-xHalf - .06, bedCut - .043, -zHalf - .06),
    new THREE.Vector3(xHalf + .06, bedCut - .043, -zHalf - .06),
    new THREE.Vector3(xHalf + .06, bedCut - .043, zHalf + .06),
    new THREE.Vector3(-xHalf - .06, bedCut - .043, zHalf + .06),
  ]), new THREE.LineBasicMaterial({ color: 0x51828b, transparent: true, opacity: .32 }))
  scene.add(trim)
}

function makeGauge() {
  const marker = new THREE.Group()
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(.033, .045, 36),
    new THREE.MeshBasicMaterial({ color: 0x9cfbf7, side: THREE.DoubleSide, transparent: true, opacity: .9 }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = -.078
  const stem = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -.076, 0), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: 0x9cfbf7, transparent: true, opacity: .65 }),
  )
  const tip = new THREE.Mesh(new THREE.SphereGeometry(.020, 12, 8), new THREE.MeshBasicMaterial({ color: 0xd3ffff }))
  marker.add(ring, stem, tip)
  return marker
}

export async function createLab(renderer: THREE.WebGLRenderer) {
  const [manifest, frames] = await Promise.all([
    readJson<LabMetadata>('/lab/monai.json'),
    unpack('/lab/monai.bin.gz'),
  ])
  const { grid, timesS } = manifest
  const { width, height, stepM, frameStepS, scaleM } = grid
  const cells = width * height
  const frameCount = Math.round(timesS.at(-1)! / frameStepS) + 1
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 ||
      stepM <= 0 || scaleM <= 0 || frameStepS <= 0 || frameCount < 2 || frames.length !== cells * (frameCount + 1)) {
    throw new Error('Griglia Monai incompleta')
  }
  verifyTrace(manifest)
  const bed = frames.subarray(0, cells)
  const { geo, xHalf, zHalf } = gridGeometry(grid, bed)
  const toCell = (x: number, y: number) => {
    const col = clamp(Math.round(x / stepM), 0, width - 1)
    const row = clamp(Math.round(y / stepM), 0, height - 1)
    return row * width + col
  }
  const traces: Traces = {
    timesS,
    stations: manifest.stations.map(station => ({
      ...station,
      latitude: Number.NaN,
      longitude: Number.NaN,
      depthM: Math.max(0, -bed[toCell(station.x!, station.y!)] * scaleM),
      arrivalS: null,
    })),
  }

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(37, innerWidth / innerHeight, .025, 240)
  scene.background = new THREE.Color(seaColor)
  const medium = Math.max(1, 1.50 / camera.aspect) ** .75
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(.37, -.16, 0)
  camera.position.copy(controls.target).add(new THREE.Vector3(-2.00, 4.58, 5.45).multiplyScalar(medium))
  controls.enableDamping = true
  controls.dampingFactor = .095
  controls.minDistance = 1.45
  controls.maxDistance = 16 * medium
  controls.minPolarAngle = .10
  controls.maxPolarAngle = Math.PI / 2 - .063
  controls.rotateSpeed = .63
  controls.zoomSpeed = .86
  controls.update()
  controls.saveState()

  const key = new THREE.DirectionalLight(0xffe4bc, 2.0)
  key.position.set(-3.5, 5, 4)
  const edge = new THREE.DirectionalLight(0x80dafa, 1.5)
  edge.position.set(5, 2, -4)
  scene.add(key, edge, new THREE.HemisphereLight(0x85bed3, 0x485467, 1.15))
  addStage(scene, xHalf, zHalf)

  const terrainMaterial = new THREE.ShaderMaterial({
    vertexShader: terrainVertex,
    fragmentShader: terrainFragment,
    uniforms: { verticalScale: { value: LAB_VERTICAL_SCALE } },
  })
  const skirtMaterial = terrainMaterial.clone()
  skirtMaterial.defines = { CUTAWAY: 1 }
  scene.add(new THREE.Mesh(geo, terrainMaterial))
  scene.add(new THREE.Mesh(cutawayGeometry(grid, bed, xHalf, zHalf, false), skirtMaterial))

  const bedTexture = makeTexture(width, height)
  const depthA = makeTexture(width, height), depthB = makeTexture(width, height)
  fillTexture(bedTexture, bed, 0, scaleM)
  const waterUniforms = {
    bed: { value: bedTexture.texture },
    depthA: { value: depthA.texture },
    depthB: { value: depthB.texture },
    cell: { value: new THREE.Vector2(1 / width, 1 / height) },
    blend: { value: 0 },
    time: { value: 0 },
    verticalScale: { value: LAB_VERTICAL_SCALE },
    stepM: { value: stepM },
    wetThreshold: { value: wetThreshold },
  }
  const waterMaterial = new THREE.ShaderMaterial({
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
  })
  const wallMaterial = new THREE.ShaderMaterial({
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
    uniforms: waterUniforms,
    defines: { WALL: 1 },
    transparent: true,
    depthWrite: false,
  })
  const water = new THREE.Mesh(geo, waterMaterial)
  const cutaway = new THREE.Mesh(cutawayGeometry(grid, bed, xHalf, zHalf, true), wallMaterial)
  water.frustumCulled = cutaway.frustumCulled = false
  water.renderOrder = 2
  cutaway.renderOrder = 3
  scene.add(water, cutaway)

  const gauges = traces.stations.map(station => {
    const object = makeGauge()
    scene.add(object)
    return { object, x: station.x!, y: station.y! }
  })
  let activeFrame = -1
  let frameMix = 0
  const gaugePosition = (x: number, y: number) => {
    const k = toCell(x, y)
    const a = frames[(activeFrame + 1) * cells + k]
    const b = frames[(activeFrame + 2) * cells + k]
    const z = (bed[k] + a * (1 - frameMix) + b * frameMix) * scaleM
    return new THREE.Vector3(x - xHalf, z * LAB_VERTICAL_SCALE + gaugesLift, y - zHalf)
  }
  function update(_dt: number, t: number) {
    const frame = clamp(t / frameStepS, 0, frameCount - 1)
    const i = Math.min(Math.floor(frame), frameCount - 2)
    if (activeFrame !== i) {
      fillTexture(depthA, frames, (i + 1) * cells, scaleM)
      fillTexture(depthB, frames, (i + 2) * cells, scaleM)
      activeFrame = i
    }
    frameMix = waterUniforms.blend.value = frame - i
    waterUniforms.time.value = t
    for (const gauge of gauges) gauge.object.position.copy(gaugePosition(gauge.x, gauge.y))
    controls.update()
    camera.updateMatrixWorld()
  }
  function project(x: number, y: number) {
    const point = gaugePosition(x, y).project(camera)
    const visible = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && point.z >= -1 && point.z <= 1
    return { x: (point.x * .5 + .5) * innerWidth, y: (.5 - point.y * .5) * innerHeight, visible }
  }
  update(0, 13.7)
  return { scene, camera, controls, update, traces, project }
}
