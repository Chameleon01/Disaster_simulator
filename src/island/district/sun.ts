import * as T from 'three'
import type {District,Layer} from './types'

// Group coordinates are metres even on Earth, but the shadow camera's
// orthographic frustum is specified in the absolute world units of its scene.
export function lightDistrict(d:District,scene:T.Scene):Layer{
  const original=scene.children.filter(o=>o instanceof T.Light&&o.visible)
  for(const previous of original)previous.visible=false
  const unit=d.bay?1:.001
  const sun=new T.DirectionalLight(0xffedd1,3.65)
  const sky=new T.HemisphereLight(0xd5ecff,0xe2ba91,1.64)
  const fill=new T.DirectionalLight(0xcbe2ff,.43)
  // Three takes the hemisphere direction from its absolute world position.
  // A translated district would otherwise be lit from the side or below.
  d.root.updateWorldMatrix(true,false)
  const up=new T.Vector3(0,1,0).transformDirection(d.root.matrixWorld)
  sky.position.copy(up).applyMatrix4(d.root.matrixWorld.clone().invert())
  const size=globalThis.innerWidth<760?1024:2048
  sun.shadow.mapSize.set(size,size)
  const camera=sun.shadow.camera
  camera.up.copy(up)
  camera.near=unit
  camera.far=360*unit
  sun.castShadow=true
  fill.target=sun.target
  d.root.add(sun.target,sun,sky,fill)
  const axis=new T.Vector3(-.63,.66,-.42).normalize()
  const offset=axis.clone().multiplyScalar(190),bounce=new T.Vector3(80,62,21)
  const right=new T.Vector3(axis.z,0,-axis.x).normalize()
  const vertical=new T.Vector3().crossVectors(axis,right)
  let extent=0,texel=0
  function focus(distance:number){
    // Reuse one depth atlas. Concentrate it on the pavement at eye level
    // and widen it in steps to avoid resampling every frame of a dolly.
    const radius=distance<36?34:distance<72?56:distance<132?82:116
    if(radius===extent)return
    extent=radius
    camera.right=camera.top=extent*unit
    camera.left=camera.bottom=-extent*unit
    camera.updateProjectionMatrix()
    texel=2*extent/size
    sun.shadow.normalBias=.4*texel*unit
    sun.shadow.bias=-.16*texel*unit/(camera.far-camera.near)
  }
  function align(x:number){return Math.round(x/texel)*texel}
  function update(){
    const {target}=d
    focus(d.camera.distanceTo(target))
    // Snap in the light's projection plane, including the slope of the
    // terrain. World X/Z increments alone cannot keep a shadow texel still.
    sun.target.position.copy(axis).multiplyScalar(axis.dot(target))
      .addScaledVector(right,align(right.dot(target)))
      .addScaledVector(vertical,align(vertical.dot(target)))
    sun.position.copy(sun.target.position).add(offset)
    fill.position.copy(sun.target.position).add(bounce)
  }
  update()
  return {update,dispose(){
    sun.shadow.dispose()
    d.root.remove(sun.target,sun,sky,fill)
    for(const previous of original)previous.visible=true
  }}
}
