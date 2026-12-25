import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {splitFurniture} from '../src/island/district/shopFixtures'

const models=['warung','kopi','surf','pasar','rumah']
const authored={menu:6900,chair:252,table:296,board:832,crate:3012}

test('shop furniture retains every authored triangle across material boundaries',async()=>{
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  for(const [variant,name] of models.entries()){
    const path=new URL('../public/street/buildings/'+name+'.glb',import.meta.url)
    const file=await readFile(path)
    const {scene}=await loader.parseAsync(Uint8Array.from(file).buffer,'')
    scene.updateMatrixWorld(true)
    const totals=new Map<string,number>()
    scene.traverse(node=>{
      if(!(node instanceof T.Mesh))return
      const source=node.geometry,index=source.index!.array.slice()
      const {fixed,loose}=splitFurniture(node,variant)
      assert.deepEqual(source.index!.array,index)
      let count=fixed.index!.count
      for(const {id,kind,geometry} of loose){
        count+=geometry.index!.count
        totals.set(id,(totals.get(id)??0)+geometry.index!.count/3)
        assert.ok(id.startsWith(kind+'-'))
        const used=new Set(geometry.index!.array)
        for(const [key,attr] of Object.entries(geometry.attributes)){
          assert.equal(attr.count,used.size)
          assert.equal(attr.normalized,source.getAttribute(key).normalized)
          assert.equal(attr.array.constructor,source.getAttribute(key).array.constructor)
          assert.notEqual(attr.array.buffer,source.getAttribute(key).array.buffer)
        }
      }
      assert.equal(count,index.length)
    })
    const expected={menu:1,chair:variant<=1?8:0,table:variant<=1?4:0,board:variant===2?10:0,crate:variant===3?6:0}
    for(const k of Object.keys(expected) as (keyof typeof expected)[]){
      for(let i=0;i<expected[k];i++)assert.equal(totals.get(k+'-'+i),authored[k],name+' '+k+'-'+i)
    }
    assert.equal(totals.size,Object.values(expected).reduce((sum,n)=>sum+n,0))
  }
})
