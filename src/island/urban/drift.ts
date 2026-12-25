import * as T from 'three'
import type {Earth} from '../../earth'
import {localFrame} from '../projection'
import {urbanSurfaceAt} from './hydro/depth'

export type DriftStats={afloatLand:number,afloatSea:number,stranded:number,returned:number}
type Tile={offset:number,count:number,x0:number,x1:number,y0:number,y1:number}
type Entry={start:number,frames:number,tracks:number,file:string,tiles?:Tile[]}
type Manifest={schemaVersion:number,bounds:number[],width:number,height:number,durationS:number,
  stepS:number,tracks:number,stats:DriftStats[],chunks:Entry[]}
type Packet={entry:Entry,data:DataView}
type Slot={controller:AbortController,packet?:Packet}
const {clamp,lerp,smoothstep}=T.MathUtils
const path='/island/backwash/'
const bounds=[115.72,-9.095,116.82,-8.14]
const northStep=.955/65535,eastStep=1.1/65535
const maxKm=5.8
const names=['debris_driftwood','debris_fish_crate','debris_roof_sheet']
const heights=[.055,.125,.047]
const sizes=[1.55,1.53,2.13]
const palette=[
  [0x593825,0x755036,0xbb9568,0x87522f,0x785139,0x9c7849],
  [0x297a87,0x5991ac,0x2e5778,0x739997],
  [0x995744,0x775443,0xc07850,0x657477,0xa25b32,0x497873,0x8b927f,0x9b9b90],
].map(set=>set.map(c=>new T.Color(c)))

function fail():never{throw Error('Dati di trasporto dei detriti non validi')}
function valid(v:number){return Number.isSafeInteger(v)&&v>=0}
function validate(m:Manifest){
  if(!m||m.schemaVersion!==1||m.width!==1200||m.height!==1040||m.stepS!==20||
     !valid(m.tracks)||m.tracks>65535||!valid(m.durationS)||!m.durationS||
     !Array.isArray(m.bounds)||bounds.some((n,i)=>n!==m.bounds[i])||
     !Array.isArray(m.chunks)||!m.chunks.length||!Array.isArray(m.stats)||
     m.stats.length!==1+m.durationS/m.stepS)fail()
  let end=0
  for(const e of m.chunks){
    if(!e||!valid(e.tracks)||e.tracks>m.tracks||!valid(e.frames)||e.frames<2||
       e.frames>64||e.start!==end||!/^[-_a-zA-Z0-9]+\.bin\.gz$/.test(e.file))fail()
    if(e.tiles){
      let next=0
      if(!Array.isArray(e.tiles))fail()
      for(const b of e.tiles){
        if(!b||!valid(b.count)||b.offset!==next||![b.x0,b.x1,b.y0,b.y1].every(v=>valid(v)&&v<=65535)||
          b.x0>b.x1||b.y0>b.y1)fail()
        next+=b.count
      }
      if(next!==e.tracks)fail()
    }
    end+=(e.frames-1)*m.stepS
  }
  if(end!==m.durationS||m.stats.some(s=>!s||![s.afloatLand,s.afloatSea,s.stranded,s.returned]
    .every(n=>valid(n)&&n<=m.tracks)))fail()
  return m
}

async function loadPacket(entry:Entry,signal:AbortSignal):Promise<Packet>{
  const res=await fetch(path+entry.file,{signal})
  if(!res.ok)fail()
  let body=await res.arrayBuffer()
  signal.throwIfAborted()
  if(body.byteLength<2)fail()
  if(new DataView(body).getUint16(0)===0x1f8b){
    const stream=new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'),{signal})
    body=await new Response(stream).arrayBuffer()
  }
  signal.throwIfAborted()
  const data=new DataView(body),stride=4+8*entry.frames
  if(data.byteLength!==12+entry.tracks*stride||data.getUint32(0)!==0x42575331||
     data.getUint16(4,true)!==entry.frames||data.getUint16(6,true)!==entry.tracks)fail()
  for(let i=0;i<entry.tracks;i++){
    const p=12+i*stride
    for(let j=0;j<entry.frames;j++)if(data.getUint8(p+11+8*j)>3)fail()
  }
  return {entry,data}
}

// Blender objects have 4–6k triangles apiece. Use inexpensive versions beyond
// the immediate foreground, retaining the same dimensions and centre of mass.
function simpleShape(kind:number){
  if(kind===1)return new T.BoxGeometry(.55,.25,.37)
  if(kind===0){
    const timber=new T.CylinderGeometry(.065,.086,1.154,6).rotateZ(Math.PI/2)
    return timber.scale(1,.72,1.17)
  }
  const panel=new T.PlaneGeometry(.874,.546,1,8).rotateX(-Math.PI/2)
  const p=panel.getAttribute('position')
  for(let k=0;k<p.count;k++)p.setY(k,((k>>1)%2?.025:-.025)+p.getX(k)*p.getZ(k)*.15)
  panel.computeVertexNormals()
  return panel
}

function makeBatch(geometry:T.BufferGeometry,kind:number,near:boolean){
  // Solar shading is also available outside the moving district light rig.
  const material=new T.ShaderMaterial({
    vertexColors:near,side:T.DoubleSide,
    vertexShader:`
      varying vec3 albedo;
      void main(){
        vec3 n=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal);
        float key=dot(n,normalize(vec3(-.63,.66,-.42)));
        albedo=instanceColor*(.56+.62*max(key,0.)+.18*n.y);
        #ifdef USE_COLOR
          albedo*=color;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 albedo;
      void main(){
        gl_FragColor=vec4(albedo,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const capacity=near?12:4096
  const mesh=new T.InstancedMesh(geometry,material,capacity)
  mesh.name=(near?'Blender · ':'')+names[kind]
  mesh.frustumCulled=false
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.setColorAt(0,new T.Color())
  mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
  mesh.count=0
  return mesh
}

async function foreground(signal:AbortSignal){
  const [{GLTFLoader},res]=await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),fetch('/street/debris.glb',{signal})
  ])
  if(!res.ok)fail()
  const model=await new GLTFLoader().parseAsync(await res.arrayBuffer(),'')
  const sources=names.map(name=>model.scene.getObjectByName(name))
  const ok=sources.every(s=>s instanceof T.Mesh&&s.geometry.hasAttribute('color'))
  model.scene.traverse(obj=>{
    if(!(obj instanceof T.Mesh))return
    for(const material of [obj.material].flat())material.dispose()
    if(!ok||!sources.includes(obj))obj.geometry.dispose()
  })
  if(!ok)fail()
  return sources.map((s,i)=>makeBatch((s as T.Mesh).geometry,i,true))
}

function makeFoam(){
  const geometry=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2).translate(-.36,0,0)
  const material=new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:false,uniforms:{clock:{value:0}},
    vertexShader:`
      varying vec2 p;
      varying vec3 profile;
      void main(){
        p=vec2(1.-uv.x,uv.y*2.-1.);
        profile=instanceColor.rgb;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 p;
      varying vec3 profile;
      uniform float clock;
      float rng(vec2 p){
        vec3 q=fract(p.xyx*.1031);
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noise2d(vec2 p){
        vec2 i=floor(p),f=smoothstep(vec2(0.),vec2(1.),fract(p));
        return mix(mix(rng(i),rng(i+vec2(1.,0.)),f.x),mix(rng(i+vec2(0.,1.)),rng(i+1.),f.x),f.y);
      }
      void main(){
        vec2 center=vec2((p.x-.17)*profile.z,p.y*.92);
        float shade=(1.-smoothstep(.13,.58,length(center)))*.43;
        float phase=profile.y*41.+clock*(.43+profile.y*.43);
        float curl=sin(phase+p.x*9.)*.072+sin(phase*1.7+p.x*23.)*.042;
        float edge=abs(abs(p.y+curl)-.09-.63*p.x);
        float froth=(1.-smoothstep(.03,.17+.24*p.x,edge))*(1.-p.x);
        float churn=noise2d(vec2(p.x*19.-phase*3.,p.y*8.+profile.y*29.));
        float foam=froth*profile.x*(.09+.69*churn)*smoothstep(.0,.21,p.x);
        float alpha=foam+shade*(1.-foam);
        if(alpha<.008) discard;
        vec3 c=mix(vec3(.011,.013,.017),vec3(.75,.78,.65),foam/alpha);
        gl_FragColor=vec4(c,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const mesh=new T.InstancedMesh(geometry,material,3072)
  mesh.name='Scie dei detriti'
  mesh.renderOrder=5
  mesh.frustumCulled=false
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.setColorAt(0,new T.Color())
  mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
  mesh.count=0
  return mesh
}

type Mesh=ReturnType<typeof makeBatch>
function disposeBatch(mesh:Mesh){
  mesh.removeFromParent()
  mesh.dispose()
  mesh.geometry.dispose()
  mesh.material.dispose()
}
function upload(mesh:Mesh){
  if(!mesh.count)return
  for(const attribute of [mesh.instanceMatrix,mesh.instanceColor!]){
    attribute.clearUpdateRanges()
    attribute.addUpdateRange(0,mesh.count*attribute.itemSize)
    attribute.needsUpdate=true
  }
}
function numberSeed(n:number){
  const i=Math.imul(n^(n>>>16),0x45d9f3b)
  return (Math.imul(i^(i>>>16),0x45d9f3b)>>>0)/4294967296
}

function createScene(earth:Earth){
  const controller=new AbortController(),{signal}=controller
  const frame=new T.Group()
  frame.name='Detriti · riflusso di Lombok'
  frame.matrixAutoUpdate=false
  const far=names.map((_,i)=>makeBatch(simpleShape(i),i,false)),foam=makeFoam()
  const tint=new T.Color(),body=new T.Object3D()
  let close:Mesh[]=[]
  let loading=false,last='',offsetLon=0,offsetLat=0
  frame.add(...far,foam)
  earth.scene.add(frame)
  const local=()=>{
    const {lon,lat}=earth.pose
    offsetLon=lon;offsetLat=lat
    const site={id:'drift',name:'Lombok',west:lon,south:lat,lon,lat,cols:1,rows:1}
    const {group,point}=localFrame(site,{col:-.5,row:-.5},earth.groundMeters)
    frame.matrix.copy(group.matrix)
    frame.matrixWorldNeedsUpdate=true
    return point
  }
  let point=local()

  return {
    frame,
    update(packet:Packet,t:number,step:number){
      const {dist,lon,lat}=earth.pose
      const {entry,data}=packet
      const key=[t,dist,lon,lat,close.length,earth.scene.getObjectByName('Superficie SWE di Lombok')?.id].join('/')
      frame.visible=true
      if(key===last)return
      last=key
      if(Math.max(Math.abs(offsetLon-lon),Math.abs(offsetLat-lat))>.008)point=local()
      foam.material.uniforms.clock.value=t
      for(const mesh of [...far,...close,foam])mesh.count=0
      const tick=clamp((t-entry.start)/step,0,entry.frames-1)
      const i=Math.min(entry.frames-2,Math.floor(tick))
      const t0=entry.start+i*step,t1=t0+step,stride=4+8*entry.frames
      const centerX=(lon-bounds[0])/eastStep,centerY=(bounds[3]-lat)/northStep
      const radius=Math.min(5600,Math.max(165,dist*1660+70))
      const latScale=northStep*111195,lonScale=eastStep*111195*Math.cos(lat*Math.PI/180)
      const layerFade=1-smoothstep(dist,4,maxKm)
      // Groups are sorted by geography and cover every position of their
      // fragments during the packet. A quick box test skips distant groups.
      const tiles=entry.tiles
      let tile=0
      for(let track=0;track<entry.tracks;track++){
        if(tiles&&tile<tiles.length&&tiles[tile].offset===track){
          const b=tiles[tile++]
          if((centerX-b.x1)*lonScale>radius||(b.x0-centerX)*lonScale>radius||
             (centerY-b.y1)*latScale>radius||(b.y0-centerY)*latScale>radius){
            track+=b.count-1
            continue
          }
        }
        const start=12+track*stride,a=start+4+8*i,b=a+8
        const release=data.getUint16(start+2,true)
        if(t<release)continue
        const stateA=data.getUint8(a+7),stateB=data.getUint8(b+7)
        if(!stateA&&!stateB||!stateB&&t>=t1)continue
        // In the first interval start at the actual release, not at the
        // previous display time, or pieces move before the building gives way.
        const begin=Math.max(t0,release)
        const f=t1>begin?(t-begin)/(t1-begin):1
        const ax=data.getUint16(a,true),bx=data.getUint16(b,true)
        const x=lerp(ax,bx,f),east=(x-centerX)*lonScale
        if(Math.abs(east)>radius)continue
        const ay=data.getUint16(a+2,true),by=data.getUint16(b+2,true)
        const y=lerp(ay,by,f),south=(y-centerY)*latScale
        const r2=east*east+south*south
        if(r2>=radius*radius)continue
        const distance=Math.sqrt(r2)
        const longitude=bounds[0]+x*eastStep,latitude=bounds[3]-y*northStep
        const surface=point((longitude-offsetLon)*1e6,(latitude-offsetLat)*1e6)
        const state=!stateA?stateB:!stateB?stateA:f<.5?stateA:stateB
        const resting=state===3
        const encoded=lerp(data.getInt16(a+4,true),data.getInt16(b+4,true),f)*.01
        const shown=dist<5&&!resting?urbanSurfaceAt(longitude,latitude):0
        const groundOffset=shown!==0?shown:Math.max(0,encoded)
        const id=data.getUint16(start,true),random=numberSeed(id+31)
        const kind=random<.53?0:random<.67?1:2
        const phase=numberSeed(id+41)*Math.PI*2
        const scale=sizes[kind]*(.84+.68*numberSeed(id+67))*layerFade*
          (1-smoothstep(distance,.75*radius,radius))
        // A long timber beam tends to follow the flow more closely than a
        // broken roof panel. These small rotations never move the tracer.
        const shape=numberSeed(id+109)
        const rocking=resting?0:.069*Math.sin((1.5+random*1.25)*t+phase)
        const vertical=heights[kind]*scale*(resting?1:.37)
        surface.y+=groundOffset+vertical+(resting?.05:.134)+rocking*.55
        const yawA=data.getUint8(a+6),yawB=data.getUint8(b+6)
        const angle=-(yawA+(((yawB-yawA+128)&255)-128)*f)*Math.PI/128+
          (kind===0?.67:1.53)*(Math.sin(phase)*.82+(resting?0:.43*Math.cos((.09+shape*.14)*t+phase)))
        const useClose=dist<.18&&distance<100
        if(useClose&&!loading){
          loading=true
          void foreground(signal).then(result=>{
            if(signal.aborted){result.forEach(disposeBatch);return}
            close=result
            frame.add(...result)
          }).catch(()=>{}) // The low-detail meshes remain usable while offline.
        }
        const detailed=useClose&&close[kind]&&close[kind].count<close[kind].instanceMatrix.count
        const mesh=detailed?close[kind]:far[kind]
        if(mesh.count>=mesh.instanceMatrix.count)continue
        body.position.copy(surface)
        body.rotation.set(rocking*1.86,angle,resting?0:.101*Math.cos((1.7+shape)*t+phase),'YXZ')
        body.scale.set(scale*(.87+.37*shape),scale,scale*(.99-.32*shape))
        body.updateMatrix()
        mesh.setMatrixAt(mesh.count,body.matrix)
        if(detailed)tint.setScalar(.82+.48*random)
        else tint.copy(palette[kind][id%palette[kind].length])
        mesh.setColorAt(mesh.count++,tint)

        const dx=(bx-ax)*lonScale,dz=(by-ay)*latScale
        const speed=Math.hypot(dx,dz)/Math.max(t1-begin,.1)
        if(foam.count<foam.instanceMatrix.count){
          body.position.y-=vertical+rocking*.55
          const trail=resting?1.24:1.1+(.12+.21*shape)*Math.min(6,speed)
          body.rotation.set(0,resting?angle:-Math.atan2(dz,dx),0)
          body.scale.set(scale*trail,1,scale*(.49+.47*random))
          body.updateMatrix()
          foam.setMatrixAt(foam.count,body.matrix)
          const wake=resting?0:smoothstep(speed,.36,4.1)
          foam.setColorAt(foam.count++,tint.setRGB(wake,shape,trail))
        }
      }
      for(const mesh of [...far,...close,foam])upload(mesh)
    },
    dispose(){
      controller.abort()
      frame.removeFromParent()
      for(const mesh of [...far,...close,foam])disposeBatch(mesh)
    }
  }
}

// At any given time retain the visible 120 s packet and its successor only.
// The small, island-wide counters remain available even at satellite zoom.
export function createDrift(earth:Earth,notify:(s:string)=>void){
  let manifest:Manifest|undefined,loading=false,warned=false,disposed=false
  let active:AbortController|undefined,scene:ReturnType<typeof createScene>|undefined
  const slots=new Map<Entry,Slot>()
  const warn=(signal:AbortSignal)=>{
    if(signal.aborted||warned)return
    warned=true
    notify('Traiettorie dei detriti non disponibili')
  }
  function start(){
    active=new AbortController()
    if(manifest)return
    const {signal}=active
    loading=true
    void fetch(path+'manifest.json',{signal}).then(async response=>{
      if(!response.ok)fail()
      return validate(await response.json())
    }).then(meta=>{
      if(!signal.aborted)manifest=meta
    }).catch(()=>warn(signal)).finally(()=>{
      if(!signal.aborted)loading=false
    })
  }
  function release(){
    for(const slot of slots.values())slot.controller.abort()
    slots.clear()
    scene?.dispose();scene=undefined
  }
  function stop(){
    active?.abort()
    active=undefined
    loading=warned=false
    release()
  }
  function preload(entry:Entry){
    if(slots.has(entry))return
    const slot:Slot={controller:new AbortController()}
    slots.set(entry,slot)
    const {signal}=slot.controller
    void loadPacket(entry,signal).then(packet=>{
      if(!signal.aborted)slot.packet=packet
    }).catch(()=>warn(signal))
  }
  function update(t:number|null){
    if(disposed)return
    if(t===null||!Number.isFinite(t)){
      if(active)stop()
      return
    }
    if(!active)start()
    if(loading||!manifest||!active)return
    if(!earth.uniforms.hasFine.value||earth.pose.dist>=maxKm){
      if(slots.size||scene)release()
      return
    }
    const time=clamp(t,0,manifest.durationS),entries=manifest.chunks
    let i=0
    while(i+1<entries.length&&entries[i+1].start<=time)i++
    for(const [entry,slot] of slots){
      if(entry!==entries[i]&&entry!==entries[i+1]){
        slot.controller.abort();slots.delete(entry)
      }
    }
    preload(entries[i])
    if(entries[i+1])preload(entries[i+1])
    const packet=slots.get(entries[i])?.packet
    if(!packet){if(scene)scene.frame.visible=false;return}
    scene??=createScene(earth)
    scene.update(packet,time,manifest.stepS)
  }
  function stats(t:number):DriftStats|null{
    if(!active||!manifest||!Number.isFinite(t))return null
    return manifest.stats[Math.floor(clamp(t,0,manifest.durationS)/manifest.stepS)]??null
  }
  return {update,stats,dispose(){disposed=true;stop();manifest=undefined}}
}
