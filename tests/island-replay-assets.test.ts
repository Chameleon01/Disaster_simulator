import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import test from 'node:test'

const root=new URL('../public/',import.meta.url)
const read=(path:string)=>readFileSync(new URL(path,root))
const json=(path:string)=>JSON.parse(read(path).toString())
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')

test('whole-island centroids map to the regional north-first load grid in wire order',()=>{
  const directory='island/blocks/'
  const {total,tiles}=json(directory+'index.json')
  const centres=gunzipSync(read(directory+'centres.i32.gz'))
  const field=gunzipSync(read('coast/island/load-threshold.u16.gz'))
  assert.equal(centres.length,8*total)
  assert.equal(field.length,2*1200*1040)
  let count=0,events=0,first=65535,last=0
  for(const {col,row,count:n} of tiles){
    if(col===27&&row===46){
      const block=JSON.parse(gunzipSync(read(directory+'27-46.json.gz')).toString())
      assert.equal(block.houses.length,n)
      assert.ok(block.roads.length>0)
    }
    for(let j=0;j<n;j++,count++){
      const lon=centres.readInt32LE(8*count),lat=centres.readInt32LE(8*count+4)
      if(Math.floor((lon-115800000)/10000)!==col||Math.floor((lat+9040000)/10000)!==row)
        assert.fail('Centroid assigned to the wrong building tile')
      const x=Math.floor((lon-115720000)*1200/1100000)
      const y=Math.floor((-8140000-lat)*1040/955000)
      const onset=field.readUInt16LE(2*(1200*y+x))
      if(onset===65535)continue
      events++
      first=Math.min(first,onset);last=Math.max(last,onset)
    }
  }
  assert.equal(count,total)
  assert.deepEqual([total,events,first,last],[1265583,58900,515,1755])
})

test('five local replays have complete packets, bounded mass residuals and consistent event times',()=>{
  let buildings=0
  for(const site of ['kuta','ampenan','labuhan','tanjung','lembar']){
    const path='island/urban/'+site+'/'
    const {grid,packets,metrics,events,total}=json(path+'manifest.json')
    assert.equal(grid.id,site)
    assert.equal(grid.dt*(grid.frames-1),480)
    assert.equal(metrics.mode,1)
    assert.equal(metrics.buildings,total)
    assert.ok(metrics.maxCfl<.701)
    assert.ok(Math.abs(metrics.residualM3)<1e-6*(metrics.initialM3+Math.abs(metrics.boundaryM3)))
    assert.equal(events.length,metrics.exceedances)
    assert.equal(events[0][1],metrics.firstEvent)
    const ids=new Set<string>()
    let previous=0
    for(const [id,t] of events){
      assert.ok(typeof id==='string'&&!ids.has(id)&&t>=previous&&t<=480)
      previous=t;ids.add(id)
    }
    buildings+=total
    let frame=0
    for(const packet of packets){
      const src=read(path+packet.file)
      assert.ok(packet.file.includes(hash(src).slice(0,16)))
      assert.equal(packet.start,frame)
      frame+=packet.count
    }
    assert.equal(frame,grid.frames)
    assert.ok(read(path+'debris.bin.gz').length>0)
  }
  assert.equal(buildings,79151)
})
