import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {annotateProp,propMaterial} from './propMaterial'
import {traceProp} from './transport'
import type {Fixture} from './shops'
import { palmLocations } from './palms'
import type { District, XZ } from './types'

type Kind='lamp'|'bench'|'cart'|'scooter'|'surf'|'parasol'|'lounger'|'table'|'boat'
const files:Record<Kind,string[]>={
  lamp:['lamp'],bench:['bench'],cart:['cart-coconut','cart-juice'],
  scooter:['scooter-mint','scooter-coral','scooter-gold'],surf:['surf-rack'],
  parasol:['parasol-blue','parasol-orange','parasol-green','parasol-gold'],
  lounger:['lounger-orange','lounger-blue'],table:['beach-table'],boat:['outrigger-blue','outrigger-green'],
}
type Item=XZ & {kind:Kind,file:string,yaw:number,lift:number,phase:number}
type Strip={a:XZ,dx:number,dz:number,length:number,width:number}
const {smoothstep,clamp}=T.MathUtils
const squared=(a:XZ,b:XZ)=>(a.x-b.x)**2+(a.z-b.z)**2
const tau=Math.PI*2
function seedAt(d:District,p:XZ){
  const x=Math.round((p.x+d.origin.x)*2),z=Math.round((p.z+d.origin.z)*2)
  let h=Math.imul(x,0x85ebca6b)^Math.imul(z,0xc2b2ae35)
  h=Math.imul(h^(h>>>16),0x7feb352d)
  return (h^(h>>>15))>>>0
}
function distanceAlong(r:Strip,p:XZ){
  return clamp((p.x-r.a.x)*r.dx+(p.z-r.a.z)*r.dz,0,r.length)
}
function distanceSq(r:Strip,p:XZ){
  const along=distanceAlong(r,p)
  return (p.x-r.a.x-along*r.dx)**2+(p.z-r.a.z-along*r.dz)**2
}
function strips(d:District){
  const lines:Strip[]=[]
  for(const {line,width} of d.roads)for(let i=1;i<line.length;i++){
    const a=line[i-1],b=line[i],length=Math.hypot(b.x-a.x,b.z-a.z)
    if(length<.02)continue
    const r={a,dx:(b.x-a.x)/length,dz:(b.z-a.z)/length,length,width}
    if(distanceSq(r,d.center)<165**2)lines.push(r)
  }
  return lines
}

const layouts=new WeakMap<District,Item[]>()
const footprint:Record<Kind,[number,number]>={
  lamp:[.1,.1],bench:[.97,.29],scooter:[.31,.87],cart:[.7,.69],surf:[.83,.37],
  parasol:[.08,.08],lounger:[.37,.92],table:[.27,.27],boat:[1.28,2.29],
}

/** Occupancy on the dry street, in the same frame as the pedestrian paths. */
export function furnitureOccupied(d:District,x:number,z:number,margin=0){
  const items=layouts.get(d)
  if(!items)return false
  for(const p of items){
    const dx=x-p.x,dz=z-p.z
    if(Math.abs(dx)>2.7+margin||Math.abs(dz)>2.7+margin)continue
    const c=Math.cos(p.yaw),s=Math.sin(p.yaw)
    const [w,l]=footprint[p.kind]
    if(Math.abs(dx*c-dz*s)<w+margin&&Math.abs(dx*s+dz*c)<l+margin)return true
  }
  return false
}

// The props illustrate street life. The OSM roads and outlines set their placement.
// Every position is determined in the ground frame, never in screen space.
export function furnitureLayout(d:District):Item[]{
  const previous=layouts.get(d)
  if(previous)return previous
  const roads=strips(d)
  const trees=palmLocations(d)
  const items:Item[]=[]
  const occupied:{p:XZ,r:number}[]=[]
  const free=(p:XZ,r:number,owner?:Strip)=>{
    if(!d.land(p.x,p.z)||d.occupied(p.x,p.z,r+.25))return false
    if(occupied.some(o=>squared(p,o.p)<(o.r+r+.17)**2))return false
    if(trees.some(o=>squared(p,o)<(r+.52)**2))return false
    if(roads.some(o=>o!==owner&&distanceSq(o,p)<(.5*o.width+Math.min(r,owner ? .52 : r))**2))return false
    const rise=Math.hypot(d.ground(p.x+r,p.z)-d.ground(p.x-r,p.z),
      d.ground(p.x,p.z+r)-d.ground(p.x,p.z-r))
    if(rise>.32*r)return false
    occupied.push({p,r})
    return true
  }
  function place(kind:Kind,p:XZ,yaw:number,lift:number,seed=seedAt(d,p)){
    const options=files[kind]
    items.push({kind,file:options[seed%options.length],...p,yaw,lift,phase:seed/4294967296*tau})
  }

  const candidates:{r:Strip,p:XZ,side:number,seed:number}[]=[]
  for(const r of roads){
    if(r.width<3||r.length<1.5)continue
    const closest=distanceAlong(r,d.center)
    const start=Math.max(0,Math.ceil((closest-134)/5.3))
    for(let j=start;j*5.3<Math.min(closest+134,r.length-.7);j++){
      const along=Math.min(1.7+j*5.3,r.length-.5)
      const p={x:r.a.x+along*r.dx,z:r.a.z+along*r.dz}
      if(squared(p,d.center)>130**2)continue
      const seed=seedAt(d,p)
      candidates.push({r,p,side:(seed&2)?-1:1,seed})
    }
  }
  candidates.sort((a,b)=>squared(a.p,d.center)-squared(b.p,d.center))
  let scooters=0,benches=0,lamps=0,carts=0
  for(const {r,p,side,seed} of candidates){
    const width=r.width,curb=width<4?.28:width>6?1.03:.69
    const tangent=Math.atan2(r.dx,r.dz)
    const along=(offset:number,sign:number,shift=0)=>({
      x:p.x+r.dz*sign*(width*.5+offset)+r.dx*shift,
      z:p.z-r.dx*sign*(width*.5+offset)+r.dz*shift,
    })
    for(const sign of [side,-side]){
      const s=(sign===side?seed:Math.imul(seed^777,2654435761))>>>0
      const facing=tangent-sign*Math.PI/2
      const stagger=(s%29-14)*.009
      const q=along(curb,sign)
      if(lamps<24&&(width<4||s%6===3||lamps===0&&scooters>0&&s%2===0)&&
        !items.some(o=>o.kind==='lamp'&&squared(o,q)<16**2)&&free(q,.19,r)){
        place('lamp',q,facing,.21);lamps++;continue
      }
      if(width<4)continue
      if(carts<3&&(s%5===0||carts===0&&scooters>=2)&&
        !items.some(o=>o.kind==='cart'&&squared(o,q)<18**2)&&free(q,.93,r)){
        place('cart',q,facing+stagger,.215);carts++;continue
      }
      if(benches<10&&s%5===1&&!items.some(o=>o.kind==='bench'&&squared(o,q)<14**2)&&free(q,1.07,r)){
        place('bench',q,facing,.21);benches++;continue
      }
      if(scooters<7&&s%3!==0&&!items.some(o=>o.kind==='scooter'&&squared(o,q)<12**2)&&free(q,.98,r)){
        const yaw=tangent+((s&32)?Math.PI:0)+stagger
        place('scooter',q,yaw,.215);scooters++
        const pair=along(curb,sign,2.29)
        if(scooters<7&&s%4!==1&&r.length-distanceAlong(r,p)>3&&free(pair,.98,r)){
          place('scooter',pair,yaw+.11,.215);scooters++
        }
      }
    }
    if(scooters>=7&&benches>=10&&lamps>=24&&carts>=3)break
  }

  // Search a world-anchored lattice for land/sea crossings. Require a
  // shallow slope, clear sight of open water and space away from the road.
  const beaches:{p:XZ,yaw:number}[]=[]
  const step=9
  const startX=Math.ceil((d.center.x+d.origin.x-112)/step)*step-d.origin.x
  const startZ=Math.ceil((d.center.z+d.origin.z-112)/step)*step-d.origin.z
  for(let x=startX;x<d.center.x+112;x+=step)for(let z=startZ;z<d.center.z+112;z+=step){
    const inside=d.land(x,z)
    for(const [dx,dz] of [[step,0],[0,step]]){
      if(inside===d.land(x+dx,z+dz))continue
      let a=0,b=1
      for(let j=0;j<5;j++){
        const mid=(a+b)*.5
        if(d.land(x+dx*mid,z+dz*mid)===inside)a=mid
        else b=mid
      }
      const p={x:x+dx*a,z:z+dz*a}
      const level=d.ground(p.x,p.z)
      if(level>5||level<-.5)continue
      // Estimate a shore normal over a wider stencil than the mask pixel.
      let nx=0,nz=0
      for(let j=0;j<12;j++){
        const u=Math.sin(j*tau/12),v=Math.cos(j*tau/12)
        if(!d.land(p.x+u*12,p.z+v*12)){nx+=u;nz+=v}
      }
      if(Math.hypot(nx,nz)<2)continue
      const yaw=Math.atan2(nx,nz)
      if(!d.land(p.x+26*Math.sin(yaw),p.z+26*Math.cos(yaw)))beaches.push({p,yaw})
    }
  }
  beaches.sort((a,b)=>squared(a.p,d.center)-squared(b.p,d.center))
  let canopies=0,boats=0,racks=0
  for(const {p,yaw} of beaches){
    const nx=Math.sin(yaw),nz=Math.cos(yaw),seed=seedAt(d,p)
    const seat=(u:number,v:number)=>({x:p.x+nz*u-nx*v,z:p.z-nx*u-nz*v})
    const q=seat(.2,3.3)
    if(boats<2&&(!boats||seed%4===1)&&
       !items.some(o=>o.kind==='boat'&&squared(o,q)<21**2)&&free(q,2.51)){
      place('boat',q,yaw+Math.PI*.38,.01);boats++
    }
    const depth=8+seed%4
    for(const offset of [0,4.35]){
      if(canopies>=7)break
      const center=seat(offset,depth)
      if(d.ground(center.x,center.z)>7||!free(center,1.94))continue
      place('parasol',center,yaw+offset,.03)
      place('lounger',seat(offset-.84,depth-.48),yaw-.055,.03,seed)
      place('lounger',seat(offset+.84,depth-.48),yaw+.04,.03,seed)
      place('table',seat(offset,depth-1.05),yaw,.03)
      canopies++
    }
    const rack=seat(-2.4,depth+3)
    if(racks<2&&free(rack,.97)){place('surf',rack,yaw+.23,.03);racks++}
    if(canopies>=7&&boats>=2&&racks>=2)break
  }
  layouts.set(d,items)
  return items
}

// One geometry per Blender model instead of a draw for every paint, wheel,
// timber, trim and spoke. The fixed library is shared across moving tiles.
const modelCache=new Map<string,Promise<T.BufferGeometry>>()
function paint(g:T.BufferGeometry,color:T.Color,roughness=.68,metalness=.08,materialName=''){
  const count=g.getAttribute('position').count
  const c=new Uint8Array(count*3),finish=new Uint8Array(count*2)
  for(let i=0;i<count;i++){
    c[i*3]=Math.round(color.r*255)
    c[i*3+1]=Math.round(color.g*255)
    c[i*3+2]=Math.round(color.b*255)
    finish[i*2]=Math.round(roughness*255)
    finish[i*2+1]=Math.round(metalness*255)
  }
  for(const name of Object.keys(g.attributes))if(name!=='position'&&name!=='normal')g.deleteAttribute(name)
  g.setAttribute('color',new T.BufferAttribute(c,3,true))
  g.setAttribute('finish',new T.BufferAttribute(finish,2,true))
  annotateProp(g,materialName)
  return g
}
async function model(file:string){
  const pieces:T.BufferGeometry[]=[]
  const steel=0x394447
  const box=(color:number,x:number,y:number,z:number,w:number,h:number,l:number)=>{
    pieces.push(paint(new T.BoxGeometry(w,h,l).translate(x,y,z),new T.Color(color)))
  }
  if(file==='bench'){
    for(let i=0;i<6;i++)box(0x95673f,0,.465,.21-.084*i,1.94,.043,.074)
    for(let i=0;i<4;i++)box(0x9c7047,0,.58+.096*i,-.247,1.94,.08,.04)
    for(const side of [-.77,.77]){
      box(steel,side,.23,0,.074,.46,.43)
      box(steel,side,.665,-.24,.066,.59,.075)
    }
  }else if(file==='lamp'){
    pieces.push(paint(new T.CylinderGeometry(.045,.076,5.1,8).translate(0,2.55,0),new T.Color(steel)))
    box(steel,0,.22,0,.19,.44,.19)
    box(steel,0,5.05,.4,.065,.068,.85)
    box(steel,0,5.05,.98,.32,.1,.53)
    box(0xfff1c9,0,4.993,.98,.24,.028,.42)
  }else{
    const result=await fetch('/street/props/'+file+'.glb')
    if(!result.ok)throw Error('Arredo urbano non disponibile · '+file)
    const {scene}=await new GLTFLoader().parseAsync(await result.arrayBuffer(),'')
    scene.updateMatrixWorld(true)
    scene.traverse(obj=>{
      if(!(obj instanceof T.Mesh)||Array.isArray(obj.material))return
      const g=obj.geometry as T.BufferGeometry,mat=obj.material as T.MeshStandardMaterial
      // Sub-centimetre treads and bindings are invisible at district scale.
      if(mat.name==='Tyre grooves'||mat.name==='Natural twine')g.dispose()
      else pieces.push(paint(g.applyMatrix4(obj.matrixWorld),mat.color,mat.roughness,mat.metalness,mat.name))
      mat.dispose()
    })
  }
  const geo=mergeGeometries(pieces)
  for(const part of pieces)part.dispose()
  if(!geo)throw new Error('Arredo urbano non compatibile · '+file)
  geo.computeBoundingBox()
  return geo
}
function load(file:string){
  let ready=modelCache.get(file)
  if(!ready){
    ready=model(file).catch(e=>{modelCache.delete(file);throw e})
    modelCache.set(file,ready)
  }
  return ready
}

const up=new T.Vector3(0,1,0)
// Geometry origins of these Blender props lie at the foot. A tilted object
// must clear the beach with its side, not with the pole or its original legs.
const sideRadius:Record<Kind,number>={lamp:.062,bench:.77,cart:.61,scooter:.31,surf:.72,
  parasol:1.25,lounger:.32,table:.24,boat:.24}

export async function createProps(d:District){
  d.signal.throwIfAborted()
  const items=furnitureLayout(d)
  const groups=new Map<string,Item[]>()
  for(const item of items){
    const list=groups.get(item.file)??[]
    list.push(item)
    groups.set(item.file,list)
  }
  const lookup=await Promise.all([...groups].map(async ([file,sites])=>({file,sites,g:await load(file)})))
  d.signal.throwIfAborted()
  const root=new T.Group()
  root.name='Commercio e arredi'
  const mat=propMaterial()
  const contact=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),
    new T.ShaderMaterial({
      transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
      vertexShader:`varying vec2 st;
        void main(){
          st=uv;
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader:`varying vec2 st;
        void main(){
          vec2 v=2.*st-1.;
          gl_FragColor=vec4(.065,.04,.012,.48*(1.-smoothstep(.04,1.,dot(v,v))));
        }`,
    }),items.length)
  contact.renderOrder=-1
  contact.name='Contatto degli arredi con il suolo'
  const entries:{item:Item,track:ReturnType<typeof traceProp>,mesh:T.InstancedMesh,index:number,height:number,normal:T.Quaternion,
    width:number,length:number}[]=[]
  const meshes:T.InstancedMesh[]=[]
  let triangles=0
  for(const {file,sites,g} of lookup){
    const size=g.boundingBox!.getSize(new T.Vector3())
    const cost=g.index!.count/3+2
    const count=Math.min(sites.length,Math.floor((250000-triangles)/cost))
    if(!count)continue
    triangles+=cost*count
    const mesh=new T.InstancedMesh(g,mat,count)
    mesh.name='Arredi · '+file
    mesh.castShadow=true;mesh.receiveShadow=true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    for(let i=0;i<count;i++){
      const item=sites[i],{x,z}=item
      const slope=new T.Vector3(d.ground(x-.5,z)-d.ground(x+.5,z),1,d.ground(x,z-.5)-d.ground(x,z+.5))
      const normal=new T.Quaternion().setFromUnitVectors(up,slope.normalize())
      const small=item.kind==='parasol'||item.kind==='lamp'
      entries.push({item,track:traceProp(d,item),mesh,index:i,height:d.ground(x,z)+item.lift,normal,
        width:small ? .48 : size.x*1.42,length:small ? .48 : size.z*1.17})
    }
    meshes.push(mesh)
    root.add(mesh)
  }
  contact.instanceMatrix.setUsage(T.DynamicDrawUsage)
  contact.count=entries.length
  root.add(contact)
  const pose=new T.Object3D(),rotation=new T.Quaternion()
  let disposed=false
  const fixtureTracks:Array<(t:number)=>void>=[]
  function attach(fixtures:Fixture[]){
    for(const {object,kind,onset} of fixtures){
      const initial=object.position.clone(),base=object.quaternion.clone()
      const {x,z}=initial
      const phase=seedAt(d,initial)*tau/4294967296
      const track=traceProp(d,{x,z,kind,phase,onset})
      const radius={chair:.24,menu:.14,board:.11,crate:.17,table:.34}[kind]
      const standing=Math.max(.015,initial.y-d.ground(x,z))
      fixtureTracks.push(t=>{
        const k=track.at(t),{x,z}=k
        const tip=Math.max(k.tip,1.48*smoothstep(t-onset,.15,1.68))
        const moved=smoothstep(k.travel,0,1.65)
        const ground=d.ground(x,z)
        const wet=d.sample(x,z,t).h
        const afloat=smoothstep(wet,track.draft*.45,track.draft+.28)
        const floatY=wet-track.draft*.52+.08+.04*Math.sin(phase+t*1.64)
        const dry=T.MathUtils.lerp(standing,Math.min(standing,.44),moved)*Math.max(0,Math.cos(tip))
          +radius*Math.sin(tip)
        object.position.set(x,ground+Math.max(dry,floatY*afloat),z)
        rotation.setFromEuler(pose.rotation.set(.08*afloat*Math.sin(t*.79+phase),k.spin,
          track.side*tip+afloat*.17*Math.sin(phase+t*1.26),'YXZ'))
        object.quaternion.copy(base).multiply(rotation)
        object.visible=Math.hypot(x,z)<264
      })
    }
  }
  function update(t:number){
    if(disposed)return
    entries.forEach(({item,track,mesh,index,height,normal,width,length},i)=>{
      const {yaw,phase,kind}=item,k=track.at(t)
      const {x,z,tip}=k
      const ground=k.travel>.001?d.ground(x,z)+item.lift*(1-smoothstep(k.travel,.05,1.6)):height
      const h=d.sample(x,z,t).h
      const afloat=kind==='lamp'?0:smoothstep(h,track.draft*.55,track.draft+.29)
      const bob=afloat*.048*Math.sin(t*2.15+phase)
      const angle=yaw+k.spin
      const radial=sideRadius[kind]*Math.sin(tip)
      const foot=kind==='parasol'?Math.max(0,radial-1.88*Math.cos(tip)):radial
      const spring=kind==='parasol'?.13:kind==='lounger'?.27:.11
      const support=Math.max(foot,(h-track.draft-.33*radial+bob)*afloat)
      pose.position.set(x,ground+support,z)
      pose.scale.setScalar(1-smoothstep(Math.hypot(x,z),236,268))
      const pitch=afloat*spring*Math.cos(t*1.71+phase)
      const roll=afloat*spring*Math.sin(t*1.16+phase)
      rotation.setFromEuler(pose.rotation.set(
        kind==='parasol'?tip+pitch:pitch,angle,kind==='parasol'?roll:track.side*tip+roll,'YXZ'))
      pose.quaternion.copy(normal).slerp(identity,Math.max(afloat,smoothstep(k.travel,0,.8))).multiply(rotation)
      pose.updateMatrix()
      mesh.setMatrixAt(index,pose.matrix)
      pose.position.set(x,ground+.012,z)
      pose.quaternion.setFromAxisAngle(up,angle).premultiply(normal)
      const shade=pose.scale.x*(1-smoothstep(support,foot,foot+.52))
      pose.scale.set(width*shade,1,length*shade)
      pose.updateMatrix()
      contact.setMatrixAt(i,pose.matrix)
    })
    for(const setPose of fixtureTracks)setPose(t)
    for(const m of meshes)m.instanceMatrix.needsUpdate=true
    contact.instanceMatrix.needsUpdate=true
  }
  const identity=new T.Quaternion()
  update(0)
  for(const m of meshes){
    m.computeBoundingSphere()
    m.boundingSphere!.radius+=300
  }
  contact.computeBoundingSphere()
  contact.boundingSphere!.radius+=300
  d.root.add(root)
  return {update,attach,dispose(){
    if(disposed)return
    disposed=true
    root.removeFromParent()
    for(const m of meshes)m.dispose()
    mat.dispose();contact.material.dispose();contact.geometry.dispose();contact.dispose()
  }}
}
