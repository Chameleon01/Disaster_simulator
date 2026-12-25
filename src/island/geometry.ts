import * as T from 'three'
import {appearanceSeed,roofClays,roofConcrete,roofMetals,walls} from './appearance'
import {buildRoads} from './roads'
import type {Earth} from '../earth'
import {localFrame} from './projection'
import type {Site} from './terrain'
import type {Payload} from './tiles'
import {impactVertex,registerImpactMesh,type ImpactRange} from './urban/impact'

const shadowCorners=[[-1,-1],[1,-1],[1,1],[-1,1]] as const

function buildingMaterial(){
  return new T.ShaderMaterial({
    side:T.DoubleSide,vertexColors:true,uniforms:{rise:{value:0}},
    blending:T.CustomBlending,blendSrc:T.SrcAlphaFactor,blendDst:T.OneMinusSrcAlphaFactor,
    blendSrcAlpha:T.OneFactor,blendDstAlpha:T.OneMinusSrcAlphaFactor,
    vertexShader:`
      attribute vec3 facade;
      varying vec3 shade, local, uvh;
      varying vec2 roofCoordinates;
      varying float range,footClearance;
      uniform float rise;
      ${impactVertex}
      void main(){
        shade=color;local=position;uvh=facade;
        vec3 p=position;
        bool contact=facade.x<-3.5;
        if(!contact)p.y-=(1.-rise)*max(0.,facade.z);
        vec3 moved=impactPosition(p,1.-step(0.,facade.x));
        if(!contact)p=moved;
        if(impactDamage>0.&&!contact)local=p;
        vec2 along=vec2(1.,0.);
        if(facade.x<0.&&!contact)along=vec2(cos(facade.y),sin(facade.y));
        roofCoordinates=vec2(dot(position.xz,along),dot(position.xz,vec2(-along.y,along.x)));
        footClearance=p.y-impactPiece.z;
        vec4 eye=modelViewMatrix*vec4(p,1.);
        range=length(eye.xyz);
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`
      varying vec3 shade, local, uvh;
      varying vec2 roofCoordinates;
      varying float range,footClearance;
      varying float impactDamage;
      uniform float rise;

      float seam(float position,float width){
        float projected=fwidth(position);
        return (1.-smoothstep(width,width+max(projected,.05),abs(fract(position)-.5)))
          *(1.-smoothstep(.20,.65,projected));
      }

      void main(){
        if(uvh.x<-3.5){
          float edge=max(abs(uvh.y),abs(uvh.z));
          float coverage=1.-smoothstep(.57,1.,edge);
          float opacity=coverage*.37*rise*(1.-smoothstep(1.7,2.55,range));
          opacity*=mix(1.,.33,impactDamage);
          if(opacity<.012)discard;
          gl_FragColor=vec4(.12,.14,.13,opacity);
          return;
        }
        vec3 face=cross(dFdx(local),dFdy(local));
        vec3 n=face*inversesqrt(max(dot(face,face),1.e-10));
        float sun=max(0.,dot(n,normalize(vec3(-.63,.66,-.42))));
        float sky=.56+.10*max(0.,n.y);
        vec3 c=shade*(vec3(.91,.95,1.03)*sky+vec3(1.09,1.01,.89)*.44*sun);
        if(uvh.x<0.){
          vec2 p=roofCoordinates;
          float stain=sin(p.x*.49+p.y*.31)*sin(p.y*.72-p.x*.19);
          float broad=sin(p.x*.20-p.y*.36);
          float material;
          if(uvh.x> -1.5){
            material=-.17*seam(p.y*2.15,.065)-.075*seam(p.x*1.63,.07);
          }else if(uvh.x> -2.5){
            material=-.21*seam(p.x*1.7,.055)-.10*seam(p.y*.37,.07);
          }else{
            material=-.14*seam(p.x*.29,.065)-.12*seam(p.y*.32,.065);
          }
          c*=1.+material+.091*stain+.046*broad;
        }else{
          vec2 f=fract(uvh.xy);
          vec2 aa=max(vec2(.018),fwidth(uvh.xy));
          float detail=1.-smoothstep(.16,.52,max(aa.x,aa.y));
          vec2 opening=1.-smoothstep(vec2(.22,.20)-aa,vec2(.22,.20)+aa,abs(f-vec2(.5,.54)));
          float pane=opening.x*opening.y;
          float jamb=clamp((f.y-.37)*3.6,0.,1.)*.24;
          vec3 glass=mix(vec3(.15,.19,.20),vec3(.32,.39,.38),jamb+sun*.44);
          float door=(1.-step(.99,uvh.y))*(1.-step(1.,uvh.x))*opening.x*(1.-smoothstep(.70,.74+aa.y,f.y));
          float ledge=seam(uvh.y-.42,.035);
          c=mix(c,glass,pane*detail*.88);
          c=mix(c,vec3(.28,.24,.20),door*detail*.73);
          c*=1.-.23*ledge-.06*sin(6.283*uvh.x*.44+local.y*.5);
          c*=.56+.44*smoothstep(.0,1.8,footClearance);
        }
        c=mix(c,c*.68+vec3(.08,.066,.05),.62*impactDamage);
        gl_FragColor=vec4(mix(c,vec3(.48,.55,.56),.28*smoothstep(1.3,4.5,range)),1.);
      }`
  })
}

type Frame=ReturnType<typeof localFrame>
function buildShells(t:Payload,frame:Frame){
  const count=t.houses.reduce((sum,h)=>{
    const corners=(h.length-4)/2
    return sum+4*corners+(h[3]?18:3*(corners-2))+4
  },0)
  const pos=new Float32Array(count*3),facade=new Float32Array(count*3),color=new Uint8Array(count*3)
  const pieces=new Float32Array(count*3)
  const indices=new Uint32Array(count*2)
  const contactIndices=new Uint32Array(6*t.houses.length)
  const ranges:ImpactRange[]=[]
  let vertices=0,k=0
  function vertex(p:T.Vector3,y:number,base:number,c:number,u:number,v:number,pieceX:number,pieceZ:number){
    const i=vertices++*3
    pos[i]=p.x;pos[i+1]=y;pos[i+2]=p.z
    color[i]=c>>16;color[i+1]=c>>8;color[i+2]=c
    facade[i]=u;facade[i+1]=v;facade[i+2]=y-base
    pieces[i]=pieceX;pieces[i+1]=pieceZ;pieces[i+2]=p.y
  }
  function tri(i:number,j:number,l:number){
    indices[k++]=i;indices[k++]=j;indices[k++]=l
  }
  function add(h:number[]){
    const id=h[0],height=h[1]/10,pitched=h[3]
    const ring:T.Vector3[]=[]
    const start=vertices
    let base=-Infinity,centerX=0,centerZ=0
    for(let j=4;j<h.length;j+=2){
      const p=frame.point(h[j],h[j+1])
      base=Math.max(base,p.y)
      centerX+=p.x;centerZ+=p.z
      ring.push(p)
    }
    const rise=pitched?Math.min(2.15,height*.29):0,wallHeight=height-rise
    const eave=base+wallHeight,floors=Math.max(1,Math.round(wallHeight/3.35))
    const seed=appearanceSeed(id),style=(seed>>>5)%10
    const roofKind=pitched?(style<7?1:2):(style<4?2:3)
    const palette=roofKind===1?roofClays:roofKind===2?roofMetals:roofConcrete
    const paint=walls[seed%walls.length],roof=palette[(seed>>>13)%palette.length]
    const n=ring.length
    let longest=0,axisX=1,axisZ=0
    for(let j=0;j<n;j++){
      const a=ring[j],b=ring[(j+1)%n],i=vertices
      const length=Math.hypot(b.x-a.x,b.z-a.z)
      if(length>longest){longest=length;axisX=(b.x-a.x)/length;axisZ=(b.z-a.z)/length}
      const units=Math.max(1,Math.round(length/2.95))
      const bottom=Math.min(a.y,b.y)-.42
      const skirt=floors*(bottom-base)/wallHeight
      const x=(a.x+b.x)/2,z=(a.z+b.z)/2
      vertex(a,bottom,base,paint,0,skirt,x,z);vertex(b,bottom,base,paint,units,skirt,x,z)
      vertex(b,eave,base,paint,units,floors,x,z);vertex(a,eave,base,paint,0,floors,x,z)
      tri(i,i+1,i+2);tri(i,i+2,i+3)
    }
    const roofAngle=Math.atan2(axisZ,axisX)
    centerX/=n;centerZ/=n
    // Ground contact uses one soft oriented quad in the existing building batch.
    let halfAlong=0,halfAcross=0
    for(const p of ring){
      const x=p.x-centerX,z=p.z-centerZ
      halfAlong=Math.max(halfAlong,Math.abs(x*axisX+z*axisZ))
      halfAcross=Math.max(halfAcross,Math.abs(z*axisX-x*axisZ))
    }
    const shadowSize=Math.min(height*.39,5)
    const across=halfAcross+shadowSize+1.15,along=halfAlong+shadowSize+1.15
    const shadowX=centerX+.64*shadowSize,shadowZ=centerZ+.42*shadowSize
    const quad=vertices
    for(const [u,v] of shadowCorners){
      const x=shadowX+u*along*axisX-v*across*axisZ,z=shadowZ+u*along*axisZ+v*across*axisX
      const ground=frame.groundAt(x,z)
      vertex(new T.Vector3(x,ground,z),ground+.19,ground+.19-v,0,-4,u,shadowX,shadowZ)
    }
    contactIndices.set([quad,quad+1,quad+2,quad,quad+2,quad+3],6*ranges.length)
    // Split the roof into independent panels, retaining indexed wall quads.
    function roofPiece(i:number,j:number,l:number){
      const a=ring[i],b=ring[j],c=ring[l],first=vertices
      const x=(a.x+b.x+c.x)/3,z=(a.z+b.z+c.z)/3
      vertex(a,i<n?eave:base+height,base,roof,-roofKind,roofAngle,x,z)
      vertex(b,j<n?eave:base+height,base,roof,-roofKind,roofAngle,x,z)
      vertex(c,l<n?eave:base+height,base,roof,-roofKind,roofAngle,x,z)
      tri(first,first+1,first+2)
    }
    if(pitched&&ring[0].distanceToSquared(ring[1])>ring[1].distanceToSquared(ring[2]))
      ring.push(ring.shift()!)
    if(pitched){
      // Hipped roof, ridge between the two short edges. Only convex quads
      // reach this branch. Earcut handles all other mapped footprints.
      const a=ring[0].clone().lerp(ring[1],.5),b=ring[2].clone().lerp(ring[3],.5)
      ring.push(a.clone().lerp(b,.19),b.lerp(a,.19))
      roofPiece(0,1,4);roofPiece(1,2,5);roofPiece(1,5,4)
      roofPiece(2,3,5);roofPiece(3,0,4);roofPiece(3,4,5)
    }else{
      const outline=ring.map(p=>new T.Vector2(p.x,p.z))
      for(const [i,j,l] of T.ShapeUtils.triangulateShape(outline,[]))roofPiece(i,j,l)
    }
    ranges.push({id:String(id),start,end:vertices,base,height,centerX,centerZ})
  }
  function finish(){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.BufferAttribute(pos.subarray(0,vertices*3),3))
    geo.setAttribute('facade',new T.BufferAttribute(facade.subarray(0,vertices*3),3))
    geo.setAttribute('color',new T.BufferAttribute(color.subarray(0,vertices*3),3,true))
    geo.setAttribute('impactPiece',new T.BufferAttribute(pieces.subarray(0,vertices*3),3))
    indices.set(contactIndices,k)
    geo.setIndex(new T.BufferAttribute(indices.subarray(0,k+contactIndices.length),1))
    return {geo,shellIndices:k}
  }
  return {add,finish,ranges}
}

export type Models={geometry:T.BufferGeometry,material:T.Material}[]
export async function buildTile(s:Site,t:Payload,earth:Earth,signal:AbortSignal){
  const frame=localFrame(s,t,earth.groundMeters),{group}=frame
  const builder=buildShells(t,frame)
  let tick=performance.now()
  for(let i=0;i<t.houses.length;i++){
    builder.add(t.houses[i])
    if(i%64===63&&performance.now()-tick>3){
      await new Promise(requestAnimationFrame)
      signal.throwIfAborted()
      tick=performance.now()
    }
  }
  const material=buildingMaterial(),{geo,shellIndices}=builder.finish()
  if(t.houses.length){
    const buildings=new T.Mesh(geo,material)
    buildings.renderOrder=1
    Object.assign(material.uniforms,registerImpactMesh(buildings,builder.ranges))
    group.add(buildings)
  }
  const roads=buildRoads(t.roads,frame.point)
  if(roads)group.add(roads)
  const props=new T.Group()
  group.add(props)
  function populate(models:Models){
    if(props.children.length)return false
    const model=new T.Object3D()
    models.forEach(({geometry,material},kind)=>{
      const records=t.details.filter(a=>a[2]===kind)
      if(!records.length)return
      const mesh=new T.InstancedMesh(geometry,material,records.length)
      records.forEach(([u,v,,size],i)=>{
        model.position.copy(frame.point(u,v));model.position.y-=.12
        model.rotation.y=(u+v)*.138
        const scale=size*.01,width=kind===1?2.05:kind===0?1.55:1
        model.scale.set(scale*width,scale,scale*width)
        model.updateMatrix()
        mesh.setMatrixAt(i,model.matrix)
      })
      props.add(mesh)
    })
    return true
  }
  const start=performance.now()
  return {
    group,populate,
    show(distance:number,range:number){
      group.visible=range<5.4
      const loaded=T.MathUtils.smoothstep(performance.now()-start,0,350)
      material.uniforms.rise.value=loaded*(1-T.MathUtils.smoothstep(range,2.6,5.4))
      const district=earth.scene.userData.nearDistrict
      geo.setDrawRange(0,range<2.55&&!district?geo.index!.count:shellIndices)
      props.visible=distance<1.06&&range<1.55&&!district
    },
    dispose(){
      group.removeFromParent()
      for(const child of props.children)(child as T.InstancedMesh).dispose()
      roads?.material.dispose();roads?.geometry.dispose()
      material.dispose();geo.dispose()
    }
  }
}
