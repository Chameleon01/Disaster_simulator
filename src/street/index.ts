import * as T from 'three'
import { clamp } from '../data'
import { landscape,foothills,illumination } from './environment'
import { addBuildings } from './buildings'
import { addProps } from './props'
import { addPeople, evacuationCue } from './people'
import { addBeachDebris } from './debris'
import { createStreetWalking } from './walking'
import { createMotion } from './motion'
import { ocean } from './water'

export function ground(x:number,z:number){
  if(z< -30)return (-30-z)*.033
  if(z<=7)return Math.abs(z)<=3.2?-.115:0
  const bar=.28*Math.sin(.115*x+.09*z)+.10*Math.sin(.24*x-.26*z)+.085*Math.cos(.55*x-.69*z)
  return -(z-7)*.088+Math.min(1,(z-7)*.16)*bar
}
export function streetBaseUrl(url='/street/coupled'){
  // Simulation jobs and static presets are directories on the same origin.
  if(typeof url!=='string'||!/^([/][a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+[/]?$/.test(url))
    throw new Error('Percorso dello scenario locale non valido')
  return url.replace(/\/$/,'')
}
export async function createStreet(baseUrl?:string){
  const root=streetBaseUrl(baseUrl)
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(66,innerWidth/innerHeight,.055,3500)
  const [light,breeze,wave,,shops,props,people,debris]=await Promise.all([
    illumination(scene),landscape(scene,ground),ocean(scene,root),foothills(scene),
    addBuildings(scene),addProps(scene,ground),addPeople(scene,ground),addBeachDebris(scene,ground)
  ])
  breeze.setFloodDepths(wave.depthFrames)
  const cue=evacuationCue(wave.depthFrames)
  let x=0,z=4.4,angle=1.41,pitch=.015,steps=0,padX=0,padY=0
  const move=createStreetWalking(scene)
  const motion=createMotion(move)
  const keys=new Set<string>()
  function stop(){keys.clear();padX=padY=0;motion.stop()}
  function reset(view=0){
    stop()
    ;[x,z,angle,pitch]=[[0,4.4,1.41,.015],[-8,6.95,2.91,-.11],[4,1.7,.30,.1]][view]
    camera.fov=66;steps=0
  }
  function drag(dx:number,dy:number){
    angle-=dx*.0038;pitch=clamp(pitch-dy*.0038,-1.22,1.17)
  }
  function key(name:string,down:boolean){if(down)keys.add(name);else keys.delete(name)}
  function update(dt:number,t:number){
    // Simulation time drives every pose, even when the viewer is moving on pause.
    wave.update(t,x,z)
    props(t,wave.waterLevel,wave.flowAt)
    shops.damage(t,wave.flowAt)
    debris(t,wave.flowAt)
    const moving=(a:string,b:string)=>Number(keys.has(a)||keys.has(b))
    const right=moving('KeyD','ArrowRight')-moving('KeyA','ArrowLeft')+padX
    const ahead=moving('KeyW','ArrowUp')-moving('KeyS','ArrowDown')-padY
    const stride=motion.advance(x,z,right,ahead,angle,!!moving('ShiftLeft','ShiftRight'),dt)
    x=stride.x;z=stride.z
    shops.updateLighting(x)
    const walk=stride.pace
    steps+=stride.distance*4.6
    // Smooth the step off the kerb in space. No camera height is carried across seeks.
    const base=Math.abs(z)<3.5 ? -.115*(1-T.MathUtils.smoothstep(Math.abs(z),2.95,3.45)) : ground(x,z)
    const eye=base+Math.max(1.67,wave.flowAt(x,z,t).h+.99)+.024*walk*Math.sin(steps)
    const [safeX,safeZ]=move.clearance(x,z,eye)
    camera.position.set(safeX,Math.max(eye,wave.waterLevel(safeX,safeZ)+.38),safeZ)
    camera.rotation.set(pitch,angle,.005*walk*Math.sin(steps*.5),'YXZ')
    camera.near=.055;camera.fov=66;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()
    people(t,cue,camera,wave.flowAt,wave.waterLevel)
    light(x);breeze(t,camera)
  }
  return {scene,camera,reset,drag,key,update,gauge:wave.gauge,outline:wave.outline,flowAt:wave.flowAt,
    stop,pad:(x:number,y:number)=>{padX=x;padY=y}}
}
