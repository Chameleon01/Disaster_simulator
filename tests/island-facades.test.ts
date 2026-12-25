import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {createFacades} from '../src/island/district/facades'
import {setImpactMap} from '../src/island/urban/impact'
import type {District,House} from '../src/island/district/types'

function parcel(id:string,x:number,reverse=false):House{
  const ring=[{x:x-4,z:-3},{x:x+4,z:-3},{x:x+4,z:3},{x:x-4,z:3}]
  return {id,x,z:0,ring:reverse?ring.reverse():ring,base:1,height:7,roofRise:1.4,pitched:true,onset:18.5}
}
function district(houses:House[],bay=false):District{
  return {root:new T.Group(),center:{x:0,z:0},camera:new T.Vector3(0,6,20),
    target:new T.Vector3(),origin:{x:0,z:0},signal:new AbortController().signal,
    bay,site:bay?'kuta':'lombok',ground:()=>1,land:()=>true,occupied:()=>false,
    roads:[{width:4,line:[{x:-30,z:9},{x:30,z:9}]}],houses,sample:()=>({h:0,vx:0,vz:0})}
}

test('fronts face the mapped street for either winding, with a single shadow-casting batch',()=>{
  for(const bay of [true,false])for(const direction of [true,false]){
    const ctx=district([parcel('shop24',0,direction),parcel('other',20)],bay)
    const layer=createFacades(ctx,new Set(['other']))
    const [mesh]=ctx.root.children as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>[]
    assert.equal(ctx.root.children.length,1)
    assert.ok(mesh.castShadow&&mesh.receiveShadow&&mesh.customDepthMaterial)
    const p=mesh.geometry.getAttribute('position'),finish=mesh.geometry.getAttribute('finishUV')
    const slot=mesh.geometry.getAttribute('impactSlot')
    let shades=0
    for(let i=0;i<p.count;i++){
      assert.equal(slot.getX(i),0)
      assert.ok(Number.isFinite(p.getX(i)+p.getY(i)+p.getZ(i)))
      assert.ok(Math.abs(p.getX(i))<5.5)
      if(finish.getZ(i)===2){
        assert.ok(p.getZ(i)>3)
        shades++
      }
    }
    assert.ok(shades>0)
    const changed:number[]=[]
    mesh.geometry.addEventListener('dispose',()=>changed.push(1))
    mesh.material.addEventListener('dispose',()=>changed.push(2))
    mesh.customDepthMaterial.addEventListener('dispose',()=>changed.push(3))
    layer.dispose()
    assert.equal(ctx.root.children.length,0)
    assert.deepEqual(changed,[1,2,3])
  }
})

test('replaced and distant buildings produce no duplicate facade, even after seeking',()=>{
  const ctx=district([parcel('shop',0),parcel('far',205)])
  const layer=createFacades(ctx,new Set(['shop']))
  layer.update(35)
  layer.update(0)
  assert.equal(ctx.root.children.length,0)
  layer.dispose()
})

test('facade and shadow share one reversible event state with the building shell',()=>{
  const ctx=district([parcel('shop',0)])
  const layer=createFacades(ctx,new Set())
  const [mesh]=ctx.root.children as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>[]
  const fake=()=>({uniforms:{},vertexShader:'',fragmentShader:''} as unknown as Parameters<T.Material['onBeforeCompile']>[0])
  const lit=fake(),shadow=fake()
  mesh.material.onBeforeCompile(lit,{} as T.WebGLRenderer)
  mesh.customDepthMaterial!.onBeforeCompile(shadow,{} as T.WebGLRenderer)
  for(const name of ['impactTable','impactEnabled','impactTime'])assert.equal(lit.uniforms[name],shadow.uniforms[name])
  const events=new Map([['shop',18.5]])
  for(const time of [18.5,23,0]){
    layer.update(time)
    setImpactMap(ctx.root,events,time)
    assert.equal(lit.uniforms.impactEnabled.value,time>18.5)
    assert.equal(lit.uniforms.impactTime.value,time)
    assert.equal(lit.uniforms.impactTable.value.image.data[4],18.5)
  }
  layer.dispose()
})

test('a level footing covers mid-wall depressions on a sloping lot',()=>{
  const ctx=district([parcel('coast',0)])
  ctx.ground=(x,z)=>Math.abs(x+2)<.2&&z>2.5?-1:1
  const layer=createFacades(ctx,new Set())
  const [mesh]=ctx.root.children as T.Mesh[]
  const pos=mesh.geometry.getAttribute('position'),finish=mesh.geometry.getAttribute('finishUV')
  let low=Infinity
  for(let i=0;i<pos.count;i++)if(finish.getZ(i)===17&&pos.getZ(i)>3)low=Math.min(low,pos.getY(i))
  assert.ok(low< -1)
  layer.dispose()
})

test('flat deck follows a concave footprint and keeps one roof pivot per triangle',()=>{
  const h={...parcel('flat',0),pitched:false,roofRise:0,
    ring:[{x:-4,z:-3},{x:4,z:-3},{x:4,z:0},{x:0,z:0},{x:0,z:3},{x:-4,z:3}]}
  const ctx=district([h])
  const layer=createFacades(ctx,new Set())
  const geometry=(ctx.root.children[0] as T.Mesh).geometry
  const {position:p,finishUV,impactPiece}=geometry.attributes
  let area=0
  for(let i=0;i<geometry.index!.count;i+=3){
    const a=geometry.index!.getX(i),b=geometry.index!.getX(i+1),c=geometry.index!.getX(i+2)
    if(finishUV.getZ(a)!==18)continue
    const x=(p.getX(a)+p.getX(b)+p.getX(c))/3,z=(p.getZ(a)+p.getZ(b)+p.getZ(c))/3
    for(const k of [a,b,c]){
      assert.ok(Math.abs(impactPiece.getX(k)-x)<1e-5)
      assert.ok(Math.abs(impactPiece.getY(k)-z)<1e-5)
      assert.ok(p.getY(k)>h.base+h.height)
    }
    area+=.5*Math.abs((p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))-
      (p.getX(c)-p.getX(a))*(p.getZ(b)-p.getZ(a)))
  }
  assert.equal(area,36)
  layer.dispose()
})

test('facade colours survive neighbourhood recentering and the material atlas is released',()=>{
  const capture=(shift:number)=>{
    const ctx=district([parcel('same',-shift)])
    ctx.origin.x=shift
    const layer=createFacades(ctx,new Set())
    const [mesh]=ctx.root.children as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>[]
    const shader={uniforms:{},vertexShader:'',fragmentShader:''} as unknown as Parameters<T.Material['onBeforeCompile']>[0]
    mesh.material.onBeforeCompile(shader,{} as T.WebGLRenderer)
    const texture=shader.uniforms.patina.value as T.DataTexture
    assert.ok(texture.generateMipmaps)
    assert.equal(texture.wrapS,T.RepeatWrapping)
    let disposed=false
    texture.addEventListener('dispose',()=>{disposed=true})
    const paint=mesh.geometry.getAttribute('color').array
    layer.dispose()
    assert.equal(disposed,true)
    return paint
  }
  assert.deepEqual(capture(0),capture(9))
})
