import * as T from 'three'
import type {District, Layer} from './types'

// Keep one copy while two neighbourhoods overlap during a camera move.
let panorama:Promise<T.DataTexture>|undefined
let users=0

function acquire(){
  users++
  return panorama??=import('three/addons/loaders/HDRLoader.js').then(async ({HDRLoader})=>{
    const texture=await new HDRLoader().loadAsync('/street/mats/sky-sky.hdr')
    texture.wrapS=T.RepeatWrapping
    return texture
  })
}

const vertexShader=/* glsl */`
  varying vec3 localRay;
  void main(){
    // Unproject just the direction at the far plane. The tangent frame is
    // orthogonal with a uniform metre-to-kilometre scale. Transpose it here
    // and normalize per pixel, avoiding parallax and cube-edge clipping.
    vec2 lens=vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
    localRay=vec3(position.xy/lens,-1.)*mat3(modelViewMatrix);
    gl_Position=vec4(position.xy,1.,1.);
  }
`

const fragmentShader=/* glsl */`
  uniform sampler2D panorama;
  uniform float loaded;
  varying vec3 localRay;

  void main(){
    vec3 ray=normalize(localRay);
    vec3 sun=normalize(vec3(-.63,.66,-.42));
    float mu=max(dot(ray,sun),0.);
    vec3 horizon=vec3(.494,.643,.732);
    vec3 sky=mix(horizon,vec3(.066,.225,.412),smoothstep(-.02,.55,ray.y));
    if(loaded>0.){
      // The sun of the street panorama is centred at pixel (1218,239)
      // on the 2048 x 1024 map. Match its azimuth and apparent elevation
      // to the district light while keeping the horizon level.
      float azimuth=atan(ray.z,ray.x)-atan(sun.z,sun.x);
      vec3 view=normalize(ray*vec3(1.,1.271,1.));
      vec2 uv=vec2(.59497+azimuth*.159154943,.5+asin(clamp(view.y,-1.,1.))*.318309886);
      vec3 hdr=texture2D(panorama,uv).rgb;
      vec3 cloud=hdr*vec3(1.32,1.44,1.51)/(1.+.59*hdr);
      sky=mix(sky,cloud,loaded*(.19+.81*smoothstep(-.02,.14,ray.y)));
    }
    vec3 glow=vec3(1.,.806,.558)*(.115*pow(mu,8.)+.38*pow(mu,220.));
    sky=mix(sky+glow,horizon*.78,smoothstep(.00,.075,-ray.y));
    gl_FragColor=vec4(sky,1.);
    #include <colorspace_fragment>
  }
`

export function createSky(d:District):Layer{
  if(d.bay||d.signal.aborted)return {update(){},dispose(){}}
  const geometry=new T.PlaneGeometry(2,2)
  const uniforms={panorama:{value:null as T.DataTexture|null},loaded:{value:0}}
  const material=new T.ShaderMaterial({
    vertexShader,fragmentShader,uniforms,
    depthTest:true,depthWrite:false,depthFunc:T.EqualDepth,toneMapped:false,
  })
  const sky=new T.Mesh(geometry,material)
  sky.name='Cielo costiero · Lombok'
  sky.renderOrder=999
  sky.frustumCulled=false
  d.root.add(sky)
  let disposed=false,start=Infinity
  const request=acquire()
  void request.then(texture=>{
    if(disposed)return
    uniforms.panorama.value=texture
    start=performance.now()
  },()=>{
    // The analytic horizon is usable even without the optional HDR file.
    if(panorama===request)panorama=undefined
  })
  function dispose(){
    if(disposed)return
    disposed=true
    d.signal.removeEventListener('abort',dispose)
    sky.removeFromParent()
    geometry.dispose()
    material.dispose()
    if(--users===0){
      const pending=panorama
      panorama=undefined
      if(pending===request&&uniforms.panorama.value)uniforms.panorama.value.dispose()
      else void pending?.then(texture=>texture.dispose(),()=>{})
    }
    uniforms.panorama.value=null
  }
  d.signal.addEventListener('abort',dispose,{once:true})
  return {
    update(){
      if(!disposed)uniforms.loaded.value=T.MathUtils.smoothstep(performance.now()-start,0,320)
    },
    dispose,
  }
}
