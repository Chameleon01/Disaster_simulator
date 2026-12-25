import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type {Earth} from '../src/earth'
import {boreProfile,cellLat,cellLon,createBore,crestTimes} from '../src/island/urban/hydro/bore'
import {turbulence} from '../src/island/urban/texture'

test('No breaking water from a static level, a falling stage, a dry cell or offshore depth alone',()=>{
  for(const h of [0,.01,.08,.2,.5,1,3,5,15,40]){
    for(let v=0;v<=16;v+=.5)for(let age=-20;age<35;age+=.5){
      for(const rise of [-.12,0,.002,.04,.2,1]){
        const {energy,lift,lip}=boreProfile(h,rise,v,age)
        assert.ok(energy>=0&&energy<=1&&lip>=0&&lip<=1)
        assert.ok(Math.abs(lift)<=Math.min(2.8,.74*h,Math.max(0,rise)*12,.26+v*v/17))
        if(h<=.08||h>=34||rise<=.003)assert.ok(energy===0&&lift===0)
      }
    }
  }
  assert.ok(boreProfile(3,.2,6,-2).lift<0)
  assert.ok(boreProfile(3,.2,6,0).lift>2)
  assert.ok(boreProfile(3,.2,6,31).lift<1e-6)
})

test('Crest timing is local, bounded, and never fills a missing arrival',()=>{
  const input=[-1,150,-1,120,140,741,-1,115,-1]
  const a=crestTimes(input,3,3)
  for(const [i,t] of input.entries()){
    if(t<0)assert.equal(a[i],-1)
    else assert.ok(a[i]-t>=4&&a[i]-t<=15)
  }
  const b=crestTimes(input.map(t=>t===741?1700:t),3,3)
  assert.equal(a[4],b[4])
})

function fixture(){
  const w=4,h=4
  const half=T.DataUtils.toHalfFloat
  const arrivals=Float32Array.from({length:w*h},(_,k)=>60+(k%w)*10)
  const mask=new Uint8Array(w*h).fill(1)
  const values=new Uint16Array(w*h*4)
  const currents=new Uint8Array(w*h*4)
  function cell(i:number,base:number,a:number,b:number,kind=1){
    values.set([base+a,a,base+b,b].map(half),4*i)
    mask[i]=kind
    currents.set([160,128,176,128],4*i)
  }
  for(let i=0;i<16;i++)cell(i,1,1,3)
  const flow=new T.DataTexture(currents,w,h)
  const land=new T.DataTexture(mask,w,h,T.RedFormat)
  const arrival=new T.DataTexture(arrivals,w,h,T.RedFormat,T.FloatType)
  const surface=new T.DataTexture(values,w,h,T.RGBAFormat,T.HalfFloatType)
  const sea=new T.DataTexture(Uint16Array.from([-4,1,-2,1],half),1,1,T.RGBAFormat,T.HalfFloatType)
  const earth={groundMeters:()=>1,uniforms:{megaNear:{value:1}}} as unknown as Earth
  const mix={value:.5}
  const bore=createBore(earth,{islandFlow:{value:flow},islandSeaFlow:{value:flow},islandMask:{value:land},
    islandSurface:{value:surface},islandSea:{value:sea},islandArrival:{value:arrival},
    islandMix:mix,islandOuterEnabled:{value:1}})
  return {cell,bore,mix}
}

test('A dry mountain next to a 5 cm column cannot pull a wet surface up the hill',()=>{
  const {cell,bore}=fixture()
  try{
    for(let i=0;i<4;i++){
      cell(i*4+1,2,.05,.05)
      cell(i*4+2,1100,0,0)
      cell(i*4+3,2,4,4,2)
    }
    bore.setTime(400)
    for(let n=0;n<1000;n++){
      const q=bore.point(1.5+n*.0005,.5+(n%300)*.01)
      assert.ok(q&&Math.abs(q.level-2.05)<.003&&q.energy===0)
      assert.equal(bore.point(2+n*.0005,1.5),undefined)
    }
    for(const x of [-1,NaN,Infinity,2,3.5,4])assert.equal(bore.point(x,1.5),undefined)
    assert.equal(bore.shown(115.72+2.25*cellLon,-8.14-1.25*cellLat),0)
    assert.equal(bore.rollers(2,2,60).length,0)
  } finally {bore.dispose()}
})

test('Submerged shelf uses signed elevation and blends native and delegated deep sea samples',()=>{
  const {cell,bore}=fixture()
  try{
    cell(5,-12,8,8,0)
    cell(6,-50,-1,-1,0)
    bore.setTime(220)
    assert.equal(bore.point(1.5,1.5)?.level,-4)
    assert.equal(bore.point(2,1.5)?.level,-3.5)
    assert.equal(bore.point(2.5,1.5)?.level,-3)
    assert.ok(Math.abs(bore.shown(115.72+1.5*cellLon,-8.14-1.5*cellLat)+5)<.0001)
    cell(5,-1,0,0,0)
    assert.equal(bore.point(1.5,1.5),undefined)
  } finally {bore.dispose()}
})

test('Spray is limited to rising water, follows the front and rewinds without history',()=>{
  const {mix,bore,cell}=fixture()
  try{
    const samples=(time:number)=>{
      bore.setTime(time)
      return bore.rollers(2,2,100).map(p=>({...p}))
    }
    assert.deepEqual(samples(32),[])
    const start=samples(74),next=samples(84)
    assert.ok(start.length>40&&next.length>40)
    assert.ok(start.every(p=>p.x<0&&p.nx>.99&&Math.abs(p.speed-5)<1e-9&&p.strength>0))
    assert.ok(next.every(p=>p.x>0&&p.nx>.99&&Math.abs(p.speed-5)<1e-9&&p.strength>0))
    assert.deepEqual(samples(74),start)
    mix.value=0
    assert.equal(bore.point(1.5,1.5)?.speed,4)
    for(let i=0;i<16;i++)cell(i,1,3,1)
    assert.deepEqual(samples(74),[])
  } finally {bore.dispose()}
})

test('Foam has no empty blocks or concentrated seams when the tile is viewed at a distance',()=>{
  // Catch the old double counting of integer lattice coordinates in the
  // Worley calculation. At the mip level used over the bay it made a checkerboard.
  const tex=turbulence()
  try{
    const {width:w,data}=tex.image
    for(let j=0;j<w;j+=32)for(let i=0;i<w;i+=32){
      let sum=0
      for(let y=j;y<j+32;y++)for(let x=i;x<i+32;x++)sum+=data[4*(x+y*w)+3]
      const mean=sum/1024
      assert.ok(mean>=77&&mean<=162,'unexpected mean alpha '+mean+' at '+[i,j])
    }
  } finally {tex.dispose()}
})
