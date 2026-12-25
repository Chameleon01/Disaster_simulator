import assert from 'node:assert/strict'
import {readdirSync,readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import test from 'node:test'
import {createCrowd} from '../src/island/life/crowd.ts'
import sites from '../src/island/sites.json' with {type:'json'}
import spots from '../src/streetSpots.json' with {type:'json'}
import type {LifeRoad} from '../src/island/life/types.ts'

const root=new URL('../public/',import.meta.url)
const metersPerDegree=6371000*Math.PI/180
type Spot={x?:number,north?:number,lon:number,lat:number,yaw:number,tDry?:number,t:number}
type KutaFeatures={roads:{line:number[][],type:string}[]}
type CityTile={roads:number[][]}

function json<T>(url:URL):T{return JSON.parse(readFileSync(url,'utf8')) as T}
function gzipJson<T>(url:URL):T{return JSON.parse(gunzipSync(readFileSync(url)).toString('utf8')) as T}

function localCityRoads(id:string,eye:Spot):LifeRoad[]{
  const site=sites.find(s=>s.id===id)!
  const scaleX=metersPerDegree*Math.cos(site.lat*Math.PI/180)
  const scaleZ=metersPerDegree
  const eyeX=(eye.lon-site.lon)*scaleX
  const eyeZ=(site.lat-eye.lat)*scaleZ
  const result:LifeRoad[]=[]
  for(const file of readdirSync(new URL(`island/${id}/`,root)).filter(n=>n.endsWith('.json.gz'))){
    const tile=gzipJson<CityTile>(new URL(`island/${id}/${file}`,root))
    for(const [index,road] of tile.roads.entries()){
      if(road.length<5||road.length%2!==1)continue
      const width=road[0]
      const points=[]
      for(let i=1;i<road.length;i+=2){
        const lon=site.west+road[i]*1e-6
        const lat=site.south+road[i+1]*1e-6
        points.push({x:(lon-site.lon)*scaleX-eyeX,z:(site.lat-lat)*scaleZ-eyeZ})
      }
      result.push({id:`${id}/${file}/${index}`,width,points})
    }
  }
  return result
}

function kutaRoads(spot:Spot):LifeRoad[]{
  const features=json<KutaFeatures>(new URL('bay/features.json',root))
  return features.roads.map((road,index)=>({id:`kuta/${index}`,width:4.2,
    points:road.line.map(([x,north])=>({x:x-(spot.x??0),z:(spot.north??0)-north}))}))
}

const spotsByCity=spots as Record<string,Spot[]>
const cases: {name:string,spot:Spot,roads:LifeRoad[]}[]=[]
for(const spot of spotsByCity.kuta)cases.push({name:'kuta',spot,roads:kutaRoads(spot)})
for(const id of ['ampenan','labuhan','lembar','tanjung']){
  for(const spot of spotsByCity[id])cases.push({name:id,spot,roads:localCityRoads(id,spot)})
}

test('real street spots have measurable dry pedestrian coverage in a 2–50 m forward view',t=>{
  assert.equal(cases.length,15)
  const empty:string[]=[]
  let allVisible=0
  for(const {name,spot,roads} of cases){
    const crowd=createCrowd(roads,42)
    const poses=crowd(spot.tDry??0,{x:0,z:0,range:1.7,yaw:spot.yaw,eyeLevel:true},
      ()=>({ground:0,h:0,vx:0,vz:0}))
    const azimuth=spot.yaw*Math.PI/180
    const count=poses.filter(p=>{
      const d=Math.hypot(p.x,p.z)
      const forward=p.x*Math.sin(azimuth)-p.z*Math.cos(azimuth)
      return d>=2&&d<=50&&forward>=d*Math.cos(35*Math.PI/180)
    }).length
    t.diagnostic(`${name} (${spot.lon.toFixed(4)}, ${spot.lat.toFixed(4)}): ${count} pedoni visibili`)
    if(!count)empty.push(name+' '+spot.lon.toFixed(4)+','+spot.lat.toFixed(4))
    allVisible+=count
  }
  t.diagnostic(empty.length?`spot senza pedoni: ${empty.join('; ')}`:'tutti gli spot hanno pedoni nel cono campionato')
  assert.ok(allVisible>0)
  assert.deepEqual(empty,[],'il tratto stradale inquadrato è privo di pedoni')
})
