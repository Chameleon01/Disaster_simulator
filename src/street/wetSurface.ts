import * as T from 'three'
import { cols, rows, land } from './hydraulics'

const minX = -128, maxX = 128
const minZ = -18, maxZ = 45
const width = maxX - minX + 1, height = maxZ - minZ + 1
const cells = width * height, hydraulicCells = cols * rows
const frameInterval = .25, sampleStride = 2

// A one-metre crop of the hydraulic depth grid. Keep two channels per half-second so
// the result depends on the replay timestamp even when seeking past the wave or back to zero.
function wetnessHistory(depth: Int16Array) {
  const frameCount = depth.length / hydraulicCells - 1
  if (!Number.isInteger(frameCount) || frameCount < 2) throw Error('Profondità della spiaggia incomplete')
  const lastFrame = frameCount - 1
  const data = new Uint8Array((Math.ceil(lastFrame / sampleStride) + 1) * cells * 2)
  const moisture = new Float32Array(cells), residue = new Float32Array(cells)
  const drying = Math.exp(-frameInterval / 27)
  const sedimentFade = Math.exp(-frameInterval / 155)
  const firstRow = (minZ + land) * 2 * cols
  for (let frame = 0; frame < frameCount; frame++) {
    const source = (frame + 1) * hydraulicCells
    const store = frame % sampleStride === 0 || frame === lastFrame
    let out = Math.ceil(frame / sampleStride) * cells * 2
    let cell = 0
    for (let row = 0; row < height; row++) {
      let field = firstRow + row * 2 * cols
      for (let column = 0; column < width; column++, field += 2, cell++) {
        const h = depth[source + field]
        const film = Math.min(1, Math.max(0, (h - 7) / 63))
        // Initial tidal water dampens the beach. Only the additional run-up leaves new sediment.
        const runup = Math.min(1, Math.max(0, (h - depth[hydraulicCells + field] - 45) / 320))
        moisture[cell] = Math.max(moisture[cell] * drying, film)
        residue[cell] = Math.max(residue[cell] * sedimentFade, runup)
        if (store) {
          const cover = Math.min(1, Math.max(0, (h - 22) / 340))
          data[out++] = Math.round(255 * moisture[cell])
          // Fine deposits start to show through shallow residual water as the level drops.
          data[out++] = Math.round(255 * residue[cell] * (1 - cover) ** 2)
        }
      }
    }
  }
  return { data, lastFrame }
}

const treatments = {
  asphalt: `
    float shoulder = 1.0 - smoothstep(.12, .68, curbDistance);
    float tracks = 1.0 - smoothstep(.23, .43, abs(abs(crossStreet) - 1.52 + .10 * weathering));
    float moisture = flood.x * mix(.78, 1.0, .57 * shoulder + .43 * weathering);
    float deposit = flood.y * (.16 + .42 * shoulder + .36 * smoothstep(.45, .80, weathering));
    float contact = curbContact;
    diffuseColor.rgb *= .91 + .17 * weathering - .09 * tracks;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(.50,.55,.58), moisture);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .66 + vec3(.100,.069,.038), deposit * .76);
    float dryFloor = .72;
    float wetRoughness = .40 + .13 * weathering + .17 * deposit;
  `,
  paving: `
    float beachEdge = 1.0 - smoothstep(.05, .48, abs(crossStreet - 6.97));
    // The periodic sockets follow the same placements as the promenade lamp and bench batch.
    vec2 lamp = vec2(mod(surfaceXZ.x - 7.0 + 8.5,17.0) - 8.5,crossStreet - 6.49);
    vec2 bench = vec2(abs(mod(surfaceXZ.x - 13.0 + 8.5,17.0) - 8.5) - .91,crossStreet - 6.18);
    float sockets = max(1.0 - smoothstep(.09,.33,length(lamp)),
      (1.0 - smoothstep(0.0,.22,bench.x)) * (1.0 - smoothstep(.17,.43,abs(bench.y))));
    float contact = max(curbContact * .65, sockets * .76 * (1.0 - smoothstep(176.0,186.0,abs(surfaceXZ.x))));
    float moisture = flood.x * (.79 + .21 * weathering);
    float deposit = flood.y * (.18 + .41 * weathering + .24 * beachEdge);
    diffuseColor.rgb *= .91 + .17 * weathering;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(.56,.61,.64), moisture);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.79,.71,.58) + vec3(.047,.030,.015), deposit * .70);
    float dryFloor = .73;
    float wetRoughness = .44 + .15 * weathering + .16 * deposit;
  `,
  sand: `
    float tide = smoothstep(1.48,2.30,-streetSurfacePoint.y + .14 * weathering);
    float moisture = max(tide * .79, flood.x * (.77 + .23 * weathering));
    float drift = 0.5 + 0.5 * sin(surfaceXZ.y * 1.08 + sin(surfaceXZ.x * .32) * 1.22 + 2.8 * weathering);
    float deposit = flood.y * (.14 + .74 * smoothstep(.61,.98,drift)) * (.61 + .39 * weathering);
    float contact = .36 * (1.0 - smoothstep(0.0,.28,abs(crossStreet - 7.0)));
    diffuseColor.rgb *= .95 + .11 * weathering;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(.51,.47,.39), moisture);
    diffuseColor.rgb *= mix(vec3(1.0),vec3(.55,.45,.32),deposit * .72);
    float dryFloor = .85;
    float wetRoughness = .54 + .15 * weathering + .08 * deposit;
  `,
  concrete: `
    float moisture = flood.x * (.84 + .16 * weathering);
    float deposit = flood.y * (.29 + .43 * weathering);
    float contact = curbContact * (1.0 - smoothstep(-.105,-.025,streetSurfacePoint.y)) * .48;
    float joint = smoothstep(.475,.496,abs(fract(surfaceXZ.x + .5) - .5));
    diffuseColor.rgb *= (1.0 - .29 * joint * curbContact) * (.94 + .11 * weathering);
    diffuseColor.rgb *= mix(vec3(1.0),vec3(.60,.64,.66),moisture);
    diffuseColor.rgb *= mix(vec3(1.0),vec3(.76,.67,.52),deposit);
    float dryFloor = .76;
    float wetRoughness = .47 + .15 * weathering;
  `,
  paint: `
    float moisture = flood.x * (.86 + .14 * weathering);
    float deposit = flood.y * (.33 + .56 * weathering);
    float contact = 0.0;
    diffuseColor.rgb *= mix(vec3(1.0),vec3(.67,.71,.71),moisture);
    diffuseColor.rgb *= mix(vec3(1.0),vec3(.75,.65,.49),deposit);
    diffuseColor.a *= 1.0 - .34 * deposit;
    float dryFloor = .78;
    float wetRoughness = .49 + .14 * weathering;
  `,
}

export function createWetSurface() {
  const pixels = new Uint8Array(cells * 4)
  const texture = new T.DataTexture(pixels, width, height)
  texture.minFilter = texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  const field = { value: texture }, blend = { value: 0 }
  let history: ReturnType<typeof wetnessHistory> | undefined
  let previous = -1

  function setTime(time: number) {
    if (!history) return
    const step = T.MathUtils.clamp(time / frameInterval, 0, history.lastFrame)
    const sample = Math.floor(step / sampleStride)
    const nextStep = Math.min((sample + 1) * sampleStride, history.lastFrame)
    blend.value = (step - sample * sampleStride) / Math.max(1, nextStep - sample * sampleStride)
    if (sample === previous) return
    previous = sample
    const a = sample * cells * 2, b = Math.ceil(nextStep / sampleStride) * cells * 2
    // RG and BA are adjacent wetness/residue samples. Hardware handles spatial interpolation.
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 2) {
      pixels[i] = history.data[a + j]
      pixels[i + 1] = history.data[a + j + 1]
      pixels[i + 2] = history.data[b + j]
      pixels[i + 3] = history.data[b + j + 1]
    }
    texture.needsUpdate = true
  }

  function setFloodDepths(depth: Int16Array) {
    history = wetnessHistory(depth)
    previous = -1
    setTime(0)
  }

  function shade(material: T.MeshStandardMaterial, surface: keyof typeof treatments) {
    material.customProgramCacheKey = () => `street-ground-${surface}`
    material.onBeforeCompile = shader => {
      shader.uniforms.streetFloodField = field
      shader.uniforms.streetFloodBlend = blend
      shader.vertexShader = 'varying vec3 streetSurfacePoint;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', `#include <begin_vertex>
        vec4 surfacePoint = vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          surfacePoint = instanceMatrix * surfacePoint;
        #endif
        streetSurfacePoint = (modelMatrix * surfacePoint).xyz;`)
      shader.fragmentShader = `varying vec3 streetSurfacePoint;
        uniform sampler2D streetFloodField;
        uniform float streetFloodBlend;
      ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 surfaceXZ = streetSurfacePoint.xz;
        vec2 sampleUV = (surfaceXZ - vec2(${minX}.0,${minZ}.0) + .5) / vec2(${width}.0,${height}.0);
        vec4 state = texture2D(streetFloodField,sampleUV);
        float edge = (1.0 - smoothstep(111.0,128.0,abs(surfaceXZ.x)))
          * smoothstep(-18.0,-15.0,surfaceXZ.y) * (1.0 - smoothstep(40.0,45.0,surfaceXZ.y));
        vec2 flood = mix(state.rg,state.ba,streetFloodBlend) * edge;
        float bend = -pow(max(0.0,abs(surfaceXZ.x) - 112.0) / 133.0,1.82) * (surfaceXZ.x < 0.0 ? 52.0 : 34.0);
        float crossStreet = surfaceXZ.y - bend;
        float curbDistance = abs(abs(crossStreet) - 3.26);
        float curbContact = (1.0 - smoothstep(.07,.42,curbDistance)) * (1.0 - smoothstep(184.0,186.0,abs(surfaceXZ.x)));
        float weathering = .50 + .23 * sin(surfaceXZ.x * .58 + surfaceXZ.y * 2.27)
          + .16 * sin(dot(surfaceXZ,vec2(.31,-.74)))
          + .11 * sin(dot(surfaceXZ,vec2(1.49,-4.01)));
        ${treatments[surface]}
      `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(max(roughnessFactor,dryFloor),wetRoughness,moisture);
      `).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef USE_NORMALMAP
          normal = normalize(mix(normal,nonPerturbedNormal,.46 * moisture));
        #endif
      `).replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= 1.0 - .57 * contact;
        reflectedLight.directDiffuse *= 1.0 - .18 * contact;
      `)
    }
  }

  return { setTime, setFloodDepths, shade }
}
