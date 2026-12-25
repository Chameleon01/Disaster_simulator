import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beachTrack } from '../src/street/debris.ts'
import { hydraulics } from '../src/street/hydraulics.ts'

const legacyDirectory=new URL('../public/street/',import.meta.url)
const coupledDirectory=new URL('../public/street/coupled/',import.meta.url)
const depthSamples=513*457*242
const velocityWidth=257
const frames=241
function replay(directory:URL,rows:number){
  const field=(name:string,count:number)=>{
    const bytes=gunzipSync(readFileSync(new URL(name,directory)))
    assert.equal(bytes.byteLength,count*2)
    return new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2)
  }
  return hydraulics(field('bore.i16.gz',depthSamples),field('flow.i16.gz',velocityWidth*rows*2*frames))
}

test('light debris reaches the new coupled offshore flow while rigid replay retains the old shoreline',()=>{
  const rigid=replay(legacyDirectory,129)
  const coupled=replay(coupledDirectory,139)
  const rigidPath=beachTrack(0,-6.34,0,0,rigid.flowAt)
  const coupledPath=beachTrack(0,-6.34,0,0,coupled.flowAt)
  const minZ=(path:Float32Array)=>Math.min(...Array.from({length:path.length/3},(_,i)=>path[i*3+1]!))
  assert.ok(minZ(rigidPath)>=-6.341)
  assert.ok(minZ(coupledPath)<-8)
})

test('an offshore dry cell blocks a lightweight track instead of letting it cross the wall',()=>{
  const flow=Object.assign((_x:number,z:number)=>({h:z>-8.2?1:0,vx:0,vz:-12}),{velocityMinZ:-18})
  const path=beachTrack(0,-6.5,0,0,flow)
  const min=Math.min(...Array.from({length:path.length/3},(_,i)=>path[i*3+1]!))
  assert.ok(min>-8.25,`track crossed into dry cells at z=${min}`)
})

test('beach debris stays grounded, drifts inland, stalls outside shops and reverses with the current',()=>{
  const flow=(_x:number,_z:number,t:number)=>({h:t<3||t>=40?0:1,vx:0,vz:t<22?-5:2})
  const path=beachTrack(0,20,0,0,flow)
  const z=(t:number)=>path[t*8*3+1]
  assert.equal(z(3),20)
  assert.ok(z(6)<10)
  assert.ok(Math.abs(z(21)+6.34)<1e-5)
  assert.ok(z(25)>z(21))
  assert.equal(z(50),z(60))
  assert.deepEqual(path,beachTrack(0,20,0,0,flow))
})
