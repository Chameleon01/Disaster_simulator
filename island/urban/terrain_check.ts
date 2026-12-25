// Run with node --import tsx island/urban/terrain_check.ts. Only published
// assets are required. Occlusion is a geometric diagnostic at cell centres,
// before shading, breaking crests, depth offsets and camera projection.
// Append --refresh-runs to rebuild src/island/coastalRuns.json from both replays.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import * as T from 'three'
import {megaImpacts,megaBeach} from '../../src/urbanNavigation'

const bytes=(path:string)=>readFileSync(new URL('../../public/'+path,import.meta.url))
const json=(path:string)=>JSON.parse(bytes(path).toString())
const field=json('coast/mega/manifest.json')
const unpack=(key:string)=>Uint8Array.from(gunzipSync(bytes('coast/mega/'+field.files[key].file))).buffer
const {width,height,frames,stepS,grid,bounds:[w,s,e,n]}=field
const ids=new Uint32Array(unpack('indices'))

// Include every cell wet in either replay and every cardinal coastal neighbour.
// The manifest stores indices in flattened row-major order, north first.
function checkRuns(){
  const mask=new Uint8Array(unpack('mask'))
  const baseline=json('coast/island/manifest.json')
  // coastalMesh maps run indices to this specific grid.
  assert.deepEqual([width,height,field.bounds],[1200,1040,[115.72,-9.095,116.82,-8.14]])
  assert.deepEqual([baseline.width,baseline.height,baseline.bounds],[width,height,field.bounds])
  assert.equal(mask.length,width*height)
  const other=new Uint32Array(Uint8Array.from(gunzipSync(bytes('coast/island/'+baseline.files.indices.file))).buffer)
  const selected=new Uint8Array(mask.length)
  for(const indices of [ids,other])for(const id of indices){
    assert.equal(mask[id],1)
    selected[id]=1
  }
  const runs:number[]=[]
  let count=0
  for(let i=0;i<mask.length;i++){
    const x=i%width
    if(mask[i]===1&&((x>0&&mask[i-1]===0)||(x<width-1&&mask[i+1]===0)||
       mask[i-width]===0||mask[i+width]===0))selected[i]=1
    if(selected[i]){
      if(selected[i-1])runs[runs.length-1]++
      else runs.push(i,1)
      count++
    }
  }
  const url=new URL('../../src/island/coastalRuns.json',import.meta.url)
  if(process.argv.includes('--refresh-runs')){
    const lines:string[]=[]
    for(let i=0;i<runs.length;i+=24)lines.push(runs.slice(i,i+24).join(','))
    writeFileSync(url,'[\n'+lines.join(',\n')+'\n]\n')
  }
  assert.deepEqual(JSON.parse(readFileSync(url,'utf8')),runs,
    'Coast coverage has changed. Use --refresh-runs after verifying the source grids.')
  return {cells:count,runs:runs.length/2}
}

const coverage=checkRuns()
const {refineTerrain,surfaceSampler}=await import('../../src/island/terrain')
const dem=json('terrain/lombok/metadata.json'),surface=dem.elevation
const source=new Int16Array(Uint8Array.from(bytes('terrain/lombok/'+surface.file)).buffer)
assert.equal(source.length,surface.width*surface.height)
const tex=new T.DataTexture(Uint16Array.from(source,T.DataUtils.toHalfFloat),surface.width,surface.height,T.RedFormat,T.HalfFloatType)
const area=new T.Vector4().fromArray(dem.bounds)
const bed=new Uint16Array(unpack('elevation')),h=new Uint16Array(unpack('depth'))
assert.equal(bed.length,width*height)
assert.equal(ids.length,field.landCount)
assert.equal(h.length,ids.length*frames)
assert.equal(grid.rowOrder,'north-to-south')
const cells=Array.from(ids,(id,j)=>{
  assert.ok(id<bed.length)
  let peak=0
  for(let i=j;i<h.length;i+=ids.length)peak=Math.max(peak,h[i])
  assert.ok(peak>=5,'Sparse index includes a cell never reaching 5 cm')
  const x=id%width+.5,y=Math.floor(id/width)+.5
  return {lon:w+x*(e-w)/width,lat:n-y*(n-s)/height,bed:T.DataUtils.fromHalfFloat(bed[id]),peak:peak*.01,j}
})

// Match Earth at both sides of the 800 px breakpoint, including the outer
// coarse bands. Time only refinement and lookup creation, separately from I/O.
function axis(a:number,segments:number[][]){
  const coords=[a]
  for(const [b,count] of segments){
    for(let i=1;i<=count;i++)coords.push(a+(b-a)*i/count)
    a=b
  }
  return coords
}
function sample(mobile:boolean,refined:boolean){
  const {west,south,east,north}=json('sim/h77.json').grid
  const x=axis(west,[[115.65,110],[116.91,mobile?420:740],[east,220]])
  const y=axis(south,[[-9.15,177],[-8.1,mobile?350:644],[north,94]])
  const positions=new Float32Array(x.length*y.length*3),index=new Uint32Array((x.length-1)*(y.length-1)*6)
  let k=0
  for(let j=0;j<y.length;j++)for(let i=0;i<x.length;i++){
    const a=j*x.length+i,b=a-x.length
    positions[3*a]=x[i];positions[3*a+1]=y[j]
    if(i&&j){
      index[k++]=b-1;index[k++]=b;index[k++]=a
      index[k++]=b-1;index[k++]=a;index[k++]=a-1
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(positions,3))
  geo.setIndex(new T.BufferAttribute(index,1))
  const start=performance.now()
  const grids=refineTerrain(geo,x,y,refined)
  const ground=surfaceSampler(grids,tex,area)
  const buildMs=performance.now()-start
  const vertices=geo.getAttribute('position').count
  const delta=cells.map(p=>ground(p.lon,p.lat)-p.bed)
  assert.ok(delta.every(Number.isFinite))
  geo.dispose()
  return {vertices,buildMs,delta}
}

const round=(v:number)=>Number(v.toFixed(3))
function allFrames(delta:number[]){
  let wet=0,hidden=0
  for(let k=0;k<h.length;k++)if(h[k]>=5){
    wet++
    if(h[k]*.01<=delta[k%ids.length])hidden++
  }
  return {wet,hidden,hiddenPct:round(100*hidden/wet)}
}
function percentile(sorted:number[],p:number){
  const i=(sorted.length-1)*p,lo=Math.floor(i)
  return round(T.MathUtils.lerp(sorted[lo],sorted[Math.ceil(i)],i-lo))
}
function compare(selected:typeof cells,delta:number[],t:number){
  const differences=selected.map(p=>delta[p.j]).sort((a,b)=>a-b)
  const wet=selected.filter(p=>h[(t/stepS)*ids.length+p.j]>=5)
  const hidden=wet.filter(p=>h[(t/stepS)*ids.length+p.j]*.01<=delta[p.j]).length
  const never=selected.filter(p=>p.peak<=delta[p.j]).length
  const percent=(count:number,total:number)=>total?round(100*count/total):null
  return {
    n:selected.length,deltaP05m:percentile(differences,.05),deltaMedianM:percentile(differences,.5),
    deltaP95m:percentile(differences,.95),maeM:round(differences.reduce((v,d)=>v+Math.abs(d),0)/differences.length),
    peakHidden:never,peakHiddenPct:percent(never,selected.length),wet:wet.length,hidden,hiddenPct:percent(hidden,wet.length)
  }
}

const spots=[
  ...megaImpacts.map(shot=>({...shot,timeS:Math.ceil(shot.time/stepS)*stepS+(shot.city==='kuta'?40:20)})),
  {...megaBeach,name:'Spiaggia Kuta',timeS:Math.ceil(megaBeach.time/stepS)*stepS},
  {name:'Kuta est',lon:116.3260286,lat:-8.9077696,timeS:700}
]
const regions=[{name:'Lombok',cells,timeS:2360},...spots.map(({lon,lat,name,timeS})=>({
  name,timeS,
  cells:cells.filter(p=>Math.hypot((p.lon-lon)*width*grid.dxM/(e-w),(p.lat-lat)*height*grid.dyM/(n-s))<=1000)
}))]
for(const r of regions)assert.ok(r.cells.length>0&&r.timeS%stepS===0&&r.timeS/stepS<frames)
const reports=[]
for(const mobile of [false,true]){
  const before=sample(mobile,false),after=sample(mobile,true)
  reports.push({
    viewport:mobile?'mobile':'desktop',verticesBefore:before.vertices,verticesAfter:after.vertices,
    extraVertices:after.vertices-before.vertices,buildMsBefore:round(before.buildMs),buildMsAfter:round(after.buildMs),
    allFrames:{before:allFrames(before.delta),after:allFrames(after.delta)},
    regions:regions.flatMap(r=>[...new Set([r.timeS,2360])].map(timeS=>({
      name:r.name,timeS,before:compare(r.cells,before.delta,timeS),after:compare(r.cells,after.delta,timeS)
    })))
  })
}
console.log(JSON.stringify({coverage,radiusM:1000,delta:'visual ground minus SWE bed',
  peakHidden:'ground >= highest simulated stage at each cell centre',
  hidden:'ground >= stage at timeS, among cells wet at timeS',reports},null,2))
