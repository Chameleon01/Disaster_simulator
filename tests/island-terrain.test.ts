import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import * as T from 'three'
import {localFrame,position} from '../src/island/projection'
import {buildRoads} from '../src/island/roads'
import {refineTerrain,surfaceSampler,triangleHeight} from '../src/island/terrain'
import {nearby,selectTiles,type Catalog} from '../src/island/tiles'

const catalog:Catalog=JSON.parse(readFileSync(new URL('../public/island/manifest.json',import.meta.url),'utf8'))

test('tile corners and centres coincide with the Earth projection to 3 cm at 200 m altitude',()=>{
  for(const s of catalog.sites)for(const t of s.tiles){
    const {point,group}=localFrame(s,t,()=>200)
    for(const i of [0,.5,1])for(const j of [0,.5,1]){
      const u=6000*(t.col+i),v=6000*(t.row+j)
      const globe=position(s.west+u*1e-6,s.south+v*1e-6,.2)
      const offset=point(u,v).applyMatrix4(group.matrix).distanceTo(globe)*1000
      assert.ok(offset<.03,s.id+' offset '+offset+' m')
    }
  }
})

test('terrain sampling follows NW pixel registration, sea clamping and the actual SW–NE diagonal',()=>{
  const samples=Uint16Array.from([13,31,-20,11],v=>T.DataUtils.toHalfFloat(v))
  const texture=new T.DataTexture(samples,2,2,T.RedFormat,T.HalfFloatType)
  const axis=new Float32Array([.5,1.5])
  const at=surfaceSampler([{x:axis,y:axis}],texture,new T.Vector4(0,0,2,2))
  assert.equal(at(.5,1.5),13)
  assert.equal(at(1.5,1.5),31)
  assert.equal(at(.5,.5),0)
  assert.equal(at(1.5,.5),11)
  assert.equal(at(1,1),15.5)
  assert.equal(at(1.25,.75),31*.25+11*.5)
  assert.equal(at(.75,1.25),31*.25+13*.5)
  assert.equal(at(10,10),0)
  assert.equal(triangleHeight(2,4,8,16,.3,.3),2+14*.3)
})

test('pan prioritizes the nearest tile, budgets depend on viewport, no city requests at Kuta or from orbit',()=>{
  for(const s of catalog.sites){
    const focus={lon:s.lon,lat:s.lat,dist:1.25}
    const full=selectTiles(s,focus,false),mobile=selectTiles(s,focus,true)
    assert.ok(mobile.length>0&&mobile.length<=9)
    assert.ok(full.length>mobile.length&&full.length<=16)
    assert.deepEqual(mobile,full.slice(0,mobile.length))
    assert.ok(full.every(({d},i)=>!i||d>=full[i-1].d))
    assert.ok(full[0].d<.48)
    assert.equal(nearby(s,{lon:116.28,lat:-8.899,dist:1}),false)
    assert.equal(nearby(s,{...focus,dist:129}),false)
    assert.deepEqual(selectTiles(s,{...focus,dist:7},false),[])
    const pan={...focus,lon:s.lon+.009}
    assert.notDeepEqual(selectTiles(s,pan,false)[0].tile,full[0].tile)
  }
})

test('straight and curved roads have finite vertices, stay above terrain and use valid indices',()=>{
  for(const line of [[7,0,0,1000,0],[4,0,0,0,150,90,200,200,215]]){
    const road=buildRoads([line],(u,v)=>new T.Vector3(u*.11,5+u*.003,-v*.1112))!
    const pos=road.geometry.getAttribute('position')
    assert.ok(pos.count>4&&pos.array.every(Number.isFinite))
    for(let i=0;i<pos.count;i++)
      assert.ok(Math.abs(pos.getY(i)-5.08-pos.getX(i)*.003/.11)<.0001)
    assert.ok(road.geometry.index!.array.every(i=>i<pos.count))
    road.geometry.dispose();road.material.dispose()
  }
})

// Same axis and index order as earth.ts. Outside this rectangle only the
// pre-existing regional triangles are used.
function terrainFixture(mobile:boolean){
  const w=mobile?420:740,h=mobile?350:644
  const x=Array.from({length:w+1},(_,i)=>115.65+1.26*i/w)
  const y=Array.from({length:h+1},(_,j)=>-9.15+1.05*j/h)
  const pos=new Float32Array(3*(w+1)*(h+1)),idx=new Uint32Array(6*w*h)
  let k=0
  for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
    const a=j*(w+1)+i
    pos[a*3]=x[i];pos[a*3+1]=y[j]
    if(i&&j){
      idx[k++]=a-w-2;idx[k++]=a-w-1;idx[k++]=a
      idx[k++]=a-w-2;idx[k++]=a;idx[k++]=a-1
    }
  }
  const mesh=()=>new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(pos,3)).setIndex(new T.BufferAttribute(idx,1))
  const old=mesh(),geo=mesh()
  refineTerrain(old,x,y,false)
  const grids=refineTerrain(geo,x,y)
  const extra=geo.getAttribute('position').count-old.getAttribute('position').count
  assert.ok(extra>0&&extra<=(mobile?125000:200000))
  return {geo,grids,w,h}
}

for(const mobile of [false,true])test('coastal terrain closes every seam and respects the vertex budget on '+(mobile?'mobile':'desktop'),()=>{
  const {geo,grids,w,h}=terrainFixture(mobile)
  const regional=grids.at(-1)!
  assert.ok('coast' in regional && regional.coast)
  const coast=regional.coast
  const pos=geo.getAttribute('position'),idx=geo.index!.array
  const data=Uint16Array.from({length:113*149},(_,i)=>T.DataUtils.toHalfFloat((13*i+31)%311))
  const texture=new T.DataTexture(data,113,149,T.RedFormat,T.HalfFloatType)
  const sample=surfaceSampler(grids,texture,new T.Vector4(115.65,-9.15,116.91,-8.1))
  // All adaptively changed triangles occupy the suffix. Compare its boundary
  // edges exactly to the perimeter of the removed coarse cells, by coordinate.
  const {q,cells}=coast
  let triangles=0
  const ids=new Map<number,number>(),edges=new Set<number>()
  function key(lon:number,lat:number){
    const key=Math.round(lon*1e6)*2e6+Math.round(lat*1e6)
    const id=ids.get(key)??ids.size
    ids.set(key,id)
    return id
  }
  function add(a:number,b:number){
    const forward=a*1e6+b,backward=b*1e6+a
    if(!edges.delete(backward)){
      if(edges.has(forward))assert.fail('overlapping coastal edge')
      edges.add(forward)
    }
  }
  for(let i=0;i<cells.length;i++){
    const c=cells[i]
    if(!c)continue
    triangles+=c>0?2*q*q:4+(-c).toString(2).replaceAll('0','').length*(q-1)
    const sw=i+Math.floor(i/w)
    const ids=[sw,sw+w+1,sw+w+2,sw+1].map(a=>key(pos.getX(a),pos.getY(a)))
    for(let j=0;j<4;j++)add(ids[j],ids[(j+1)%4])
  }
  assert.ok(triangles>30000)
  const t0=idx.length-3*triangles
  for(let j=t0;j<idx.length;j+=3){
    const a=idx[j],b=idx[j+1],c=idx[j+2]
    const ax=pos.getX(a),ay=pos.getY(a),bx=pos.getX(b),by=pos.getY(b),cx=pos.getX(c),cy=pos.getY(c)
    if(!((bx-ax)*(cy-ay)>(cx-ax)*(by-ay)))assert.fail('overturned triangle')
    const u=key(ax,ay),v=key(bx,by),z=key(cx,cy)
    add(u,v);add(v,z);add(z,u)
    if(j%111===0){
      const mid=sample((ax+bx+cx)/3,(ay+by+cy)/3)
      const expected=(sample(ax,ay)+sample(bx,by)+sample(cx,cy))/3
      if(Math.abs(mid-expected)>.02)assert.fail('terrain mismatch '+Math.abs(mid-expected))
    }
  }
  assert.equal(edges.size,0)
  assert.equal(cells.length,w*h)
})
