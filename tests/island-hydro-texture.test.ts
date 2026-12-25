import test from 'node:test'
import assert from 'node:assert/strict'
import {turbulence,shoreTint} from '../src/island/urban/texture'

function stats(data:Uint8Array,channel:number){
  let sum=0,sum2=0,min=255,max=0
  for(let i=channel;i<data.length;i+=4){sum+=data[i];sum2+=data[i]*data[i];min=Math.min(min,data[i]);max=Math.max(max,data[i])}
  const count=data.length/4,mean=sum/count
  return {mean,sd:Math.sqrt(sum2/count-mean*mean),min,max}
}

test('turbulence is deterministic, periodic, mipmapped and has useful channel spread',()=>{
  const a=turbulence(),b=turbulence()
  try{
    assert.equal(a.image.width,512)
    assert.equal(a.image.height,512)
    assert.equal(a.wrapS,1000) // THREE.RepeatWrapping
    assert.equal(a.wrapT,1000)
    assert.equal(a.minFilter,1008) // THREE.LinearMipmapLinearFilter
    assert.equal(a.generateMipmaps,true)
    const da=a.image.data as Uint8Array,db=b.image.data as Uint8Array
    assert.deepEqual(da,db)
    assert.notEqual(da,db,'textures need independent buffers for safe disposal')
    for(const c of [0,1]){
      const s=stats(da,c)
      assert.ok(Math.abs(s.mean-128)<=1,`channel ${c} mean ${s.mean}`)
      assert.ok(s.sd>=25.5&&s.sd<=40.8,`channel ${c} SD ${s.sd}`)
    }
    const cloud=stats(da,2)
    assert.ok(Math.abs(cloud.mean-128)<=1)
    assert.ok(cloud.sd>=40.8&&cloud.sd<=51,`B SD ${cloud.sd}`)
    const alpha=stats(da,3)
    assert.ok(alpha.sd>15,`alpha should contain cell/ribbon detail (${alpha.sd})`)
    assert.ok(alpha.min<90)
    assert.ok(alpha.max>220)
    // First and last pixel rows/columns should wrap without a conspicuous jump.
    let edge=0
    for(let y=0;y<512;y++)for(let c=0;c<3;c++)edge+=Math.abs(da[(y*512)*4+c]-da[(y*512+511)*4+c])
    assert.ok(edge/(512*3)<15,`horizontal seam mean jump ${edge/(512*3)}`)
  }finally{a.dispose();b.dispose()}
})

test('shoreTint feathers only alpha while preserving input and shoreline transition',()=>{
  const nx=24,ny=16,source=new Uint8Array(nx*ny*4)
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
    const i=(y*nx+x)*4
    source[i]=x*7;source[i+1]=y*9;source[i+2]=31;source[i+3]=x<12?0:255
  }
  const before=source.slice(),tex=shoreTint(source,nx,ny)
  try{
    const result=tex.image.data as Uint8Array
    assert.deepEqual(source,before)
    assert.equal(result.length,nx*ny)
    assert.ok(result[8*nx+2]<16,'dry-side interior remains dry')
    assert.ok(result[8*nx+21]>239,'wet-side interior remains wet')
    assert.ok(result[8*nx+10]<result[8*nx+12],'shore transition keeps its direction')
    assert.ok(result[8*nx+11]>0&&result[8*nx+11]<255,'shoreline edge is feathered')
  }finally{tex.dispose()}
})
