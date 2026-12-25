import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { partition, patch, pieces } from '../../structures/fracture'
import { joinery } from './shopJoinery'
import { splitFurniture,type FurnitureKind } from './shopFixtures'
import { shade,contactMap } from './shopFinish'
import type { District, House, Layer } from './types'

// The five original Blender models use metres, with the entrance facing +Z.
// Bounds include the roof overhang, the front steps and the shade structure.
const variants = ['warung','kopi','surf','pasar','rumah']
const spans = [10.27,10.67,9.87,9.72,10.62]
const heights = [5.80,8.30,6.49,5.80,8.30]
// Blender counts plus side elevations, end hips and the foundation.
const triangles = [53282,51565,66594,57119,51759].map((n,i)=>n+(heights[i]>8?1756:1036))
const totalBudget = 400000
const modelDepth = 9.71, centerOffset = 3.0325
const clamp = T.MathUtils.clamp

type Lot = {
  house:House, x:number,z:number,y:number, nx:number,nz:number,
  width:number,depth:number, score:number, floor:number
}
type Placement = Lot & {variant:number,transform:T.Matrix4,seed:number,key:string}
// Children of d.root, pivot at centre of bounds. Preserve object.scale:
// it adapts the authored dimensions to the particular storefront.
export type Fixture = {
  id:string, kind:FurnitureKind, object:T.Group, onset:number
}
type Part = {geometry:T.BufferGeometry, material:T.MeshStandardMaterial, local:T.Matrix4}
type Loose = {kind:FurnitureKind,parts:Part[],bounds:T.Box3}
type Model = {boxes:T.Box3[], parts:Part[], furniture:Map<string,Loose>,contact:T.Texture}
type Batch = {mesh:T.InstancedMesh<T.BufferGeometry,T.MeshStandardMaterial>, slots:number[], state:T.InstancedBufferAttribute}

function hash(id:string){
  let h=2166136261
  for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),16777619)
  return (h>>>0)/4294967296
}

// Only a street-facing, almost rectangular footprint can take a whole shop.
// Fit the complete model to its mapped envelope, keeping its principal axes.
function frontage(house:House,d:District):Lot|undefined {
  const {x,z,height,ring}=house
  if(ring.length<4||ring.length>20||height<3||height>10.8)return
  const dist=Math.hypot(x-d.target.x,z-d.target.z)
  if(dist>85)return
  let area=0
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length]
    area+=(a.x-x)*(b.z-z)-(a.z-z)*(b.x-x)
  }
  area=Math.abs(area*.5)
  if(area<29||area>260)return
  let best:Lot|undefined
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length]
    const ax=b.x-a.x,az=b.z-a.z,len=Math.hypot(ax,az)
    if(len<3.6)continue
    const sign=az*(a.x-x)-ax*(a.z-z)<0?-1:1
    const nx=az*sign/len,nz=-ax*sign/len
    let left=Infinity,right=-Infinity,front=-Infinity,back=Infinity
    for(const p of ring){
      const u=(p.x-x)*nz-(p.z-z)*nx,v=(p.x-x)*nx+(p.z-z)*nz
      left=Math.min(left,u);right=Math.max(right,u);front=Math.max(front,v);back=Math.min(back,v)
    }
    const width=right-left,depth=front-back
    const unitWidth=width>14?width/2:width
    if(unitWidth<5.6||width>24||depth<5.5||depth>14.5||unitWidth/depth<.54||unitWidth/depth>1.95||
      area<.88*width*depth||len<.54*width)continue
    const u=(left+right)*.5,v=(front+back)*.5
    const cx=x+nz*u+nx*v,cz=z-nx*u+nz*v
    const fx=cx+nx*depth*.5,fz=cz+nz*depth*.5
    let street=Infinity
    for(const road of d.roads)for(let j=1;j<road.line.length;j++){
      const start=road.line[j-1],end=road.line[j]
      const dx=end.x-start.x,dz=end.z-start.z,rr=dx*dx+dz*dz
      if(rr<.01)continue
      const f=clamp(((fx-start.x)*dx+(fz-start.z)*dz)/rr,0,1)
      const rx=start.x+dx*f-fx,rz=start.z+dz*f-fz
      const range=Math.hypot(rx,rz)
      if(range>16||range<Math.max(.7,road.width*.5-.55))continue
      const alignment=(rx*nx+rz*nz)/range
      if(alignment<.72)continue
      const normal=Math.abs(nx*dx+nz*dz)/Math.sqrt(rr)
      if(normal>.78)continue
      street=Math.min(street,range*.97+normal*3+(1-alignment)*7-.27*Math.min(road.width,8))
    }
    if(!Number.isFinite(street))continue
    const rx=d.camera.x-fx,rz=d.camera.z-fz
    const dx=d.target.x-d.camera.x,dz=d.target.z-d.camera.z
    const range=Math.max(.01,Math.hypot(rx,rz))
    const facing=(rx*nx+rz*nz)/range
    const inView=-(dx*rx+dz*rz)/(range*Math.max(.01,Math.hypot(dx,dz)))
    const score=dist+.38*range+street*1.6-11*facing+
      Math.abs(unitWidth-9)+Math.abs(depth-9)-22*T.MathUtils.smoothstep(inView,.62,.96)
    if(best&&score>=best.score)continue
    const samples=ring.map(p=>d.ground(p.x,p.z))
    samples.push(d.ground(cx,cz),d.ground(fx,fz))
    const y=Math.max(...samples),floor=Math.min(...samples)
    if(!Number.isFinite(y)||y-floor>.84||!d.land(cx,cz))continue
    best={house,x:cx,z:cz,nx,nz,width,depth,score,y:y+.018,floor}
  }
  return best
}

export function shopPlacements(d:District):Placement[]{
  const seen=new Set<string>(),multi=new Set<string>()
  for(const h of d.houses){
    if(seen.has(h.id))multi.add(h.id)
    seen.add(h.id)
  }
  const candidates:Lot[]=[]
  for(const h of d.houses){
    if(multi.has(h.id))continue
    const lot=frontage(h,d)
    if(lot)candidates.push(lot)
  }
  candidates.sort((a,b)=>a.score-b.score||a.house.id.localeCompare(b.house.id))
  const placements:Placement[]=[]
  let budget=totalBudget
  function place(lot:Lot,seedKey:string){
    const {house,x,z,nx,nz,y,width,depth}=lot
    const seed=hash(seedKey)
    // Nearby storefronts favour different designs, constrained by height.
    let choice=-1,penalty=Infinity
    for(let v=0;v<variants.length;v++){
      if(triangles[v]>budget)continue
      const scale=(house.height+house.roofRise)/heights[v]
      if(scale<.52||scale>1.36||scale<.665&&heights[v]>8)continue
      let cost=Math.abs(1-scale)+hash(seedKey+variants[v])*.41
      for(const q of placements)if(q.variant===v)cost+=Math.max(.1,1.1-Math.hypot(q.x-x,q.z-z)/65)
      if(cost<penalty){penalty=cost;choice=v}
    }
    if(choice<0)return
    const sx=width/spans[choice],sz=depth/modelDepth
    const sy=clamp((house.height+house.roofRise)/heights[choice],.72,1.28)
    const transform=new T.Matrix4().makeRotationY(Math.atan2(nx,nz))
    transform.scale(new T.Vector3(sx,sy,sz))
    transform.setPosition(x+nx*sz*centerOffset,y,z+nz*sz*centerOffset)
    placements.push({...lot,variant:choice,transform,seed,key:seedKey})
    budget-=triangles[choice]
  }
  for(const lot of candidates){
    if(budget<Math.min(...triangles))break
    if(lot.width<=14){place(lot,lot.house.id);continue}
    // A wide shopfront can house two businesses. Commit the pair atomically,
    // with the same mapped parent and the same onset for both storefronts.
    const start=placements.length,remaining=budget
    for(const side of [-1,1]){
      const offset=side*lot.width*.25
      place({...lot,x:lot.x+lot.nz*offset,z:lot.z-lot.nx*offset,width:lot.width*.5},lot.house.id+'/'+side)
    }
    if(placements.length!==start+2){
      placements.length=start
      budget=remaining
    }
  }
  return placements
}

// The model library is shared across adjacent patches. Only per-patch pose
// textures, shadow materials, transforms and visibility belong to a layer.
const models=new Map<number,Promise<Model>>()
const finishes=new Map<string,Promise<T.Texture>>()
function texture(path:string,color=false){
  let result=finishes.get(path)
  if(!result){
    result=new T.TextureLoader().loadAsync(path).then(map=>{
      map.flipY=false
      map.wrapS=map.wrapT=T.RepeatWrapping
      map.anisotropy=4
      if(color)map.colorSpace=T.SRGBColorSpace
      return map
    })
    finishes.set(path,result)
    void result.catch(()=>finishes.delete(path))
  }
  return result
}

async function finish(material:T.MeshStandardMaterial){
  const name=material.name.split(' ')[0]
  if(!['wood','stone','stucco'].includes(name))return
  const [map,normal,roughness]=await Promise.all([
    texture('/street/buildings/'+name+'-grain.jpg',true),
    texture('/street/mats/'+name+'-normal.jpg'),
    texture('/street/mats/'+name+'-rough.jpg'),
  ])
  material.map=map;material.normalMap=normal
  material.normalScale.setScalar(name==='wood'?.53:name==='stone'?.75:.39)
  material.roughnessMap=roughness
  material.roughness=1
}

function loadModel(variant:number):Promise<Model>{
  const cached=models.get(variant)
  if(cached)return cached
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const request=loader.loadAsync('/street/buildings/'+variants[variant]+'.glb').then(async model=>{
    const parts:Part[]=[],boxes=Array.from({length:pieces},()=>new T.Box3())
    const furniture=new Map<string,Loose>(),materials=new Set<T.MeshStandardMaterial>()
    model.scene.updateMatrixWorld(true)
    model.scene.traverse(node=>{
      if(!(node instanceof T.Mesh&&node.material instanceof T.MeshStandardMaterial))return
      const {fixed,loose}=splitFurniture(node,variant)
      const {material}=node,local=node.matrixWorld.clone()
      materials.add(material)
      if(fixed.index?.count)parts.push({geometry:fixed,material,local})
      for(const {id,kind,geometry} of loose){
        let item=furniture.get(id)
        if(!item)furniture.set(id,item={kind,parts:[],bounds:new T.Box3()})
        item.parts.push({geometry,material,local})
        item.bounds.union(geometry.boundingBox!.clone().applyMatrix4(local))
      }
    })
    if(!parts.length)throw Error('Modello di negozio privo di superfici')
    const textures=Promise.allSettled(Array.from(materials,finish))
    for(const p of parts){
      partition(p.geometry,p.local,variant,boxes)
      // Give the camera and input handlers time between large GLB sections.
      if((p.geometry.index?.count??0)>24000)await new Promise(requestAnimationFrame)
    }
    parts.push(joinery(variant,boxes))
    await textures
    return {boxes,parts,furniture,contact:contactMap(furniture.values())}
  })
  models.set(variant,request)
  void request.catch(()=>models.delete(variant))
  return request
}

// Material batches can describe different parts of the very same item.
// Keep a single physical pivot while sharing the decoded model buffers.
function furnish(d:District,p:Placement,model:Model,fixtures:Fixture[]){
  for(const [id,{kind,parts,bounds}] of model.furniture){
    const object=new T.Group(),pivot=bounds.getCenter(new T.Vector3())
    object.name=variants[p.variant]+' · '+id
    p.transform.decompose(object.position,object.quaternion,object.scale)
    object.position.copy(pivot).applyMatrix4(p.transform)
    for(const part of parts){
      const child=new T.Mesh(part.geometry,part.material)
      child.matrix.makeTranslation(-pivot.x,-pivot.y,-pivot.z).multiply(part.local)
      child.matrixAutoUpdate=false
      child.castShadow=child.receiveShadow=true
      object.add(child)
    }
    d.root.add(object)
    fixtures.push({object,kind,id:p.key+'/'+id,onset:p.house.onset})
  }
}

function assemble(group:T.Group,part:Part,slots:number[],placements:Placement[],palette:T.DataTexture,water:Float32Array,contact:T.Texture):Batch{
  const {local}=part
  const geometry=new T.BufferGeometry()
  for(const [key,attribute] of Object.entries(part.geometry.attributes))geometry.setAttribute(key,attribute)
  geometry.setIndex(part.geometry.index)
  const state=new T.InstancedBufferAttribute(new Float32Array(slots.length*2),2)
  geometry.setAttribute('structuralSite',state)
  const material=part.material.clone()
  patch(material,palette,local)
  shade(material,placements[slots[0]].variant,contact,water)
  const mesh=new T.InstancedMesh(geometry,material,slots.length)
  const matrix=new T.Matrix4(),tint=new T.Color()
  slots.forEach((slot,i)=>{
    const placement=placements[slot]
    state.setXY(i,slot,0)
    mesh.setMatrixAt(i,matrix.multiplyMatrices(placement.transform,local))
    const hue=placement.seed-.5
    mesh.setColorAt(i,tint.setRGB(1+.14*hue,.95+.11*hue,.91-.17*hue))
  })
  mesh.name=variants[placements[slots[0]].variant]+' · '+material.name
  mesh.castShadow=material.emissive.getHex()===0
  mesh.receiveShadow=true
  mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking})
  patch(mesh.customDepthMaterial,palette,local)
  mesh.computeBoundingSphere()
  if(mesh.boundingSphere)mesh.boundingSphere.radius+=4
  group.add(mesh)
  return {mesh,slots,state}
}

// The solver supplies the onset for the actual footprint. Subsequent panel
// motion is an illustration, using a fall time based on the scaled drop,
// followed by capped rotation and short rebound against the rubble pile.
function panelMotion(data:Float32Array){
  const center=new T.Vector3(),half=new T.Vector3(),position=new T.Vector3()
  const q=new T.Quaternion(),euler=new T.Euler(),m=new T.Matrix4(),pivot=new T.Matrix4()
  const unit=new T.Vector3(1,1,1)
  return (slot:number,placement:Placement,boxes:T.Box3[],age:number)=>{
    const scale=placement.transform.elements[5]
    boxes.forEach((box,index)=>{
      const offset=(slot*pieces+index)*16
      if(index===0||box.isEmpty()){m.identity().toArray(data,offset);return}
      const roof=index<=4, upper=index===5||index===6
      const canopy=index===7||index===8, side=index===13||index===14,plate=index===16||index===18
      const seed=Math.sin(index*33.3+placement.seed*279),tilt=placement.seed>.5?1:-1
      const elapsed=Math.max(0,age-(roof?.33:upper?.19:.03)-.12*Math.abs(seed))
      const pile=roof?.77+.28*seed:upper?.67:plate?.42:.12+.15*Math.abs(seed)
      const pitch=roof?(index<=2?-1:1)*(.33+.095*seed):side||plate?.09*seed:
        canopy?1.27:index===15?-1.25:tilt*1.17
      const roll=side?(index===13?-1:1)*1.24:.17*seed
      box.getCenter(center)
      box.getSize(half).multiplyScalar(.5)
      const support=(p:number)=>{
        q.setFromEuler(euler.set(pitch*p,.17*seed*p,roll*p,'YXZ'))
        const r=m.makeRotationFromQuaternion(q).elements
        const clearance=roof?Math.min(Math.abs(r[9])*half.z*.8,Math.abs(r[5])*half.y*.55):0
        return Math.abs(r[1])*half.x+Math.abs(r[5])*half.y+Math.abs(r[9])*half.z-clearance
      }
      const duration=Math.max(.65,Math.sqrt(2*scale*Math.max(0,center.y-pile-support(1))/9.81))
      const p=T.MathUtils.smoothstep(elapsed,0,duration)
      const after=Math.max(0,elapsed-duration)
      const y=Math.max(center.y-4.905*elapsed*elapsed/scale,support(p)+pile*p)
      position.set(center.x+p*(.26*seed+(side?(index===13?1:-1)*.9*half.y:0)),
        y+Math.max(0,(.83*after-4.905*after*after)/scale),
        center.z+p*(canopy?.49:roof?-.65*tilt:.49*seed))
      m.compose(position,q,unit).multiply(pivot.makeTranslation(-center.x,-center.y,-center.z))
        .toArray(data,offset)
    })
  }
}

export async function createShops(d:District):Promise<Layer & {replaced:Set<string>,fixtures:Fixture[]}>{
  const fixtures:Fixture[]=[]
  const planned=shopPlacements(d)
  const variantsInUse=[...new Set(planned.map(p=>p.variant))]
  const assets=new Map<number,Model>()
  await Promise.all(variantsInUse.map(async v=>{
    try{assets.set(v,await loadModel(v))}
    catch(error){if(!d.signal.aborted)console.warn('Vetrina non disponibile',variants[v],error)}
  }))
  d.signal.throwIfAborted()
  // Keep the original shell if even one tenant in the pair fails to load.
  const missing=new Set(planned.filter(p=>!assets.has(p.variant)).map(p=>p.house.id))
  const placements=planned.filter(p=>!missing.has(p.house.id))
  const replaced=new Set(placements.map(p=>p.house.id))
  if(!placements.length)return {replaced,fixtures,update(){},dispose(){}}
  const group=new T.Group()
  group.name='Locali di Lombok'
  // Hide until the first replay sample, including entry after a collapse.
  group.visible=false
  const data=new Float32Array(16*pieces*placements.length)
  const palette=new T.DataTexture(data,4,pieces*placements.length,T.RGBAFormat,T.FloatType)
  palette.needsUpdate=true
  const water=new Float32Array(Math.floor(totalBudget/Math.min(...triangles)))
  const doors=placements.map(({x,z,nx,nz,depth})=>{
    const u=x+nx*depth*.5,v=z+nz*depth*.5
    return {u,v,level:d.ground(u,v)}
  })
  const batches:Batch[]=[]
  for(const [variant,asset] of assets){
    const slots=placements.flatMap((p,i)=>p.variant===variant?[i]:[])
    if(!slots.length)continue
    for(const part of asset.parts)batches.push(assemble(group,part,slots,placements,palette,water,asset.contact))
  }

  const plinth=new T.InstancedMesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial({
    color:0x907b68,roughness:.97,
  }),placements.length)
  const foot=new T.Matrix4()
  placements.forEach(({x,y,z,nx,nz,width,depth,floor},slot)=>{
    const h=Math.max(.18,y-floor+.1)
    foot.makeRotationY(Math.atan2(nx,nz)).scale(new T.Vector3(width*.864,h,depth*.86))
    plinth.setMatrixAt(slot,foot.setPosition(x,y-h*.5+.015,z))
    const p=placements[slot]
    furnish(d,p,assets.get(p.variant)!,fixtures)
  })
  plinth.name='Basamenti dei negozi'
  plinth.receiveShadow=true
  group.add(plinth)
  d.root.add(group)
  const pose=panelMotion(data)
  const ages=placements.map(()=>-1)
  return {
    replaced,fixtures,
    update(t:number){
      let changed=false
      placements.forEach((p,i)=>{
        // One sample per doorway, for material response only. No feedback
        // into the flow or into the independent load-threshold clock.
        const {u,v,level}=doors[i],h=d.sample(u,v,t).h
        water[i]=h>0?level+h:-1e4
        const age=clamp(t-p.house.onset,0,2.5)
        if(age===ages[i])return
        if(age>0){
          pose(i,p,assets.get(p.variant)!.boxes,age)
          changed=true
        }
        ages[i]=age
      })
      for(const {slots,state} of batches)for(let i=0;i<slots.length;i++){
        const active=Number(ages[slots[i]]>0)
        if(state.getY(i)!==active){state.setY(i,active);state.needsUpdate=true}
      }
      if(changed)palette.needsUpdate=true
      group.visible=true
    },
    dispose(){
      group.removeFromParent()
      for(const {object} of fixtures)if(object.parent===d.root)object.removeFromParent()
      palette.dispose()
      for(const {mesh} of batches){
        mesh.geometry.dispose();mesh.material.dispose();mesh.customDepthMaterial?.dispose();mesh.dispose()
      }
      plinth.geometry.dispose();plinth.material.dispose();plinth.dispose()
    },
  }
}
