import * as T from 'three'
import type {Earth} from '../../earth'
import {position} from '../projection'

export const overviewLimitKm=248
export const overviewNearKm=.65
const cellStep=.01, chunkSize=10, never=65535
const bandCaps=[30,86,176] as const
const detailWidth=128

type Block={col:number,row:number,count:number,offset:number}
type Chunk={mesh:T.Points,count:number[]}
type Catalog={west:number,south:number,blocks:Iterable<Block>}

function random(index:number){
  let hash=Math.imul(index^(index>>>16),0x45d9f3b)
  hash=Math.imul(hash^(hash>>>16),0x45d9f3b)
  return ((hash^(hash>>>16))>>>0)/4294967296
}

function stride(count:number){
  // A coprime step visits each ordinal once and spreads nearby ranks.
  let step=Math.max(1,Math.floor(count*.618))
  while(step>1){
    let a=count,b=step
    while(b)[a,b]=[b,a%b]
    if(a===1)break
    step--
  }
  return step
}

function materialFor(earth:Earth,coverage:T.DataTexture){
  const u=earth.uniforms
  return new T.ShaderMaterial({
    uniforms:{
      fineHeight:u.fineHeight, terrainArea:u.detail, exaggeration:u.exaggeration,
      detailCoverage:{value:coverage}, detailSize:{value:new T.Vector2(coverage.image.width,coverage.image.height)},
      clock:{value:0},range:{value:135},pixelRatio:{value:1},
    },
    vertexShader:`
      attribute float threshold, blockSlot;
      uniform sampler2D fineHeight, detailCoverage;
      uniform vec4 terrainArea;
      uniform vec2 detailSize;
      uniform float clock, range, pixelRatio, exaggeration;
      varying vec4 shade;
      varying vec2 heading;
      varying float rubble;

      // Same spherical reference and stable half angles as Earth's terrain.
      vec3 surface(vec2 local, float h){
        vec2 a=radians(local);
        float lat=a.y-0.153588974;
        float q=sin(a.x*.5),s=sin(a.y*.5),extra=-2.*q*q*cos(lat);
        vec3 offset=vec3(cos(lat)*sin(a.x),-2.*s*s+extra*.98822838,-sin(a.y)+extra*-.15298584);
        return (6371.+h)*offset+vec3(0.,h,0.);
      }
      void main(){
        float tier=floor(position.z), seed=fract(position.z);
        vec2 geo=position.xy+vec2(116.32,-8.8);
        vec2 uv=(geo-terrainArea.xy)/(terrainArea.zw-terrainArea.xy);
        float ground=max(0.,texture2D(fineHeight,uv).r)*exaggeration;
        float lift=4.+min(38.,range*.32);
        gl_Position=projectionMatrix*viewMatrix*vec4(surface(position.xy,(ground+lift)*.001),1.);
        float alpha=.46;
        if(tier>1.5)alpha*=1.-smoothstep(13.,25.,range);
        else if(tier>.5)alpha*=1.-smoothstep(37.,65.,range);
        vec2 slot=vec2(mod(blockSlot,detailSize.x),floor(blockSlot/detailSize.x));
        alpha*=1.-texture2D(detailCoverage,(slot+.5)/detailSize).r;
        alpha*=smoothstep(.65,2.3,range)*(1.-smoothstep(152.,248.,range));
        float age=clock-threshold;
        rubble=smoothstep(0.,16.,age);
        float flash=step(0.,age)*(1.-smoothstep(2.,26.,age));
        float warm=smoothstep(.25,.83,seed);
        vec3 roof=mix(vec3(.43,.44,.42),vec3(.64,.47,.38),warm);
        roof=mix(roof,vec3(.64,.61,.53),smoothstep(.86,1.,seed)*.67);
        vec3 debris=mix(vec3(.49,.30,.23),vec3(.78,.51,.39),seed);
        vec3 color=mix(mix(roof,debris,rubble),vec3(1.,.48,.14),flash*.83);
        alpha*=1.+.28*rubble+.40*flash;
        float angle=seed*3.14159;
        heading=vec2(cos(angle),sin(angle));
        shade=vec4(color,alpha);
        float size=mix(2.65,1.38,smoothstep(6.,145.,range))*(.82+.29*seed);
        gl_PointSize=max(1.,pixelRatio*size*(1.+.10*flash));
      }`,
    fragmentShader:`
      varying vec4 shade;
      varying vec2 heading;
      varying float rubble;
      void main(){
        vec2 p=2.*gl_PointCoord-1.;
        p=mat2(heading.x,heading.y,-heading.y,heading.x)*p;
        float roof=max(abs(p.x),abs(p.y)*1.3);
        float debris=.76*length(p*vec2(.93,1.19))+.24*roof;
        float dist=mix(roof,debris,rubble);
        float aa=clamp(fwidth(dist)*.56,.18,.65);
        float mask=1.-smoothstep(.79-aa,.79+aa,dist);
        gl_FragColor=vec4(shade.rgb,shade.a*mask);
      }`,
    transparent:true,depthWrite:false,
  })
}

export async function buildOverview(
  earth:Earth,catalog:Catalog,centres:DataView,times:Uint16Array,signal:AbortSignal,
){
  const groups=new Map<string,Block[]>(),slots=new Map<number,number>()
  for(const block of catalog.blocks){
    const key=Math.floor(block.col/chunkSize)+'/'+Math.floor(block.row/chunkSize)
    const group=groups.get(key)
    if(group)group.push(block)
    else groups.set(key,[block])
    slots.set(block.offset,slots.size)
  }
  const levels=new Uint8Array(detailWidth*Math.max(1,Math.ceil(slots.size/detailWidth)))
  const coverage=new T.DataTexture(levels,detailWidth,levels.length/detailWidth,T.RedFormat,T.UnsignedByteType)
  coverage.needsUpdate=true
  const material=materialFor(earth,coverage)
  const root=new T.Group()
  root.name='Tetti panoramici OSM · Lombok'
  const chunks:Chunk[]=[]
  let tick=performance.now()
  let previousTier=-1,dirty=false

  function dispose(){
    root.removeFromParent()
    for(const {mesh} of chunks)mesh.geometry.dispose()
    root.clear()
    material.dispose()
    coverage.dispose()
  }

  try{
    for(const [key,blocks] of groups){
      const count=bandCaps.map(cap=>blocks.reduce((sum,block)=>sum+Math.min(block.count,cap),0))
      const pos=new Float32Array(count[2]*3),event=new Uint16Array(count[2]),tile=new Uint16Array(count[2])
      const cursors=[0,count[0],count[1]]
      let minCol=Infinity,maxCol=-Infinity,minRow=Infinity,maxRow=-Infinity
      for(const block of blocks){
        const {col,row,offset,count:size}=block
        minCol=Math.min(minCol,col);maxCol=Math.max(maxCol,col)
        minRow=Math.min(minRow,row);maxRow=Math.max(maxRow,row)
        const affected:number[]=[]
        for(let i=0;i<size;i++)if(times[offset+i]!==never)affected.push(i)
        const step=stride(size),eventStep=stride(affected.length),slot=slots.get(offset)!
        let next=Math.floor(random(offset+13)*size),nextEvent=Math.floor(random(offset+31)*affected.length)
        let damaged=0,normal=0
        for(let band=0;band<bandCaps.length;band++){
          const total=Math.min(size,bandCaps[band])
          // Keep small affected pockets in the overview while preserving density.
          const damagedTarget=Math.min(affected.length,total,Math.max(2,total-size+affected.length,
            Math.round(total*affected.length/size)))
          const normalTarget=total-damagedTarget
          for(;damaged<damagedTarget;damaged++){
            put(affected[nextEvent],band)
            nextEvent=(nextEvent+eventStep)%affected.length
          }
          for(;normal<normalTarget;normal++){
            while(times[offset+next]!==never)next=(next+step)%size
            put(next,band)
            next=(next+step)%size
          }
        }
        function put(i:number,band:number){
          const source=offset+i,p=cursors[band]++
          pos[p*3]=(centres.getInt32(source*8,true)-116320000)*1e-6
          pos[p*3+1]=(centres.getInt32(source*8+4,true)+8800000)*1e-6
          pos[p*3+2]=band+.999*random(source+599)
          event[p]=times[source]
          tile[p]=slot
        }
        if(performance.now()-tick>3){
          await new Promise(requestAnimationFrame)
          signal.throwIfAborted()
          tick=performance.now()
        }
      }
      const geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.BufferAttribute(pos,3))
      geo.setAttribute('threshold',new T.BufferAttribute(event,1))
      geo.setAttribute('blockSlot',new T.BufferAttribute(tile,1))
      // The shader projects lon/lat. Bound those world points for Three's frustum.
      const lon=catalog.west+(minCol+maxCol+1)*cellStep/2
      const lat=catalog.south+(minRow+maxRow+1)*cellStep/2
      const halfWidth=(maxCol-minCol+1)*cellStep*56,halfHeight=(maxRow-minRow+1)*cellStep*56
      geo.boundingSphere=new T.Sphere(position(lon,lat,2),Math.hypot(halfWidth,halfHeight,2.4)+.3)
      const mesh=new T.Points(geo,material)
      mesh.name='Tetti · '+key
      mesh.renderOrder=3
      root.add(mesh)
      chunks.push({mesh,count})
    }
  }catch(error){
    dispose()
    throw error
  }

  return {
    update(t:number|null){
      const {dist}=earth.pose
      if(t===null||!Number.isFinite(t)||!earth.uniforms.hasFine.value||
        !(dist>overviewNearKm&&dist<overviewLimitKm)){
        root.removeFromParent()
        return
      }
      if(!root.parent)earth.scene.add(root)
      const tier=dist<25?2:dist<65?1:0
      if(tier!==previousTier){
        for(const {mesh,count} of chunks)mesh.geometry.setDrawRange(0,count[tier])
        previousTier=tier
      }
      if(dirty){coverage.needsUpdate=true;dirty=false}
      material.uniforms.clock.value=t
      material.uniforms.range.value=dist
      const dpr=globalThis.devicePixelRatio||1
      material.uniforms.pixelRatio.value=Math.min(dpr,globalThis.innerWidth<700?1.65:1.5)
    },
    setDetail(offset:number,amount:number){
      const slot=slots.get(offset)
      const value=Math.round(T.MathUtils.clamp(amount,0,1)*255)
      if(slot===undefined||levels[slot]===value)return
      levels[slot]=value
      dirty=true
    },
    dispose,
  }
}
