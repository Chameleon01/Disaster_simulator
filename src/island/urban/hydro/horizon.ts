import * as T from 'three'
import type {Earth} from '../../../earth'
import {geoBasis,R} from '../../projection'
import {createSky} from '../../district/sky'
import type {District} from '../../district/types'

// A distant shelf of sea haze softens the sharp edge of the Earth mesh.
// Its depth is beyond the focus point, so it cannot cover nearby streets.
function haze(){
  const material=new T.ShaderMaterial({
    uniforms:{distanceKm:{value:6},altitudeKm:{value:0}},
    transparent:true,depthTest:true,depthWrite:false,toneMapped:false,
    vertexShader:/* glsl */`
      uniform float distanceKm;
      varying vec3 localRay;
      varying float viewDepth;
      void main(){
        vec2 lens=vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
        vec3 ray=vec3(position.xy/lens,-1.);
        localRay=ray*mat3(modelViewMatrix);
        viewDepth=distanceKm;
        vec4 clip=projectionMatrix*vec4(ray*distanceKm,1.);
        gl_Position=vec4(position.xy*clip.w,clip.zw);
      }
    `,
    fragmentShader:/* glsl */`
      uniform float altitudeKm;
      varying vec3 localRay;
      varying float viewDepth;
      void main(){
        vec3 ray=normalize(localRay);
        // Fade to zero before a ray can meet the water plane. This keeps
        // the depth-test edge invisible, including on a high, oblique view.
        float width=clamp(altitudeKm/(viewDepth*length(localRay)),.003,.22);
        float horizon=smoothstep(-width,-.11*width,ray.y)*(1.-smoothstep(.012,.155,ray.y));
        float light=max(0.,dot(ray,normalize(vec3(-.63,.66,-.42))));
        vec3 mist=vec3(.488,.628,.736)+vec3(.13,.095,.065)*light*light;
        gl_FragColor=vec4(mist,.58*horizon);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),material)
  mesh.name='Foschia costiera · Lombok'
  mesh.frustumCulled=false
  mesh.renderOrder=1000
  return mesh
}

export function createHorizon(earth:Earth){
  const root=new T.Group()
  root.name='Orizzonte regionale · Lombok'
  root.matrixAutoUpdate=false
  const controller=new AbortController()
  // The district sky needs only a tangent frame and a lifetime. Share its
  // panorama while zooming, without constructing a second district or rig.
  const context:Pick<District,'root'|'bay'|'signal'>={root,bay:false,signal:controller.signal}
  const sky=createSky(context as District)
  const veil=haze()
  root.add(veil)
  earth.scene.add(root)
  function update(){
    if(controller.signal.aborted)return
    const {lon,lat,dist}=earth.pose
    root.visible=!earth.scene.userData.nearDistrict&&dist<5
    if(!root.visible)return
    const {right,north,up}=geoBasis(lon,lat)
    root.matrix.makeBasis(right,up,north.negate())
    root.matrixWorldNeedsUpdate=true
    const p=earth.camera.position
    veil.material.uniforms.altitudeKm.value=Math.hypot(p.x,p.y+R,p.z)-R
    veil.material.uniforms.distanceKm.value=Math.max(1.25,dist*1.37)
    sky.update(0)
  }
  function dispose(){
    if(controller.signal.aborted)return
    controller.abort()
    sky.dispose()
    root.removeFromParent()
    veil.geometry.dispose()
    veil.material.dispose()
    root.clear()
  }
  update()
  return {update,dispose}
}
