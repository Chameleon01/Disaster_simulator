// Run with node --import tsx science/coast/island/check_surface.mjs
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {loadIslandField} from '../../../src/coast/islandField.ts'
import {createIslandSurfaceFields} from '../../../src/coast/islandSurface.ts'

const saved=globalThis.fetch
try {
  globalThis.fetch=async url=>{
    assert.match(url,/^\/coast\/(mega|island)\/[A-Za-z0-9.-]+$/)
    return new Response(await readFile(new URL('../../../public'+url,import.meta.url)))
  }
  for(const scenario of ['island','mega']){
    const data=await loadIslandField(scenario)
    const f=createIslandSurfaceFields(data)
    const [w,s,e,n]=data.bounds
    function at(i,j,t){
      const x=t/data.stepS,a=Math.floor(x),b=Math.min(data.frames-1,a+1)
      f.setPair(a,b)
      const p=f.sample(w+(i+.5)*(e-w)/data.width,n-(j+.5)*(n-s)/data.height,a,b,x-a)
      assert.ok(p)
      assert.equal(p.column,i)
      assert.equal(p.row,j)
      return p
    }
    const sea=at(670,852,600)
    assert.ok(sea.native && sea.marine && sea.depthM>0)
    assert.ok(Math.abs(sea.etaM-(scenario==='mega'?8.79:-2.79))<.01)
    assert.ok(Math.abs(sea.arrivalS-(scenario==='mega'?472.345:642.256))<.064)
    const dry=at(662,836,0)
    assert.ok(dry.native && !dry.marine)
    assert.equal(dry.depthM,0)
    assert.equal(dry.etaM,dry.elevationM)
    assert.ok(Math.abs(dry.arrivalS-(scenario==='mega'?681.224:740.171))<.064)
    const wet=at(662,836,800)
    assert.ok(wet.depthM>0)
    assert.ok(Math.abs(wet.elevationM+wet.depthM-wet.etaM)<.04)
    const before=at(662,836,780),middle=at(662,836,790)
    assert.equal(middle.etaM,(before.etaM+wet.etaM)/2)
    assert.equal(middle.depthM,(before.depthM+wet.depthM)/2)
    assert.equal(at(0,0,(data.frames-1)*data.stepS).native,false)
    assert.equal(f.sample(0,0,0,1,0),null)
    assert.deepEqual(at(670,852,600),sea)
    console.log(scenario,'native wet/dry, elevation, arrival, interpolation, bounds, deep sea and seek OK')
  }
} finally {
  globalThis.fetch=saved
}
