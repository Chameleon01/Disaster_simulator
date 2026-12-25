import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {PerspectiveCamera,Scene,Vector3} from 'three'
import {createServer,type ViteDevServer} from 'vite'
import type {Flight as FlightView} from '../src/flight'
import type {Earth} from '../src/earth'
import {geoBasis,position,R,rad} from '../src/island/projection'
import sites from '../src/island/sites.json'

let server:ViteDevServer
let Flight:typeof FlightView
const viewport=globalThis as typeof globalThis & {innerWidth:number,innerHeight:number}

before(async()=>{
  viewport.innerWidth=1280
  viewport.innerHeight=800
  server=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},appType:'custom',logLevel:'silent',
    optimizeDeps:{noDiscovery:true,include:[]}})
  const module=await server.ssrLoadModule('/src/flight.ts') as typeof import('../src/flight')
  Flight=module.Flight
})

after(async()=>{
  await server?.close()
  Reflect.deleteProperty(viewport,'innerWidth')
  Reflect.deleteProperty(viewport,'innerHeight')
})

function settle(flight:FlightView,bayReady=false,walkReady=false){
  for(let frame=0;frame<360;frame++)flight.advance(1/60,bayReady,walkReady)
}

test('the urban Kuta zoom waits for the bay and continues down to eye level',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.set(1)
  settle(flight)
  assert.equal(flight.goal,1.7)
  assert.equal(flight.range,12500)
  settle(flight,true)
  assert.equal(flight.range,1.7)

  flight.urban=false
  flight.set(1)
  settle(flight,true)
  assert.equal(flight.range,720)
  settle(flight,true,true)
  assert.equal(flight.range,1.67)
})

test('Kuta pan covers the district and rejects offsets inherited from globe scale',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.east=2e6
  flight.north=2e6
  flight.set(85)
  settle(flight,true)
  const east=(flight.lon-116.28)*109995,north=(flight.lat+8.899)*110605
  assert.ok(Math.abs(east-3150)<1e-6)
  assert.ok(Math.abs(north-3000)<1e-6)

  flight.yaw=0
  flight.travel(-1800,-1400)
  settle(flight,true)
  assert.ok(Math.abs((flight.lon-116.28)*109995-1350)<1e-6)
  assert.ok(Math.abs((flight.lat+8.899)*110605-1600)<1e-6)
})

test('cities zoom to 1.7 m without the bay and keep exploring their footprint',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.city=sites[0]
  flight.set(5)
  settle(flight)
  assert.equal(flight.range,5)
  flight.set(1)
  settle(flight)
  assert.equal(flight.range,1.7)
  assert.equal(flight.lon,flight.city.lon)
  assert.equal(flight.lat,flight.city.lat)
  flight.yaw=0
  flight.travel(2000,1000)
  settle(flight)
  assert.ok(Math.abs((flight.lon-flight.city.lon)*109995-2000)<1e-6)
  assert.ok(Math.abs((flight.lat-flight.city.lat)*110605-1000)<1e-6)
})

test('island focus and pan persist between global and close Earth views',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.urbanBay=false
  flight.to('globe',true)
  flight.focusIsland(116.405,-8.758,1)
  settle(flight)
  assert.equal(flight.range,150)
  assert.ok(Math.abs(flight.lon-116.405)<1e-9)
  assert.ok(Math.abs(flight.lat-(-8.758))<1e-9)
  flight.yaw=0
  flight.travel(600,400)
  settle(flight)
  const {lon,lat}=flight
  flight.set(2e6)
  settle(flight)
  flight.set(150)
  settle(flight)
  assert.equal(flight.lon,lon)
  assert.equal(flight.lat,lat)
})

test('the low Kuta camera follows the local terrain height',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.set(85)
  settle(flight,true)
  const camera=new PerspectiveCamera(),target=new Vector3()
  const bay={camera,controls:{target},update(){},heightAt:()=>193} as unknown as Parameters<FlightView['district']>[0]
  flight.district(bay,1/60)
  assert.equal(target.y,195.6)
  assert.ok(Math.abs(camera.position.distanceTo(target)-85)<1e-9)
})

test('the close urban globe avoids hillside intersections at the same aim point and distance',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.urbanBay=false
  flight.lon=116.32
  flight.lat=-8.8
  flight.range=150
  flight.yaw=0
  flight.tilt=76
  const groundMeters=(_lon:number,lat:number)=>Math.max(100,100-130000*(lat-flight.lat))
  type Orbit=NonNullable<Parameters<Earth['update']>[2]>
  const poses:Orbit[]=[]
  const earth={groundMeters,update(_t:number,_dt:number,value:Orbit){poses.push(value)}} as unknown as Earth
  flight.globe(earth,0,1/60)
  const [orbit]=poses
  assert.ok(orbit)
  assert.equal(orbit.dist,.15)
  assert.equal(orbit.lon,flight.lon)
  assert.equal(orbit.lat,flight.lat)
  assert.ok(orbit.tilt>25&&orbit.tilt<76)

  const {up,north}=geoBasis(orbit.lon,orbit.lat)
  const eye=position(orbit.lon,orbit.lat,.1)
    .addScaledVector(up,orbit.dist*Math.cos(orbit.tilt*rad))
    .addScaledVector(north,-orbit.dist*Math.sin(orbit.tilt*rad))
  eye.y+=R
  const radius=eye.length()
  const eyeLat=Math.asin((eye.y*Math.sin(-8.8*rad)-eye.z*Math.cos(-8.8*rad))/radius)/rad
  assert.ok((radius-R)*1000>=groundMeters(orbit.lon,eyeLat)+6)

  flight.tilt=10
  flight.globe(earth,0,1/60)
  assert.equal(poses.at(-1)?.tilt,10)
  flight.tilt=76
  flight.urban=false
  flight.globe(earth,0,1/60)
  assert.equal(poses.at(-1)?.tilt,76)
  flight.urban=true
  flight.range=4000
  flight.globe(earth,0,1/60)
  assert.equal(poses.at(-1)?.tilt,76)
})

test('regional coordinates and a local impact start at the requested position on the very first frame',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.urbanBay=false
  flight.focusIsland(116.0743,-8.57085,550,true)
  flight.advance(1/90,false,false)
  assert.equal(flight.range,550)
  assert.ok(Math.abs(flight.lon-116.0743)<1e-8)
  assert.ok(Math.abs(flight.lat+8.57085)<1e-8)
  flight.urbanBay=true
  flight.focusLocal(116.283,-8.898,146,148,true)
  flight.advance(1/90,true,false)
  assert.equal(flight.range,146)
  assert.ok(Math.abs(flight.lon-116.283)<1e-8)
  assert.ok(Math.abs(flight.lat+8.898)<1e-8)
  assert.ok(Math.abs(flight.yaw-148)<1e-8)
  flight.city=sites[0]
  flight.urbanBay=false
  flight.focusLocal(116.075,-8.57,225,59,true)
  flight.advance(1/90,false,false)
  assert.ok(Math.abs(flight.lon-116.075)<1e-8)
  assert.ok(Math.abs(flight.lat+8.57)<1e-8)
  assert.ok(Math.abs(flight.yaw-59)<1e-8)
})

test('Kuta street focus keeps a point more than 128 m from the bay anchor through close zoom',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.urbanBay=true
  const lon=116.2768235,lat=-8.8930257,bearing=164.94
  const kutaLon=116.28-34/109995,kutaLat=-8.899+661/110605
  assert.ok(Math.abs((lon-kutaLon)*109995)>128)
  flight.streetView(lon,lat,bearing,48,true)
  flight.advance(1/60,true,false)
  assert.ok(Math.abs(flight.lon-lon)<1e-8)
  assert.ok(Math.abs(flight.lat-lat)<1e-8)

  type Orbit=NonNullable<Parameters<Earth['update']>[2]>
  const poses:Orbit[]=[]
  const earth={scene:new Scene(),camera:new PerspectiveCamera(),groundMeters:()=>42,update(_t:number,_dt:number,pose:Orbit){poses.push(pose)}} as unknown as Earth
  flight.globe(earth,0,1/60)
  const orbit=poses.at(-1)!
  assert.ok(Math.abs(orbit.yaw+bearing)<1e-8)
  assert.ok(Math.abs(orbit.tilt-65.5)<1e-6)
  assert.ok(Math.abs(orbit.dist-.048)<1e-8)
})

test('the 1.7 m Kuta street pose sets the eye just above asphalt and keeps its heading',()=>{
  const flight=new Flight()
  flight.urban=true
  flight.urbanBay=true
  const lon=116.2768235,lat=-8.8930257,bearing=90
  flight.streetView(lon,lat,bearing,48,true)
  flight.advance(1/60,true,false)
  flight.set(1.7)
  settle(flight,true,false)

  type Orbit=NonNullable<Parameters<Earth['update']>[2]>
  const poses:Orbit[]=[]
  const earth={scene:new Scene(),camera:new PerspectiveCamera(),groundMeters:()=>42,update(_t:number,_dt:number,pose:Orbit){poses.push(pose)}} as unknown as Earth
  flight.globe(earth,0,1/60)
  const pose=poses.at(-1)!
  assert.ok(Math.abs(pose.yaw+bearing)<1e-8)
  assert.ok(Math.abs(pose.tilt-90)<1e-6)
  assert.ok(pose.altitudeM !== undefined)
  assert.ok(Math.abs(pose.altitudeM-(42+.11+1.7))<1e-6)
  assert.ok(Math.abs(pose.dist-.02)<1e-8)
})
