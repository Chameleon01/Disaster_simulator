import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type {Earth} from '../src/earth'
import {R,rad,position} from '../src/island/projection'
import {waveGrid} from '../src/island/urban/hydro/grid'

const model=(groundMeters:(lon:number,lat:number)=>number)=>({groundMeters} as Earth)
const target={x:614.56,y:166.38}
const lon=115.72+target.x*1.1/1200,lat=-9.095+target.y*.955/1040
const slope=(x:number,y:number)=>150+(x-lon)*1000+(y-lat)*200

test('the sea mesh curves with the globe and never rides the relief',()=>{
  const {geometry,group}=waveGrid(model(slope),target.x,target.y,45)
  const pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv')
  const land=geometry.getAttribute('groundM')
  assert.ok(pos.count>140000&&pos.count<=160000)
  assert.equal(pos.count,uv.count)
  assert.equal(pos.count,land.count)
  assert.equal(group.children.length,0)
  assert.ok(new T.Vector3().setFromMatrixPosition(group.matrix).distanceTo(position(lon,lat))<1e-8)
  const east=R*1000*rad*Math.cos(lat*rad),north=R*1000*rad
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i),y=pos.getY(i)
    const longitude=lon+x/east,latitude=lat-z/north
    if(!(Math.abs(y+(x*x+z*z)/(2000*R))<1e-6))assert.fail('Sea level was displaced by terrain')
    if(!(Math.abs(land.getX(i)-slope(longitude,latitude))<.0001))assert.fail('Terrain sample offset')
    if(!(Math.abs(longitude-(115.72+uv.getX(i)*1.1))<4e-8&&
      Math.abs(latitude-(-9.095+uv.getY(i)*.955))<4e-8))assert.fail('Misregistered field UV')
  }
  geometry.dispose()
})

test('all polar strips are closed, face upwards and share every internal edge',()=>{
  const {geometry}=waveGrid(model(()=>0),target.x,target.y,2550)
  const p=geometry.getAttribute('position'),idx=geometry.index!.array
  const open=new Set<number>()
  const connect=(a:number,b:number)=>{
    if(open.delete(b*p.count+a))return
    if(open.has(a*p.count+b))assert.fail('Duplicate directed edge')
    open.add(a*p.count+b)
  }
  for(let i=0;i<idx.length;i+=3){
    const a=idx[i],b=idx[i+1],c=idx[i+2]
    const up=(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a))-(p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))
    if(!(up>0))assert.fail('Degenerate or inverted triangle')
    connect(a,b);connect(b,c);connect(c,a)
  }
  assert.ok(open.size>1000)
  for(const edge of open){
    const i=edge%p.count
    assert.ok(Math.abs(Math.hypot(p.getX(i),p.getZ(i))-6850)<.001,'Interior crack')
  }
  geometry.dispose()
})

test('overlapping camera pans reuse height samples and exactly reproduce a fresh patch',()=>{
  let calls=0
  const relief=(a:number,b:number)=>Math.max(0,45*Math.cos(a*928.1)+30*Math.sin(b*1820.78))
  const earth=model((a,b)=>{calls++;return relief(a,b)})
  let x=target.x,y=target.y
  waveGrid(earth,x,y,20).geometry.dispose()
  const initial=calls
  assert.ok(initial<45000)
  calls=0
  waveGrid(earth,x+.2,y-.2,90).geometry.dispose()
  assert.equal(calls,0)
  for(const [east,north] of [[3,-2],[-6,5],[8.5,-6.7],[-12,-9.8]]){
    x+=east;y+=north
    calls=0
    const moved=waveGrid(earth,x,y,110)
    assert.ok(calls<initial)
    const fresh=waveGrid(model(relief),x,y,110)
    assert.deepEqual(moved.geometry.getAttribute('groundM').array,fresh.geometry.getAttribute('groundM').array)
    moved.geometry.dispose();fresh.geometry.dispose()
  }
})

test('mobile layout retains full coastal coverage and finite UVs near domain edges',t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'innerWidth')
  Object.defineProperty(globalThis,'innerWidth',{value:390,configurable:true})
  t.after(()=>{
    if(before)Object.defineProperty(globalThis,'innerWidth',before)
    else Reflect.deleteProperty(globalThis,'innerWidth')
  })
  const earth=model(()=>0)
  for(const [x,y] of [[0,0],[1200,1040]]){
    const {geometry}=waveGrid(earth,x,y,560)
    const p=geometry.getAttribute('position')
    assert.ok(p.count<90000)
    geometry.computeBoundingBox()
    assert.equal(geometry.boundingBox!.max.x,6850)
    assert.equal(geometry.boundingBox!.min.z,-6850)
    for(const attr of ['uv','position','groundM'])assert.ok(geometry.getAttribute(attr).array.every(Number.isFinite))
    geometry.dispose()
  }
})
