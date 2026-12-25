import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {sampleLine} from '../src/island/urban/hydro/line'
import {cellLat,cellLon,crestTimes} from '../src/island/urban/hydro/bore'
import {waveDistrict} from '../src/waveCamera'

const root=new URL('../public/coast/mega/',import.meta.url)
const load=(path:string)=>gunzipSync(readFileSync(new URL(path,root)))
const meta=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8'))
const phases=JSON.parse(readFileSync(new URL('../src/coast/megaPhases.json',import.meta.url),'utf8')).sites
const w:number=meta.width,h:number=meta.height
const raw=load(meta.files.arrival.file),mask=load(meta.files.mask.file)
const ids=load(meta.files.indices.file),depth=load(meta.files.depth.file)
const velocity=load('../../island/backwash/currents.i8.gz')
const arrivals=Float32Array.from({length:w*h},(_,i)=>{
  const value=raw.readUInt16LE(i*2)
  return value===65535?-1:value/8
})
const crest=crestTimes(arrivals,w,h)

const sites=[
  {site:'kuta',...waveDistrict,east:0,south:-1,seconds:[674,690,699,706],advance:[-244,-76,-24,1],inflow:720,outflow:2160},
  {site:'ampenan',lon:116.0731305,lat:-8.5633428,east:1,south:0,seconds:[1470,1580,1620,1700],advance:[-167,-64,-31,46],inflow:1740,outflow:2160},
  {site:'labuhan',lon:116.666391,lat:-8.5097637,east:-1,south:0,seconds:[2170,2300,2360,2400],advance:[-483,-159,138,226],inflow:2400,outflow:2900}
]

for(const {site,lon,lat,east,south,seconds,advance,inflow,outflow} of sites){
  const cx=(lon-meta.bounds[0])/cellLon,cy=(meta.bounds[3]-lat)/cellLat
  const center=Math.floor(cx)+w*Math.floor(cy)

  // Measure the reconstructed visual crest along a fixed geographic transect,
  // independent of the moving camera. Its location is not a new SWE solution.
  test(site+' · the visible crest advances from sea to land on the published arrival grid',()=>{
    let previous=-Infinity
    seconds.forEach((time,frame)=>{
      let count=0,sum=0,length=0,alignment=0,land=0
      sampleLine(crest,w,h,cx,cy,time,200,(gx,gy,nx,nz,span)=>{
        const x=(gx-cx)*100.778,z=(gy-cy)*102.107
        if(Math.abs(x*south-z*east)>15)return
        const i=Math.floor(gy)*w+Math.floor(gx)
        assert.ok(arrivals[i]>=0&&mask[i]<2)
        const a=Math.floor(gx-.5),b=Math.floor(gy-.5),k=b*w+a
        const u=gx-.5-a,v=gy-.5-b
        const at=(crest[k]*(1-u)+crest[k+1]*u)*(1-v)+(crest[k+w]*(1-u)+crest[k+w+1]*u)*v
        assert.ok(Math.abs(at-time)<1e-5)
        length+=span
        alignment+=span*(nx*east+nz*south)
        sum+=span*(x*east+z*south)
        land+=mask[i]
        count++
      })
      assert.ok(count>3&&length>15)
      if(frame===0)assert.equal(land,0)
      if(frame===seconds.length-1)assert.equal(land,count)
      const progress=sum/length
      assert.ok(alignment/length>.55)
      assert.ok(progress>previous+10)
      assert.ok(Math.abs(progress-advance[frame])<12,site+' at '+time+' s, projected crest '+progress+' m')
      previous=progress
    })
  })

  // Independent checks on the original wet/dry samples and east/south current.
  // A receding current may be present but must not recreate a first-arrival bore.
  test(site+' · inland flow reverses and the first-arrival crest stays absent during drainage',()=>{
    assert.equal(mask[center],1)
    const count=ids.length/4
    let ordinal=0
    while(ordinal<count&&ids.readUInt32LE(4*ordinal)!==center)ordinal++
    assert.ok(ordinal<count)
    const frame=(t:number)=>Math.floor(t/meta.stepS)*count+ordinal
    const cm=(t:number)=>depth.readUInt16LE(2*frame(t))
    const current=(t:number)=>{
      const offset=2*frame(t)
      return (east*velocity.readInt8(offset)+south*velocity.readInt8(offset+1))*.125
    }
    assert.equal(cm(seconds[0]),0)
    assert.ok(cm(inflow)>=5&&current(inflow)>0)
    assert.ok(cm(outflow)>=5&&current(outflow)<0)
    assert.ok(cm(phases[site].retreat)<cm(inflow))
    assert.equal(cm(7200),0)
    for(const t of [outflow,phases[site].retreat,7200]){
      let visible=0
      sampleLine(crest,w,h,cx,cy,t,200,()=>visible++)
      assert.equal(visible,0)
    }
  })
}
