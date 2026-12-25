import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {bindIslandDepth,bindTownDepth,clearDepth,urbanDepthAt,urbanFlowAt,urbanSurfaceAt} from '../src/island/urban/hydro/depth'
import type {UrbanGrid} from '../src/island/urban/types'

const zero={vx:0,vz:0}
const grid:UrbanGrid={id:'ampenan',nx:2,ny:2,dx:10,dy:10,bounds:[0,0,2,2],dt:20,frames:2}

function frame(values:number[],width=2,height=2){
  return new T.DataTexture(new Uint8Array(values),width,height,T.RGBAFormat,T.UnsignedByteType)
}

function region(cm:number[],ids:number[],mix:number,flow?:T.DataTexture){
  const land=new T.DataTexture(Uint16Array.from(cm,v=>T.DataUtils.toHalfFloat(v)),2,2,T.RGFormat,T.HalfFloatType)
  const sea=new T.DataTexture(new Uint16Array(4),1,1,T.RGBAFormat,T.HalfFloatType)
  const mask=new T.DataTexture(new Uint8Array(ids),2,2,T.RedFormat,T.UnsignedByteType)
  bindIslandDepth(land,sea,mask,mix,flow)
}

test('city water velocity interpolates both frames and converts north to south',()=>{
  const a=frame([10,138,128,255, 10,138,138,255, 10,128,118,255, 10,128,128,255])
  const b=frame([20,148,138,255, 20,148,148,255, 20,138,128,255, 20,138,138,255])
  bindTownDepth(grid,a,b,.5)
  assert.deepEqual(urbanFlowAt(.5,.5),{vx:2.25,vz:-.75})
  assert.deepEqual(urbanFlowAt(.5,1.5),{vx:.75,vz:.75})
  assert.deepEqual(urbanFlowAt(1,1),{vx:1.5,vz:-.75})
  assert.deepEqual(urbanFlowAt(2.1,1),zero)
  assert.deepEqual(urbanFlowAt(1,NaN),zero)
  bindTownDepth(grid,frame(Array(16).fill(0)),b,0)
  assert.deepEqual(urbanFlowAt(1,1),zero)
  clearDepth()
  assert.deepEqual(urbanFlowAt(.5,.5),zero)
})

test('Kuta metre grid does not clamp queries outside the bay to wet edge cells',()=>{
  const a=frame([30,148,118,255],1,1)
  bindTownDepth({...grid,id:'kuta',nx:1,ny:1,bounds:[-5,-5,5,5]},a,a,0)
  assert.deepEqual(urbanFlowAt(116.28,-8.899),{vx:3,vz:1.5})
  assert.equal(urbanDepthAt(116.28,-8.899),3)
  for(const [lon,lat] of [[116.281,-8.899],[116.28,-8.9],[116.279,-8.899],[116.28,-8.898]]){
    assert.equal(urbanDepthAt(lon,lat),0)
    assert.deepEqual(urbanFlowAt(lon,lat),zero)
  }
})

test('regional flow unpacks east/south frame pairs north-first at 0.125 m/s per count',()=>{
  const flow=frame([136,120,152,136, 120,136,136,152, 144,144,160,160, 112,112,128,128])
  region(Array(8).fill(100),[1,1,1,1],.25,flow)
  const check=(lon:number,lat:number,vx:number,vz:number)=>{
    const result=urbanFlowAt(lon,lat)
    assert.ok(Math.abs(result.vx-vx)<1e-10&&Math.abs(result.vz-vz)<1e-10)
  }
  check(115.995,-8.37875,1.5,-.5)
  check(116.545,-8.37875,-.5,1.5)
  check(115.995,-8.85625,2.5,2.5)
  check(116.27,-8.6175,.5,.5)
  assert.deepEqual(urbanFlowAt(116.82,-7),zero)
})

test('regional dry, marine, excluded, missing or mismatched velocity cells have zero flow',()=>{
  const flow=frame(Array(16).fill(144))
  region([0,10, -100,-100, 10,10, 10,10],[1,0,2,1],.4,flow)
  assert.deepEqual(urbanFlowAt(115.995,-8.37875),zero)
  assert.deepEqual(urbanFlowAt(116.545,-8.37875),zero)
  assert.deepEqual(urbanFlowAt(115.995,-8.85625),zero)
  assert.deepEqual(urbanFlowAt(116.545,-8.85625),{vx:2,vz:2})
  region(Array(8).fill(100),[1,1,1,1],1)
  assert.deepEqual(urbanFlowAt(116.27,-8.6175),zero)
  region(Array(8).fill(100),[1,1,1,1],1,frame([160,160,160,160],1,1))
  assert.deepEqual(urbanFlowAt(116.27,-8.6175),zero)
})

test('regional camera depth blends wet cells towards zero at dry neighbours',()=>{
  region([100,100, 0,0, -901,-901, 0,0],[1,1,0,1],.5)
  // One quarter of a cell east from the north-west centre.
  assert.ok(Math.abs(urbanDepthAt(116.1325,-8.37875)-.75)<1e-10)
  assert.equal(urbanDepthAt(116.41,-8.37875),0)
})

test('marine flow has separate east/south samples and exposed shelf is dry',()=>{
  const land=new T.DataTexture(Uint16Array.from([-101,-201,-1,-1],v=>T.DataUtils.toHalfFloat(v)),2,1,T.RGFormat,T.HalfFloatType)
  const sea=new T.DataTexture(new Uint16Array(4),1,1,T.RGBAFormat,T.HalfFloatType)
  const mask=new T.DataTexture(new Uint8Array(2),2,1,T.RedFormat,T.UnsignedByteType)
  const bed=new T.DataTexture(Uint16Array.from([3,4],v=>T.DataUtils.toHalfFloat(v)),2,1,T.RedFormat,T.HalfFloatType)
  const currents=frame([136,120,152,120],1,1)
  bindIslandDepth(land,sea,mask,.5,frame(Array(8).fill(128),2,1),1,bed,currents)
  assert.deepEqual(urbanFlowAt(115.995,-8.6175),{vx:2,vz:-1})
  assert.deepEqual(urbanFlowAt(116.545,-8.6175),zero)
  assert.equal(urbanDepthAt(115.995,-8.6175),0)
  assert.ok(Math.abs(urbanSurfaceAt(115.995,-8.6175)+1.5)<1e-8)
  assert.equal(urbanSurfaceAt(116.545,-8.6175),0)
  clearDepth()
})
