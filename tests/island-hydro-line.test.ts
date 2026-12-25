import assert from 'node:assert/strict'
import test from 'node:test'
import {sampleLine} from '../src/island/urban/hydro/line'

function sample(values:number[],time:number,width=2){
  const samples:number[][]=[]
  sampleLine(values,width,values.length/width,1,1,time,0,(...p)=>samples.push(p))
  return samples
}

test('north-first samples travel east with a stable span and particle phase',()=>{
  const grid=[0,10,20,0,10,20]
  const a=sample(grid,4,3),b=sample(grid,14,3)
  assert.ok(a.length>25)
  assert.deepEqual(a.map(p=>p[5]),b.map(p=>p[5]))
  assert.ok(a.every(([x,y,nx,nz,length])=>x===.9&&y>.5&&y<1.5&&nx===1&&nz===0&&length>2&&length<4))
  assert.ok(Math.abs(a.reduce((s,p)=>s+p[4],0)-102.107)<1e-9)
  const reverse=sample([10,10,0,0],2)
  assert.ok(reverse.length>25&&reverse.every(([,y,nx,nz])=>y===1.3&&nx===0&&nz===-1))
})

test('bilinear contours interpolate time, including both saddle branches',()=>{
  for(const t of [.6,1,1.6]){
    const result=sample([0,2,2,0],t)
    const unique=new Set<string>()
    for(const [gx,gy,nx,nz] of result){
      const x=gx-.5,z=gy-.5
      assert.ok(Math.abs(2*x+2*z-4*x*z-t)<1e-8)
      assert.ok(Math.abs(Math.hypot(nx,nz)-1)<1e-8)
      assert.ok(nx*(2-4*z)+nz*(2-4*x)>0)
      unique.add(gx+','+gy)
    }
    assert.ok(result.length>14)
    assert.equal(unique.size,result.length)
    if(t===1)assert.ok(result.some(([x])=>x===1)&&result.some(([,z])=>z===1))
  }
})

test('dry cells, invalid times and flat regions do not create spray',()=>{
  for(const values of [[-1,40,-1,40],[0,0,0,0],[2,NaN,0,2],[Infinity,0,0,1]]){
    assert.equal(sample(values,1).length,0)
  }
  const edge=sample([2,1,2,2,1,2],1,3)
  assert.equal(edge.length,34)
})

test('sampling clips the current contour to the requested metric horizon',()=>{
  const width=50
  const times=Float32Array.from({length:width*width},(_,i)=>i%width)
  for(const [range,radius] of [[0,225],[1250,1900],[4000,1900]]){
    let far=0
    sampleLine(times,width,width,25,25,24.5,range,(gx,gy)=>{
      const distance=Math.hypot((gx-25)*100.778,(gy-25)*102.107)
      assert.ok(distance<=radius)
      far=Math.max(far,distance)
    })
    assert.ok(far>radius-10)
  }
})

test('10,000 deterministic arrival patterns stay on their bilinear isolines',()=>{
  let seed=237,count=0
  const draw=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)*10
  for(let i=0;i<10000;i++){
    const a=draw(),b=draw(),c=draw(),d=draw(),t=draw()
    sampleLine([a,b,c,d],2,2,1,1,t,1,(gx,gy,nx,nz,span,phase)=>{
      const x=gx-.5,y=gy-.5
      const eta=(a*(1-x)+b*x)*(1-y)+(c*(1-x)+d*x)*y
      assert.ok(Number.isFinite(nx+nz+span+phase))
      assert.ok(x>=0&&y>=0&&x<=1&&y<=1&&Math.abs(eta-t)<1e-8)
      count++
    })
  }
  assert.ok(count>100000)
})
