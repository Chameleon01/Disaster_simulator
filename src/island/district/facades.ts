import * as T from 'three'
import {impactVertex, registerImpactMesh, type ImpactRange} from '../urban/impact'
import type {District, House, Layer, Road, XZ} from './types'
import {facadeGrain} from './facadeGrain'
import {appearanceSeed,roofClays,roofConcrete,roofMetals,walls} from '../appearance'

// Styles follow the plaster, terracotta, painted joinery and sailcloth in
// street/buildings/generate.py. All shop uses and finishes are illustrative.
const styles = [
  [0xe3ab73, 0x326561, 0xda663f, 0xa74d32],
  [0xdeb96e, 0x653b27, 0xb94c36, 0x874735],
  [0xe4ddbf, 0x305865, 0x337a83, 0x9e7b4d],
  [0xd2c38b, 0x2d6b61, 0xea9b4a, 0x915342],
  [0xb6c8bc, 0x305865, 0x385963, 0x9b5f46],
  [0xe8d2b2, 0x55473a, 0xcc8f31, 0xa34c2f],
  [0xe6dcc1, 0x414b46, 0x367974, 0x877b68],
]
const signs = ['WARUNG NASI', 'KOPI LOMBOK', 'KEDAI LAUT', 'BUAH SEGAR', 'TENUN', 'TOKO ROTI', 'PASAR']
const joinery=0, windowPane=1, awning=2, clay=3, metal=4, stucco=5, shutter=6, door=7, bareWall=8, letters=9
const masonry=17,deck=18
const earthPaint=[0xb38568,0xb89b70,0xb89473,0x9d705c]
const coastPaint=[0xb3b99d,0x85aa9f,0xadad9c,0xcfa876]
const atlasHeight=64*8
function makeLettering(){
  if(typeof document==='undefined')return new T.Texture()
  const page=document.createElement('canvas')
  page.width=512;page.height=atlasHeight
  const ctx=page.getContext('2d')
  if(!ctx)return new T.Texture()
  ctx.fillStyle='#fff2ce';ctx.font='bold 38px Georgia, serif'
  ctx.textAlign='center';ctx.textBaseline='middle'
  signs.forEach((label,i)=>{
    const y=64*i
    ctx.fillText(label,page.width/2,y+33,430)
    ctx.fillRect(17,y+5,478,2);ctx.fillRect(17,y+57,478,2)
  })
  const atlas=new T.CanvasTexture(page)
  atlas.flipY=false
  atlas.anisotropy=4
  return atlas
}

function hash(id:string){
  let v=2166136261
  for(let i=0;i<id.length;i++)v=Math.imul(v^id.charCodeAt(i),16777619)
  return v>>>0
}
const clamp=T.MathUtils.clamp
type P={x:number,y:number,z:number}
type Segment={a:XZ,dx:number,dz:number,inv:number,width:number}
function streets(roads:Road[]){
  const segments:Segment[]=[]
  for(const {line,width} of roads){
    if(width<1.5)continue
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz
      if(l2>.01)segments.push({a,dx,dz,inv:1/l2,width})
    }
  }
  return segments
}

function frontOf(h:House,segments:Segment[]){
  let best=24,edge=-1,clearance=0
  let area=0
  const p=h.ring,n=p.length
  for(let i=0;i<n;i++){
    const a=p[i],b=p[(i+1)%n]
    area+=a.x*b.z-b.x*a.z
  }
  const flip=area>0
  for(let i=0;i<n;i++){
    const a=p[i],b=p[(i+1)%n]
    const length=Math.hypot(a.x-b.x,a.z-b.z)
    if(length<2.6)continue
    const x=(a.x+b.x)*.5,z=(a.z+b.z)*.5
    const nx=(b.z-a.z)*(flip?1:-1)/length,nz=(a.x-b.x)*(flip?1:-1)/length
    for(const s of segments){
      const f=clamp(((x-s.a.x)*s.dx+(z-s.a.z)*s.dz)*s.inv,0,1)
      const dx=s.a.x+f*s.dx-x,dz=s.a.z+f*s.dz-z
      const r2=dx*dx+dz*dz
      if(r2>900)continue
      const distance=Math.sqrt(r2)
      const facing=dx*nx+dz*nz
      if(facing<.45*distance)continue
      const gap=distance-s.width*.5
      const score=gap+(distance-facing)*2+.5*Math.max(0,5-length)-.35*s.width
      if(score<best){best=score;edge=i;clearance=gap}
    }
  }
  return {edge,flip,clearance}
}

// Keep the geometry to one draw. Each group of details shares a hinge with the
// corresponding wall or hip panel, including when scrubbing the clock backwards.
class Skin {
  count=0
  indexCount=0
  private positions=new Float32Array(3*8192)
  private surface=new Float32Array(3*8192)
  private colors=new Uint8Array(3*8192)
  private parts=new Float32Array(3*8192)
  private indices=new Uint32Array(8192*2)
  addTriangle(a:number,b:number,c:number){
    const i=this.indexCount
    this.indices[i]=a;this.indices[i+1]=b;this.indices[i+2]=c
    this.indexCount+=3
  }
  ranges:ImpactRange[]=[]
  pivotX=0
  pivotZ=0
  paint=new T.Color()
  vertex(p:P,u:number,v:number,finish:number,ground:number){
    const k=this.count++*3
    if(k===this.positions.length){
      const pos=new Float32Array(k*2),surface=new Float32Array(k*2),parts=new Float32Array(k*2)
      const colors=new Uint8Array(k*2),indices=new Uint32Array(this.indices.length*2)
      pos.set(this.positions);surface.set(this.surface);parts.set(this.parts)
      colors.set(this.colors);indices.set(this.indices)
      this.positions=pos;this.surface=surface;this.parts=parts
      this.colors=colors;this.indices=indices
    }
    this.positions[k]=p.x;this.positions[k+1]=p.y;this.positions[k+2]=p.z
    this.surface[k]=u;this.surface[k+1]=v;this.surface[k+2]=finish
    this.colors[k]=this.paint.r*255+.5;this.colors[k+1]=this.paint.g*255+.5;this.colors[k+2]=this.paint.b*255+.5
    this.parts[k]=this.pivotX;this.parts[k+1]=this.pivotZ;this.parts[k+2]=ground
  }
  quad(a:P,b:P,c:P,d:P,color:number,ground:number,finish=joinery,u=1,v=1){
    const k=this.count
    this.paint.setHex(color)
    this.vertex(a,0,0,finish,ground);this.vertex(b,u,0,finish,ground)
    this.vertex(c,u,v,finish,ground);this.vertex(d,0,v,finish,ground)
    this.addTriangle(k,k+1,k+2);this.addTriangle(k,k+2,k+3)
  }
  face(){
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.BufferAttribute(this.positions.subarray(0,this.count*3),3))
    geometry.setAttribute('color',new T.BufferAttribute(this.colors.subarray(0,this.count*3),3,true))
    geometry.setAttribute('finishUV',new T.BufferAttribute(this.surface.subarray(0,this.count*3),3))
    geometry.setAttribute('impactPiece',new T.BufferAttribute(this.parts.subarray(0,this.count*3),3))
    geometry.setIndex(new T.BufferAttribute(this.indices.subarray(0,this.indexCount),1))
    geometry.computeVertexNormals()
    return geometry
  }
}

// The two base renderers use different hip layouts. Follow the existing ridge,
// turn consistent UVs across each slope and add the projecting fascia board.
function roof(d:District,h:House,skin:Skin,shade:number,roofKind:number){
  const pitched=h.pitched&&h.ring.length===4&&h.roofRise>0
  const ring=h.ring.slice()
  if(!pitched){
    // The bay collection omits courtyard rings, so leave its original flat
    // roofs alone. Elsewhere match the shell's per-triangle impact pivots.
    if(d.bay)return
    const outline=ring.map(p=>new T.Vector2(p.x,p.z))
    const y=h.base+h.height+.038
    skin.paint.setHex(shade)
    for(const [a,b,c] of T.ShapeUtils.triangulateShape(outline,[])){
      skin.pivotX=(ring[a].x+ring[b].x+ring[c].x)/3
      skin.pivotZ=(ring[a].z+ring[b].z+ring[c].z)/3
      const ground=d.ground(skin.pivotX,skin.pivotZ),first=skin.count
      for(const i of [a,b,c]){
        const {x,z}=ring[i]
        skin.vertex({x,y,z},x-h.x,z-h.z,roofKind,ground)
      }
      skin.addTriangle(first,first+1,first+2)
    }
    return
  }
  const span=(a:XZ,b:XZ)=>Math.hypot(b.x-a.x,b.z-a.z)
  if(span(ring[0],ring[1])>span(ring[1],ring[2]))ring.push(ring.shift()!)
  const mid=(a:XZ,b:XZ,t=.5)=>({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t})
  const a=mid(ring[0],ring[1]),b=mid(ring[2],ring[3])
  const ridge=[mid(a,b,.19),mid(b,a,.19)]
  let tip=[ridge[0],ridge[0],ridge[1],ridge[1]]
  if(d.bay){
    let major=0
    for(let i=1;i<4;i++)if(span(ring[i],ring[(i+1)%4])>span(ring[major],ring[(major+1)%4]))major=i
    const p=ring[major],q=ring[(major+1)%4],m=span(p,q)
    if(m<.05)return
    const dx=(q.x-p.x)/m,dz=(q.z-p.z)/m
    tip=ring.map(r=>{
      const u=((r.x-h.x)*dx+(r.z-h.z)*dz)*.71
      const v=(-(r.x-h.x)*dz+(r.z-h.z)*dx)*.07
      return {x:h.x+u*dx-v*dz,z:h.z+u*dz+v*dx}
    })
  }
  const top=h.base+h.height, low=top-h.roofRise
  const peak=tip.map(p=>({...p,y:top+.055}))
  if(d.bay){
    // Bay roofs have a narrow horizontal cap between the tiled slopes.
    skin.pivotX=h.x;skin.pivotZ=h.z
    skin.quad(peak[0],peak[1],peak[2],peak[3],shade,d.ground(h.x,h.z),roofKind,
      span(peak[0],peak[1]),span(peak[0],peak[3]))
  }
  for(let i=0;i<4;i++){
    const j=(i+1)%4,ra=ring[i],rb=ring[j],ta=tip[i],tb=tip[j]
    const length=span(ra,rb)
    if(length<.12)continue
    const edge=(r:XZ,t:XZ)=>{
      const w=d.bay?Math.min(.033,.40/Math.max(.2,span(r,h))):0
      const start=mid(h,r,1+w)
      const reach=Math.max(.45,span(start,t))
      const extra=clamp(.25/reach,0,.24)
      const e=mid(t,start,1+extra)
      return {...e,y:low+(d.bay?.12:0)+.055-(h.roofRise-(d.bay?.12:0))*extra}
    }
    const p=edge(ra,ta),q=edge(rb,tb),r=peak[j],s=peak[i]
    const extent=Math.max(.001,span(p,q))
    const tx=(q.x-p.x)/extent,tz=(q.z-p.z)/extent
    const u=(pt:P)=>(pt.x-p.x)*tx+(pt.z-p.z)*tz
    const v=(pt:P)=>Math.hypot((pt.z-p.z)*tx-(pt.x-p.x)*tz,pt.y-p.y)
    skin.pivotX=(p.x+q.x+r.x+s.x)/4;skin.pivotZ=(p.z+q.z+r.z+s.z)/4
    const ground=d.ground(skin.pivotX,skin.pivotZ)
    const start=skin.count
    skin.paint.setHex(shade)
    for(const pt of [p,q,r,s])skin.vertex(pt,u(pt),v(pt),roofKind,ground)
    skin.addTriangle(start,start+1,start+2)
    if(ta!==tb)skin.addTriangle(start+2,start+3,start)
    skin.quad({...p,y:p.y-.13},{...q,y:q.y-.13},q,p,0x60412d,ground)
    const dx=(q.x-p.x)/length,dz=(q.z-p.z)/length
    const ridgeSide=(pt:P,k:number)=>({x:pt.x+k*dx*.08,y:pt.y+.035+(k===0?.072:0),z:pt.z+k*dz*.08})
    for(const side of [-1,1])skin.quad(ridgeSide(p,side),ridgeSide(p,0),ridgeSide(s,0),ridgeSide(s,side),
      roofKind===metal?0x73878a:0x9c5232,ground)
  }
}

function building(d:District,h:House,skin:Skin,segments:Segment[],distance:number){
  const seed=hash(h.id),style=(seed>>>8)%styles.length
  const [bayPaint,trim,canvas,bayTile]=styles[style]
  const numeric=Number(h.id),mapped=!d.bay&&Number.isFinite(numeric)
  const key=mapped?appearanceSeed(numeric):seed
  const paint=mapped?walls[key%walls.length]:bayPaint
  // Smooth neighbourhood-scale palette bias in island coordinates. Matching
  // streets keep the same colours when the streaming origin moves.
  const x=h.x+d.origin.x,z=h.z+d.origin.z
  const warm=Math.cos(x*.0013+z*.0007)+Math.sin(z*.0021-x*.0005)>0
  const regional=(warm?earthPaint:coastPaint)[(seed>>>4)%4]
  const plaster=new T.Color(paint).lerp(new T.Color(regional),.1+.18*(seed&255)/255)
    .multiplyScalar(.87+.13*(seed>>>24)/255).getHex()
  const finish=(key>>>5)%10
  const roofKind=h.pitched?(finish<7?clay:metal):(mapped&&finish<4?metal:deck)
  const palette=roofKind===clay?roofClays:roofKind===metal?roofMetals:roofConcrete
  const tile=d.bay&&roofKind===clay?bayTile:palette[(key>>>13)%palette.length]
  const {edge,flip,clearance}=frontOf(h,segments)
  const n=h.ring.length
  if(n<3||h.height<1.6)return
  const wallHeight=h.height-h.roofRise
  const floors=clamp(Math.round(wallHeight/3.21),1,7),level=wallHeight/floors
  const start=skin.count
  roof(d,h,skin,tile,roofKind)
  for(let i=0;i<n;i++){
    const a=h.ring[(i+(flip?1:0))%n],b=h.ring[(i+(flip?0:1))%n]
    const length=Math.hypot(b.x-a.x,b.z-a.z)
    if(length<.28)continue
    const tx=(b.x-a.x)/length,tz=(b.z-a.z)/length
    const x=skin.pivotX=(a.x+b.x)*.5,z=skin.pivotZ=(a.z+b.z)*.5
    const ground=d.ground(x,z)
    const pt=(u:number,y:number,v:number)=>({x:a.x+tx*u-tz*v,y:h.base+y,z:a.z+tz*u+tx*v})
    const panel=(u:number,w:number,y:number,height:number,v:number,color:number,kind=joinery,repeat=1,rows=1)=>{
      skin.quad(pt(u,y,v),pt(u+w,y,v),pt(u+w,y+height,v),pt(u,y+height,v),color,ground,kind,repeat,rows)
    }
    const box=(u:number,w:number,y:number,height:number,offset:number,depth:number,color:number)=>{
      const v=offset+depth
      panel(u,w,y,height,v,color)
      skin.quad(pt(u,y,offset),pt(u,y,v),pt(u,y+height,v),pt(u,y+height,offset),color,ground)
      skin.quad(pt(u+w,y,v),pt(u+w,y,offset),pt(u+w,y+height,offset),pt(u+w,y+height,v),color,ground)
      skin.quad(pt(u,y+height,v),pt(u+w,y+height,v),pt(u+w,y+height,offset),pt(u,y+height,offset),color,ground)
      skin.quad(pt(u,y,offset),pt(u+w,y,offset),pt(u+w,y,v),pt(u,y,v),color,ground)
    }
    const street=edge===i
    const detailed=distance<36||street&&distance<72
    const supported=street&&length>3.35&&clearance>.35&&level>2.12&&length<44
      &&!d.occupied(x-tz,z+tx,.12)
    const retail=supported&&clearance<15&&seed%5!==4
    const columns=clamp(Math.round(length/(retail?2.55:3.1)),1,18)
    const unit=length/columns
    // A level slab can stand well above the local grade on the downhill side.
    // Extend a continuous footing through the lowest terrain sample, including
    // mid-span dips along long walls. Keep it in the wall's impact range.
    let bottom=Math.min(h.base,ground,d.ground(a.x,a.z),d.ground(b.x,b.z))
    for(let u=2;u<length;u+=2)bottom=Math.min(bottom,d.ground(a.x+u*tx,a.z+u*tz))
    const foot=bottom-h.base-.28,depth=.31-foot
    panel(-.095,length+.19,foot,depth,.093,0x92816d,masonry,length+.19,depth)
    skin.quad(pt(-.095,.31,0),pt(length+.095,.31,0),pt(length+.095,.31,.093),pt(-.095,.31,.093),0xb9aa95,ground)
    if(length>1.8){
      const reliefFloors=detailed?Math.min(3,floors):0
      if(reliefFloors)panel(0,length,0,level*reliefFloors,.049,plaster,bareWall,columns,reliefFloors)
      if(floors>reliefFloors)panel(0,length,reliefFloors*level,wallHeight-reliefFloors*level,.049,
        plaster,stucco,columns,floors-reliefFloors)
      panel(.01,.132,0,wallHeight,.071,trim)
    }
    if(!h.pitched&&distance<79){
      // A coping and a shallow outer parapet add a shaded edge without
      // bridging open courtyards in the original footprint.
      const lip=h.height+.16
      box(0,length,h.height-.09,.24,-.084,.174,plaster)
      box(-.032,length+.064,lip-.012,.064,-.135,.27,0x97856e)
    }
    if(length<2.6||wallHeight<1.7)continue
    if(!detailed){
      if(street){
        panel(.35,.95,.06,Math.min(2.05,level*.88),.07,trim,door)
        panel(0,length,wallHeight-.1,.13,.11,trim)
      }
    }else{
      box(-.035,length+.07,wallHeight-.11,.12,.056,.17,trim)
      for(let f=0;f<Math.min(3,floors);f++)for(let k=0;k<columns;k++){
        const entry=street&&f===0&&(k===Math.floor(columns/2)||retail&&columns===2)
        const opening=Math.min(entry?1.7:1.56,unit*(entry?.73:.58))
        const tall=entry?Math.min(2.12,level*.83):Math.min(1.54,level*.49)
        const left=(k+.5)*unit-opening*.5,y=f*level+(entry?.07:Math.min(.79,level*.248))
        if(entry){
          panel(left,opening,y,tall,.088,trim,door)
          const step=Math.min(.21,Math.max(.11,h.base-ground+.08))
          box(left-.12,opening+.24,Math.min(.0,ground-h.base),step+Math.max(0,h.base-ground),.06,.42,0xb19c7c)
          if(distance<28)for(const side of [-1,1])box(left+opening*.5+side*.074, .028,.83,.32,.094,.058,0xe2ba77)
        }else{
          panel(left,opening,y,tall,.066,trim,windowPane)
          if(unit>2.15&&distance<47){
            const width=Math.min(.37,(unit-opening)*.36)
            for(const l of [left-width-.015,left+opening+.015])panel(l,width,y+.03,tall-.06,.135,trim,shutter)
          }
        }
        box(left-.065,opening+.13,y-.069,.08,.07,.167,0xd0b389)
        if(street&&distance<50||distance<19){
          // Projected lintel, two reveals and a separate transom. These cast
          // thin shadows on the recessed glass independently of the sun map.
          box(left-.085,opening+.17,y+tall,.09,.048,.195,trim)
          for(const u of [left,left+opening-.064])box(u,.064,y,tall,.05,.126,trim)
          if(!entry){
            box(left+opening*.5-.025,.05,y,tall,.058,.071,trim)
            box(left+.063,opening-.126,y+.69*tall-.026,.052,.06,.052,trim)
          }
        }
      }
      if(street&&floors>1&&clearance>.91&&length>4){
        const zFront=Math.min(clearance-.18,1.02)
        const u=.33,w=length-.66
        box(u,w,level-.12,.18,.04,zFront,0x7b5237)
        box(u,w,level+.88,.084,zFront-.044,.114,trim)
        box(u,w,level+.16,.067,zFront-.04,.092,trim)
        const posts=Math.min(95,Math.ceil(w/.225))
        for(let k=0;k<=posts;k++){
          const l=u+(w-.065)*k/posts
          if(k===0||k===posts||k%5===0)box(l,.07,level+.06,.86,zFront-.035,.086,trim)
          else panel(l,.039,level+.16,.73,zFront+.02,trim)
        }
        for(const k of [u,u+w-.065])box(k,.065,level+.88,.084,.085,zFront-.09,trim)
      }
    }
    if(retail){
      const u=.24,w=length-.48
      const reach=clamp(clearance-.23,.42,1.88)
      const top=Math.min(2.95,level-.11),height=Math.max(2.0,top-.48)
      const stripes=2*Math.floor(w/.96)+1
      skin.quad(pt(u,height,reach),pt(u+w,height,reach),pt(u+w,top,.079),pt(u,top,.079),canvas,ground,awning,stripes)
      panel(u,w,height-.19,.199,reach+.003,canvas,awning,stripes)
      for(const left of [u+.07,u+w-.13]){
        if(reach>.91&&detailed)box(left,.071,-.18,height+.195,reach-.11,.08,trim)
        else panel(left,.066,0,height+.008,reach-.019,trim)
      }
      const signW=Math.min(3.1,w*.72)
      if(distance<62)panel((length-signW)/2,signW,height-.24,.34,reach+.052,trim,letters+style)
      if(detailed){
        const depth=Math.min(.82,reach*.68)
        box(u,w,-.11,.17,.041,depth,0xb5a080)
        for(const side of [u+.18,u+w-.59])if(w>3.8){
          box(side,.36,.05,.44,depth-.34,.32,0x995a3e)
          box(side-.023,.406,.49,.082,depth-.365,.37,0xb56c48)
          box(side+.023,.314,.57,.014,depth-.322,.285,0x623f2b)
          for(let j=0;j<9;j++){
            const phi=j*2.39996,dx=Math.cos(phi),dz=Math.sin(phi)
            const center=side+.18,z=depth-.18
            const r=.29+.05*(j%3),tip=.84+.093*(j%4)
            const toe=pt(center,.56,z),top=pt(center+dx*r,tip,z+dz*r)
            const leaf=(sign:number)=>pt(center+dx*r*.42-dz*.071*sign,tip-.073,z+dz*r*.42+dx*.071*sign)
            skin.quad(toe,leaf(1),top,leaf(-1),[0x638d3d,0x4e7435,0x78963b][j%3],ground)
          }
        }
      }
    }
  }
  if(skin.count>start)skin.ranges.push({id:h.id,start,end:skin.count,
    centerX:h.x,centerZ:h.z,base:h.base,height:h.height})
}

const surfaceShader=/*glsl*/`
  vec2 p=vFinish.xy;
  float kind=vFinish.z;
  vec2 px=fwidth(p);
  vec3 c=diffuseColor.rgb;
  float age=impactDamage;
  vec4 grain=texture2D(patina,p*.43+c.rg*11.);
  vec4 fine=texture2D(patina,p*1.73+c.gb*5.);
  float weather=.58*grain.r+.42*grain.g;
  float dust=fine.a*.31+grain.a*.42+grain.b*.27-.5;
  float footprint=max(px.x,px.y);
  if(kind<.5){
    c*=.87+.27*(grain.g-.5)+.32*dust;
  }else if(kind<1.5){
    c=glazing(c,p,grain.r);
  }else if(kind<2.5){
    float stripe=smoothstep(-.06-px.x,.06+px.x,cos((p.x-.5)*3.14159));
    c=mix(vec3(.71,.594,.40),c,stripe);
    c*=.96+.064*cos(6.28318*p.x);
    c*=(.81+.19*smoothstep(0.,.043,min(p.y,1.-p.y)))*(.86+.16*grain.g+.24*dust);
  }else if(kind<4.5){
    float clayTile=1.-step(3.5,kind);
    vec2 pitch=mix(vec2(.20,.95),vec2(.225,.305),clayTile);
    vec2 q=p/pitch;
    vec2 s=fract(q);
    float variation=fract(sin(dot(floor(q),vec2(4.091,37.23)))*94.805);
    float rib=cos(q.x*6.28318);
    float roll=.76+.25*rib+.11*sin(q.x*6.28318);
    float lower=mix(.48,1.,smoothstep(0.,.134,s.y));
    float ledge=1.+.19*smoothstep(.85,.99,s.y);
    float relief=roll*(1.+.20*variation)*mix(1.,lower*ledge,clayTile);
    float oxidation=smoothstep(.48,.73,weather+.23*dust);
    c=mix(c,c*vec3(.57,.60,.49),oxidation*.72);
    c*=mix(relief,.84,smoothstep(.036,.164,footprint))*(.97+.43*dust);
    c*=mix(1.,.62+.38*smoothstep(.0,.19,p.y),clayTile);
  }else if(kind<5.5||abs(kind-8.)<.5){
    vec2 f=fract(p);
    float runoff=smoothstep(.51,.79,grain.g+.22*(grain.r-.5))*(.35+.65*f.y);
    float damp=1.-smoothstep(.0,.17+.17*weather+.06*dust,p.y);
    c*=.96-.33*pow(f.y,7.)+.25*dust+.16*(grain.r-.5);
    c=mix(c,c*vec3(.49,.44,.38),clamp(.59*runoff+damp,0.,1.));
    vec2 pane=(f-vec2(.5,.475))/vec2(.52,.455)+.5;
    if(kind<5.5){
      vec2 sill=abs(pane-vec2(.5,.45));
      c*=.59+.41*smoothstep(.51,.63,max(sill.x,sill.y));
      if(min(min(pane.x,pane.y),min(1.-pane.x,1.-pane.y))>=0.)
        c=glazing(vec3(.094,.073,.048),pane,grain.r);
    }
  }else if(kind<6.5){
    float louvre=fract(p.y*15.);
    c*=mix(.49,1.34,louvre)+.26*dust;
    if(abs(p.x-.5)>.425||abs(p.y-.5)>.455)c*=.64;
  }else if(kind<7.5){
    vec2 f=fract(p*vec2(2.,3.));
    float seam=min(min(f.x,f.y),min(1.-f.x,1.-f.y));
    c*=.73+.17*sin(p.x*51.+grain.r)+.24*dust;
    if(seam<.055)c*=.5;
    if(p.y>.38)c=glazing(c,vec2(fract(p.x*2.),(p.y-.38)*1.6129),grain.r);
  }else if(kind>17.5){
    vec2 edge=abs(fract(p/vec2(1.46,2.08))-.5);
    float seam=smoothstep(.49,.5,max(edge.x,edge.y));
    c*=.90-.18*seam+.41*dust+.37*(weather-.5);
  }else if(kind>16.5){
    vec2 block=p/vec2(.48,.215);
    block.x+=mod(floor(block.y),2.)*.5;
    vec2 edge=abs(fract(block)-.5);
    float seam=smoothstep(.423,.485,max(edge.x,edge.y));
    float tint=fract(sin(dot(floor(block),vec2(31.63,12.53)))*313.);
    c*=(.83+.24*tint-.36*seam+.44*dust)*(.48+.52*smoothstep(.21,.61,p.y));
  }else{
    float lettering=texture2D(boards,vec2(p.x,(kind-9.+1.-p.y)*.125)).a;
    c=mix(c,vec3(1.,.86,.63),lettering);
  }
  diffuseColor.rgb=mix(c,c*.50+vec3(.026,.017,.01),age);
`

const declarations=/*glsl*/`
  uniform sampler2D boards;
  uniform sampler2D patina;
  varying vec3 vFinish;
  varying float impactDamage;
  vec3 glazing(vec3 frame,vec2 p,float stain){
    vec2 q=abs(p-.5);
    float mullion=min(abs(p.x-.5),abs(p.y-.69));
    float reveal=min(.445-q.x,.437-q.y);
    if(reveal<0.||mullion<.018)return frame*(.66+.35*stain);
    // A shallow parallax offset separates the drapes from the exterior
    // reflection. The falloff at the jambs remains visible at low sun angles.
    vec3 eye=normalize(vViewPosition);
    vec2 behind=p+eye.xy*.11;
    float curtain=smoothstep(.25,.305,abs(behind.x-.5)+.10*behind.y+.025*stain);
    vec3 linen=vec3(.235,.175,.107)*(.74+.26*sin(behind.x*82.+stain));
    vec3 room=mix(vec3(.017,.027,.021),linen,curtain*.74);
    float high=smoothstep(.16,.88,p.y+eye.y*.48+stain*.17);
    vec3 sky=mix(vec3(.039,.086,.084),vec3(.168,.305,.337),high);
    float glint=1.-smoothstep(.018,.089,abs(p.x-p.y*.57+eye.x*.63-.11));
    vec3 glass=mix(room,sky,.27+.36*high)+.023*glint;
    return glass*(.51+.49*smoothstep(.0,.097,min(reveal,mullion)))*(.75+.25*step(.5,p.x));
  }
`

export function createFacades(d:District,replaced:ReadonlySet<string>):Layer{
  const skin=new Skin(),segments=streets(d.roads)
  const list=d.houses.filter(h=>!replaced.has(h.id)).map(h=>({
    h,distance:Math.hypot(h.x-d.center.x,h.z-d.center.z)
  })).sort((a,b)=>a.distance-b.distance)
  for(const {h,distance} of list){
    if(distance>125||skin.count>195000)break
    building(d,h,skin,segments,distance)
  }
  if(!skin.ranges.length)return {update(){},dispose(){}}
  const material=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true,flatShading:true})
  const mesh=new T.Mesh(skin.face(),material)
  mesh.name='Facciate di quartiere'
  mesh.receiveShadow=true
  mesh.castShadow=true
  const depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide})
  mesh.customDepthMaterial=depth
  const labels=makeLettering(),patina=facadeGrain()
  const uniforms=registerImpactMesh(mesh,skin.ranges)
  const events=new Map(list.map(({h})=>[h.id,h.onset]))
  let first=Infinity
  const table=uniforms.impactTable.value.image.data as Float32Array
  skin.ranges.forEach(({id},i)=>{
    const hit=events.get(id)
    if(hit!==undefined&&Number.isFinite(hit)&&hit>=0){table[i*8+4]=hit;first=Math.min(first,hit)}
  })
  for(const mat of [material,depth]){
    mat.customProgramCacheKey=()=>mat===depth?'district-depth':'district-frontage'
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms,{boards:{value:labels},patina:{value:patina}})
      shader.vertexShader=shader.vertexShader.replace('#include <common>',
        '#include <common>\nattribute vec3 finishUV;\nvarying vec3 vFinish;\n'+impactVertex)
        .replace('#include <begin_vertex>',`#include <begin_vertex>
          vFinish=finishUV;
          float isRoof=step(2.5,finishUV.z)*(1.-step(4.5,finishUV.z))+step(17.5,finishUV.z);
          transformed=impactPosition(transformed,isRoof);`)
      if(mat===depth)return
      shader.fragmentShader=shader.fragmentShader.replace('#include <lights_lambert_pars_fragment>',
        '#include <lights_lambert_pars_fragment>\n'+declarations)
        .replace('#include <color_fragment>','#include <color_fragment>\n'+surfaceShader)
    }
  }
  d.root.add(mesh)
  return {
    update(t){uniforms.impactTime.value=t;uniforms.impactEnabled.value=t>first},
    dispose(){
      mesh.removeFromParent()
      mesh.geometry.dispose();material.dispose();depth.dispose();labels.dispose();patina.dispose()
    }
  }
}
