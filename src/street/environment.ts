import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { get } from '../data'
import { createWetSurface } from './wetSurface'

export type Ground = (x:number,z:number)=>number
const cache=new Map<string,Promise<T.Texture>>()
const loader=new T.TextureLoader()
function texture(name:string,srgb=false) {
  if(!cache.has(name))cache.set(name,loader.loadAsync('/street/mats/'+name+'.jpg').then(t=>{
    t.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
    t.anisotropy=8;t.wrapS=t.wrapT=T.RepeatWrapping
    return t
  }))
  return cache.get(name)!
}
async function pbr(name:string,tint=0xffffff,normal=1){
  const [map,normalMap,roughnessMap]=await Promise.all([texture(name+'-diff',true),texture(name+'-normal'),texture(name+'-rough')])
  return new T.MeshStandardMaterial({map,normalMap,roughnessMap,color:tint,normalScale:new T.Vector2(normal,normal)})
}
function batch(scene:T.Scene,geom:T.BufferGeometry,mat:T.Material,transforms:number[][],shadow=true){
  const mesh=new T.InstancedMesh(geom,mat,transforms.length)
  const a=new T.Object3D()
  transforms.forEach(([x,y,z,s=1,h=s,d=s,rot=0],i)=>{
    a.position.set(x,y,z);a.rotation.y=rot;a.scale.set(s,h,d);a.updateMatrix();mesh.setMatrixAt(i,a.matrix)
  })
  mesh.castShadow=shadow;mesh.receiveShadow=true;scene.add(mesh)
  return mesh
}
function plane(scene:T.Scene,mat:T.Material,z0:number,z1:number,y:number,repeat:number){
  const g=new T.PlaneGeometry(490,z1-z0,122,1).rotateX(-Math.PI/2).translate(0,y,(z0+z1)*.5)
  const p=g.attributes.position
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),z=p.getZ(i)
    g.attributes.uv.setXY(i,x/repeat,-z/repeat)
    p.setZ(i,z+streetBend(x))
  }
  const m=new T.Mesh(g,mat);m.receiveShadow=true;scene.add(m)
}
function streetBend(x:number) {
  const lead=Math.max(0,Math.abs(x)-112)
  return -Math.pow(lead/133,1.82)*(x<0?52:34)
}
function bendBeach(x:number,z:number) {
  return z+streetBend(x)*(1-T.MathUtils.smoothstep(z,7,49))
}
function jitter(seed:number){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
function addBackyards(scene:T.Scene,grass:T.MeshStandardMaterial,stone:T.MeshStandardMaterial,wood:T.MeshStandardMaterial) {
  const rng=jitter(53164)
  const ground=new T.PlaneGeometry(346,106,70,24).rotateX(-Math.PI/2).translate(0,0,-67)
  const p=ground.attributes.position
  const shades:number[]=[]
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i)
    const fall=Math.max(T.MathUtils.smoothstep(Math.abs(x),132,172),T.MathUtils.smoothstep(-z,108,120))
    p.setY(i,-.018-fall*10+Math.max(0,-z-30)*.033)
    ground.attributes.uv.setXY(i,x/3.6,z/3.6)
    const patch=.68+.15*Math.sin(x*.25+Math.sin(z*.29))+.10*Math.cos(z*.44)+rng()*.12
    shades.push(patch*1.04,patch*.96,patch*.80)
  }
  ground.setAttribute('color',new T.Float32BufferAttribute(shades,3));ground.computeVertexNormals()
  const lawn=grass.clone()
  lawn.vertexColors=true
  const base=new T.Mesh(ground,lawn)
  base.name='Rear gardens and service lots';base.receiveShadow=true;scene.add(base)

  const lane=new T.PlaneGeometry(272,3.5,68,1).rotateX(-Math.PI/2).translate(0,.018,-26.8)
  const lp=lane.attributes.position
  for(let i=0;i<lp.count;i++){
    const x=lp.getX(i),z=lp.getZ(i)
    const center=-.48*Math.cos(x*.092)+.33*Math.sin(x*.172)
    lp.setZ(i,z+center+(z+26.8)*Math.sin(x*.155)*.10)
    lane.attributes.uv.setXY(i,x/3,z/3)
  }
  const gravel=stone.clone();gravel.color.set('#a18b69')
  const alley=new T.Mesh(lane,gravel)
  alley.name='Rear service lane';alley.receiveShadow=true;scene.add(alley)

  const slab:number[][]=[],walls:number[][]=[],shed:number[][]=[],roofs:number[][]=[],timber:number[][]=[],tanks:number[][]=[]
  const clumps:number[][]=[]
  const tint=[0xc7b798,0xab9a7d,0xd2c4a7,0xa4a88d,0xb49779]
  const tiles=[0x805748,0x8d674e,0x70624e,0x717977,0x99705a]
  for(let i=-12;i<=12;i++){
    const x=i*10.2
    const yardZ=-19.15-rng()*1.2
    if(rng()>.08)slab.push([x+.18,.018,yardZ,5+rng()*3.2,.07,4+rng()*3.1])
    walls.push([x-4.60,.69,yardZ,.19,1.38,5.6+rng()*2.5])
    // These garden boundaries are scenery. Keep the middle of each rear
    // courtyard clear where the solver allows water into the service lane.
    if(i%3!==1)walls.push([x-3.72,.43,-23.25,1.88,.86,.23],[x+3.78,.43,-23.25,1.98,.86,.23])
    const rearZ=-35.3-rng()*9
    const sx=x+(rng()-.5)*3.2
    const sz=rearZ+(rng()-.5)*3.7
    if(i%4!==1){
      const width=2.65+rng()*2,depth=2.75+rng()*1.7,height=1.8+rng()*.7,yaw=(rng()-.5)*.16
      shed.push([sx,height/2,sz,width,height,depth,yaw])
      roofs.push([sx,height-.017,sz,width+.45,.76+rng()*.46,depth+.44,yaw])
      timber.push([sx-.35,.79,sz+depth*.502,.82,1.58,.07,yaw])
      slab.push([sx,.014,sz+depth*.66,width+.53,.06,1.9,yaw])
      if(i%2===0)tanks.push([sx+width*.57,.50,sz-.3,.80,1.05,.80])
    } else {
      const gardenZ=rearZ+4
      for(let j=0;j<4;j++)for(let k=0;k<5;k++){
        const size=.78+rng()*.27
        clumps.push([x-2.65+j*1.6,.018,gardenZ+(k-2)*.98,size,size*.82,size,rng()*6.28])
      }
      walls.push([x,.34,gardenZ-3.15,7.6,.67,.14])
    }
    for(let j=0;j<5;j++){
      const xx=x+(rng()-.5)*8.2,zz=-45-rng()*13
      const scale=1.05+rng()*1.85
      clumps.push([xx,.025,zz,scale,scale*1.12,scale,rng()*6.28])
    }
  }
  const box=new T.BoxGeometry()
  const mortar=stone.clone();mortar.color.set('#e3d5be')
  const plaster=new T.MeshStandardMaterial({color:0xd1c3ad,roughness:.96})
  const pitched=new T.BufferGeometry()
  pitched.setAttribute('position',new T.Float32BufferAttribute([
    -.5,0,.5,.5,0,.5,0,1,.5, -.5,0,-.5,.5,0,-.5,0,1,-.5,
  ],3))
  pitched.setIndex([0,1,2,3,5,4,0,2,5,0,5,3,1,4,5,1,5,2])
  const roofGeometry=pitched.toNonIndexed();roofGeometry.computeVertexNormals()
  const roofing=new T.MeshStandardMaterial({color:0xd8bcab,roughness:.88,side:T.DoubleSide})
  roofing.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 shedSurface;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\nshedSurface=position;')
    shader.fragmentShader='varying vec3 shedSurface;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>',`#include <color_fragment>
      float pitch=shedSurface.z*236.0;
      float rib=cos(pitch)*(1.0-smoothstep(.6,2.5,fwidth(pitch)));
      diffuseColor.rgb*=.91+.13*rib+.066*sin(shedSurface.x*31.+shedSurface.z*46.);`)
  }
  const painted=(mesh:T.InstancedMesh,palette:number[])=>{
    for(let i=0;i<mesh.count;i++)mesh.setColorAt(i,new T.Color(palette[Math.floor(rng()*palette.length)]))
  }
  batch(scene,box,gravel,slab,false)
  painted(batch(scene,box,mortar,walls),tint)
  painted(batch(scene,box,plaster,shed),tint)
  painted(batch(scene,roofGeometry,roofing,roofs),tiles)
  batch(scene,box,wood,timber,false)
  batch(scene,new T.CylinderGeometry(.54,.51,1,10),new T.MeshStandardMaterial({color:0x4a6650,roughness:.7}),tanks)
  return clumps
}

export async function illumination(scene:T.Scene){
  const sky=await new HDRLoader().loadAsync('/street/mats/sky-sky.hdr')
  sky.mapping=T.EquirectangularReflectionMapping
  scene.background=scene.environment=sky
  scene.environmentIntensity=.58;scene.backgroundIntensity=.87
  scene.backgroundRotation.y=scene.environmentRotation.y=1.3
  scene.fog=new T.FogExp2(0xa1bdce,.00134)
  const sun=new T.DirectionalLight(0xffe9c3,3.65)
  sun.castShadow=true
  sun.shadow.mapSize.set(innerWidth<700?2048:4096,innerWidth<700?2048:4096)
  Object.assign(sun.shadow.camera,{left:-38,right:38,top:30,bottom:-30,near:1,far:165})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias=-.00014;sun.shadow.normalBias=.022;sun.shadow.radius=2.1
  scene.add(sun,sun.target,new T.HemisphereLight(0xc4ebff,0xffedcc,.39))
  return (x:number)=>{
    const center=Math.floor(x/6)*6
    sun.position.set(center+21,34,59)
    sun.target.position.set(center,0,4)
  }
}
export async function landscape(scene:T.Scene,ground:Ground) {
  const [road,paving,sand,stone,bark,palm,grass,wood]=await Promise.all([
    pbr('road',0xcec9c2,.65),pbr('walk',0xf4ede2,1.02),pbr('sand',0xfff3d9,.61),pbr('stone',0xf6eddc,.66),
    pbr('bark',0xfff8f0,1.25),new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/street/coconut.glb'),pbr('grass',0x8f9967,.65),pbr('wood')
  ])
  const wetSurface=createWetSurface()
  const curbMaterial=stone.clone()
  const roadPaint=new T.MeshStandardMaterial({color:0xe8e2d0,transparent:true,opacity:.76,roughness:.84})
  wetSurface.shade(road,'asphalt')
  wetSurface.shade(paving,'paving')
  wetSurface.shade(sand,'sand')
  wetSurface.shade(curbMaterial,'concrete')
  wetSurface.shade(roadPaint,'paint')
  // World-space UV coordinates keep a constant texel density on road and walkways.
  plane(scene,road,-3.22,3.22,-.115,4.6)
  plane(scene,paving,3.2,7,0,3.3);plane(scene,paving,-14,-3.2,0,3.3)
  const concrete:number[][]=[],stripe:number[][]=[],curbs:number[][]=[],lamps:number[][]=[],light:number[][]=[],benches:number[][]=[]
  for(let i=-185;i<185;i++){
    const bend=streetBend(i),direction=Math.atan2(streetBend(i-.5)-streetBend(i+.5),1)
    for(const z of [-3.26,3.26])curbs.push([i,-.078,z+bend,1.03,.165,.16,direction])
    for(const z of [-2.96,2.96])if(i%4===0)stripe.push([i,-.1105,z+bend,4.08,.001,.062,direction])
    if(i%7===0)stripe.push([i,-.1105,bend,2.64,.002,.088,direction])
    if(i%17===0) {
      const x=i+7,z=6.49+streetBend(x)
      lamps.push([x,2.55,z,.055,5.1,.055],[x,.24,z,.105,.48,.105],[x,5.09,z-.35,.063,.065,.81],[x,5.09,z-.85,.29,.088,.58])
      light.push([x,5.04,z-.86,.25,.04,.54])
      const b=x+6,edge=streetBend(b)
      for(let k=0;k<6;k++)benches.push([b,.468,5.93+edge+k*.086,2.16,.045,.076])
      for(let k=0;k<4;k++)benches.push([b,.58+k*.095,6.42+edge,2.16,.084,.054])
      for(const ox of [-.82,.82])lamps.push([b+ox,.24,6.18+edge,.078,.48,.45],[b+ox,.60,6.44+edge,.055,.57,.055])
      concrete.push([x,.085,z,.33,.17,.33])
    }
  }
  for(let i=0;i<9;i++)stripe.push([-17,-.108,-2.56+i*.64,2.9,.002,.32])
  const flat=new T.BoxGeometry(),dark=new T.MeshStandardMaterial({color:0x233238,metalness:.52,roughness:.54})
  batch(scene,flat,curbMaterial,[...curbs,...concrete]);batch(scene,flat,dark,lamps).name='Promenade lamps'
  batch(scene,flat,new T.MeshStandardMaterial({color:0xfff6d2,emissive:0xffefd2,emissiveIntensity:.37}),light)
  batch(scene,flat,wood,benches).name='Promenade benches'
  batch(scene,flat,roadPaint,stripe,false)
  const beach=new T.PlaneGeometry(512,80,512,112).rotateX(-Math.PI/2).translate(0,0,47)
  const p=beach.attributes.position
  const c=[]
  const grains=jitter(94549)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),y=ground(x,z)
    const shoreZ=bendBeach(x,z)
    p.setZ(i,shoreZ)
    p.setY(i,y)
    beach.attributes.uv.setXY(i,x/4.8,-shoreZ/4.8)
    const grain=.93+.031*Math.sin(x*.97+z)+.028*grains()
    c.push(grain,grain,grain)
  }
  beach.setAttribute('color',new T.Float32BufferAttribute(c,3));beach.computeVertexNormals()
  sand.vertexColors=true
  const m=new T.Mesh(beach,sand);m.receiveShadow=true;scene.add(m)
  // Preserve the grove placements when the sand mesh changes resolution.
  const rnd=jitter(3331502804)
  const matrixes:number[][]=[],cover:number[][]=[],beds:number[][]=[]
  for(let j=-14;j<=14;j++){
    // Leave the central beach entrance clear along the continuous flight path.
    const offset=(rnd()-.5)*2.7
    const x=j===0?-1.35:j*9.3+2.85+offset,z=7.46+rnd()*.5
    const h=.65+rnd()*.52
    matrixes.push([x,ground(x,z),bendBeach(x,z),h**.6,h,h**.6,rnd()*6.28])
    const companion=x+(j===0?-2.1:2.1)
    if(j%2===1||j%3===0)matrixes.push([companion,ground(companion,z+1.2),bendBeach(companion,z+1.2),.79,.63+rnd()*.33,.79,rnd()*6.3])
    const bend=streetBend(x)
    beds.push([x,.046,6.94+bend,2.88,.14,1.1])
    for(let i=0;i<18;i++){
      const scale=.28+rnd()*.5
      cover.push([x+(rnd()-.5)*2.75,.075,6.6+bend+rnd()*.83,scale,scale*(1+rnd()*.5),scale,rnd()*6.28])
    }
    const bx=x+rnd()*6
    matrixes.push([bx,0,-12.5,.87,1.15+rnd()*.64,.87,rnd()*6.28])
  }
  batch(scene,flat,grass,beds)
  const backyardPlants=addBackyards(scene,grass,stone,wood)
  const breeze=plantGroves(scene,palm.scene,bark,matrixes,[...cover,...backyardPlants])
  return Object.assign((t:number,camera?:T.PerspectiveCamera)=>{
    breeze(t,camera)
    wetSurface.setTime(t)
  },{setFloodDepths:wetSurface.setFloodDepths})
}

function assetGeometry(mesh:T.Mesh) {
  // Meshopt uses node transforms to decode point and normal positions. Bake those once so the
  // instancing and wind shader both work in the authored metres.
  const geometry=mesh.geometry
  for(const name of ['position','normal']) {
    const attr=geometry.getAttribute(name)
    const units=new Float32Array(attr.count*3)
    for(let i=0;i<attr.count;i++) {
      units[i*3]=attr.getX(i);units[i*3+1]=attr.getY(i);units[i*3+2]=attr.getZ(i)
    }
    geometry.setAttribute(name,new T.BufferAttribute(units,3))
  }
  geometry.applyMatrix4(mesh.matrixWorld)
  return geometry
}

function plantGroves(scene:T.Scene,model:T.Group,bark:T.Material,palms:number[][],cover:number[][]) {
  const leaves=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.78})
  const leafDepth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide})
  const time={value:0}
  const wave:T.Material['onBeforeCompile']=shader=>{
    shader.uniforms.breeze=time
    shader.vertexShader='uniform float breeze;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      float crown=smoothstep(6.0,8.2,position.y)*length(position.xz-vec2(1.5,-.04));
      float ground=smoothstep(.18,.65,position.y)*(1.0-smoothstep(1.0,2.5,position.y));
      float strength=crown*.031+ground*.052;
      float phase=instanceMatrix[3].x*.71+instanceMatrix[3].z*.26+breeze*1.23;
      transformed.x+=sin(position.z*1.2+position.y*.48+phase)*strength;
      transformed.z+=cos(position.x*1.2+position.y*.61+phase*.88)*strength*.68;
      transformed.y+=sin(position.x*.94+phase*.72)*strength*.38;`)
  }
  leaves.onBeforeCompile=wave
  leafDepth.onBeforeCompile=wave

  const palmLevels:T.InstancedMesh[][]=[[],[],[]]
  const coverLevels:T.InstancedMesh[][]=[[],[]]
  model.updateMatrixWorld(true)
  model.traverse(object=>{
    if(!(object instanceof T.Mesh))return
    const rank=Number(object.name.match(/LOD(\d)$/)?.[1])
    const groundPlant=object.name.includes('cover')
    const trunk=object.name.includes('bark')
    const levels=groundPlant?coverLevels:palmLevels
    if(!levels[rank])return
    const mesh=new T.InstancedMesh(assetGeometry(object),trunk?bark:leaves,groundPlant?cover.length:palms.length)
    mesh.name=object.name
    mesh.count=0
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.castShadow=rank===0||(!groundPlant&&rank===1)
    mesh.receiveShadow=rank!==2
    if(!trunk)mesh.customDepthMaterial=leafDepth
    levels[rank].push(mesh)
    scene.add(mesh)
  })

  const rng=jitter(29375)
  const tint=(n:number)=>Array.from({length:n},()=>{
    const value=.79+rng()*.32
    return new T.Color().setRGB(value*(.92+rng()*.18),value*(.89+rng()*.18),value*(.81+rng()*.17))
  })
  const palmTints=tint(palms.length),coverTints=tint(cover.length)
  const previous=new T.Vector3(Infinity,Infinity,Infinity)
  const transform=new T.Object3D()
  let previousFov=0
  function assign(
    transforms:number[][],colors:T.Color[],levels:T.InstancedMesh[][],thresholds:number[],point:T.Vector3,zoom:number,
  ) {
    for(const meshes of levels)for(const mesh of meshes)mesh.count=0
    transforms.forEach(([x,y,z,width,height,depth,rotation],index)=>{
      const distance=Math.hypot(x-point.x,y+height*3-point.y,z-point.z)*zoom
      const rank=thresholds.findIndex(threshold=>distance<threshold)
      if(rank<0)return
      transform.position.set(x,y,z);transform.rotation.y=rotation;transform.scale.set(width,height,depth)
      transform.updateMatrix()
      for(const mesh of levels[rank]){
        mesh.setMatrixAt(mesh.count,transform.matrix)
        if(mesh.material===leaves)mesh.setColorAt(mesh.count,colors[index])
        mesh.count++
      }
    })
    for(const meshes of levels)for(const mesh of meshes){
      mesh.visible=mesh.count>0
      if(!mesh.visible)continue
      mesh.instanceMatrix.needsUpdate=true
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true
      mesh.computeBoundingSphere()
    }
  }
  const initial=new T.Vector3(0,1.7,4.4)
  function update(elapsed:number,camera?:T.PerspectiveCamera) {
    time.value=elapsed
    const point=camera?.position??initial
    const fov=camera?.fov??66
    if(previous.distanceToSquared(point)<2.4 && Math.abs(fov-previousFov)<1.3)return
    previous.copy(point)
    previousFov=fov
    const zoom=Math.tan(fov*Math.PI/360)/Math.tan(66*Math.PI/360)
    assign(palms,palmTints,palmLevels,[21,54,Infinity],point,zoom)
    assign(cover,coverTints,coverLevels,[13,93],point,zoom)
  }
  update(0)
  return update
}
function canopyTexture() {
  // Small crossed-card broadleaf trees carry the distant silhouette. Their trunk meets the hill.
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=192
  const ctx=canvas.getContext('2d')!
  const rng=jitter(312831)
  ctx.fillStyle='#665744'
  ctx.beginPath()
  ctx.moveTo(92,190);ctx.lineTo(91,112);ctx.lineTo(98,111);ctx.lineTo(100,190);ctx.closePath();ctx.fill()
  const clusters=[
    [34,109,26,30],[56,79,40,30],[70,53,39,36],[99,42,33,38],[123,52,35,36],
    [139,76,42,33],[158,107,26,29],[102,84,44,31],[93,111,47,40],[127,115,42,28],[61,129,30,25],
  ]
  const palette=['#23432b','#2e5232','#365634','#3c6037','#405f33','#4d6938','#55713c','#607943','#6c8347']
  clusters.sort((a,b)=>b[1]-a[1]).forEach(([x,y,rx,ry])=>{
    ctx.fillStyle='#344f30'
    ctx.beginPath()
    ctx.ellipse(x,y,rx*.66,ry*.67,-.18,0,Math.PI*2);ctx.fill()
    for(let i=0;i<80;i++) {
      const angle=rng()*Math.PI*2
      const r=Math.sqrt(rng())*.95
      const px=x+Math.cos(angle)*rx*r,py=y+Math.sin(angle)*ry*r
      const light=T.MathUtils.clamp(Math.floor(4.5+4*rng()-3.2*(py-y)/ry-.011*(y-65)),0,palette.length-1)
      ctx.fillStyle=palette[light]
      ctx.beginPath()
      ctx.ellipse(px,py,1.9+3.6*rng(),1.28+2.9*rng(),rng()*Math.PI,0,Math.PI*2);ctx.fill()
    }
  })
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}

function forestCoverTexture(){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=768
  const ctx=canvas.getContext('2d')!
  const rng=jitter(43167)
  const size=canvas.width
  ctx.fillStyle='#5a6254'
  ctx.fillRect(0,0,size,size)
  function leaf(x:number,y:number,a:number,b:number,angle:number) {
    ctx.beginPath()
    ctx.ellipse((x+size)%size,(y+size)%size,a,b,angle,0,Math.PI*2);ctx.fill()
    if(x<a) {ctx.beginPath();ctx.ellipse(x+size,y,a,b,angle,0,Math.PI*2);ctx.fill()}
    if(x>size-a) {ctx.beginPath();ctx.ellipse(x-size,y,a,b,angle,0,Math.PI*2);ctx.fill()}
    if(y<a) {ctx.beginPath();ctx.ellipse(x,y+size,a,b,angle,0,Math.PI*2);ctx.fill()}
    if(y>size-a) {ctx.beginPath();ctx.ellipse(x,y-size,a,b,angle,0,Math.PI*2);ctx.fill()}
  }
  const crowns=Array.from({length:5200},()=>[rng()*size,rng()*size,3+rng()**1.8*10,rng()])
  crowns.sort((a,b)=>a[1]-b[1])
  crowns.forEach(([x,y,r,light])=>{
    ctx.fillStyle='#3e483c'
    leaf(x+r*.2,y+r*.25,r*1.15,r*.96,0.8)
    for(let i=0;i<8;i++){
      const a=rng()*Math.PI*2,spread=rng()*.68
      const sun=102+Math.floor(73*light+40*rng()-22*Math.sin(a)*spread)
      ctx.fillStyle=`rgb(${sun-5} ${sun} ${sun-8})`
      leaf(x+r*Math.cos(a)*spread,y+r*Math.sin(a)*spread,r*(.28+rng()*.27),r*(.24+rng()*.26),a)
    }
  })
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.anisotropy=8
  return map
}

function crossedCanopy() {
  const positions:number[]=[],uvs:number[]=[],indices:number[]=[]
  for(let i=0;i<3;i++) {
    const angle=i*Math.PI/3
    const x=Math.cos(angle)*.5,z=Math.sin(angle)*.5
    const k=i*4
    positions.push(-x,0,-z,x,0,z,x,1,z,-x,1,-z)
    uvs.push(0,0,1,0,1,1,0,1)
    indices.push(k,k+1,k+2,k,k+2,k+3)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2))
  g.setIndex(indices)
  return g
}

export async function foothills(scene:T.Scene){
  const [map,buffer,meta,grain,rock]=await Promise.all([
    loader.loadAsync('/bay/ground.jpg'),
    get('/bay/relief.f32').then(r=>r.arrayBuffer()),
    get('/bay/features.json').then(r=>r.json() as Promise<{mesh:[number,number]}>),
    texture('grass-diff',true),
    texture('stone-diff',true),
  ])
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=8
  const [w,h]=meta.mesh
  const bed=new Float32Array(buffer)
  if(w*h!==bed.length||!bed.every(Number.isFinite))throw Error('Rilievo non disponibile')
  const width=3520,depth=3460
  const smooth=T.MathUtils.smoothstep
  function groundHeight(x:number,z:number) {
    const u=T.MathUtils.clamp(x/width+.5,0,1)*(w-1)
    const v=T.MathUtils.clamp(z/depth+.5,0,1)*(h-1)
    const col=Math.min(w-2,Math.floor(u)),row=Math.min(h-2,Math.floor(v))
    const i=row*w+col
    const a=T.MathUtils.lerp(bed[i],bed[i+1],u-col)
    const b=T.MathUtils.lerp(bed[i+w],bed[i+w+1],u-col)
    const measured=T.MathUtils.lerp(a,b,v-row)
    // Set back the contextual hills from the fictional street without changing their horizon profiles.
    const near=smooth(Math.hypot(x,z),167,372)
    const unbroken=Math.max(-19,measured*.63-4.9)
    const fold=(Math.sin(x*.32+Math.sin(z*.27)*1.4)+Math.sin(z*.37-x*.19))*.65
    return unbroken*near-9*(1-near)+fold*near*smooth(unbroken,3,29)
  }
  const grid=320
  const terrain=new T.PlaneGeometry(width,depth,grid,grid).rotateX(-Math.PI/2)
  const p=terrain.attributes.position
  for(let i=0;i<p.count;i++)p.setY(i,groundHeight(p.getX(i),p.getZ(i)))
  terrain.computeVertexNormals()
  function surfaceHeight(x:number,z:number) {
    const u=(x/width+.5)*grid,v=(z/depth+.5)*grid
    const l=Math.floor(u),r=Math.floor(v),s=u-l,t=v-r
    const at=r*(grid+1)+l
    const a=p.getY(at),b=p.getY(at+1),c=p.getY(at+grid+1),d=p.getY(at+grid+2)
    return s+t<1 ? a+(b-a)*s+(c-a)*t : d+(c-d)*(1-s)+(b-d)*(1-t)
  }
  const forestFloor=forestCoverTexture()
  const mat=new T.MeshStandardMaterial({map,roughness:.99,color:0xa0b392})
  mat.onBeforeCompile=shader=>{
    shader.uniforms.forest={value:grain}
    shader.uniforms.cliff={value:rock}
    shader.uniforms.canopyFloor={value:forestFloor}
    shader.vertexShader=`varying vec3 landscapePos; varying float landscapeUp;\n`+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\nlandscapePos=position; landscapeUp=normal.y;')
    shader.fragmentShader=`uniform sampler2D forest; uniform sampler2D cliff; uniform sampler2D canopyFloor;
      varying vec3 landscapePos; varying float landscapeUp;
      float hillHash(vec2 p) {return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float hillNoise(vec2 p) {
        vec2 a=floor(p), b=fract(p); b=b*b*(3.0-2.0*b);
        return mix(mix(hillHash(a),hillHash(a+vec2(1.0,0.0)),b.x),
          mix(hillHash(a+vec2(0.0,1.0)),hillHash(a+vec2(1.0,1.0)),b.x),b.y);
      }
      `+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec2 xz=landscapePos.xz;
      vec3 fine=texture2D(forest,xz*.086+landscapePos.yy*.022).rgb;
      vec3 clusters=texture2D(forest,xz*.023+landscapePos.yy*.016).rgb;
      float patches=hillNoise(xz*.024+hillNoise(xz*.014)*2.4);
      float growth=0.60+1.42*dot(fine,vec3(.25,.64,.11))+1.55*dot(clusters,vec3(.25,.64,.11));
      vec2 warp=vec2(hillNoise(xz*.033),hillNoise(xz*.033+14.2))*.08;
      float canopyGrain=texture2D(canopyFloor,xz*.0126+warp).g;
      float undergrowth=texture2D(canopyFloor,xz*.0191+13.0).g;
      vec3 base=diffuseColor.rgb;
      float watershed=hillNoise(xz*.014+vec2(hillNoise(xz*.028),hillNoise(xz*.027+12.0))*1.8);
      float groves=smoothstep(.26,.71,watershed+.075*patches+.095*landscapePos.y/80.);
      vec3 understory=mix(base*vec3(.96,.96,.68),base*vec3(.64,.86,.56),patches);
      vec3 treetops=base*vec3(.36,.58,.36);
      vec3 forestColor=mix(understory,treetops,groves*.91)*growth;
      forestColor*=.45+1.72*canopyGrain+.77*undergrowth;
      float cliffFace=(1.0-smoothstep(.80,.984,landscapeUp))*smoothstep(-3.0,.5,landscapePos.y)
        *(1.0-smoothstep(8.0,32.0,landscapePos.y+6.0*patches));
      float tideMark=(1.0-smoothstep(0.5,4.5,landscapePos.y))*smoothstep(-3.8,-1.5,landscapePos.y);
      vec3 stoneColor=texture2D(cliff,vec2(xz.x*.16+xz.y*.13,landscapePos.y*.38)).rgb;
      stoneColor=mix(stoneColor*vec3(1.28,1.25,1.12),stoneColor*.64,tideMark);
      diffuseColor.rgb=mix(forestColor,stoneColor,clamp(cliffFace*(.72+.22*patches)+tideMark*.13,0.0,.92));`)
  }
  const hill=new T.Mesh(terrain,mat)
  hill.name='Lombok coastal relief'
  scene.add(hill)
  const rng=jitter(384372)
  const canopy=crossedCanopy()
  const canopyMaterial=new T.MeshBasicMaterial({map:canopyTexture(),side:T.DoubleSide,alphaTest:.53})
  // Interleaved species emit texture silhouettes over the elevation where land supports a canopy.
  for(let cx=-3;cx<=3;cx++)for(let cz=-2;cz<=2;cz++) {
    const grove:number[][]=[]
    for(let i=0;i<800;i++){
      const x=(cx+rng()-.5)*232,z=(cz+rng()-.5)*245
      const y=surfaceHeight(x,z)
      const ravine=Math.sin(x*.018+Math.sin(z*.025)*1.85)+Math.sin(z*.022-x*.012)
      const pocket=Math.sin(x*.056-z*.039+Math.sin(z*.036))*.31
      const vegetation=.045+.91*smooth(ravine+pocket,-.22,.80)*smooth(y,3,25)
      if(y<3.8||rng()>vegetation||Math.hypot(x,z)<192)continue
      const upper=smooth(y,8,37)
      const spread=(1.9+5.1*rng()**1.4)*(.8+.3*upper)
      const tall=spread*(.66+rng()*.79)*(.74+.36*upper)
      grove.push([x,y-.26,z,spread,tall,spread,rng()*Math.PI])
    }
    if(!grove.length)continue
    const trees=batch(scene,canopy,canopyMaterial,grove,false)
    trees.name='Headland broadleaf canopy'
    trees.receiveShadow=false
    for(let i=0;i<grove.length;i++){
      const shade=.78+rng()*.65
      trees.setColorAt(i,new T.Color().setRGB(shade*(.95+rng()*.19),shade*(.95+rng()*.16),shade*(.85+rng()*.26)))
    }
  }
}
