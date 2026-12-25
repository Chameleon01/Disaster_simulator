import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createActor } from '../island/life/actor';
import { createDrift } from '../island/life/drift';
import type {BodyMotion} from '../island/life/body';
import { designs, sites } from '../structures/response';
import {cols, rows, land} from './hydraulics';

const models = ['putu', 'ayu', 'made', 'dewi', 'leo', 'nina', 'amara'] as const;

// A choreography cue, not a warning-time or evacuation model. Keep the same
// lead relative to the first 10 cm of water on the occupied strip of sand.
export function evacuationCue(depth: Int16Array) {
  const cells = cols * rows;
  const first = (land + 20) * 2 * cols + 120;
  for (let i = 0; (i + 2) * cells <= depth.length; i++) {
    const start = (i + 1) * cells + first;
    for (let k = start; k <= start + 270; k++) {
      if (depth[k] >= 100) return Math.max(0, i * .25 - 13.5);
    }
  }
  return Infinity;
}
type Character = typeof models[number];
type Motion = { x: number; z: number; yaw: number };

interface Standing extends Motion {
  chat?: boolean;
}

interface Loop {
  low: number;
  high: number;
  near: number;
  far: number;
  offset: number;
  pace: number;
}

interface Pedestrian {
  model: Character;
  tint: string;
  height: number;
  phase: number;
  route: Standing | Loop;
}

function standing(
  model: Character, tint: string, height: number, phase: number,
  x: number, z: number, yaw: number, chat = false,
): Pedestrian {
  return { model, tint, height, phase, route: { x, z, yaw, chat } };
}

function walking(
  model: Character, tint: string, height: number, phase: number,
  low: number, high: number, near: number, far: number, offset: number, pace: number,
): Pedestrian {
  return { model, tint, height, phase, route: { low, high, near, far, offset, pace } };
}

const pedestrians = [
  standing('ayu', '#D26847', .99, .49, -6.8, 5.48, 1.82, true),
  standing('putu', '#467570', .99, .12, -5.7, 5.24, -1.35),
  standing('nina', '#DFB284', 1.03, .37, -11.18, 5.59, -2.83, true),
  standing('amara', '#E8DAC7', 1.01, .78, -11.54, 4.83, .28),
  standing('leo', '#52798B', 1.06, .66, -12.19, 5.37, 1.68),
  standing('made', '#C9894F', 1.01, .82, -10.7, -4.73, 1.40, true),
  standing('dewi', '#CBBEA9', .99, .06, -9.65, -4.53, -1.92),
  standing('putu', '#E1D0A8', .97, .31, -17.8, -5.15, 2.3),
  standing('ayu', '#626F54', 1.025, .89, -17.4, -5.95, -.35, true),
  standing('nina', '#E9C4AD', .99, .22, 4.2, 13.7, .04),
  standing('leo', '#B15642', 1.02, .95, -15.6, 13.45, 1.65, true),
  standing('dewi', '#F2C66A', 1.01, .40, -14.45, 13.6, -1.24),
  standing('amara', '#9BC4B8', 1.04, .69, -23.6, 5.10, .85),
  standing('ayu', '#337685', .96, .26, -22.54, 5.35, -1.48),
  standing('made', '#BBA895', 1.02, .11, 15.3, 5.42, -.52),
  standing('nina', '#CB7D6C', .965, .49, 14.7, 5.53, 2.42, true),

  walking('dewi', '#DFAC85', .985, .14, -41, -7.6, 3.67, 4.54, 20, .96),
  walking('leo', '#DBD8C8', 1.005, .42, -52, -6.7, 3.7, 4.35, 28.8, 1.14),
  walking('ayu', '#AD725E', .98, .61, -39, -11.4, 3.69, 4.46, 21.8, 1.07),
  walking('made', '#BFC3AB', 1.045, .81, -34, -6.5, 3.72, 4.5, 29.9, 1.06),
  walking('amara', '#E5A33F', 1.03, .03, -48, -7.5, 3.82, 4.56, 35, 1.18),
  walking('nina', '#93ADB1', 1, .25, -49, 35, -5.54, -3.65, 27.8, .98),
  walking('putu', '#BF6344', 1.01, .19, -31, 24, -5.55, -3.68, 61.6, 1.12),
  walking('dewi', '#93AAA3', 1.02, .88, -39, 25, -5.60, -3.66, 104.8, 1.07),
  walking('made', '#737661', 1.035, .34, -54, 32, -5.57, -3.62, 142.2, 1.18),
  walking('leo', '#E4CC93', 1.02, .91, -39, 30, 7.6, 9, 22.4, 1.19),
  walking('nina', '#E1B07A', .97, .26, -48, 3, 8.12, 8.94, 34.2, .95),
  walking('made', '#CA806E', .99, .57, -29, 37, 9.6, 11.57, 103.3, .83),
  walking('putu', '#3E636B', 1.02, .31, -57, 44, 13.3, 16.5, 109, 1.06),
  walking('amara', '#C49F78', 1.01, .49, -49, 38, 13.5, 19.95, 124.4, .94),
  walking('putu', '#E0B387', 1.01, .83, -52, -9, 7.8, 8.9, 21.5, 1.17),
  walking('leo', '#858C69', 1.04, .20, -65, 41, -5.53, -3.62, 24.8, 1.06),
  walking('putu', '#E1B494', .985, .26, -58, 42, 4.11, 5.4, 35.1, 1.16),
  walking('nina', '#80AA9D', 1.01, .73, -51, 42, 3.72, 4.88, 10.7, 1.04),
];

function promenadePosition(route: Standing | Loop, elapsed: number, motion: Motion) {
  if ('x' in route) {
    motion.x = route.x;
    motion.z = route.z;
    motion.yaw = route.yaw;
    return;
  }
  const length = route.high - route.low;
  const radius = (route.far - route.near) / 2;
  const arc = Math.PI * radius;
  const center = route.near + radius;
  const distance = THREE.MathUtils.euclideanModulo(route.offset + elapsed * route.pace, 2 * (length + arc));
  if (distance < length) {
    motion.x = route.low + distance;
    motion.z = route.near;
    motion.yaw = Math.PI / 2;
  } else if (distance < length + arc) {
    const turn = (distance - length) / radius;
    motion.x = route.high + radius * Math.sin(turn);
    motion.z = center - radius * Math.cos(turn);
    motion.yaw = Math.PI / 2 - turn;
  } else if (distance < 2 * length + arc) {
    motion.x = route.high - distance + length + arc;
    motion.z = route.far;
    motion.yaw = -Math.PI / 2;
  } else {
    const turn = (distance - 2 * length - arc) / radius;
    motion.x = route.low - radius * Math.sin(turn);
    motion.z = center + radius * Math.cos(turn);
    motion.yaw = -Math.PI / 2 - turn;
  }
}

type FlowAt=(x:number,z:number,t:number)=>{h:number,vx:number,vz:number};
type WaterLevel=(x:number,z:number)=>number;
type StreetActor={index:number,spec:Pedestrian,root:THREE.Object3D,pose:(t:number,distance:number,walk:number,run:number,chat:number,opacity:number,motion?:BodyMotion)=>void};
// Scenic reaction latencies are stable per actor and independent of camera or
// scenario strength. The leading wet sand sample follows the cue by 13.5 s.
function departure(spec:Pedestrian,cue:number,seed:number){
  if(!Number.isFinite(cue))return Infinity;
  const shift=(Math.imul(seed,0x9e3779b9)>>>0)/4294967296;
  const attention=(spec.phase*7.91+.73+shift)%1;
  return Math.max(0,cue+2.5+13.2*Math.sqrt(attention));
}
const inlandStop=-17.6;

function plannedPosition(spec:Pedestrian,t:number,runAt:number,out:Motion){
  const route=spec.route;
  if(t<runAt||!Number.isFinite(runAt)){
    promenadePosition(route,t,out);
    return {distance:'x' in route?0:t*route.pace,run:0};
  }
  const start={x:0,z:0,yaw:0};
  promenadePosition(route,runAt,start);
  const alleyX=Math.round((start.x-5.1)/10.2)*10.2+5.1+(spec.phase-.5)*.65;
  const entry={x:alleyX,z:-6.8};
  const first=Math.hypot(entry.x-start.x,entry.z-start.z);
  const speed=2.45+.83*spec.phase;
  const dt=t-runAt;
  const ran=speed*(dt<.56?dt*dt/1.12:dt-.28);
  const total=first+Math.max(0,entry.z-inlandStop);
  const run=THREE.MathUtils.smoothstep(dt,0,.56)*(1-THREE.MathUtils.smoothstep(ran,Math.max(0,total-.75),total));
  if(ran<first){
    const f=first>1e-4?ran/first:1;
    out.x=THREE.MathUtils.lerp(start.x,entry.x,f);
    out.z=THREE.MathUtils.lerp(start.z,entry.z,f);
    out.yaw=Math.atan2(entry.x-start.x,entry.z-start.z);
  }else{
    out.x=alleyX;
    out.z=Math.max(inlandStop,entry.z-(ran-first));
    out.yaw=Math.PI;
  }
  const turn=THREE.MathUtils.smoothstep(dt,0,.36);
  const angle=out.yaw-start.yaw;
  out.yaw=start.yaw+turn*Math.atan2(Math.sin(angle),Math.cos(angle));
  return {distance:('x' in route?0:runAt*route.pace)+Math.min(ran,total),run};
}

function inBuilding(x:number,z:number){
  if(z<inlandStop)return true;
  if(z> -7.1||z< -17.9)return false;
  return sites.some(site=>Math.abs(x-site.x)<designs[site.variant].width*.5+.08);
}

/** One immutable cue and seed per replay. Sampling poses never advances
 * the hydraulic clock and never depends on which GLBs happened to load. */
export function createStreetTracks(cue:number,flow?:FlowAt,seed=0){
  return pedestrians.map((spec,index)=>{
    const runAt=departure(spec,cue,seed);
    function route(t:number){
      const point={x:0,z:0,yaw:0};
      const stride=plannedPosition(spec,t,runAt,point);
      return {...point,...stride};
    }
    const drift=flow?createDrift({key:(index+1)^seed,start:0,step:.1,path:route,
      flow,solid:inBuilding,limit:165}):null;
    return {runAt,route,carried:(t:number)=>drift?.(t)??null};
  });
}

export async function addPeople(
  scene: THREE.Scene,
  ground: (x: number, z: number) => number,
): Promise<(elapsed:number,cue:number,camera?:THREE.PerspectiveCamera,flowAt?:FlowAt,waterLevel?:WaterLevel)=>void> {
  const loader=new GLTFLoader();
  const url=import.meta.env.BASE_URL+'street/people/';
  const entries=await Promise.all(models.map(async model=>{
    try{return [model,await loader.loadAsync(url+model+'.glb')] as const;}
    catch(error){console.warn('Could not load pedestrian model',model,error);return null;}
  }));
  const templates=new Map(entries.filter((entry):entry is NonNullable<typeof entry>=>entry!==null));
  const crowd=new THREE.Group();crowd.name='Kuta pedestrians';scene.add(crowd);
  const actors:StreetActor[]=pedestrians.flatMap((spec,index)=>{
    const template=templates.get(spec.model);
    if(!template)return [];
    const actor=createActor(template,spec.model,index+1);
    actor.root.name='Pedestrian '+(index+1);
    crowd.add(actor.root);
    return [{spec,index,root:actor.root,pose:actor.pose}];
  });
  let trackFlow:FlowAt|undefined,trackCue=NaN,tracks:ReturnType<typeof createStreetTracks>=[];
  const eye=new THREE.Vector3(),actorBase=new THREE.Vector3();
  const update=(elapsed:number,cue:number,camera?:THREE.PerspectiveCamera,flowAt?:FlowAt,waterLevel?:WaterLevel)=>{
    const time=Math.max(0,elapsed);
    if(camera)camera.getWorldPosition(eye);
    if(flowAt!==trackFlow||cue!==trackCue){
      trackFlow=flowAt;
      trackCue=cue;
      tracks=createStreetTracks(cue,flowAt);
    }
    for(const {index,spec,root,pose} of actors){
      const {runAt,route,carried:sample}=tracks[index];
      const carried=sample(time);
      if(carried){
        const {motion}=carried;
        if(waterLevel)motion.water=Math.max(0,waterLevel(carried.x,carried.z)-ground(carried.x,carried.z));
        root.position.set(carried.x,ground(carried.x,carried.z)+.015,carried.z);
        root.rotation.set(0,carried.yaw,0);
        pose(time,0,0,0,0,cameraFade(root,camera,eye,actorBase),motion);
        continue;
      }
      const planned=route(time);
      root.position.set(planned.x,ground(planned.x,planned.z)+.015,planned.z);
      root.rotation.set(0,planned.yaw,0);
      const stationary='x' in spec.route;
      const run=planned.run;
      const walk=stationary?0:(1-run)*(1-THREE.MathUtils.smoothstep(time-runAt,0,.55));
      const chat='x' in spec.route&&spec.route.chat?1-THREE.MathUtils.smoothstep(time-runAt,0,.38):0;
      const distance=planned.distance;
      pose(time,distance,walk,run,chat,cameraFade(root,camera,eye,actorBase));
    }
  };
  return update;
}

function cameraFade(root:THREE.Object3D,camera:THREE.PerspectiveCamera|undefined,eye:THREE.Vector3,base:THREE.Vector3){
  if(!camera)return 1;
  root.getWorldPosition(base);
  const low=base.y+.55,high=base.y+1.45;
  const nearest=THREE.MathUtils.clamp(eye.y,low,high);
  const distance=Math.hypot(eye.x-base.x,eye.z-base.z,eye.y-nearest);
  return THREE.MathUtils.smoothstep(distance,.35,Math.max(1.2,camera.near*8));
}
