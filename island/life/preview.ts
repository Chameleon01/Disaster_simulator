// Chrome integration fixture. No dependencies on global replay state or clocks.
import * as T from 'three'
import {createLife} from '../../src/island/life/index'
import type {District} from '../../src/island/district/types'

export async function preview(scale=1){
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
  renderer.setSize(1260,710)
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFSoftShadowMap
  document.body.style.margin='0'
  document.body.replaceChildren(renderer.domElement)
  const scene=new T.Scene(),root=new T.Group()
  scene.background=new T.Color(0xd9ebef)
  root.scale.setScalar(scale)
  if(scale===.001)root.position.set(-2775,-960,-5654)
  scene.add(root)
  const camera=new T.PerspectiveCamera(47,1260/710,.05*scale,250*scale)
  const sun=new T.DirectionalLight(0xffefd1,2.45)
  sun.position.set(-63,66,-42).multiplyScalar(scale)
  sun.position.add(root.position)
  sun.target.position.copy(root.position)
  sun.castShadow=true
  Object.assign(sun.shadow.camera,{near:1*scale,far:200*scale,left:-34*scale,right:34*scale,top:34*scale,bottom:-34*scale})
  sun.shadow.mapSize.set(1024,1024)
  sun.shadow.normalBias=.035*scale
  scene.add(sun.target,sun,new T.HemisphereLight(0xfff7ec,0xbbcade,1.67))
  for(const [width,x,y,color] of [[100,0,0,0xaeb894],[6,0,.11,0x676762],[1.2,-3.6,.21,0xe0d9ca],[1.2,3.6,.21,0xe0d9ca]]){
    const road=new T.Mesh(new T.BoxGeometry(width,1,160),new T.MeshStandardMaterial({color}))
    road.position.set(x,y-.5,0);road.receiveShadow=true;root.add(road)
  }
  const controller=new AbortController()
  const d:District={
    root,site:'test',bay:scale===1,houses:[],roads:[{line:[{x:0,z:35},{x:0,z:-75}],width:6}],
    origin:{x:280,z:400},center:{x:0,z:0},camera:new T.Vector3(0,1.7,8),target:new T.Vector3(0,1.42,-6),
    sample(x,z,t){return {h:t>=60?1.3:t>=30?.18:0,vx:0,vz:-1.3}},
    ground:()=>0,land:()=>true,occupied:()=>false,signal:controller.signal,
  }
  const layer=await createLife(d)
  const crowd=root.getObjectByName('Pedoni di quartiere')!
  function render(t:number,top=false){
    d.camera.set(top?12:0,top?21:1.7,top?22:8)
    d.target.set(0,top?0:1.42,-6)
    camera.position.copy(d.camera).multiplyScalar(scale).add(root.position)
    camera.lookAt(d.target.clone().multiplyScalar(scale).add(root.position))
    layer.update(t)
    renderer.render(scene,camera)
    const active=crowd.visible?crowd.children.filter(o=>o.visible&&o.name.startsWith('Island actor')):[]
    return {actors:active.length,draws:renderer.info.render.calls,triangles:renderer.info.render.triangles,
      error:renderer.getContext().getError(),transforms:active.map(o=>[o.name,...o.position.toArray(),o.rotation.y])}
  }
  for(let i=0;!render(1).actors&&i<260;i++)await new Promise(r=>setTimeout(r,50))
  return {render,close(){
    controller.abort()
    layer.dispose()
    renderer.dispose()
    return !crowd.parent
  }}
}
