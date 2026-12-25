import * as T from 'three'
import {readJson} from '../data'
import type {Earth} from '../earth'
import {bounds,type Site} from './terrain'
import {checked,nearby,selectTiles,validateTile,type Catalog,type Inventory,type Entry} from './tiles'
import type {buildTile,Models} from './geometry'
import sites from './sites.json'

export const citySites:readonly {id:string,name:string,lon:number,lat:number}[]=sites

type Tile=Awaited<ReturnType<typeof buildTile>>
type Pending={controller:AbortController,tile?:Tile,error?:boolean}

async function readModels(hash:string,signal:AbortSignal,distanceKm:{value:number}):Promise<Models>{
  const [{GLTFLoader},buffer]=await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),checked('details.glb',hash,signal)
  ])
  const {scene}=await new GLTFLoader().parseAsync(buffer,'')
  return ['palm','canopy','lamp'].map((name,i)=>{
    const mesh=scene.getObjectByName(name) as T.Mesh<T.BufferGeometry,T.Material>
    if(!mesh?.geometry.getAttribute('color'))throw Error('Modello urbano incompleto')
    mesh.material.dispose()
    const material=new T.ShaderMaterial({
      vertexColors:true,side:T.DoubleSide,
      uniforms:{distanceKm,tint:{value:i===2?new T.Vector3(.85,.85,.85):new T.Vector3(.64,.70,.49)}},
      vertexShader:`
        varying vec3 lit;
        uniform vec3 tint;
        uniform float distanceKm;
        void main(){
          vec3 up=normalize(mat3(instanceMatrix)*normal);
          float sun=dot(up,normalize(vec3(-.63,.66,-.42)));
          float tone=.84+fract(instanceMatrix[3].x*.031)*.22;
          lit=sqrt(max(vec3(0.),color))*tint*tone*(.79+.41*max(0.,sun)+.10*sun);
          float detail=1.-smoothstep(1.25,1.55,distanceKm);
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position*detail,1.);
        }`,
      fragmentShader:'varying vec3 lit;void main(){gl_FragColor=vec4(lit,1.);}'
    })
    return {geometry:mesh.geometry,material}
  })
}

async function atlas(s:Inventory,signal:AbortSignal){
  const bytes=await checked(s.id+'/ground.webp',s.groundSha256,signal)
  const options:ImageBitmapOptions={imageOrientation:'flipY'}
  if(innerWidth<760)options.resizeWidth=2048
  const image=await createImageBitmap(new Blob([bytes],{type:'image/webp'}),options)
  if(signal.aborted){image.close();signal.throwIfAborted()}
  const texture=new T.Texture(image)
  texture.anisotropy=4;texture.needsUpdate=true
  return texture
}

// All assets are local. Failures affect only the corresponding city layer.
// Keep the H77 replay and the original land material alive throughout.
export function createIslandCities(earth:Earth){
  const {uniforms,pose}=earth
  let catalog:Promise<Catalog>|undefined,models:Models|undefined,loadingModels=false
  let regional=false
  let active:Site|undefined,inventory:Inventory|undefined,ground:T.Texture|undefined
  let controller=new AbortController(),atlasStart=0,hash=''
  const cache=new Map<Entry,Pending>()
  const failures=new Set<string>()
  const warn=(e:unknown,signal:AbortSignal)=>{
    if(signal.aborted||failures.has(String(e)))return
    failures.add(String(e))
    console.warn('Dettaglio urbano non disponibile',e)
  }
  function clear(){
    controller.abort()
    for(const slot of cache.values()){slot.controller.abort();slot.tile?.dispose()}
    cache.clear()
    uniforms.townMix.value=0
    uniforms.townAtlas.value=uniforms.land.value
    ground?.image.close();ground?.dispose()
    active=inventory=ground=undefined
    loadingModels=false
  }
  async function enter(s:Site,signal:AbortSignal){
    catalog??=readJson<Catalog>('/island/manifest.json')
    const data=await catalog
    signal.throwIfAborted()
    const area=data.sites.find(v=>v.id===s.id)
    if(data.version!==1||data.tileMicrodegrees!==6000||!area||
      area.west!==s.west||area.south!==s.south||area.cols!==s.cols||area.rows!==s.rows)
      throw Error('Manifesto urbano non compatibile')
    inventory=area
    hash=data.detailsSha256
    const texture=await atlas(area,signal)
    if(signal.aborted){texture.image.close();texture.dispose();return}
    ground=texture
    uniforms.townArea.value.set(...bounds(s))
    uniforms.townAtlas.value=texture
    atlasStart=performance.now()
  }
  async function load(s:Site,t:Entry,slot:Pending){
    const {signal}=slot.controller
    try{
      const [bytes,{buildTile}]=await Promise.all([
        checked(s.id+'/'+t.col+'-'+t.row+'.json.gz',t.sha256Decoded,signal),import('./geometry')
      ])
      signal.throwIfAborted()
      const data=validateTile(JSON.parse(new TextDecoder().decode(bytes)),s,t)
      // In regional mode the block inventory already supplies structures
      // and roads. Retain the local ground atlas and foreground props.
      if(regional){data.houses=[];data.roads=[]}
      const tile=await buildTile(s,data,earth,signal)
      if(signal.aborted){tile.dispose();return}
      slot.tile=tile
      earth.scene.add(tile.group)
    }catch(e){slot.error=true;warn(e,signal)}
  }
  function update(){
    const whole=!!earth.scene.userData.wholeIsland
    const site=pose.dist<11&&uniforms.hasFine.value?sites.find(s=>nearby(s,pose)):undefined
    if(active!==site||regional!==whole){
      clear()
      regional=whole
      if(!site)return
      active=site;controller=new AbortController()
      const {signal}=controller
      void enter(site,signal).catch(e=>warn(e,signal))
    }
    if(!inventory||!site)return
    if(ground){
      uniforms.townMix.value=.81*(1-T.MathUtils.smoothstep(pose.dist,4,10))*
        T.MathUtils.smoothstep(performance.now()-atlasStart,0,470)
    }
    if(pose.dist<2&&!loadingModels&&!models){
      loadingModels=true
      const {signal}=controller
      void readModels(hash,signal,uniforms.distanceKm).then(result=>{
        if(!signal.aborted)models=result
        else result.forEach(m=>{m.material.dispose();m.geometry.dispose()})
      }).catch(e=>warn(e,signal))
    }
    const selected=regional&&pose.dist>=1.55?[]:selectTiles(inventory,pose,innerWidth<760)
    const wanted=new Set(selected.map(v=>v.tile))
    let pending=0
    for(const [key,slot] of cache){
      if(!wanted.has(key)){
        slot.controller.abort();slot.tile?.dispose();cache.delete(key)
      }else if(!slot.tile&&!slot.error)pending++
    }
    let populated=false
    for(const {tile,d} of selected){
      const slot=cache.get(tile)
      if(slot?.tile){
        slot.tile.show(d,pose.dist)
        if(!populated&&models&&d<1.06&&pose.dist<1.55&&tile.details){
          populated=slot.tile.populate(models)
        }
      }else if(!slot&&pending<2){
        const entry={controller:new AbortController()}
        cache.set(tile,entry);pending++
        void load(site,tile,entry)
      }
    }
  }
  return {update,dispose(){
    clear()
    models?.forEach(m=>{m.material.dispose();m.geometry.dispose()})
    models=undefined
  }}
}
