import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Ray} from 'three'
import {mapPoint} from '../src/experiments'
import {islandPoint} from '../src/islandPick'
import {geoBasis,position,R,rad} from '../src/island/projection'

const terrain=(groundMeters:(lon:number,lat:number)=>number,exaggeration=1)=>({
  groundMeters,uniforms:{exaggeration:{value:exaggeration}}
})

test('a 150 m oblique ray picks the elevated terrain directly under the cursor',()=>{
  const lon=116.43,lat=-8.44,ground=960
  const target=position(lon,lat,ground*.001)
  const {right,up}=geoBasis(lon,lat)
  const origin=target.clone().addScaledVector(right,.12).addScaledVector(up,.09)
  const ray=new Ray(origin,target.clone().sub(origin).normalize())
  const pick=islandPoint(ray,terrain(()=>ground))!
  assert.ok(Math.abs(pick[0]-lon)<1e-8)
  assert.ok(Math.abs(pick[1]-lat)<1e-8)
  assert.ok(Math.abs(mapPoint(ray)![0]-lon)>.01)
})

test('the rendered vertical exaggeration affects the chosen point',()=>{
  const lon=116.43,lat=-8.44,ground=850,scale=4.2
  const target=position(lon,lat,ground*.001*scale)
  const {north,up}=geoBasis(lon,lat)
  const origin=target.clone().addScaledVector(north,12).addScaledVector(up,10)
  const ray=new Ray(origin,target.clone().sub(origin).normalize())
  const pick=islandPoint(ray,terrain(()=>ground,scale))!
  assert.ok(Math.abs(pick[0]-lon)<1e-8)
  assert.ok(Math.abs(pick[1]-lat)<1e-8)
  assert.ok(Math.abs(islandPoint(ray,terrain(()=>ground))![1]-lat)>.02)
})

test('a grazing ray that misses the sea picks the first elevated ridge',()=>{
  const lon=116.32,lat=-8.8,kmPerDegree=R*Math.cos(lat*rad)*rad
  const {right}=geoBasis(lon,lat)
  const ray=new Ray(position(lon,lat,.12),right)
  const ridges=terrain(longitude=>{
    const east=(longitude-lon)*kmPerDegree
    return 180*Math.max(0,1-Math.abs(east-.16)/.05,1-Math.abs(east-.31)/.07)
  })
  const pick=islandPoint(ray,ridges)!
  const east=(pick[0]-lon)*kmPerDegree
  assert.equal(mapPoint(ray),null)
  assert.ok(east>.14&&east<.15)
  assert.equal(islandPoint(ray,terrain(()=>0)),null)
})

test('the sea uses the base map hit and rays inside the globe never pick the far coast',()=>{
  const lon=116.32,lat=-8.8
  const {north,up}=geoBasis(lon,lat)
  const origin=position(lon,lat,.15)
  const ray=new Ray(origin,north.multiplyScalar(.5).addScaledVector(up,-.7).normalize())
  assert.deepEqual(islandPoint(ray,terrain(()=>0)),mapPoint(ray))
  assert.equal(islandPoint(ray,terrain(()=>200)),null)
  assert.equal(islandPoint(new Ray(position(lon,lat,-.1),up),terrain(()=>0)),null)
})
