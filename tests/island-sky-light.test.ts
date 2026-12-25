import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {lightDistrict} from '../src/island/district/sun'
import type {District} from '../src/island/district/types'
import {geoBasis,position} from '../src/island/projection'

function rig(bay:boolean){
  const scene=new T.Scene(),root=new T.Group(),old=new T.AmbientLight()
  const lon=116.073,lat=-8.56
  const {right,north,up}=geoBasis(lon,lat)
  if(bay)root.position.set(510,0,-1240)
  else{
    root.matrixAutoUpdate=false
    root.matrix.makeBasis(right,up,north.negate()).scale(new T.Vector3().setScalar(.001))
    root.matrix.setPosition(position(lon,lat))
  }
  scene.add(root,old)
  const target=new T.Vector3(0,3,0),camera=new T.Vector3(0,4,18)
  const layer=lightDistrict({root,bay,camera,target} as District,scene)
  const sun=root.children.find(o=>o instanceof T.DirectionalLight&&o.castShadow) as T.DirectionalLight
  const sky=root.children.find(o=>o instanceof T.HemisphereLight)!
  return {root,old,target,camera,layer,sun,sky,up:bay?new T.Vector3(0,1,0):up}
}

for(const bay of [false,true])test('district sun and sky keep local up and metre-scale contacts on '+(bay?'Bay':'Earth'),()=>{
  const {root,old,layer,sun,sky,up,camera}=rig(bay)
  assert.equal(old.visible,false)
  assert.ok(sky.getWorldPosition(new T.Vector3()).normalize().distanceTo(up)<1e-10)
  const unit=bay?1:.001
  const shadow=sun.shadow
  const {right,near,far}=shadow.camera
  assert.ok((shadow.normalBias-Math.min(0,shadow.bias)*(far-near))/unit<.04)
  const resolution=shadow.mapSize.clone()
  camera.z=180
  layer.update(0)
  assert.ok(shadow.camera.right>right)
  assert.deepEqual(shadow.mapSize,resolution)
  layer.dispose()
  assert.equal(old.visible,true)
  assert.equal(root.children.length,0)
})

test('a fixed point stays on the shadow grid over a sloping camera path',()=>{
  const {root,layer,sun,target}=rig(false)
  const sample=()=>{
    layer.update(0)
    root.updateMatrixWorld(true)
    sun.shadow.updateMatrices(sun)
    return root.localToWorld(new T.Vector3(3,0,14)).applyMatrix4(sun.shadow.matrix)
  }
  const a=sample()
  target.set(.893,3.204,-.275)
  const b=sample()
  for(const delta of [(a.x-b.x)*sun.shadow.mapSize.x,(a.y-b.y)*sun.shadow.mapSize.y])
    assert.ok(Math.abs(delta-Math.round(delta))<1e-7)
  layer.dispose()
})
