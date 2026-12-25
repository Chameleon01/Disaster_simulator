import * as T from 'three'
import {assess,designs,sites,sampleSeries,type Report} from './response'
import type {FlowAt} from '../probe'

const pieces=19
// Detached bays retain their Blender vertices, normals and UVs. Assign whole
// triangles to rigid sections, splitting shared vertex indices only at seams.
function partition(geometry:T.BufferGeometry,transform:T.Matrix4,variant:number,boxes:T.Box3[]){
  const ix=geometry.index!,pos=geometry.getAttribute('position'),c=new T.Vector3()
  const parts:number[]=[],from:number[]=[],idx:number[]=[]
  const first=new Int32Array(pos.count).fill(-1),alternative=new Map<number,number>()
  const high=designs[variant].eave
  const local=new T.Vector3(),v1=new T.Vector3(),v2=new T.Vector3()
  for(let i=0;i<ix.count;i+=3){
    const a=ix.getX(i),b=ix.getX(i+1),d=ix.getX(i+2)
    local.fromBufferAttribute(pos,a).applyMatrix4(transform)
    v1.fromBufferAttribute(pos,b).applyMatrix4(transform)
    v2.fromBufferAttribute(pos,d).applyMatrix4(transform)
    c.copy(local).add(v1).add(v2).multiplyScalar(1/3)
    const yMin=Math.min(local.y,v1.y,v2.y),yMax=Math.max(local.y,v1.y,v2.y)
    const zMin=Math.min(local.z,v1.z,v2.z),zMax=Math.max(local.z,v1.z,v2.z)
    const xMin=Math.min(local.x,v1.x,v2.x),xMax=Math.max(local.x,v1.x,v2.x)
    const side=+(c.x>0)
    // Plinth, roof quadrants, upper storey, terrace, four ground-floor bays,
    // two sides, rear wall, ceiling, facade beam and balcony.
    // Keep large structural plates together, including their edge triangles.
    // Splitting them by centroid would lift the floor with the falling walls.
    const slab=yMin>=2.85&&yMax<=3&&zMax<-.51&&(zMax-zMin>5||xMax-xMin>6)
    const part=yMax<.20?0:
      slab?16:
      yMin>2.78&&yMax<=3.95&&zMin>-.78&&zMax<-.50?17:
      high>5&&yMin>3.59&&yMax<3.82&&zMin>-.82&&zMax<.92?18:
      zMax< -6.92&&yMax<=high+.01?15:
      Math.abs(c.x)>3.94&&c.z< -1&&yMax<=high+.01&&xMax-xMin<.38?13+side:
      c.y>=high-.20?1+side+2*+(c.z< -3.605):
      c.y>3.02&&high>5?5+side:
      c.z>0&&c.y>1.75?7+side:
      c.z< -6.35?15:
      Math.abs(c.x)>3.94&&c.z< -1?13+side:
      9+side+2*+(c.z< -2.35)
    for(let k=0;k<3;k++){
      const source=k===0?a:k===1?b:d
      let dest=first[source]
      if(dest<0||parts[dest]!==part){
        const key=source*pieces+part
        const cached=dest>=0?alternative.get(key):undefined
        if(cached!==undefined)dest=cached
        else{
          dest=from.length
          if(first[source]<0)first[source]=dest
          else alternative.set(key,dest)
          from.push(source);parts.push(part)
          boxes[part].expandByPoint(local.fromBufferAttribute(pos,source).applyMatrix4(transform))
        }
      }
      idx.push(dest)
    }
  }
  for(const [name,att] of Object.entries(geometry.attributes)){
    if(name==='shopWetness'||'isInstancedBufferAttribute' in att)continue
    const size=att.itemSize,source=att.array
    const stride='isInterleavedBufferAttribute' in att?att.data.stride:size
    const offset='isInterleavedBufferAttribute' in att?att.offset:0
    const Target=source.constructor as new (length:number)=>T.TypedArray
    const array=new Target(from.length*size)
    for(let i=0;i<from.length;i++){
      const j=from[i]*stride+offset
      for(let k=0;k<size;k++)array[i*size+k]=source[j+k]
    }
    geometry.setAttribute(name,new T.BufferAttribute(array,size,att.normalized))
  }
  geometry.setIndex(idx)
  geometry.setAttribute('rigidPart',new T.Uint8BufferAttribute(parts,1))
}

const shader=`
attribute float rigidPart;
attribute vec2 structuralSite;
uniform highp sampler2D rigidPose;
uniform mat4 assetToLocal,localToAsset;
mat4 sectionTransform(){
  int y=int(structuralSite.x)*${pieces}+int(rigidPart);
  return localToAsset*mat4(texelFetch(rigidPose,ivec2(0,y),0),
    texelFetch(rigidPose,ivec2(1,y),0),texelFetch(rigidPose,ivec2(2,y),0),
    texelFetch(rigidPose,ivec2(3,y),0))*assetToLocal;
}`
function patch(mat:T.Material,texture:T.Texture,local:T.Matrix4){
  const prior=mat.onBeforeCompile
  const key=mat.customProgramCacheKey()
  mat.customProgramCacheKey=()=>key+'-rigid-v1'
  mat.onBeforeCompile=(program,renderer)=>{
    prior.call(mat,program,renderer)
    program.uniforms.rigidPose={value:texture}
    program.uniforms.assetToLocal={value:local}
    program.uniforms.localToAsset={value:local.clone().invert()}
    program.vertexShader=program.vertexShader
      .replace('#include <common>', '#include <common>\n'+shader)
      .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n if(structuralSite.y>0.5)objectNormal=mat3(sectionTransform())*objectNormal;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\n if(structuralSite.y>0.5)transformed=(sectionTransform()*vec4(transformed,1.)).xyz;')
  }
}

type Batch={mesh:T.InstancedMesh,locations:number[],state:T.InstancedBufferAttribute}
type SiteRun=Report['runs'][number]
export function structureEffects(){
  const boxes=designs.map(()=>Array.from({length:pieces},()=>new T.Box3()))
  const transforms=new Float32Array(16*pieces*sites.length)
  const palette=new T.DataTexture(transforms,4,sites.length*pieces,T.RGBAFormat,T.FloatType)
  const batches:Batch[]=[],identity=new T.Matrix4()
  const origin=new T.Vector3(),half=new T.Vector3(),final=new T.Vector3(),rot=new T.Euler(),matrix=new T.Matrix4()
  const one=new T.Vector3(1,1,1),quat=new T.Quaternion(),neg=new T.Matrix4()
  const active=sites.map(()=>false)
  let source:FlowAt|undefined,lastTime=-1,lastCase=-1
  const sim={reports:[] as Report[],resistance:1,onsets:[] as (number|null)[]}
  function register(mesh:T.InstancedMesh,variant:number,locations:number[],local:T.Matrix4){
    const state=new T.InstancedBufferAttribute(new Float32Array(locations.length*2),2)
    locations.forEach((id,i)=>state.setXY(i,id,0))
    partition(mesh.geometry,local,variant,boxes[variant])
    mesh.geometry.setAttribute('structuralSite',state)
    const mat=(mesh.material as T.Material)
    // Clone without mutating the shared source material or losing its wetness hook.
    const copy=mat.clone()
    copy.onBeforeCompile=mat.onBeforeCompile
    copy.customProgramCacheKey=mat.customProgramCacheKey.bind(mat)
    mesh.material=copy
    patch(copy,palette,local)
    mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking})
    patch(mesh.customDepthMaterial,palette,local)
    mesh.frustumCulled=false
    batches.push({mesh,locations,state})
  }
  function pose(id:number,part:number,t:number,run:SiteRun){
    const index=(id*pieces+part)*16
    const box=boxes[sites[id].variant][part]
    if(!part||box.isEmpty()){identity.toArray(transforms,index);return}
    const age=run.onset===null?-1:t-run.onset
    const sway=-sampleSeries(run.displacement,t)
    if(age<=0){matrix.makeTranslation(0,0,sway).toArray(transforms,index);return}
    const slab=part===16||part===18,lintel=part===17,roof=part<=4,upper=part===5||part===6,shade=part===7||part===8
    const seed=Math.sin((id+4)*86.1+part*431.2),magnitude=Math.abs(seed)
    box.getCenter(origin);box.getSize(half).multiplyScalar(.5)
    // The trigger is mechanical. Subsequent rigid section motion is a
    // gravity-driven illustration, with prescribed orientations and contacts.
    const delay=(roof?.32:upper?.18:0)+.14*magnitude
    const elapsed=Math.max(0,age-delay)
    const stack=lintel?.74:slab?(part===16?.41:1.08):roof?.58+.38*magnitude:upper?.78:shade?.12:.055+magnitude*.31
    // Opposite roof pitches turn towards the pile as the ridge loses support.
    const pitch=lintel?-.92:slab?.06*seed:roof?(part<=2?-1:1)*(.28+.14*seed+(sites[id].variant===2?.09:0)):upper?-.47:shade?-1.29:
      part===15?-1.22:part<13?-1.1*run.sign:0
    const roll=lintel?.09*seed:slab?.05*seed:roof?.18*seed:upper?.11*seed:part===13?-1.24:part===14?1.24:.29*seed
    const yaw=(slab||lintel?.04:roof?.14:.17)*seed
    function support(p:number){
      quat.setFromEuler(rot.set(p*pitch,p*yaw,p*roll,'YXZ'))
      const m=matrix.makeRotationFromQuaternion(quat).elements
      // The bounding box of a sloping bay includes empty air below the
      // ridge. Account for the pitched deck when computing contact.
      const clearance=roof?Math.min(Math.abs(m[9])*half.z*.83,Math.abs(m[5])*half.y*.63):0
      return Math.abs(m[1])*half.x+Math.abs(m[5])*half.y+Math.abs(m[9])*half.z-clearance
    }
    const drop=Math.max(.1,origin.y-stack-support(1))
    const flight=Math.sqrt(2*drop/9.81)
    const progress=T.MathUtils.smoothstep(elapsed,0,Math.max(flight,roof?.55:.64))
    const supportY=support(progress)
    const rebound=Math.max(0,elapsed-flight)
    const y=Math.max(origin.y-4.905*elapsed*elapsed, supportY+stack*progress)
    final.set(origin.x+seed*(roof?.16:.40)*progress,
      y+Math.max(0,.82*rebound-4.905*rebound*rebound),
      origin.z+sway-run.sign*(roof?.82:shade?-.48:.39)*progress)
    // Settle inside the lot and keep rubble clear of the adjacent store.
    if(part===13||part===14)final.x+=(part===13?1:-1)*half.y*.94*progress
    matrix.compose(final,quat,one).multiply(neg.makeTranslation(-origin.x,-origin.y,-origin.z)).toArray(transforms,index)
  }
  function update(t:number,flow:FlowAt){
    if(source!==flow){
      source=flow;sim.reports=assess(flow);lastCase=-1
    }
    if(t===lastTime&&lastCase===sim.resistance)return
    if(lastCase!==sim.resistance)sim.onsets=sim.reports.map(s=>s.runs[sim.resistance].onset)
    let dirty=false
    for(const report of sim.reports){
      const id=report.id,run=report.runs[sim.resistance]
      const now=(run.onset!==null&&t>=run.onset)||Math.abs(sampleSeries(run.displacement,t))>.0001
      if(now&&!(run.onset!==null&&lastTime>run.onset+2.5&&t>run.onset+2.5&&lastCase===sim.resistance)){
        for(let j=0;j<pieces;j++)pose(id,j,t,run)
        dirty=true
      }
      active[id]=now
    }
    for(const {locations,state} of batches){
      for(let j=0;j<locations.length;j++){
        const enabled=Number(active[locations[j]])
        if(state.getY(j)!==enabled){state.setY(j,enabled);state.needsUpdate=true}
      }
    }
    if(dirty)palette.needsUpdate=true
    lastTime=t;lastCase=sim.resistance
  }
  palette.needsUpdate=true
  return {register,sim,update}
}
export type StructuralModel=ReturnType<typeof structureEffects>['sim']

// Shared by the near-camera urban storefront layer.
export {partition,patch,pieces}
