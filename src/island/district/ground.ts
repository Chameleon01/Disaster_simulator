import * as T from 'three'
import type {District,Layer,Road,XZ} from './types'
import {groundMoisture} from './ground/wet'

// All offsets are above the sampled visual terrain in metres. People and
// street furniture use the same levels. Ground geometry never changes the SWE.
const radius=160, gridStep=2.5
const level={soil:.025,road:.11,walk:.21}
const pavement=(width:number)=>width<4?.45:width<=6?1.2:1.8

type Finish='soil'|'road'|'walk'|'curb'
const surfaceNames:Finish[]=['soil','road','walk','curb']

class Surface {
  xyz:number[]=[]
  uv:number[]=[]
  detail:number[]=[]
  faces:number[]=[]
  add(x:number,y:number,z:number,u:number,v:number,a=0,b=0,c=0,d=0){
    const i=this.xyz.length/3
    this.xyz.push(x,y,z);this.uv.push(u,v);this.detail.push(a,b,c,d)
    return i
  }
  quad(a:number,b:number,c:number,d:number){
    this.faces.push(a,b,c,a,c,d)
  }
  build(){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.xyz,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uv,2))
    g.setAttribute('section',new T.Float32BufferAttribute(this.detail,4))
    g.setIndex(this.faces);g.computeVertexNormals()
    return g
  }
}

// The distance to the coast controls sand colour only. Omit the whole quad
// when any corner is outside the land mask, retaining the existing coastline.
function garden(d:District,soil:Surface){
  const n=1+2*radius/gridStep,shore=new Uint8Array(n*n)
  const {x:cx,z:cz}=d.center
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=cx-radius+i*gridStep,z=cz-radius+j*gridStep,k=j*n+i
    const land=d.land(x,z)
    shore[k]=land?20:0
    if(i)shore[k]=Math.min(shore[k],shore[k-1]+1)
    if(j)shore[k]=Math.min(shore[k],shore[k-n]+1)
    soil.add(x,d.ground(x,z)+level.soil,z,(x+d.origin.x)/3.6,(z+d.origin.z)/3.6)
  }
  for(let j=n-1;j>=0;j--)for(let i=n-1;i>=0;i--){
    const k=j*n+i
    if(i+1<n)shore[k]=Math.min(shore[k],shore[k+1]+1)
    if(j+1<n)shore[k]=Math.min(shore[k],shore[k+n]+1)
    soil.detail[k*4]=shore[k]*gridStep
    if(i&&j&&shore[k]&&shore[k-1]&&shore[k-n]&&shore[k-n-1])
      soil.quad(k-n-1,k-1,k,k-n)
  }
}

function normal(a:XZ,b:XZ){
  const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz)
  return {x:-dz/(length||1),z:dx/(length||1),length}
}
function join(a:XZ,b:XZ){
  const scale=Math.min(1.32,1/Math.max(.4,1+a.x*b.x+a.z*b.z))
  return {x:(a.x+b.x)*scale,z:(a.z+b.z)*scale}
}

// A service entrance can terminate in front of a courtyard across a short
// unmapped space. Dress a clear, aligned entrance with paving stones, not a
// continuation of the road markings. This affects the scenic district only.
const aprons=new WeakMap<Road,XZ>()
export function addAccessAprons(d:District){
  const key=(p:XZ)=>Math.round(p.x*10)*65536+Math.round(p.z*10)
  const vertices=new Map<number,number>()
  for(const {line} of d.roads)for(const p of line)vertices.set(key(p),(vertices.get(key(p))??0)+1)
  const additions:Road[]=[]
  for(const {width,line} of d.roads){
    if(width<2.5||width>3.85||line.length<2)continue
    for(const end of [0,line.length-1]){
      const a=line[end],b=line[end===0?1:end-1]
      if(vertices.get(key(a))!==1)continue
      const nx=a.x-b.x,nz=a.z-b.z,len=Math.hypot(nx,nz)
      if(len<1)continue
      let nearest=9.5,dest:XZ|undefined
      for(const road of d.roads){
        if(road.width<=width||road.width>6)continue
        for(let i=1;i<road.line.length-1;i++){
          const p=road.line[i],dx=p.x-a.x,dz=p.z-a.z,dist=Math.hypot(dx,dz)
          if(dist<=road.width/2||dist>=nearest||(nx*dx+nz*dz)<.96*dist*len)continue
          const branch=road.line[i+1],previous=road.line[i-1]
          const across=(q:XZ)=>Math.abs((q.x-p.x)*dx+(q.z-p.z)*dz)<.62*dist*Math.hypot(q.x-p.x,q.z-p.z)
          if(!across(branch)&&!across(previous))continue
          nearest=dist;dest=p
        }
      }
      if(!dest)continue
      const dx=(dest.x-a.x)/nearest,dz=(dest.z-a.z)/nearest
      let clear=true
      for(let j=0;j<=10&&clear;j++){
        const x=a.x+dx*j*nearest/10,z=a.z+dz*j*nearest/10,r=width*.5
        if(!d.land(x,z)||!d.land(x-r*dz,z+r*dx)||!d.land(x+r*dz,z-r*dx)||d.occupied(x,z,r+.1))clear=false
      }
      if(clear){
        const entry={width,line:[a,dest]}
        // Match the original road's last cross-section exactly, including
        // small differences in direction that would leave a triangular hole.
        aprons.set(entry,normal(b,a));additions.push(entry)
      }
    }
  }
  d.roads.push(...additions)
}

// Only mark junctions where the mapped ways actually share a vertex.
// This also leaves bridges over unrelated ways free of zebra stripes.
function junctions(d:District){
  const key=(p:XZ)=>Math.round(p.x*10)*65536+Math.round(p.z*10)
  const nodes=new Map<number,{degree:number,width:number}>()
  for(const road of d.roads){
    if(aprons.has(road))continue
    const {line,width}=road
    for(let i=0;i<line.length;i++){
      const id=key(line[i]),v=nodes.get(id)??{degree:0,width:0}
      v.degree+=i===0||i===line.length-1?1:2
      v.width=Math.max(v.width,width)
      nodes.set(id,v)
    }
  }
  return (p:XZ)=>{
    const v=nodes.get(key(p))
    return v&&v.degree>=3?v.width:0
  }
}

function streets(d:District,surfaces:Record<Finish,Surface>){
  const junction=junctions(d)
  for(const road of d.roads){
    const {line,width}=road,half=width/2,sidewalk=pavement(width),apron=aprons.get(road)
    if(line.length<2||!(width>0))continue
    const lineNormals=line.slice(1).map((b,i)=>normal(line[i],b))
    const turns:{at:number,edge:number}[]=[]
    const tangent=lineNormals.find(n=>n.length>.02)
    if(!tangent)continue
    const phase=((line[0].x+d.origin.x)*tangent.z-(line[0].z+d.origin.z)*tangent.x)%2100
    let length=0
    for(let i=0;i<line.length;i++){
      const cross=junction(line[i])
      if(cross)turns.push({at:length,edge:cross*.54})
      if(lineNormals[i])length+=lineNormals[i].length
    }
    // Carry the texture phase in the stable metric frame. Wider streets
    // take precedence at crossings by a few mm to avoid equal-depth faces.
    const grade=level.road+T.MathUtils.clamp((width-5)*.001,-.004,.006)
    length=0
    for(let i=0;i<lineNormals.length;i++){
      const n=lineNormals[i],a=line[i],b=line[i+1]
      if(!(n.length>.02))continue
      // A way in a large tile can run far beyond the neighbourhood.
      const limit=radius+half+sidewalk
      if(Math.max(a.x,b.x)<d.center.x-limit||Math.min(a.x,b.x)>d.center.x+limit||
         Math.max(a.z,b.z)<d.center.z-limit||Math.min(a.z,b.z)>d.center.z+limit){
        length+=n.length;continue
      }
      const l=apron??(i&&lineNormals[i-1].length>.02?join(n,lineNormals[i-1]):n)
      const r=lineNormals[i+1]?.length>.02?join(n,lineNormals[i+1]):n
      const count=Math.ceil(n.length/2.25)
      let previous:number[]=[]
      for(let j=0;j<=count;j++){
        const f=j/count,x=a.x+f*(b.x-a.x),z=a.z+f*(b.z-a.z)
        if(Math.max(Math.abs(x-d.center.x),Math.abs(z-d.center.z))>limit){
          previous=[];continue
        }
        const normalX=l.x+(r.x-l.x)*f,normalZ=l.z+(r.z-l.z)*f
        const along=length+f*n.length
        let distance=30
        for(const turn of turns)distance=Math.min(distance,Math.abs(turn.at-along)-turn.edge)
        const sample=(offset:number)=>{
          const px=x+normalX*offset,pz=z+normalZ*offset
          return {x:px,z:pz,h:d.ground(px,pz),dry:d.land(px,pz),offset}
        }
        const current:number[]=[]
        function ribbon(surface:Surface,start:ReturnType<typeof sample>,end:ReturnType<typeof sample>,
                        startHeight:number,endHeight:number,repeat:number){
          const slot=current.length
          if(!start.dry||!end.dry){current.push(-1);return}
          const push=(p:typeof start,height:number)=>{
            const roadSurface=surface===surfaces.road
            const u=roadSurface?p.x+d.origin.x:p.offset+(start===end?height:0)
            const v=roadSurface?p.z+d.origin.z:along+phase
            return surface.add(p.x,p.h+height,p.z,u/repeat,v/repeat,p.offset,along+phase,apron?-width:width,distance)
          }
          const vertex=push(start,startHeight)
          push(end,endHeight)
          if(previous[slot]>=0)surface.quad(previous[slot],previous[slot]+1,vertex+1,vertex)
          current.push(vertex)
        }
        if(apron){
          ribbon(surfaces.walk,sample(-half),sample(half),.095,.095,3.3)
          previous=current
          continue
        }
        const middle=sample(0)
        for(const sign of [-1,1]){
          const edge=sample(sign*half),lip=sample(sign*(half+.16)),outer=sample(sign*(half+sidewalk))
          ribbon(surfaces.road,sign<0?edge:middle,sign<0?middle:edge,grade,grade,4.6)
          ribbon(surfaces.curb,edge,edge,level.road-.04,level.walk,1.9)
          ribbon(surfaces.curb,edge,lip,level.walk,level.walk,1.9)
          ribbon(surfaces.walk,lip,outer,level.walk,level.walk,3.3)
          ribbon(surfaces.curb,outer,outer,level.walk,0,1.9)
        }
        previous=current
      }
      length+=n.length
    }
  }
}

export function groundGeometry(d:District){
  const surfaces={soil:new Surface(),road:new Surface(),walk:new Surface(),curb:new Surface()}
  garden(d,surfaces.soil)
  streets(d,surfaces)
  return surfaces
}

// A light local contact pass complements the moving shadow camera. Alpha is
// coverage, RG hold the time the projected eaves start falling (1/8 sec,
// sufficient for the full two-hour scenario and a sentinel for intact houses).
// Drawing later events last preserves shade in overlapping projections.
const shadowTicks=8
function mask(d:District,roads:boolean){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=innerWidth<750?512:1024
  const ctx=canvas.getContext('2d')!
  const k=canvas.width/(2*radius)
  ctx.setTransform(k,0,0,k,(radius-d.center.x)*k,(radius-d.center.z)*k)
  if(roads){
    // Composite independent greyscale fields into one atlas. Red cuts kerbs
    // at crossings, green is proximity to foundations, blue grades shoulders.
    ctx.fillStyle='#000';ctx.fillRect(d.center.x-radius,d.center.z-radius,2*radius,2*radius)
    ctx.globalCompositeOperation='lighten'
    ctx.lineCap='round';ctx.lineJoin='round'
    const walls=new Path2D()
    for(const {ring} of d.houses){
      if(!ring.length)continue
      walls.moveTo(ring[0].x,ring[0].z)
      for(const p of ring)walls.lineTo(p.x,p.z)
      walls.closePath()
    }
    for(const [width,weight] of [[5,37],[3.2,74],[2,120],[1.15,181],[.52,255]]){
      ctx.lineWidth=width;ctx.strokeStyle='rgb(0,'+weight+',0)';ctx.stroke(walls)
    }
    const ways=new Map<number,Path2D>()
    for(const {line,width} of d.roads){
      if(line.length<2)continue
      const way=ways.get(width)??new Path2D()
      way.moveTo(line[0].x,line[0].z)
      for(const p of line)way.lineTo(p.x,p.z)
      ways.set(width,way)
    }
    for(const [width,way] of ways){
      const border=width+2*pavement(width)
      ctx.strokeStyle='#00004e';ctx.lineWidth=border+3;ctx.stroke(way)
      ctx.strokeStyle='#0000c2';ctx.lineWidth=border+1;ctx.stroke(way)
      ctx.strokeStyle='#ff00ff'
      ctx.lineWidth=Math.max(.2,width-.08)
      ctx.stroke(way)
    }
  }else{
    for(const h of d.houses.slice().sort((a,b)=>a.onset-b.onset)){
      if(h.ring.length<3)continue
      const time=Math.min(65535,Math.round(h.onset*shadowTicks))
      const height=Math.min(45,h.height-h.roofRise*.5)
      const dx=height*.63/.66,dz=height*.42/.66
      ctx.fillStyle='rgb('+(time>>8)+','+(time&255)+',0)'
      ctx.beginPath()
      for(const p of h.ring)ctx.lineTo(p.x+dx,p.z+dz)
      ctx.closePath();ctx.fill()
      for(let i=0;i<h.ring.length;i++){
        const a=h.ring[i],b=h.ring[(i+1)%h.ring.length]
        ctx.beginPath();ctx.moveTo(a.x,a.z);ctx.lineTo(b.x,b.z)
        ctx.lineTo(b.x+dx,b.z+dz);ctx.lineTo(a.x+dx,a.z+dz)
        ctx.closePath();ctx.fill()
      }
      ctx.beginPath()
      for(const p of h.ring)ctx.lineTo(p.x,p.z)
      ctx.closePath()
      ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=.52;ctx.stroke()
    }
  }
  const texture=new T.CanvasTexture(canvas)
  texture.flipY=false;texture.premultiplyAlpha=true
  return texture
}

// Share a single set of reduced, mipmapped Poly Haven maps between patches.
// The browser releases the GPU allocation after leaving close-up mode.
const files=['road-diff','road-normal','walk-diff','walk-normal','stone-diff','grass-diff','sand-diff']
const cache=new Map<string,Promise<T.Texture>>()
let users=0,timer:ReturnType<typeof setTimeout>|undefined
async function readImage(file:string){
  const response=await fetch('/street/mats/'+file+'.jpg')
  if(!response.ok)throw Error('Materiale del quartiere mancante · '+file)
  const size=innerWidth<750?512:1024
  const bitmap=await createImageBitmap(await response.blob(),{
    resizeWidth:size,resizeHeight:size,resizeQuality:'high',imageOrientation:'flipY',
  })
  const texture=new T.Texture(bitmap)
  texture.wrapS=texture.wrapT=T.RepeatWrapping
  texture.anisotropy=4;texture.needsUpdate=true
  if(file.endsWith('-diff'))texture.colorSpace=T.SRGBColorSpace
  return texture
}
async function acquire(){
  users++;clearTimeout(timer)
  return Promise.all(files.map(name=>{
    if(!cache.has(name))cache.set(name,readImage(name))
    return cache.get(name)!
  }))
}
function release(){
  if(--users)return
  timer=setTimeout(()=>{
    for(const image of cache.values())void image.then(t=>{t.dispose();t.image.close()}).catch(()=>{})
    cache.clear()
  },20_000)
}

const paint:Record<Finish,string>={
  soil:`
    vec2 q=vMapUv;
    float lo=patchNoise(q*.43);
    float mid=patchNoise(q*1.21);
    float variation=1.22*lo+.78*mid-1.;
    float sandDist=p.x+variation*8.+(grit-.5)*3.5;
    float beach=1.-smoothstep(11.,35.,sandDist);
    float wash=1.-smoothstep(3.,12.,sandDist);
    vec3 turf=diffuseColor.rgb*mix(vec3(.48,.68,.31),vec3(.73,.55,.33),lo*lo);
    turf*=.94+.3*variation;
    vec3 sand=texture2D(sandMap,q*.84).rgb*vec3(1.84,1.74,1.51);
    float ripples=sin((q.x+.19*q.y)*91.+12.*mid);
    sand*=1.+.071*ripples*(1.-smoothstep(.009,.045,length(fwidth(q))))+.18*variation;
    sand=mix(sand,sand*vec3(.56,.58,.54),wash);
    vec3 dust=mix(turf,sand*vec3(.98,.88,.73),.68);
    float track=smoothstep(.13,.76,max(edges.g*1.52,edges.b)+.5*(grit-.5)+variation*.21);
    diffuseColor.rgb=mix(mix(turf,dust,track),sand,beach);
    diffuseColor.rgb*=1.-.16*edges.b;
  `,
  road:`
    // Break up the scans' repeating fissures with a second rotated patch.
    vec2 roadUV=vMapUv;
    float worn=patchNoise(roadUV*.83);
    float jointNoise=patchNoise(roadUV*2.4);
    vec2 rotated=mat2(.6,.8,-.8,.6)*roadUV*.78;
    vec3 repair=texture2D(map,rotated).rgb;
    float seam=worn+.16*jointNoise;
    diffuseColor.rgb=mix(diffuseColor.rgb,repair*.79,smoothstep(.52,.68,seam));
    diffuseColor.rgb*=1.-.24*(1.-smoothstep(.008,.029,abs(seam-.6)));
    float footprint=max(fwidth(p.x),.008);
    float stripe=1.-smoothstep(.03,.064+footprint*.55,abs(p.x));
    float dash=mod(p.y,7.);
    stripe*=smoothstep(.0,.11,dash)*(1.-smoothstep(2.6,2.74,dash));
    float margin=abs(abs(p.x)-p.z*.5+.27);
    float edge=1.-smoothstep(.020,.039+.6*footprint,margin);
    float tires=abs(abs(p.x)-p.z*.26)-.73;
    float soot=exp(-tires*tires*13.);
    float roadPatch=sin(p.x*1.71+sin(.41*p.y))*sin(.23*p.y);
    float weather=smoothstep(.065,.21,diffuseColor.r);
    diffuseColor.rgb*=vec3(.71,.75,.79)*(1.+roadPatch*.13-soot*.19+.15*grit);
    float curbDist=p.z*.5-abs(p.x);
    float shoulder=1.-smoothstep(.125,.49,curbDist+grit*.13);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.107,.086,.061)*(.48+grit),.62*shoulder);
    diffuseColor.rgb*=.67+.33*smoothstep(.025,.18,curbDist);
    // Recessed iron gratings sit inside the gutter and stop before junctions.
    float drainY=abs(mod(p.y+step(0.,p.x)*7.7,22.)-11.);
    float drainEdge=max(drainY-.35,abs(curbDist-.235)-.184);
    float grate=(1.-smoothstep(-.012,.012+footprint*.5,drainEdge))*step(3.,p.z)*step(.4,p.w);
    float ribs=abs(fract(drainY*13.)-.5);
    float slots=smoothstep(.04,.075,-drainEdge)*(1.-smoothstep(.17,.26+footprint*2.,ribs));
    vec3 iron=vec3(.068,.071,.065)*(.75+.4*grit)*(1.-.93*slots);
    diffuseColor.rgb=mix(diffuseColor.rgb,iron,grate);
    float lane=step(5.65,p.z)*max(stripe*smoothstep(3.50,3.62,p.w),edge)*min(1.,.10/footprint)*smoothstep(.05,.4,p.w);
    float stripes=abs(fract(p.x/.64)-.5);
    float zebra=(1.-smoothstep(.18,.23+footprint,stripes))*min(1.,.13/footprint);
    zebra*=step(6.,p.z)*smoothstep(.78,.95,p.w)*(1.-smoothstep(3.20,3.32,p.w))*smoothstep(.28,.43,p.z*.5-abs(p.x));
    float lines=max(zebra,lane);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.72,.69,.59),lines*(.52+.3*weather+.17*grit)*(1.-grate));
  `,
  walk:`
    if(p.z>0.&&edges.r>.65)discard;
    float band=abs(fract((p.y+p.x*.52)*.18)-.5);
    float stripe=1.-smoothstep(.054,.061+fwidth(band)*.5,band);
    float curb=1.-smoothstep(.24,.41,abs(p.x)-p.z*.5);
    vec3 tint=mix(vec3(1.46,1.48,1.39),vec3(1.16,.44,.32),stripe*step(3.,p.z));
    float grout=abs(fract(p.y*1.33)-.5);
    float apronJoint=(1.-smoothstep(.008,.019+fwidth(grout),grout))*step(p.z,0.);
    diffuseColor.rgb*=tint*(.86+.27*grit-.2*curb-.34*apronJoint);
  `,
  curb:`
    if(edges.r>.65)discard;
    float joint=abs(fract(p.y)-.5);
    diffuseColor.rgb*=vec3(1.55,1.52,1.42)*(.85+.3*grit-.57*(1.-smoothstep(.0,.024+fwidth(joint)*.35,joint)));
  `,
}

export async function createGround(d:District):Promise<Layer>{
  const objects:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]=[]
  const clock={value:0}
  const masks:T.CanvasTexture[]=[]
  const moisture=groundMoisture(d,radius,d.site==='mega'||d.site==='lombok'?32:56)
  function dispose(){
    for(const mesh of objects){mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose()}
    for(const tex of masks)tex.dispose()
    moisture.dispose()
    release()
  }
  try{
    const [road,rn,walk,wn,curb,soil,sand]=await acquire()
    d.signal.throwIfAborted()
    const diffuse={road,walk,curb,soil}
    const data=groundGeometry(d)
    const contact=mask(d,false),paved=mask(d,true)
    masks.push(contact,paved)
    for(const finish of surfaceNames){
      if(!data[finish].faces.length)continue
      // Kuta's road layer uses a larger depth bias than the regional one.
      // Keep a fractional pixel in reserve at grazing angles, where its
      // coarser triangles can otherwise cut through the finer street.
      const bayPaving=d.bay&&finish!=='soil'
      const mat=new T.MeshStandardMaterial({
        map:diffuse[finish],roughness:.93,side:T.DoubleSide,
        normalMap:finish==='road'?rn:finish==='walk'?wn:null,
        normalScale:new T.Vector2(.48,.48),polygonOffset:true,
        polygonOffsetFactor:bayPaving?-2.24:-1,polygonOffsetUnits:bayPaving?-10:-2,
      })
      mat.customProgramCacheKey=()=> 'district-ground/'+finish
      mat.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,{
          groundClock:clock,contactMap:{value:contact},sandMap:{value:sand},paved:{value:paved},
          moistureMap:{value:moisture.texture},
          districtCenter:{value:new T.Vector2(d.center.x,d.center.z)},
        })
        shader.vertexShader='attribute vec4 section; varying vec4 streetSection; varying vec2 districtUV; uniform vec2 districtCenter;\n'+
          shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
          streetSection=section;
          districtUV=(position.xz-districtCenter)/${(radius*2).toFixed(1)}+.5;`)
        shader.fragmentShader=`
          varying vec4 streetSection;varying vec2 districtUV;
          uniform sampler2D contactMap,sandMap,paved,moistureMap;
          uniform float groundClock;
          float patchHash(vec2 p){
            vec3 r=fract(p.xyx*vec3(.1031,.103,.0973));
            r+=dot(r,r.yzx+33.33);
            return fract((r.x+r.y)*r.z);
          }
          float patchNoise(vec2 p){
            vec2 i=floor(p),u=fract(p);
            u=u*u*(3.-2.*u);
            return mix(mix(patchHash(i),patchHash(i+vec2(1.,0.)),u.x),
              mix(patchHash(i+vec2(0.,1.)),patchHash(i+vec2(1.)),u.x),u.y);
          }
        `+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
          vec4 p=streetSection;
          vec2 edgeUv=abs(districtUV-.5);
          float distanceEdge=max(edgeUv.x,edgeUv.y);
          if(distanceEdge>.499)discard;
          if(distanceEdge>.418){
            float fade=smoothstep(.418,.499,distanceEdge);
            float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
            if(fade>grain)discard;
          }
          vec3 edges=texture2D(paved,districtUV).rgb;
          float grit=patchNoise(vMapUv*10.);
          ${paint[finish]}
          vec4 shadowData=texture2D(contactMap,districtUV);
          float fall=dot(shadowData.rg,vec2(256.,1.))*(255./${shadowTicks}.)/max(.001,shadowData.a);
          float shade=shadowData.a*(1.-smoothstep(.22,3.75,groundClock-fall));
          diffuseColor.rgb*=mix(vec3(1.),vec3(.66,.70,.78),shade);
          diffuseColor.rgb*=1.-.38*edges.g*edges.g;
          vec2 film=texture2D(moistureMap,districtUV).rg;
          float saturation=max(film.x,film.y*.88);
          float damp=smoothstep(.01,.76,saturation*(.74+.46*grit));
          float stain=smoothstep(.09,.42,film.y)*(1.-smoothstep(.13,.61,film.x));
          diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.88,.69,.52),stain);
          diffuseColor.rgb*=mix(vec3(1.),vec3(.44,.51,.58),damp);
        `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          roughnessFactor=mix(roughnessFactor,.23+.16*grit,damp);
        `).replace('#include <opaque_fragment>',`
          // Diffuse sky reflection from the damp film, strongest at grazing angles.
          float incidence=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          float glint=pow(1.-incidence,3.);
          outgoingLight+=vec3(.18,.28,.39)*damp*glint*(1.-.75*shade);
          #include <opaque_fragment>
        `)
      }
      const mesh=new T.Mesh(data[finish].build(),mat)
      mesh.name='Quartiere · '+finish;mesh.receiveShadow=true
      objects.push(mesh);d.root.add(mesh)
    }
    return {update(t){clock.value=t;moisture.update(t)},dispose}
  }catch(error){
    dispose();throw error
  }
}
