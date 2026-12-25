import * as T from 'three'
import type { Earth } from '../earth'
import { unpack } from '../data'
import {activateHistory,createWaterHistory,releaseHistory,type WaterHistory} from './history'
import { createIslandSurfaceFields, type SurfaceSample } from './islandSurface'
import vertexShader from '../earth.vert?raw'
import { loadIslandField, type IslandField } from './islandField'

export const islandDuration = 2400
export const islandStart = 480
export type IslandStats = { wetAreaKm2: number; maxDepthM: number }
export type IslandWave = {
  update(t: number | null): void
  dispose(): void
  ready(): boolean
  failed(): boolean
  stats(t: number): IslandStats | null
  surfaceAt(lon: number, lat: number): SurfaceSample | null
}

export function createIslandWave(earth: Earth, notify: (text: string) => void, scenario: 'island' | 'mega' = 'island'): IslandWave {
  let disposed = false, loading = false, isReady = false, isFailed = false
  let latest: number | null = null
  let field: IslandField | null = null
  let history:WaterHistory|null=null
  let overlay: T.Mesh | null = null
  let textures: T.DataTexture[] = []
  let sample: IslandWave["surfaceAt"] | null = null
  let setFrame: ((t: number) => void) | null = null
  const api: IslandWave = {
    update(t) {
      if (disposed) return
      latest = t !== null && Number.isFinite(t) ? t : null
      if (overlay) overlay.visible = latest !== null
      if (latest === null) { releaseHistory(history); return }
      if (history) activateHistory(history)
      if (isReady) return setFrame?.(latest)
      if (loading || isFailed) return
      loading = true
      // Load the sparse land velocities once, before the district creates
      // seekable tracks. A late asynchronous velocity swap can strand them.
      const land = scenario === 'mega' ? unpack('/island/backwash/currents.i8.gz') : null
      void Promise.all([loadIslandField(scenario),land]).then(([data,raw]) => {
        if (disposed) return
        if(raw){
          if(raw.byteLength!==data.frames*data.indices.length*2)throw Error('dimensioni delle correnti inattese')
          data.landFlow=new Int8Array(raw.buffer,raw.byteOffset,raw.byteLength)
        }
        const built = buildOverlay(earth, data)
        history=createWaterHistory(data,scenario,data.landFlow,built.arrivals)
        if(latest!==null)activateHistory(history)
        field = data
        textures = built.textures
        sample = built.sample
        overlay = built.mesh; setFrame = built.setFrame
        overlay.visible = latest !== null
        isReady = true
        if (latest !== null) setFrame(latest)
      }).catch(error => {
        if (disposed) return
        isFailed = true
        notify(`Campo regionale non disponibile: ${error instanceof Error ? error.message : String(error)}`)
      }).finally(() => { loading = false })
    },
    dispose() {
      if (disposed) return
      disposed = true
      isReady = false
      releaseHistory(history)
      history=null
      field = null
      sample = null
      setFrame = null
      overlay?.removeFromParent()
      // The Earth region geometry and uniforms are shared and stay owned by Earth.
      for (const texture of textures) texture.dispose()
      textures = []
      if (overlay) (overlay.material as T.Material).dispose()
      overlay = null
    },
    ready: () => isReady,
    failed: () => isFailed,
    surfaceAt: (lon, lat) => latest === null ? null : sample?.(lon, lat) ?? null,
    stats(t) {
      if (!field || !Number.isFinite(t)) return null
      const i = Math.max(0, Math.min(field.frames - 1, Math.floor(t / field.stepS)))
      return field.stats[i] ?? null
    },
  }
  return api
}

function buildOverlay(earth: Earth, data: IslandField) {
  const source = earth.scene.children.find(o => {
    if (!(o instanceof T.Mesh) || Array.isArray(o.material) || !(o.material instanceof T.ShaderMaterial)) return false
    return o.material.uniforms === earth.uniforms && !o.material.defines?.PLANET
  }) as T.Mesh | undefined
  if (!source) throw new Error('superficie regionale Earth assente')
  const sw = data.width / 4, sh = data.height / 4, seaCells = sw * sh
  // Each sea sample carries its own validity weight for bilinear interpolation.
  // Keep land in centimetres and sample exact cells, including at close zoom.
  const seaValues = new Uint16Array(seaCells * 4)
  const landValues = new Uint16Array(data.width * data.height * 2)
  const outerData = data.outer
  // Paired east/south currents from the same inner solve as D's debris.
  // A neutral texel keeps older replays without flow usable.
  const flowValues = new Uint8Array(data.landFlow ? data.width * data.height * 4 : 4).fill(128)
  const flow = new T.DataTexture(flowValues, data.landFlow ? data.width : 1, data.landFlow ? data.height : 1)
  const seaFlowValues = new Uint8Array(data.seaFlow ? seaCells * 4 : 4).fill(128)
  const seaFlow = new T.DataTexture(seaFlowValues, data.seaFlow ? sw : 1, data.seaFlow ? sh : 1)
  const bedValues = new Uint16Array(data.beachBed ? data.width * data.height : 1)
  if (data.beachBed && data.beachIds) {
    for (let j = 0; j < data.beachIds.length; j++) bedValues[data.beachIds[j]] = T.DataUtils.toHalfFloat(data.beachBed[j] * .01)
  }
  const bed = new T.DataTexture(bedValues, data.beachBed ? data.width : 1, data.beachBed ? data.height : 1, T.RedFormat, T.HalfFloatType)
  const outerValues = outerData ? new Uint16Array(outerData.width * outerData.height * 4) : null
  const sea = new T.DataTexture(seaValues, sw, sh, T.RGBAFormat, T.HalfFloatType)
  const land = new T.DataTexture(landValues, data.width, data.height, T.RGFormat, T.HalfFloatType)
  const mask = new T.DataTexture(data.mask, data.width, data.height, T.RedFormat, T.UnsignedByteType)
  const outer = outerData && outerValues ? new T.DataTexture(outerValues, outerData.width, outerData.height, T.RGBAFormat, T.HalfFloatType) : null
  const fields = createIslandSurfaceFields(data)
  const textures = [fields.elevation, fields.arrival, fields.surface, sea, land, mask, flow, seaFlow, bed, ...(outer ? [outer] : [])]
  for (const texture of textures) {
    texture.flipY = true
    texture.minFilter = texture.magFilter = texture === sea || texture === outer || texture === flow || texture === seaFlow ? T.LinearFilter : T.NearestFilter
    texture.generateMipmaps = false
    texture.needsUpdate = true
  }
  const uniforms = {
    ...earth.uniforms,
    islandSea: { value: sea }, islandLand: { value: land }, islandMask: { value: mask },
    islandBounds: { value: new T.Vector4(...data.bounds) },
    islandPixel: { value: new T.Vector2(1 / data.width, 1 / data.height) },
    islandMix: { value: 0 },
    islandElevation: { value: fields.elevation }, islandArrival: { value: fields.arrival },
    islandSurface: { value: fields.surface },
    // The close-up water surface controls the crossfade in the 3–5 km range.
    islandNear: { value: 0 },
    islandFlow: { value: flow }, islandSeaFlow: { value: seaFlow }, islandBed: { value: bed },
    islandOuter: { value: outer ?? sea },
    islandOuterBounds: { value: new T.Vector4(...(outerData?.bounds ?? data.bounds)) },
    islandOuterEnabled: { value: outerData ? 1 : 0 },
  }
  const material = new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const mesh = new T.Mesh(source.geometry, material)
  mesh.name = 'Regional SWE field overlay'
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  source.parent?.add(mesh)
  const half = T.DataUtils.toHalfFloat, one = half(1)
  let currentA = -1
  const currents=data.landFlow
  const setFrame = (t: number) => {
    const frame = Math.max(0, Math.min(data.frames - 1, t / data.stepS))
    const a = Math.floor(frame), b = Math.min(data.frames - 1, a + 1)
    if (a !== currentA) {
      currentA = a
      fields.setPair(a, b)
      for (let i = 0; i < seaCells; i++) {
        const x = data.sea[a * seaCells + i], y = data.sea[b * seaCells + i]
        seaValues[i * 4] = x === -32768 ? 0 : half(x * .01)
        seaValues[i * 4 + 1] = x === -32768 ? 0 : one
        seaValues[i * 4 + 2] = y === -32768 ? 0 : half(y * .01)
        seaValues[i * 4 + 3] = y === -32768 ? 0 : one
        if (data.seaFlow) {
          const offsetA = 2 * (a * seaCells + i), offsetB = 2 * (b * seaCells + i)
          seaFlowValues[i * 4] = 128 + data.seaFlow[offsetA]
          seaFlowValues[i * 4 + 1] = 128 + data.seaFlow[offsetA + 1]
          seaFlowValues[i * 4 + 2] = 128 + data.seaFlow[offsetB]
          seaFlowValues[i * 4 + 3] = 128 + data.seaFlow[offsetB + 1]
        }
      }
      // The sparse set is the union of cells over all samples, including dry values.
      const offsetA = a * data.indices.length, offsetB = b * data.indices.length
      for (let j = 0; j < data.indices.length; j++) {
        const i = data.indices[j]
        landValues[i * 2] = half(data.depth[offsetA + j])
        landValues[i * 2 + 1] = half(data.depth[offsetB + j])
        if (currents) {
          const a = (offsetA + j) * 2, b = (offsetB + j) * 2
          flowValues[i * 4] = 128 + currents[a]
          flowValues[i * 4 + 1] = 128 + currents[a + 1]
          flowValues[i * 4 + 2] = 128 + currents[b]
          flowValues[i * 4 + 3] = 128 + currents[b + 1]
        }
      }
      if (currents) flow.needsUpdate = true
      if (data.beachIds && data.beachDepth) {
        const stride = data.beachIds.length, offA = a * stride, offB = b * stride
        for (let j = 0; j < stride; j++) {
          const i = data.beachIds[j]!, ha = data.beachDepth[offA + j]!, hb = data.beachDepth[offB + j]!
          landValues[i * 2] = half(-(ha + 1))
          landValues[i * 2 + 1] = half(-(hb + 1))
        }
      }
      if (outerData && outerValues) {
        const count = outerData.width * outerData.height, oa = a * count, ob = b * count
        for (let i = 0; i < count; i++) {
          const x = outerData.eta[oa + i]!, y = outerData.eta[ob + i]!
          outerValues[i * 4] = x === outerData.sentinel ? 0 : half(x * outerData.scaleM)
          outerValues[i * 4 + 1] = x === outerData.sentinel ? 0 : one
          outerValues[i * 4 + 2] = y === outerData.sentinel ? 0 : half(y * outerData.scaleM)
          outerValues[i * 4 + 3] = y === outerData.sentinel ? 0 : one
        }
        if (outer) outer.needsUpdate = true
      }
      if (data.seaFlow) seaFlow.needsUpdate = true
      sea.needsUpdate = true
      land.needsUpdate = true
    }
    uniforms.islandMix.value = frame - a
  }
  const sample = (lon:number, lat:number) => currentA < 0 ? null :
    fields.sample(lon, lat, currentA, Math.min(currentA+1,data.frames-1), uniforms.islandMix.value)
  return { mesh, textures, setFrame, sample, arrivals:fields.arrival.image.data }
}

const fragmentShader = `
precision highp float;
uniform sampler2D islandSea, islandLand, islandMask;
uniform sampler2D islandOuter, waterTex, fineCoast, islandSurface;
uniform vec4 detail;
uniform vec4 islandBounds;
uniform vec4 islandOuterBounds;
uniform float islandOuterEnabled;
uniform vec2 islandPixel;
uniform float islandMix;
uniform float islandNear, distanceKm;
varying vec2 geo;
varying float height;

float depthCm(vec2 p){
  vec2 h=texture2D(islandLand,p).rg;
  return mix(h.x,h.y,islandMix);
}
float dryLand(vec2 p){
  float cell=texture2D(islandMask,p).r*255.;
  return abs(cell-1.)<.5 && depthCm(p)<5. ? 1. : 0.;
}
// Visual substrate only. The ocean surface above it still uses the original
// nearest-cell wet mask. Crossfade exposed sediment across the shore rather
// than painting a rectangular 101 m patch over the finer Earth land texture.
float exposedAt(vec2 p){
  vec2 h=texture2D(islandSurface,p).ga;
  float wet=mix(h.x,h.y,islandMix);
  return wet<0. ? 0. : 1.-smoothstep(.04,.40,wet);
}
vec4 nearSand(vec2 uv){
  vec2 q=uv/islandPixel-.5;
  vec2 p=(floor(q)+.5)*islandPixel;
  vec2 f=smoothstep(vec2(0.),vec2(1.),fract(q));
  float a=exposedAt(p),b=exposedAt(p+vec2(islandPixel.x,0.));
  float c=exposedAt(p+vec2(0.,islandPixel.y)),d=exposedAt(p+islandPixel);
  float dry=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
  vec2 fine=(geo-detail.xy)/(detail.zw-detail.xy);
  float land=texture2D(fineCoast,fine).r;
  vec2 metres=(geo-vec2(116.,-9.))*vec2(109950.,111200.);
  vec4 bank=texture2D(waterTex,metres*.0023)-.5;
  vec4 grain=texture2D(waterTex,metres.yx*.021)-.5;
  float beach=smoothstep(.12,.91,dry+.13*bank.b+.08*grain.r);
  // Let the edge of damp sand feather into the detailed land material.
  // Only texture colour varies below the grid scale; support is unchanged.
  float fringe=land+.11*grain.r+.10*bank.a;
  float ground=(1.-smoothstep(.16,.90,fringe))*(1.-smoothstep(.18,2.,height));
  float tide=sin(dot(metres,vec2(.21,.76))+8.*bank.g+1.4*grain.a);
  float textureLod=1.-smoothstep(1.,6.,length(fwidth(metres)));
  float wet=clamp(.36+.85*(1.-beach)+bank.r*.50+bank.b*.24+grain.a*.23,0.,1.);
  vec3 sand=mix(vec3(.68,.62,.48),vec3(.22,.34,.33),wet);
  sand*=1.+grain.g*.24+bank.a*.18+.047*tide*textureLod;
  return vec4(sand,beach*ground);
}
vec4 outerAt(vec2 p){
  vec2 uv=(p-islandOuterBounds.xy)/(islandOuterBounds.zw-islandOuterBounds.xy);
  vec4 s=texture2D(islandOuter,uv);
  vec2 f=mix(s.xy,s.zw,islandMix);
  return vec4(f.x/max(.001,f.y),f.y,0.,0.);
}
void main(){
  vec2 uv=(geo-islandBounds.xy)/(islandBounds.zw-islandBounds.xy);
  vec2 margin=min(uv,1.-uv);
  float inset=min(margin.x,margin.y);
  float insideInner=step(0.,inset);
  if(islandOuterEnabled<.5 && insideInner<.5) discard;
  vec2 outerUV=(geo-islandOuterBounds.xy)/(islandOuterBounds.zw-islandOuterBounds.xy);
  if(islandOuterEnabled>.5 && (outerUV.x<0. || outerUV.x>1. || outerUV.y<0. || outerUV.y>1.)) discard;
  if(islandOuterEnabled>.5 && insideInner<.5 && height>0.) discard;
  // Crossfade sea values, never alpha, across the internal nesting interface.
  // Only the exterior of the full replay is allowed to fade into the globe.
  if(islandOuterEnabled>.5){
    vec2 o=min(outerUV,1.-outerUV);
    inset=min(o.x,o.y);
  }
  float cell=insideInner>.5 ? texture2D(islandMask,uv).r*255. : 0.;
  if(cell>1.5) discard;
  // The exposed shelf is the same interpolated material from street
  // level to the island overview. Never select a full 101 m sand square.
  vec4 sediment=vec4(0.);
  if(insideInner>.5 && islandOuterEnabled>.5 && height<2. && height>-75.){
    sediment=nearSand(uv);
    sediment.a*=smoothstep(-75.,-35.,height);
  }
  if(islandNear>.999){
    if(sediment.a<.001)discard;
    gl_FragColor=sediment;
    return;
  }
  if(cell>.5){
    float h=depthCm(uv);
    if(h<5.) discard;
    vec2 x=vec2(islandPixel.x,0.),y=vec2(0.,islandPixel.y);
    float front=max(max(dryLand(uv+x),dryLand(uv-x)),max(dryLand(uv+y),dryLand(uv-y)));
    vec3 color=mix(vec3(.07,.995,.87),vec3(.014,.52,.68),smoothstep(5.,650.,h));
    gl_FragColor=vec4(mix(color,vec3(.84,1.,1.),.82*front),.77);
  }else{
    vec4 samplePair=texture2D(islandSea,uv);
    vec2 field=mix(samplePair.xy,samplePair.zw,islandMix);
    float innerEta=field.x/max(.001,field.y);
    vec4 outerField=vec4(0.);
    if(islandOuterEnabled>.5) outerField=outerAt(geo);
    float edge=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
    float outerWeight=islandOuterEnabled>.5 ? 1.-smoothstep(0.,.09,edge) : 0.;
    float innerWeight=field.y*(1.-outerWeight);
    float outerValid=outerField.y*outerWeight;
    float eta=(innerEta*innerWeight+outerField.x*outerValid)/max(.001,innerWeight+outerValid);
    float validity=innerWeight+outerValid;

    float magnitude=abs(eta);
    float strength=sqrt(smoothstep(0.,9.,magnitude));
    vec3 high=mix(vec3(1.,.26,.035),vec3(1.,.81,.32),strength);
    vec3 low=mix(vec3(.018,.34,.95),vec3(.25,.93,1.),strength);
    vec3 color=eta>0. ? high : low;
    float slope=length(vec2(dFdx(eta),dFdy(eta)));
    float line=abs(fract(magnitude*.5+.5)-.5);
    float band=1.-smoothstep(.0,max(.005,slope*.62),line);
    color+=vec3(.21,.20,.18)*band*smoothstep(1.,2.,magnitude)*(1.-smoothstep(.2,.7,slope));
    float opacity=(.30+.50*strength)*smoothstep(.015,.72,magnitude);
    opacity*=smoothstep(0.,.052,inset)*smoothstep(.02,.5,validity);
    gl_FragColor=vec4(color,opacity);
  }
  gl_FragColor.a*=min(1.-islandNear,smoothstep(.3,2.7,distanceKm));
  if(sediment.a>.001 && cell<.5){
    float water=gl_FragColor.a*(1.-sediment.a);
    float a=water+sediment.a;
    gl_FragColor=vec4((gl_FragColor.rgb*water+sediment.rgb*sediment.a)/a,a);
  }
}`
