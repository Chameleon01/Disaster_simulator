import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import test from 'node:test'

const root=new URL('../public/',import.meta.url)
const file=(path:string)=>readFileSync(new URL(path,root))
const unpack=(path:string)=>gunzipSync(file(path))
const readJson=(path:string)=>JSON.parse(file(path).toString())
const coast='coast/mega/',drift='island/backwash/'
const meta=readJson(coast+'manifest.json'),tracks=readJson(drift+'manifest.json')

test('the earthquake, sparse currents and drift use one clock, one grid and the same onset field',()=>{
  assert.deepEqual(tracks.bounds,meta.bounds)
  assert.equal(meta.scenario.source.fault.momentMagnitude,meta.scenario.source.limits.magnitude[1])
  assert.equal(meta.scenario.hypothetical,true)
  assert.equal(tracks.durationS,7200)
  assert.equal(tracks.stepS,meta.stepS)
  assert.equal(meta.frames,tracks.stats.length)
  assert.equal(meta.frames,1+tracks.durationS/tracks.stepS)
  const field=unpack(coast+'load-threshold.u16.gz')
  assert.equal(createHash('sha256').update(field).digest('hex'),tracks.thresholdSha256)
  const uv=unpack(drift+'currents.i8.gz'),index=unpack(coast+'indices.u32.gz')
  assert.equal(index.length,4*meta.landCount)
  assert.equal(uv.length,2*meta.landCount*meta.frames)
  assert.equal(uv.subarray(0,2*meta.landCount).some(Boolean),false)
  assert.ok(uv.some(Boolean))
  const centres=unpack('island/blocks/centres.i32.gz')
  let count=0
  for(let off=0;off<centres.length;off+=8){
    const x=Math.floor((centres.readInt32LE(off)-115720000)*1200/1100000)
    const y=Math.floor((-8140000-centres.readInt32LE(off+4))*1040/955000)
    if(field.readUInt16LE(2*(1200*y+x))<=tracks.durationS)count++
  }
  assert.equal(count,tracks.affectedCentroids)
  assert.equal(count,8872)
})

test('each two-minute packet joins the next without losing or teleporting a fragment',()=>{
  const last=new BigUint64Array(tracks.tracks),seen=new Uint8Array(tracks.tracks)
  let end=0
  for(const part of tracks.chunks){
    assert.equal(part.start,end)
    end+=(part.frames-1)*tracks.stepS
    const data=unpack(drift+part.file),stride=4+part.frames*8
    assert.equal(data.toString('ascii',0,4),'BWS1')
    assert.equal(data.length,12+stride*part.tracks)
    assert.equal(data.readUInt16LE(4),part.frames)
    assert.equal(data.readUInt16LE(6),part.tracks)
    const present=new Uint8Array(tracks.tracks)
    for(let row=0,p=12;row<part.tracks;row++,p+=stride){
      const id=data.readUInt16LE(p)
      if(id>=last.length||present[id])assert.fail('Invalid or repeated tracer')
      if(seen[id]&&last[id]!==data.readBigUInt64LE(p+4))assert.fail('Discontinuous tracer '+id)
      present[id]=1
      last[id]=data.readBigUInt64LE(p+stride-8)
    }
    seen.set(present)
  }
  assert.equal(end,tracks.durationS)
  let cumulative=0
  for(const frame of tracks.stats){
    assert.equal(frame.released,frame.afloatLand+frame.afloatSea+frame.stranded+frame.exited)
    assert.ok(frame.returned>=cumulative&&frame.returned<=frame.released)
    cumulative=frame.returned
  }
  assert.equal(cumulative,8517)
  assert.deepEqual(tracks.stats.at(-1),{afloatLand:810,afloatSea:8031,stranded:3159,released:12000,returned:8517,exited:0})
})
