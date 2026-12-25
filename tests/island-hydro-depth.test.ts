import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {bindIslandDepth,bindTownDepth,clearDepth,urbanDepthAt,urbanSurfaceAt} from '../src/island/urban/hydro/depth'
import type {UrbanGrid} from '../src/island/urban/types'

function tex(data:Uint8Array|Uint16Array,w:number,h:number,format:T.PixelFormat,type:T.TextureDataType=T.UnsignedByteType){
  const texture=new T.DataTexture(data,w,h,format,type)
  texture.image={data,width:w,height:h}
  return texture
}
function townFrame(red:number[],nx:number,ny:number){
  const data=new Uint8Array(nx*ny*4)
  red.forEach((v,i)=>data[i*4]=v)
  return tex(data,nx,ny,T.RGBAFormat)
}
function half(v:number){return T.DataUtils.toHalfFloat(v)}

test('town sampling is smooth and nearest-cell dry mask wins',()=>{
  const grid:UrbanGrid={id:'ampenan',nx:2,ny:2,dx:1,dy:1,bounds:[0,0,2,2],dt:1,frames:2}
  const a=townFrame([10,20,30,40],2,2),b=townFrame([20,30,40,50],2,2)
  bindTownDepth(grid,a,b,.5)
  assert.equal(urbanDepthAt(1,1),((25+35)/2)*.1)
  const dry=townFrame([0,0,0,0],2,2)
  bindTownDepth(grid,dry,b,0)
  assert.equal(urbanDepthAt(.5,.5),0)
  assert.equal(urbanDepthAt(3,1),0)
})

test('Kuta local bay coordinates map through the flight tangent origin',()=>{
  const grid:UrbanGrid={id:'kuta',nx:610,ny:595,dx:10,dy:10,bounds:[-2950,-2950,3150,3000],dt:1,frames:1}
  bindTownDepth(grid,townFrame(new Array(610*595).fill(2),610,595),townFrame(new Array(610*595).fill(2),610,595),0)
  assert.equal(urbanDepthAt(116.28,-8.899),.2)
})

test('regional land samples use half-float centimetres and south-up orientation',()=>{
  const land=tex(new Uint16Array([half(100),half(200),half(300),half(400), half(500),half(600),half(700),half(800)]),2,2,T.RGFormat,T.HalfFloatType)
  const mask=tex(new Uint8Array([1,2,0,1]),2,2,T.RedFormat)
  const sea=tex(new Uint16Array(1*1*4).fill(0),1,1,T.RGBAFormat,T.HalfFloatType)
  bindIslandDepth(land,sea,mask,0)
  // Geographic north is texture row zero after flipY; mask value 2 is excluded.
  assert.ok(Math.abs(urbanDepthAt(115.995,-8.37875)-1)<1e-9)
  assert.equal(urbanDepthAt(116.545,-8.37875),0)
  assert.equal(urbanDepthAt(115.995,-8.85625),0)
})

test('regional sea interpolates weighted elevation and clips negative depth',()=>{
  const land=tex(new Uint16Array(2*2*2),2,2,T.RGFormat,T.HalfFloatType)
  const mask=tex(new Uint8Array(4),2,2,T.RedFormat)
  const sea=tex(new Uint16Array([half(2),half(1),half(4),half(1)]),1,1,T.RGBAFormat,T.HalfFloatType)
  bindIslandDepth(land,sea,mask,.5)
  assert.equal(urbanDepthAt(116.27,-8.6175),3)
  const negative=tex(new Uint16Array([half(-2),half(1),half(-4),half(1)]),1,1,T.RGBAFormat,T.HalfFloatType)
  bindIslandDepth(land,negative,mask,.5)
  assert.equal(urbanSurfaceAt(116.27,-8.6175),-3)
  assert.equal(urbanDepthAt(116.27,-8.6175),0)
  clearDepth()
  assert.equal(urbanDepthAt(116.27,-8.6175),0)
})

test('mega signed sea-floor centimetres add depth and mask dry shoreline codes',()=>{
  const land=tex(new Uint16Array([half(-101),half(-101),half(-4),half(-4),half(-101),half(-101),half(-101),half(-101)]),2,2,T.RGFormat,T.HalfFloatType)
  const mask=tex(new Uint8Array(4),2,2,T.RedFormat)
  const sea=tex(new Uint16Array([half(2),half(1),half(4),half(1)]),1,1,T.RGBAFormat,T.HalfFloatType)
  bindIslandDepth(land,sea,mask,.5)
  // Negative values carry seabed height only; camera depth uses eta alone.
  assert.equal(urbanDepthAt(115.995,-8.37875),3)
  // -4 encodes only 3 cm at the shoreline and is masked as dry.
  assert.equal(urbanDepthAt(116.545,-8.37875),0)
})

test('regional land uses interpolated nearest-cell wetness and omits negative neighbors',()=>{
  const land=tex(new Uint16Array([
    half(0),half(100), half(-100),half(100),
    half(0),half(100), half(100),half(100),
  ]),2,2,T.RGFormat,T.HalfFloatType)
  const mask=tex(new Uint8Array([1,1,1,1]),2,2,T.RedFormat)
  const sea=tex(new Uint16Array(4),1,1,T.RGBAFormat,T.HalfFloatType)
  bindIslandDepth(land,sea,mask,.5)
  // Nearest cell's current value is 50 cm; negative adjacent data is excluded.
  assert.ok(Math.abs(urbanDepthAt(115.995,-8.37875)-.5)<1e-9)
})
