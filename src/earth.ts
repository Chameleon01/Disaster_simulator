import * as T from 'three'
import {geoBasis,position,R,rad} from './island/projection'
import {refineTerrain,surfaceSampler} from './island/terrain'
import vertexShader from './earth.vert?raw'
import fragmentShader from './earth.frag?raw'
import {bracket,clamp,get,readJson,verifyElevation,type Terrain,type Replay} from './data'

export {geoBasis,position} from './island/projection'

function raster(data:Int16Array,width:number,height:number){
  const a=new Uint16Array(data.length)
  for(let i=0;i<a.length;i++)a[i]=T.DataUtils.toHalfFloat(data[i])
  const t=new T.DataTexture(a,width,height,T.RedFormat,T.HalfFloatType)
  t.flipY=true
  t.magFilter=t.minFilter=T.LinearFilter
  t.needsUpdate=true
  return t
}
const loadImage=async (path:string)=>{
  const t=await new T.TextureLoader().loadAsync(path)
  t.anisotropy=4
  return t
}
async function tile(path:string){
  const info=await readJson<Terrain>(path+'metadata.json')
  const {width,height,min,max,file,units}=info.elevation
  if(units!=='m')throw Error('Unità del terreno non valida')
  const [land,coast,raw]=await Promise.all([loadImage(path+info.texture.file),loadImage(path+info.coast.file),get(path+file).then(r=>r.arrayBuffer())])
  const z=new Int16Array(raw)
  verifyElevation(z,width,height,min,max)
  return {land,coast,height:raster(z,width,height),bounds:new T.Vector4(...info.bounds)}
}
async function seaLUT(){
  const data=new Uint8Array(await (await get('/earth/sea.bin')).arrayBuffer())
  const t=new T.DataTexture(data,512,512)
  t.wrapS=t.wrapT=T.RepeatWrapping;t.generateMipmaps=true
  t.minFilter=T.LinearMipMapLinearFilter;t.magFilter=T.LinearFilter;t.needsUpdate=true
  return t
}
function axis(a:number,breaks:number[][]){
  const coords=[a]
  for(const [b,n] of breaks){for(let i=1;i<=n;i++)coords.push(a+(b-a)*i/n);a=b}
  return coords
}
function mesh(x:number[],y:number[],material:T.Material){
  const geo=new T.BufferGeometry()
  const pos=new Float32Array(x.length*y.length*3)
  const idx=new Uint32Array((x.length-1)*(y.length-1)*6)
  let p=0,k=0
  for(let j=0;j<y.length;j++)for(let i=0;i<x.length;i++){
    const a=j*x.length+i
    pos[p++]=x[i];pos[p++]=y[j];pos[p++]=0
    if(j&&i){idx[k++]=a-x.length-1;idx[k++]=a-x.length;idx[k++]=a;idx[k++]=a-x.length-1;idx[k++]=a;idx[k++]=a-1}
  }
  geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setIndex(new T.BufferAttribute(idx,1))
  const m=new T.Mesh(geo,material);m.frustumCulled=false
  return m
}
type Pose={lon:number;lat:number;dist:number;tilt:number;yaw:number}
export type View='island'|'globe'|'source'
export function preset(view:View):Pose {
  const rel=Math.max(1,1.49/(innerWidth/innerHeight))
  if(view==='globe') return {lon:116.4,lat:-9,dist:18300*Math.min(2.12,Math.max(1,innerHeight/innerWidth)),tilt:.01,yaw:0}
  if(view==='source')return {lon:117.62,lat:-10.28,dist:648*rel**.72,tilt:27,yaw:2}
  return {lon:116.29,lat:-8.866,dist:129*rel**.66,tilt:57,yaw:-21}
}

export async function makeEarth(replay:Replay,onWarning:(e:unknown)=>void){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(39,1,.05,50000)
  const {grid,eta,source}=replay.meta
  const {west,south,east,north,width,height}=grid
  const [main,atlas,waterTex]=await Promise.all([tile('/terrain/'),loadImage('/earth/world.jpg'),seaLUT()])
  const len=width*height,buffer=new Uint16Array(len*4)
  const wave=new T.DataTexture(buffer,width,height,T.RGBAFormat,T.HalfFloatType)
  wave.flipY=true;wave.minFilter=wave.magFilter=T.LinearFilter
  let prev=-1
  const uniforms={
    megaNear:{value:0},
    townAtlas:{value:main.land},townArea:{value:new T.Vector4(0,0,1,1)},townMix:{value:0},
    atlas:{value:atlas},outerLand:{value:main.land},outerMask:{value:main.coast},hasOuter:{value:0},waterTex:{value:waterTex},heightMap:{value:main.height},land:{value:main.land},coast:{value:main.coast},
    fineHeight:{value:main.height},fineLand:{value:main.land},fineCoast:{value:main.coast},
    wave:{value:wave},bathymetry:{value:raster(replay.elevation,width,height)},area:{value:main.bounds},detail:{value:main.bounds},
    domain:{value:new T.Vector4(west,south,east,north)},hasFine:{value:0},phase:{value:0},fraction:{value:0},distanceKm:{value:0},
    exaggeration:{value:4},intensity:{value:1},grid:{value:0},waveSize:{value:new T.Vector2(width,height)},contours:{value:1},coverage:{value:0}
  }
  let sampleGround=(lon:number,lat:number)=>0
  const groundMeters=(lon:number,lat:number)=>sampleGround(lon,lat)
  tile('/terrain/lombok/').then(t=>{
    sampleGround=surfaceSampler(grids,t.height,t.bounds)
    uniforms.detail.value=t.bounds;uniforms.fineHeight.value=t.height;uniforms.fineLand.value=t.land
    uniforms.fineCoast.value=t.coast;uniforms.hasFine.value=1
  }).catch(onWarning)
  Promise.all([loadImage('/terrain/domain/land.webp'),loadImage('/terrain/domain/coast.webp')]).then(([land,mask])=>{
    uniforms.outerLand.value=land;uniforms.outerMask.value=mask;uniforms.hasOuter.value=1
  }).catch(onWarning)
  const mat=new T.ShaderMaterial({uniforms,vertexShader,fragmentShader})
  const earth=new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,defines:{PLANET:1}})
  const coarse=mesh(axis(-180,[[180,720]]),axis(-90,[[90,360]]),earth)
  const mobile=innerWidth<800
  const x=axis(west,[[115.65,110],[116.91,mobile?420:740],[east,220]])
  const y=axis(south,[[-9.15,177],[-8.1,mobile?350:644],[north,94]])
  const region=mesh(x,y,mat)
  const grids=refineTerrain(region.geometry,x,y)
  scene.add(coarse,region)
  const halo=new T.Mesh(new T.SphereGeometry(R*1.075,128,96),new T.ShaderMaterial({
    vertexShader:'varying vec3 p; void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}',
    fragmentShader:`varying vec3 p; void main(){
       vec3 v=normalize(p-cameraPosition);
       float d=length(cross(v,cameraPosition+vec3(0.,6371.,0.)))/6371.-1.;
       gl_FragColor=vec4(.18,.58,1.,.68*exp(-max(0.,d)*73.));}`,
    side:T.BackSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending
  }))
  halo.position.y=-R;scene.add(halo)
  const faultPts=source.faultPolygon.map(([x,y])=>position(x,y,1.4))
  const fault=new T.LineLoop(new T.BufferGeometry().setFromPoints(faultPts),new T.LineDashedMaterial({color:0xff985d,dashSize:6,gapSize:3}))
  fault.computeLineDistances();scene.add(fault)
  const perimeter:T.Vector3[]=[]
  for(const [x0,y0,x1,y1] of [[west,south,east,south],[east,south,east,north],[east,north,west,north],[west,north,west,south]]){
    for(let j=0;j<80;j++)perimeter.push(position(x0+(x1-x0)*j/80,y0+(y1-y0)*j/80,2))
  }
  const boundary=new T.LineLoop(new T.BufferGeometry().setFromPoints(perimeter),new T.LineBasicMaterial({color:0x7bdfe9,transparent:true,opacity:.68}))
  scene.add(boundary)
  const aim=preset('island'),pose={...aim}
  let orbit:View='island',viewingRelief=true
  function fly(view:View,instant=false){
    orbit=view;Object.assign(aim,preset(view))
    aim.yaw+=Math.round((pose.yaw-aim.yaw)/360)*360
    aim.lon+=Math.round((pose.lon-aim.lon)/360)*360
    if(instant)Object.assign(pose,aim)
  }
  function zoom(f:number){
    aim.dist=clamp(aim.dist*f,12,39000)
    if(aim.dist>900)aim.tilt*=.66
  }
  function drag(dx:number,dy:number,pan:boolean){
    if(aim.dist>1350){
      aim.lon-=dx*.18;aim.lat=clamp(aim.lat+dy*.17,-84,84)
    }else if(pan){
      const s=aim.dist*.75/innerHeight/110,a=aim.yaw*rad
      aim.lon+=(-dx*Math.cos(a)+dy*Math.sin(a))*s
      aim.lat+=(-dx*Math.sin(a)-dy*Math.cos(a))*s
    }else{
      aim.yaw-=dx*.24;aim.tilt=clamp(aim.tilt-dy*.16,.02,75)
    }
  }
  function update(t:number,dt:number,override?:Pose & {altitudeM?:number,nearM?:number,fovDeg?:number}){
    const {i,j,f}=bracket(eta.timesS,t)
    if(i!==prev){
      for(let k=0;k<len;k++){
        const a=replay.eta[i*len+k],b=replay.eta[j*len+k],p=k*4
        buffer[p]=a===eta.dryValue?0:T.DataUtils.toHalfFloat(a*eta.scaleM)
        buffer[p+1]=a===eta.dryValue?0:15360
        buffer[p+2]=b===eta.dryValue?0:T.DataUtils.toHalfFloat(b*eta.scaleM)
        buffer[p+3]=b===eta.dryValue?0:15360
      }
      prev=i;wave.needsUpdate=true
    }
    uniforms.fraction.value=f;uniforms.phase.value+=dt
    const ease=1-Math.exp(-dt*7)
    for(const a of ['lon','lat','yaw','tilt'] as const) pose[a]+=ease*(aim[a]-pose[a])
    pose.dist*=Math.pow(aim.dist/pose.dist,ease)
    if(override)Object.assign(pose,override)
    const {lon,lat,dist,yaw,tilt}=pose
    uniforms.distanceKm.value=dist
    uniforms.exaggeration.value=viewingRelief?Math.max(1,4.2*clamp(dist/40,0,1)):1
    const {up,right,north:front}=geoBasis(lon,lat)
    const follow=1-T.MathUtils.smoothstep(dist,4,8.7)
    const altitude=override?.altitudeM??(follow?groundMeters(lon,lat)*follow:0)
    const origin=position(lon,lat,altitude*.001)
    camera.up.copy(front).multiplyScalar(Math.cos(yaw*rad)).addScaledVector(right,-Math.sin(yaw*rad))
    camera.position.copy(origin).addScaledVector(camera.up,-Math.sin(tilt*rad)*dist).addScaledVector(up,Math.cos(tilt*rad)*dist)
    camera.fov=override?.fovDeg??39
    camera.near=override?.nearM===undefined?Math.max(.0003,dist*.005,Math.min(.08,dist*.025)):
      clamp(override.nearM,.03,100)*.001
    camera.far=dist+15000
    camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();camera.lookAt(origin);camera.updateMatrixWorld()
    halo.visible=dist>3200;region.visible=dist<4800
    boundary.visible=uniforms.coverage.value===1||dist>340
    fault.visible=dist<5500
  }
  function project(lon:number,lat:number,h=0){
    const p=position(lon,lat,h),normal=geoBasis(lon,lat).up
    const visible=normal.dot(camera.position.clone().sub(p))>0
    p.project(camera)
    return {x:(p.x+1)*innerWidth/2,y:(1-p.y)*innerHeight/2,visible:visible&&p.z<1&&p.z>0}
  }
  return {scene,camera,pose,fly,zoom,drag,update,project,uniforms,groundMeters,fault,boundary,
    north(){aim.yaw=Math.round(aim.yaw/360)*360},
    reset(){fly(orbit)}, relief(on:boolean){viewingRelief=on}}
}
export type Earth=Awaited<ReturnType<typeof makeEarth>>
