import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { palmHistory } from './palmBend'
import type { District, Layer, XZ, DistrictHistory, WaterSample } from './types'

// The same Blender palms, ground cover and breeze as the street scene.
// Meshopt stores the authored position + normal basis on the GLTF nodes.
// Bake these transforms once, before placing any of the instances.
function authoredGeometry(mesh: T.Mesh) {
  const g=mesh.geometry
  for(const name of ['position','normal']){
    const attr=g.getAttribute(name)
    const values=new Float32Array(attr.count*3)
    for(let i=0;i<attr.count;i++){
      values[i*3]=attr.getX(i)
      values[i*3+1]=attr.getY(i)
      values[i*3+2]=attr.getZ(i)
    }
    g.setAttribute(name,new T.BufferAttribute(values,3))
  }
  g.applyMatrix4(mesh.matrixWorld)
  g.computeBoundingBox()
  return g
}

async function readLibrary(){
  const {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .loadAsync('/street/coconut.glb')
  const crowns:T.BufferGeometry[]=[],trunks:T.BufferGeometry[]=[],bushes:T.BufferGeometry[]=[]
  scene.updateMatrixWorld(true)
  scene.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh))return
    const lod=Number(mesh.name.match(/LOD(\d)$/)?.[1])
    const target=mesh.name.includes('cover')?bushes:mesh.name.includes('bark')?trunks:crowns
    target[lod]=authoredGeometry(mesh)
    for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])material.dispose()
  })
  if(!trunks[2]||!crowns[2]||!bushes[1])throw Error('Modello di vegetazione incompleto')
  // Match the GLB crown socket with only 50 triangles in the distance.
  const far=new T.CylinderGeometry(.105,.215,8.46,5,5,true).translate(0,4.2,0)
  const {position,uv}=far.attributes
  for(let i=0;i<position.count;i++){
    const q=Math.max(0,position.getY(i)/8.43)
    position.setX(i,position.getX(i)+1.55*q**1.28)
    position.setZ(i,position.getZ(i)-.05*q)
    uv.setY(i,uv.getY(i)*6)
  }
  far.computeVertexNormals()
  trunks.push(far)
  crowns.push(backdropCrown())
  return {crowns,trunks,bushes}
}
type Library=Awaited<ReturnType<typeof readLibrary>>

let library:Promise<Library>|undefined
function loadModels(){
  return library??=readLibrary().catch(error=>{library=undefined;throw error})
}

// The final LOD needs small gaps between leaflets, including in the shadow
// pass. Baking an alpha mask once keeps distant silhouettes finely cut.
function frondMap(){
  const w=128,h=384,rgba=new Uint8Array(4*w*h)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=(i+.5)/w-.5,v=(j+.5)/h,r=Math.abs(2*u)
    const pitch=22*(v-.065*r-.046*r*r)+(u<0?.32:0)
    const leaf=Math.round(pitch)
    const extent=.74+.25*hash(leaf,u<0?1:0,14)
    const fresh=hash(leaf,u<0?1:0,17)
    const rachis=r<.051
    const blade=r<extent&&Math.abs(pitch-leaf)<.43-.245*r && leaf>=0
    const k=4*(j*w+i)
    rgba[k]=rgba[k+1]=rgba[k+2]=rachis?155:165+88*fresh
    rgba[k+3]=rachis||blade?255:0
  }
  const texture=new T.DataTexture(rgba,w,h)
  texture.generateMipmaps=true
  texture.minFilter=T.LinearMipmapLinearFilter
  texture.magFilter=T.LinearFilter
  texture.anisotropy=2
  texture.needsUpdate=true
  return texture
}

function vegetationMaterials(origin:XZ){
  const breeze={value:0}
  const wind:T.Material['onBeforeCompile']=shader=>{
    shader.uniforms.breeze=breeze
    shader.uniforms.offsetPhase={value:(.084*origin.x+.054*origin.z)%(2*Math.PI)}
    shader.vertexShader='uniform float breeze,offsetPhase;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      float trunk=clamp(position.y/8.45,0.,1.);
      float radius=length(position.xz-vec2(1.55,-.05));
      float tip=smoothstep(5.,7.,position.y)*max(radius-.28,0.);
      float ground=smoothstep(.22,.98,position.y)*(1.-smoothstep(1.1,2.5,position.y))*smoothstep(.32,.55,length(position.xz));
      float phase=dot(instanceMatrix[3].xz,vec2(.084,.054))+offsetPhase;
      float gust=sin(phase+breeze*.91)+.37*cos(phase+breeze*1.63);
      vec2 wind=vec2(dot(instanceMatrix[0].xz,vec2(.8,-.6)),dot(instanceMatrix[2].xz,vec2(.8,-.6)));
      transformed.xz+=wind*(trunk*trunk*.125+ground*.068)*gust;
      float flutter=phase+breeze*2.14+position.z*.78+position.x*.41;
      transformed.y+=tip*.039*(sin(flutter)+.34*sin(2.7*flutter));
      transformed.x+=tip*.02*cos(flutter);`)
  }
  const leaves=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.78})
  const depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide})
  leaves.onBeforeCompile=depth.onBeforeCompile=wind
  const fronds=frondMap()
  const backdrop=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.78,map:fronds,alphaTest:.37})
  const backDepth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide,map:fronds,alphaTest:.37})
  backdrop.onBeforeCompile=backDepth.onBeforeCompile=wind
  const bark=new T.MeshStandardMaterial({color:0xa1845f,roughness:.9})
  bark.onBeforeCompile=wind
  return {leaves,depth,bark,breeze,fronds,backdrop,backDepth}
}


type Plant = XZ & {y:number,yaw:number,width:number,height:number,variation:number}
type Garden={palms:Plant[],shrubs:Plant[]}

const gardenCache=new WeakMap<District,Garden>()
const radius=194
const spacing=8

function hash(i:number,j:number,k=0){
  let a=Math.imul(i,73856093)^Math.imul(j,19349663)^Math.imul(k,83492791)
  a=Math.imul(a^(a>>>16),0x7feb352d)
  a=Math.imul(a^(a>>>15),0x846ca68b)
  return ((a^(a>>>16))>>>0)/4294967296
}

// Cache the street exclusion margin once per district. The narrow-phase
// test uses the true segment distance, including junctions and dead ends.
function makeStreetMask(d:District){
  const step=16
  type Edge={x:number,z:number,dx:number,dz:number,inv:number,margin:number}
  const bins=new Map<number,Edge[]>()
  const key=(x:number,z:number)=>x*65536+z
  for(const {width,line} of d.roads)for(let j=1;j<line.length;j++){
    const {x,z}=line[j-1],b=line[j],dx=b.x-x,dz=b.z-z
    const margin=width*.5+2.56
    const west=Math.max(Math.min(x,b.x)-margin,d.center.x-radius-4)
    const east=Math.min(Math.max(x,b.x)+margin,d.center.x+radius+4)
    const lo=Math.max(Math.min(z,b.z)-margin,d.center.z-radius-4)
    const hi=Math.min(Math.max(z,b.z)+margin,d.center.z+radius+4)
    const edge={x,z,dx,dz,inv:1/(dx*dx+dz*dz||1),margin:margin*margin}
    for(let u=Math.floor(west/step);u<=Math.floor(east/step);u++){
      for(let v=Math.floor(lo/step);v<=Math.floor(hi/step);v++){
        const id=key(u,v)
        const bin=bins.get(id)
        if(bin)bin.push(edge);else bins.set(id,[edge])
      }
    }
  }
  return (x:number,z:number)=>{
    const bin=bins.get(key(Math.floor(x/step),Math.floor(z/step)))
    if(!bin)return false
    for(const edge of bin){
      const u=x-edge.x,v=z-edge.z
      const t=Math.max(0,Math.min(1,(edge.dx*u+edge.dz*v)*edge.inv))
      if((u-t*edge.dx)**2+(v-t*edge.dz)**2<edge.margin)return true
    }
    return false
  }
}

function garden(d:District):Garden{
  const previous=gardenCache.get(d)
  if(previous)return previous
  const palms:Plant[]=[], shrubs:Plant[]=[]
  const street=makeStreetMask(d)
  const {x:cx,z:cz}=d.center
  const free=(x:number,z:number,margin:number)=>d.land(x,z)&&!street(x,z)&&!d.occupied(x,z,margin)
  function plant(x:number,z:number,sidewalk:boolean){
    if((x-cx)**2+(z-cz)**2>radius*radius||!free(x,z,1.35))return
    const i=Math.round((x+d.origin.x)*10),j=Math.round((z+d.origin.z)*10)
    const rnd=(seed:number)=>hash(i,j,seed)
    const y=d.ground(x,z)
    if(!Number.isFinite(y)||Math.abs(d.ground(x+1.4,z)-y)>.91||Math.abs(d.ground(x,z+1.4)-y)>.91)return
    const height=.68+rnd(3)*.53,width=.72+rnd(2)*.34
    const yaw=rnd(1)*2*Math.PI
    const tx=x+1.45*width*Math.cos(yaw),tz=z-1.45*width*Math.sin(yaw)
    if(!free(tx,tz,sidewalk?1.25:1.8))return
    // Keep the leaning stem and foliage well separated from neighbouring palms.
    for(const p of palms)if((x-p.x)**2+(z-p.z)**2<33)return
    palms.push({x,y:y-.027,z,yaw,width,height,variation:rnd(4)})
    const count=sidewalk?4:Math.floor(rnd(5)*4)
    for(let n=0;n<count;n++){
      const a=rnd(6+n)*2*Math.PI,r=.56+rnd(10+n)*1.18
      const u=x+Math.cos(a)*r,v=z+Math.sin(a)*r
      if(!free(u,v,.54))continue
      const scale=.29+.56*rnd(14+n)
      shrubs.push({x:u,y:d.ground(u,v)+.012,z:v,yaw:a,width:scale,
        height:scale*(.84+.38*rnd(18+n)),variation:rnd(22+n)})
    }
  }
  // Anchor verge rows to a fixed sequence of world-space transects.
  // The source crops paths whenever a new district is loaded. Distances
  // from their current endpoints would move all the palms along the street.
  const interval=11.8
  for(const {line,width} of d.roads){
    if(width<2.7)continue
    for(let k=1;k<line.length;k++){
      const a=line[k-1],b=line[k],dx=b.x-a.x,dz=b.z-a.z
      const segment=Math.hypot(dx,dz)
      if(segment<.001)continue
      const axis=Math.abs(dx)>Math.abs(dz)?'x':'z'
      const u=a[axis]+d.origin[axis],v=b[axis]+d.origin[axis]
      for(let i=Math.floor(Math.min(u,v)/interval);i<=Math.floor(Math.max(u,v)/interval);i++){
        const offset=(i+.2+.6*hash(i,axis==='x'?0:1,32))*interval
        const t=(offset-u)/(v-u)
        if(t<0||t>=1)continue
        const x=a.x+t*dx,z=a.z+t*dz
        const ix=Math.round((x+d.origin.x)*.5),iz=Math.round((z+d.origin.z)*.5)
        for(const side of [-1,1]){
          if(hash(ix,iz,32+side)>(width>=5?.8:.56))continue
          const edge=side*Math.sign(v-u)*(width*.5+2.95+hash(ix,iz,36+side)*1.6)
          plant(x-dz/segment*edge,z+dx/segment*edge,true)
        }
      }
    }
  }
  // A world-anchored jittered grid fills gardens between road corridors.
  const ox=cx+d.origin.x,oz=cz+d.origin.z
  for(let i=Math.floor((ox-radius)/spacing);i<=Math.floor((ox+radius)/spacing);i++){
    for(let j=Math.floor((oz-radius)/spacing);j<=Math.floor((oz+radius)/spacing);j++){
      if(hash(i,j,41)>.27)continue
      const x=(i+.14+.72*hash(i,j,42))*spacing-d.origin.x
      const z=(j+.14+.72*hash(i,j,43))*spacing-d.origin.z
      plant(x,z,false)
    }
  }
  const result={palms,shrubs}
  gardenCache.set(d,result)
  return result
}

export function palmLocations(d:District):XZ[]{return garden(d).palms}

// The distant fronds keep the same bent trunk and crown pivot as the GLB.
// 96 ribbon triangles instead of 2,570 individual leaflets at this scale.
function backdropCrown(){
  const positions:number[]=[],colors:number[]=[],indices:number[]=[],uv:number[]=[]
  for(let j=0;j<16;j++){
    const a=j*2.39996
    const hue=.72+.26*hash(j,0,63)
    const c=Math.cos(a),s=Math.sin(a),reach=2.6+.91*hash(j,1,83)
    const lift=j%3===0?1.9:.1+hash(j,2,93)
    const offset=positions.length/3
    for(let k=0;k<=3;k++){
      const q=k/3,radial=q*reach
      const y=8.4+lift*q+3.5*q*(1-q)-1.67*q*q
      const width=[.14,.51,.48,.065][k]
      for(const side of [-1,1]){
        positions.push(1.55+c*radial+s*side*width,y,-.05+s*radial-c*side*width)
        uv.push((side+1)/2,q)
        const tint=hue*(.75+.28*q)
        colors.push(.075*tint,.245*tint,.038*tint)
      }
      const i=offset+2*k
      if(k)indices.push(i-2,i-1,i,i,i-1,i+1)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

// Decode a small mip chain of the same bark texture. It is shared across all
// nearby districts and does not delay the first visible vegetation.
let barkTexture:Promise<T.Texture>|undefined
function loadBark(){
  return barkTexture??=fetch('/street/mats/bark-diff.jpg').then(async response=>{
    if(!response.ok)throw Error('Corteccia non disponibile')
    const image=await createImageBitmap(await response.blob(),{
      imageOrientation:'flipY',resizeWidth:768,resizeHeight:768,resizeQuality:'high'
    })
    const map=new T.Texture(image)
    map.anisotropy=4;map.colorSpace=T.SRGBColorSpace
    map.wrapS=map.wrapT=T.RepeatWrapping
    map.needsUpdate=true
    return map
  }).catch(error=>{barkTexture=undefined;throw error})
}

type Rank={plants:Plant[],mesh:T.InstancedMesh[],limit:number,range:number}
type Candidate={plant:Plant,distance:number}
const byDistance=(a:Candidate,b:Candidate)=>a.distance-b.distance

// Instances are packed in distance order. A limited quota of large palms
// leaves enough room for the undergrowth and the backdrop in dense streets.
export async function createPalms(d:District):Promise<Layer>{
  const {palms,shrubs}=garden(d)
  if(!palms.length)return {update(){},dispose(){}}
  d.signal.throwIfAborted()
  const {crowns,trunks,bushes}=await loadModels()
  d.signal.throwIfAborted()
  const {leaves,depth,bark,breeze,fronds,backdrop,backDepth}=vegetationMaterials(d.origin)
  const group=new T.Group()
  group.name='Palme e giardini'
  let disposed=false
  void loadBark().then(map=>{
    if(disposed||d.signal.aborted)return
    bark.color.setHex(0xfff8f0);bark.map=map;bark.needsUpdate=true
  }).catch(()=>{/* Keep a diffuse trunk if the optional colour map is absent. */})

  function batch(geometry:T.BufferGeometry,material:T.Material,n:number,name:string,shadow:boolean){
    const mesh=new T.InstancedMesh(geometry,material,n)
    mesh.name=name
    mesh.count=0
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.castShadow=shadow
    mesh.receiveShadow=shadow
    if(material===leaves||material===bark)mesh.customDepthMaterial=depth
    if(material===backdrop)mesh.customDepthMaterial=backDepth
    group.add(mesh)
    return mesh
  }

  const groves:Rank[]=[1,7,25,490].map((limit,index)=>({
    plants:[],limit,range:[24,66,112,Infinity][index],
    mesh:[batch(trunks[index],bark,limit,'Coconut bark LOD'+index,true),
          batch(crowns[index],index===3?backdrop:leaves,limit,'Palm crown LOD'+index,true)]
  }))
  const cover:Rank[]=[8,106].map((limit,index)=>({
    plants:[],limit,range:[16,82][index],
    mesh:[batch(bushes[index],leaves,limit,'Tropical ground cover LOD'+index,index===0)]
  }))

  const placement=new T.Object3D()
  const color=new T.Color()
  const previous=new T.Vector3(Infinity,Infinity,Infinity),look=previous.clone()
  const sight=new T.Vector3()
  const candidates:Candidate[]=[]
  function fill(plants:Plant[],ranks:Rank[],isPalm:boolean){
    candidates.length=0
    const gaze=sight.subVectors(d.target,d.camera)
    const sight2=gaze.lengthSq(),sightLength=Math.sqrt(sight2)||1
    const range=ranks[ranks.length-1].range
    for(const plant of plants){
      const {x,y,z,height}=plant
      const u=x-d.camera.x, v=y-d.camera.y,w=z-d.camera.z
      const distance=Math.sqrt(u*u+(v+(isPalm?height*5:0))**2+w*w)
      if(distance>range)continue
      // Spend the most expensive foliage on the visible side of the grove.
      const facing=(u*gaze.x+(v+(isPalm?height*5:0))*gaze.y+w*gaze.z)/(Math.max(.1,distance)*sightLength)
      const priority=1+2.1*(1-T.MathUtils.smoothstep(facing,.36,.89))
      candidates.push({plant,distance:priority*distance})
    }
    candidates.sort(byDistance)
    let cursor=0
    for(const rank of ranks){
      rank.plants.length=0
      while(rank.plants.length<rank.limit&&cursor<candidates.length&&candidates[cursor].distance<rank.range){
        rank.plants.push(candidates[cursor++].plant)
      }
      for(const part of rank.mesh){
        part.count=rank.plants.length
        part.visible=part.count>0
        part.frustumCulled=false
      }
    }
  }
  // Root contact beyond the sun shadow map. Align the decal with the local slope.
  const plane=new T.PlaneGeometry(2,2).rotateX(-Math.PI/2)
  const shade=new T.ShaderMaterial({
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    vertexShader:`varying vec2 offset;
      void main(){offset=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 offset;
      void main(){float r=dot(offset,offset);gl_FragColor=vec4(.053,.034,.016,.48*exp(-4.5*r)*(1.-smoothstep(.6,1.,r)));}`,
  })
  const contacts=batch(plane,shade,palms.length,'Palm roots',false)
  contacts.count=palms.length
  contacts.renderOrder=-4
  palms.forEach(({x,y,z,width},i)=>{
    const r=width*1.62
    const dx=(d.ground(x+r,z)-d.ground(x-r,z))*.5
    const dz=(d.ground(x,z+r)-d.ground(x,z-r))*.5
    contacts.setMatrixAt(i,placement.matrix.set(r,0,0,x, dx,1,dz,y+.098, 0,0,r,z, 0,0,0,1))
  })

  const axis=new T.Vector3(),tilt=new T.Quaternion(),up=new T.Vector3(0,1,0)
  const water={} as WaterSample
  let history:DistrictHistory|null=null,failed:ReturnType<typeof palmHistory>|undefined
  function pose(ranks:Rank[],isPalm:boolean,t:number){
    for(const {mesh,plants} of ranks){
      for(let i=0;i<plants.length;i++){
        const p=plants[i],v=p.variation
        const flow=history?history.sample(p.x,p.z,t,water):d.sample(p.x,p.z,t)
        const h=history&&water.marine?0:flow.h
        const speed=Math.hypot(flow.vx,flow.vz)
        const wet=T.MathUtils.smoothstep(h,.02,isPalm?4.2:.6)
        const hit=isPalm?failed?.(p,t):undefined
        placement.position.set(p.x,p.y,p.z)
        placement.quaternion.setFromAxisAngle(up,p.yaw)
        if(hit||h>.02&&speed>.01){
          const bent=hit?T.MathUtils.smoothstep(t-hit.at,0,2.42+v):0
          const angle=hit ? .12+(1.11+.14*v)*bent:
            (isPalm ? .12 : .78)*Math.tanh(speed*h*.14)
          if(hit)axis.set(hit.z,0,-hit.x)
          else axis.set(flow.vz/speed,0,-flow.vx/speed)
          placement.quaternion.premultiply(tilt.setFromAxisAngle(axis,angle))
        }
        placement.scale.set(p.width,p.height,p.width)
        placement.updateMatrix()
        for(const part of mesh){
          part.setMatrixAt(i,placement.matrix)
          if(part.material===bark)color.setRGB(.82+.28*v,.8+.24*v,.77+.21*v).multiplyScalar(1-.38*wet)
          else color.setRGB(.74+.64*v,.91+.23*v,.94-.32*v).multiplyScalar(1-.23*(isPalm?T.MathUtils.smoothstep(h,5,9):wet))
          part.setColorAt(i,color)
        }
      }
      for(const part of mesh){
        if(!part.count)continue
        part.instanceMatrix.needsUpdate=true
        if(part.instanceColor)part.instanceColor.needsUpdate=true
      }
    }
  }
  let last=-Infinity
  function update(t:number){
    if(disposed)return
    breeze.value=t
    const moved=previous.distanceToSquared(d.camera)>=2.25||look.distanceToSquared(d.target)>=2.25
    const field=d.history?.()
    if(field&&history!==field){
      history=field
      failed=palmHistory(field)
    }else if(!moved&&last===t)return
    last=t
    if(moved){
      previous.copy(d.camera);look.copy(d.target)
      fill(palms,groves,true)
      fill(shrubs,cover,false)
    }
    pose(groves,true,t)
    pose(cover,false,t)
  }
  update(0)
  d.root.add(group)
  return {update,dispose(){
    if(disposed)return
    disposed=true
    group.removeFromParent()
    for(const {mesh} of [...groves,...cover])for(const part of mesh)part.dispose()
    contacts.dispose();plane.dispose();shade.dispose()
    leaves.dispose();depth.dispose();bark.dispose()
    backdrop.dispose();backDepth.dispose();fronds.dispose()
  }}
}
