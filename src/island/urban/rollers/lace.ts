import * as T from 'three'
import {turbulence} from '../texture'
import type {RollerLayer} from './types'

const capacity = 320
const components = 9

const vertexShader = /* glsl */ `
  attribute vec4 source;
  attribute vec4 front;
  attribute float frontSpeed;
  varying vec2 sheet, patchMeters, localXZ;
  varying vec3 toEye, wash;

  void main() {
    vec2 normal = front.xy;
    vec2 tangent = vec2(-normal.y, normal.x);
    sheet = position.xz;
    float seed = source.w;
    float strength = front.w;
    float trailing = mix(2.17, 3.86, strength) + .45 * seed + .13 * min(frontSpeed, 6.);
    float back = mix(.24, trailing, sheet.y);
    float curl = (seed - .5) * sheet.y * .43;
    float along = sheet.x * front.z * (.62 - .11 * sheet.y) + curl;
    patchMeters = vec2(along, back);
    localXZ = source.xz + tangent * along - normal * back;
    float height = .037 - sheet.y * (.023 + .061 * strength);
    vec3 point = vec3(localXZ.x, source.y + height, localXZ.y);
    vec3 worldDelta = cameraPosition - (modelMatrix * vec4(point, 1.0)).xyz;
    toEye = (worldDelta * mat3(modelMatrix)) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
    wash = vec3(strength, seed, frontSpeed);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D cells;
  uniform float replayTime;
  varying vec2 sheet, patchMeters, localXZ;
  varying vec3 toEye, wash;

  void main() {
    float pixel = max(length(dFdx(localXZ)), length(dFdy(localXZ)));
    float distanceM = length(toEye);
    float lod = (1.0 - smoothstep(1.1, 5.1, pixel)) * (1.0 - smoothstep(1250.0, 3300.0, distanceM));
    if (lod < .005) discard;
    float detail = 1.0 - smoothstep(.11, .67, pixel);
    float rhythm = replayTime * (.46 + .037 * wash.z) + wash.y;
    float slip = .12 + .13 * wash.z;

    // Keep the wake tied to the issuing patch when the grid recentres.
    vec4 cloud = texture2D(cells, patchMeters * vec2(.131,.072)
                          + vec2(.011, -.037) * replayTime + wash.y);
    vec2 warp = (cloud.rg - .5) * vec2(.13, .15);
    // Stretch the foam cells into filaments in the direction of the receding wash.
    vec2 flowUV = patchMeters * vec2(.187, .081) + warp + vec2(.234,.676) * wash.y;
    vec2 transport = vec2(.012, slip * .083);
    float a = fract(rhythm), b = fract(rhythm + .5);
    vec4 skin = mix(
      texture2D(cells, flowUV - (a - .5) * transport),
      texture2D(cells, flowUV - (b - .5) * transport), abs(2.0 * a - 1.0));

    float holes = smoothstep(.34, .65, .59 * cloud.b + .41 * skin.b);
    float net = smoothstep(.29, .68, skin.a);
    if (detail > .015) {
      vec2 fineUV = patchMeters * vec2(.51, .23) + warp * 1.6 + wash.y + vec2(.02, -.093 - .012 * wash.z) * replayTime;
      float fine = smoothstep(.34, .71, texture2D(cells, fineUV).a);
      net = mix(net, max(net * .75, fine), detail * .45);
    }
    float crestNotch = .24 * (1.0 - cloud.b) + .13 * (1.0 - skin.b);
    float advance = smoothstep(.01 + crestNotch * .35, .22 + crestNotch, sheet.y);
    float retreat = 1.0 - smoothstep(.49, .98, sheet.y + .19 * (skin.r-.5) + .17 * (.5-cloud.b));
    float side = 1.0 - smoothstep(.48, .99, abs(sheet.x + .16 * (cloud.g - .5)));
    float edge = advance * retreat * side;
    float pattern = (.19 * holes + .81 * net) * (.26 + .74 * holes);
    // Integrate the thin filaments into broken patches once finer cells are subpixel.
    pattern = mix(.38 * holes + .27 * net, pattern, smoothstep(.02, .92, detail));
    float alpha = edge * pattern * lod * wash.x;
    if (alpha < .008) discard;

    float above = max(0.0,toEye.y / max(.01,distanceM));
    vec2 tilt = (skin.rg - .5) * .51;
    vec3 normal = normalize(vec3(tilt.x, 1.0, tilt.y));
    float sun = max(0.0, dot(normal, normalize(vec3(-.63,.66,-.42))));
    vec3 foam = mix(vec3(.63,.76,.76), vec3(1.0,.985,.91), .57 + .30 * net + .13 * skin.b);
    foam *= .83 + .13 * sun + .08 * above;
    gl_FragColor = vec4(foam, min(.85, alpha));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function laceGeometry(buffer: T.InstancedInterleavedBuffer) {
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute([
    -1, 0, 0, 1, 0, 0,
    -1, 0, .48, 1, 0, .48,
    -1, 0, 1, 1, 0, 1,
  ], 3))
  geometry.setIndex([0, 2, 1, 2, 3, 1, 2, 4, 3, 4, 5, 3])
  geometry.setAttribute('source', new T.InterleavedBufferAttribute(buffer, 4, 0))
  geometry.setAttribute('front', new T.InterleavedBufferAttribute(buffer, 4, 4))
  geometry.setAttribute('frontSpeed', new T.InterleavedBufferAttribute(buffer, 1, 8))
  geometry.instanceCount = 0
  return geometry
}

export function createLace(parent: T.Object3D): RollerLayer {
  const instances = new Float32Array(capacity * components)
  const buffer = new T.InstancedInterleavedBuffer(instances, components).setUsage(T.DynamicDrawUsage)
  const geometry = laceGeometry(buffer)
  const cells = {value: null as T.DataTexture | null}
  const replayTime = {value: 0}
  const material = new T.ShaderMaterial({
    uniforms: {cells, replayTime}, vertexShader, fragmentShader,
    transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Scia del fronte attivo'
  mesh.renderOrder = 5
  mesh.visible = false
  mesh.frustumCulled = false
  parent.add(mesh)
  let disposed = false

  return {
    update(sources, t) {
      if (disposed) return
      let count = 0
      if (Number.isFinite(t)) {
        replayTime.value = t
        for (const {x, y, z, nx, nz, width, strength, seed, speed} of sources) {
          if (count === capacity) break
          const normal = Math.hypot(nx, nz)
          if (speed <= 0 || strength <= .005 || normal < 1e-6 || !Number.isFinite(x + y + z + normal + width + strength + seed + speed)) continue
          const i = count++ * components
          instances[i] = x
          instances[i + 1] = y
          instances[i + 2] = z
          instances[i + 3] = T.MathUtils.clamp(seed, 0, 1)
          instances[i + 4] = nx / normal
          instances[i + 5] = nz / normal
          instances[i + 6] = T.MathUtils.clamp(width, .5, 5)
          instances[i + 7] = Math.min(1, strength)
          instances[i + 8] = T.MathUtils.clamp(speed, 0, 12)
        }
      }
      geometry.instanceCount = count
      mesh.visible = count > 0
      if (!count) return
      cells.value ??= turbulence()
      buffer.clearUpdateRanges()
      buffer.addUpdateRange(0, count * components)
      buffer.needsUpdate = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      cells.value?.dispose()
    },
  }
}
