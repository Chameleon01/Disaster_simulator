import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {shopPlacements} from '../src/island/district/shops'
import {joinery} from '../src/island/district/shopJoinery'
import {pieces} from '../src/structures/fracture'
import type {District,House} from '../src/island/district/types'

function house(id:string,x=0,width=10):House{
  const left=x-width*.5,right=left+width
  return {id,x,z:0,base:0,height:4,pitched:true,roofRise:1.2,onset:57,
    ring:[{x:left,z:-5},{x:right,z:-5},{x:right,z:5},{x:left,z:5}]}
}

function block(houses:House[]):District{
  return {
    root:new T.Group(),bay:false,site:'ampenan',center:{x:0,z:0},origin:{x:0,z:0},
    houses,roads:[{line:[{x:-96,z:10},{x:96,z:10}],width:6}],
    camera:new T.Vector3(0,1.8,10),target:new T.Vector3(0,1.8,0),
    ground:()=>0,land:()=>true,occupied:()=>false,sample:()=>({h:0,vx:0,vz:0}),
    signal:new AbortController().signal,
  }
}

test('shop entrances rotate with the street and stay within the mapped lot',()=>{
  const h=house('a'),d=block([h])
  const rotation=.43,c=Math.cos(rotation),s=Math.sin(rotation)
  for(const p of [...h.ring,...d.roads[0].line]){
    const {x,z}=p
    p.x=c*x+s*z
    p.z=-s*x+c*z
  }
  h.ring.reverse()
  const [lot]=shopPlacements(d)
  const front=new T.Vector3(0,0,1).transformDirection(lot.transform)
  assert.ok(front.distanceTo(new T.Vector3(s,0,c))<1e-6)
  const edge=new T.Vector3(0,0,1.82).applyMatrix4(lot.transform)
  assert.ok(Math.abs(edge.dot(front)-5)<.01)
  const rear=new T.Vector3(0,0,-7.885).applyMatrix4(lot.transform)
  assert.ok(Math.abs(rear.dot(front)+5)<.01)
})

test('unfit, disputed or disconnected footprints retain the base shell',()=>{
  const a=house('a')
  for(const d of [
    {...block([a]),roads:[]},
    {...block([a]),land:()=>false},
    {...block([a]),ground:(x:number)=>x*.2},
    block([a,house('a',20)]),block([{...a,height:13}]),block([house('b',0,4)]),
  ])assert.deepEqual(shopPlacements(d),[])
})

test('wide shops fit adjacent units, preserving one building and one onset',()=>{
  const lots=shopPlacements(block([house('a',0,20)]))
  assert.equal(lots.length,2)
  assert.equal(lots[0].house,lots[1].house)
  assert.equal(lots[0].house.onset,57)
  assert.deepEqual(lots.map(l=>[l.x,l.width]),[[-5,10],[5,10]])
  assert.notEqual(lots[0].variant,lots[1].variant)
})

test('detail budget yields a deterministic variety without half a shop pair',()=>{
  const d=block(Array.from({length:14},(_,i)=>({...house(String(i),11*(i-7)),height:i%2?4:6.7})))
  const shops=shopPlacements(d)
  assert.ok(shops.length>=6&&shops.length<=7)
  assert.ok(new Set(shops.map(p=>p.variant)).size>=4)
  d.houses.reverse()
  assert.deepEqual(shopPlacements(d),shops)
  d.houses=Array.from({length:7},(_,i)=>house(String(i),21*(i-3),20))
  const wide=shopPlacements(d)
  assert.equal(wide.length,6)
  assert.equal(new Set(wide.map(p=>p.house.id)).size,3)
})

test('side windows stay on side panels in a collapse, including the projecting hoods',()=>{
  for(let variant=0;variant<5;variant++){
    const bounds=Array.from({length:pieces},()=>new T.Box3())
    const {geometry,material}=joinery(variant,bounds)
    const part=geometry.attributes.rigidPart
    for(const id of [1,2,3,4,13,14])assert.ok(!bounds[id].isEmpty())
    for(const id of [5,6,18])assert.ok(bounds[id].isEmpty())
    for(let i=0;i<geometry.index!.count;i+=3){
      const triangle=geometry.index!.array.subarray(i,i+3)
      assert.equal(new Set(Array.from(triangle,k=>part.getX(k))).size,1)
    }
    const upperFloor=variant===1||variant===4
    assert.equal(geometry.index!.count/3+12,upperFloor?1756:1036)
    geometry.dispose()
    material.dispose()
  }
})
