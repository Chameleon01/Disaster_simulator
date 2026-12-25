import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import type {Earth} from '../src/earth'
import {geoBasis,position} from '../src/island/projection'
import {createHorizon} from '../src/island/urban/hydro/horizon'

test('regional sky follows the tangent frame and yields to the district without changing lights',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera()
  const pose={lon:116.0743,lat:-8.57085,dist:.62}
  const light=new T.HemisphereLight()
  scene.add(light)
  camera.position.copy(position(pose.lon,pose.lat,.165))
  const horizon=createHorizon({pose,camera,scene} as Earth)
  const root=scene.children.find(o=>o!==light)!
  assert.ok(root.visible)
  const [sky,mist]=root.children as T.Mesh<T.PlaneGeometry,T.ShaderMaterial>[]
  assert.equal(sky.material.depthFunc,T.EqualDepth)
  assert.equal(sky.material.depthWrite,false)
  assert.equal(mist.material.depthWrite,false)
  assert.ok(Math.abs(mist.material.uniforms.altitudeKm.value-.165)<1e-8)
  const next={lon:116.43,lat:-8.80,dist:1.6}
  Object.assign(pose,next)
  horizon.update()
  const {up}=geoBasis(pose.lon,pose.lat)
  assert.ok(new T.Vector3(0,1,0).transformDirection(root.matrix).distanceTo(up)<1e-12)
  assert.ok(mist.material.uniforms.distanceKm.value>pose.dist)
  scene.userData.nearDistrict=true
  horizon.update()
  assert.equal(root.visible,false)
  scene.userData.nearDistrict=false
  horizon.update()
  assert.equal(root.visible,true)
  pose.dist=5
  horizon.update()
  assert.equal(root.visible,false)
  let releases=0
  for(const mesh of [sky,mist]){
    mesh.geometry.addEventListener('dispose',()=>releases++)
    mesh.material.addEventListener('dispose',()=>releases++)
  }
  horizon.dispose()
  horizon.dispose()
  horizon.update()
  assert.equal(releases,4)
  assert.deepEqual(scene.children,[light])
})
