import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createHydroSpray,hydroSprayInternals} from '../src/island/urban/hydro/spray'

test('candidate sampling is deterministic and stays under the draw budget',()=>{
  const a=hydroSprayInternals.candidates(1200,1040)
  const b=hydroSprayInternals.candidates(1200,1040)
  assert.ok(a.length<=4600)
  assert.ok(hydroSprayInternals.candidates(1,100000).length<=4600)
  assert.deepEqual(a,b)
})

test('spray is absent on dry frames and repeated seeks produce identical wet points',()=>{
  const scene=new T.Scene()
  const grid={nx:12,ny:12,dx:10,dy:10}
  const layer=createHydroSpray(scene,grid,(u,v)=>new T.Vector3(u*120,0,v*120))
  const dry=new Uint8Array(grid.nx*grid.ny*4)
  const wet=new Uint8Array(grid.nx*grid.ny*4)
  for(let y=0;y<grid.ny;y++)for(let x=0;x<grid.nx;x++){
    const i=(y*grid.nx+x)*4
    wet[i]=Math.round((.18+x*.5)*10)
    wet[i+1]=128
    wet[i+2]=128
    wet[i+3]=255
  }
  const dryA=new T.DataTexture(dry,grid.nx,grid.ny,T.RGBAFormat,T.UnsignedByteType)
  const wetA=new T.DataTexture(wet,grid.nx,grid.ny,T.RGBAFormat,T.UnsignedByteType)
  layer.update(dryA,dryA,0,0)
  const points=scene.getObjectByName('Illustrative hydraulic spray') as T.Points
  const geometry=points.geometry
  assert.equal(geometry.drawRange.count,0)
  layer.update(wetA,wetA,0,17)
  const count=geometry.drawRange.count
  assert.ok(count>0)
  const positions=(geometry.getAttribute('position') as T.BufferAttribute).array.slice(0,count*3)
  layer.update(wetA,wetA,0,0)
  assert.equal(geometry.drawRange.count,count)
  assert.deepEqual((geometry.getAttribute('position') as T.BufferAttribute).array.slice(0,count*3),positions)
  layer.dispose();dryA.dispose();wetA.dispose()
})

test('regional spray reads wet half-float land cells and ignores dry land',()=>{
  const scene=new T.Scene(),grid={nx:1200,ny:1040,dx:101,dy:102}
  const layer=createHydroSpray(scene,grid,(u,v)=>new T.Vector3(u,0,v))
  const width=20,height=20,landValues=new Uint16Array(width*height*2),maskValues=new Uint8Array(width*height)
  const dryIndex=10*width+12
  for(const [x,cm] of [[9,20],[10,500],[11,1000]]){
    const i=10*width+x
    landValues[i*2]=T.DataUtils.toHalfFloat(cm)
    landValues[i*2+1]=T.DataUtils.toHalfFloat(cm)
    maskValues[i]=1
  }
  landValues[dryIndex*2]=T.DataUtils.toHalfFloat(0)
  landValues[dryIndex*2+1]=T.DataUtils.toHalfFloat(0)
  maskValues[dryIndex]=1
  const land=new T.DataTexture(landValues,width,height,T.RGFormat,T.HalfFloatType)
  const mask=new T.DataTexture(maskValues,width,height,T.RedFormat,T.UnsignedByteType)
  layer.updateRegion(land,mask,1,5,10,10)
  const points=scene.getObjectByName('Illustrative hydraulic spray') as T.Points
  assert.ok(points.geometry.drawRange.count>0)
  const before=points.geometry.drawRange.count
  layer.updateRegion(land,mask,1,0,10,10)
  assert.equal(points.geometry.drawRange.count,before)
  layer.dispose();land.dispose();mask.dispose()
})
