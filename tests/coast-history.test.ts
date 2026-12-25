import test from 'node:test'
import assert from 'node:assert/strict'
import {DataUtils} from 'three'
import {activateHistory,createWaterHistory,releaseHistory,waterHistory} from '../src/coast/history'
import type {IslandField} from '../src/coast/islandField'
import {crestTimes} from '../src/island/urban/hydro/bore'

function fixture():IslandField {
  const arrival=new Uint16Array(16).fill(65535)
  arrival[0]=arrival[1]=8*10
  const mask=new Uint8Array(16)
  mask[0]=mask[1]=1
  mask[15]=2
  const elevation=new Uint16Array(16).fill(DataUtils.toHalfFloat(-2))
  elevation[0]=elevation[1]=DataUtils.toHalfFloat(1.5)
  return {width:4,height:4,bounds:[110,-9,114,-5],stepS:20,frames:3,stats:[],
    indices:new Uint32Array([0,1]),depth:new Uint16Array([0,0,100,300,0,100]),
    landFlow:new Int8Array([0,0,0,0, 8,-16,24,8, 0,0,-16,16]),
    beachIds:new Uint32Array([4]),beachDepth:new Uint16Array([200,0,400]),
    fineIds:new Uint32Array([5]),fineEta:new Int16Array([0,-32768,150]),
    sea:new Int16Array([0,-50,200]),seaFlow:new Int8Array([0,0,-4,4,16,-12]),
    mask,arrival,elevation}
}

test('replay history interpolates only wetted cells, respects the crest and never seeks the visible frame',()=>{
  const data=fixture()
  const field=createWaterHistory(data,'mega')
  assert.equal(field.durationS,40)
  const p=field.sample(110.5,-5.5,20)
  assert.deepEqual(p,{marine:false,arrivalS:10,z:1.5,eta:2.5,h:1,wet:true,vx:1,vz:-2})
  assert.equal(field.sample(110.5,-5.5,9.9,p),p)
  assert.equal(p.wet,false)
  assert.equal(p.vx,0)
  assert.equal(field.sample(110.5,-5.5,15).vx,.75)
  assert.equal(field.sample(111,-5.5,20).vx,2)
  assert.equal(field.sample(111,-5.5,40).vx,-2)
  assert.equal(field.sample(110.99,-5.5,40).vx,0)
  assert.equal(field.sample(110.5,-5.5,20).vz,-2)
  const t=crestTimes(Float32Array.from(data.arrival!,a=>a===65535?-1:a/8),4,4)
  assert.equal(field.crestAt(111,-5.5),(t[0]+t[1])*.5)
  assert.equal(field.crestAt(107,-5.5),-1)
  assert.equal(field.crestAt(113.5,-8.5),-1)
})

test('shelf exposure, offshore level, southward velocity and unsupported samples stay distinct',()=>{
  const field=createWaterHistory(fixture(),'island')
  const out=field.sample(110.5,-6.5,20)
  assert.equal(out.marine,true)
  assert.equal(out.wet,false)
  assert.equal(out.eta,-2)
  assert.equal(field.sample(111.5,-6.5,20).wet,false)
  assert.equal(field.sample(111.5,-6.5,40).eta,1.5)
  assert.equal(field.sample(112.5,-6.5,20).eta,-.5)
  assert.equal(field.sample(112.5,-6.5,20).vz,.5)
  for(const lon of [NaN,105,130,113.5]){
    assert.equal(field.sample(lon,-8.5,30,out),out)
    assert.deepEqual(out,{marine:false,arrivalS:-1,z:0,eta:0,h:0,wet:false,vx:0,vz:0})
  }
})

test('closing an older replay cannot remove a newer field',()=>{
  const previous=createWaterHistory(fixture(),'mega')
  const current=createWaterHistory(fixture(),'island')
  activateHistory(previous)
  activateHistory(current)
  releaseHistory(previous)
  assert.equal(waterHistory(),current)
  assert.equal(current.scenario,'island')
  releaseHistory(current)
  assert.equal(waterHistory(),null)
})
