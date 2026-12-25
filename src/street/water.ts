import * as T from 'three'
import { addSpray } from './spray'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { clamp, get, unpack } from '../data'
import { hydraulics, cols as w, rows as h, land, velocityCols } from './hydraulics'

const len = w * h
const depthSize = `vec2(${w}., ${h}.)`
const seaLevel = -2.3
const framesPerSecond = 4, lastFrame = 240

const vert=`
uniform sampler2D depths;
uniform float replayTime,blend;
uniform mat4 textureMatrix;
varying vec4 reflection;
varying vec3 world;
varying vec2 uv0;
varying float thickness;
void main(){
 // The plane lies along local XY. After rotation, -Y is world Z.
 vec2 q=vec2(position.x,-position.y);
 uv0=clamp((q+vec2(128.,${land}.))*2.+.5,vec2(.5),${depthSize}-.5)/${depthSize};
 vec3 d=texture2D(depths,uv0).rgb;
 float water=mix(d.y,d.z,blend);
 float core=d.x+water;
 float edge=max(smoothstep(121.,128.,abs(q.x)),smoothstep(97.,120.,q.y));
 float level=mix(core,${seaLevel},edge);
 thickness=mix(water,max(0.,${seaLevel}-d.x),edge);
 float wave=sin(q.y*1.27+.65*sin(q.x*.51)+replayTime*2.4)
           +.55*sin(q.y*.92-q.x*.26+replayTime*1.73);
 level+=.037*wave*smoothstep(.07,1.25,thickness)+.012;
 // One along-shore-normal neighbor locates the steep face of the local bore.
 if(water>.16&&core>-.65&&edge<.99){
   vec3 ahead=texture2D(depths,uv0+vec2(0.,1.)/${depthSize}).rgb;
   float aheadDepth=mix(ahead.g,ahead.b,blend);
   float rise=abs(ahead.r+aheadDepth-core)*smoothstep(.06,.24,aheadDepth);
   float face=smoothstep(.042,.24,rise)*smoothstep(.16,.72,water)*(1.-edge);
   float fold=sin(q.x*1.38+q.y*1.82+.63*sin(q.x*.39)-replayTime*3.1)
              +.43*sin(q.x*2.89-q.y*2.27+replayTime*2.0);
   level+=.12*face*fold;
 }
 world=vec3(q.x,level,q.y);
 vec4 local=vec4(q.x,-q.y,level-modelMatrix[3].y,1.);
 reflection=textureMatrix*local;
 gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`
const frag=`
uniform sampler2D depths,currents,tDiffuse,slopes;
uniform float replayTime,blend;
uniform float velocityMinZ,velocityRows;
varying vec4 reflection;
varying vec3 world;
varying vec2 uv0;
varying float thickness;

float wetSurfaceAt(vec2 p,float center){
 vec3 field=texture2D(depths,p).rgb;
 float depth=mix(field.g,field.b,blend);
 // Dry neighbors contribute no slope to the water normal.
 return mix(center,field.r+depth,smoothstep(.018,.14,depth));
}

vec2 sampledFlow(vec2 p){
 vec2 uv=(p+vec2(128.,-velocityMinZ)+.5)/vec2(${velocityCols}.,velocityRows);
 vec4 frames=texture2D(currents,uv);
 float coverage=smoothstep(velocityMinZ,velocityMinZ+3.,p.y)
               *(1.-smoothstep(97.,120.,p.y))
               *(1.-smoothstep(122.,128.,abs(p.x)));
 return mix(frames.xy,frames.zw,blend)*coverage*smoothstep(.018,.12,thickness);
}

vec4 currentDetail(vec2 p,vec2 velocity){
 // Crossfade two short lookbacks to move texture through the flow continuously.
 const float cycle=1.44;
 float phase=fract(replayTime/cycle);
 float otherPhase=fract(phase+.5);
 vec2 source=p-vec2(.14,.35)*replayTime;
 vec2 travel=velocity*cycle;
 vec4 a=texture2D(slopes,(source-travel*(phase-.5))*.154+vec2(.37,.51));
 vec4 b=texture2D(slopes,(source-travel*(otherPhase-.5))*.154+vec2(.37,.51));
 return mix(a,b,smoothstep(0.,1.,abs(2.*phase-1.)))-.5;
}

void main(){
 vec3 meshNormal=cross(dFdx(world),dFdy(world));
 if(thickness<.018)discard;
 vec3 toEye=cameraPosition-world;
 float distanceToEye=length(toEye);
 vec3 V=toEye/max(.01,distanceToEye);
 vec2 xz=world.xz;
 vec3 field=texture2D(depths,uv0).rgb;
 float surface=field.r+mix(field.g,field.b,blend);
 vec2 c=1./${depthSize};
 vec2 dx=vec2(c.x,0.),dz=vec2(0.,c.y);
 vec2 gradient=vec2(wetSurfaceAt(uv0+dx,surface)-wetSurfaceAt(uv0-dx,surface),
                    wetSurfaceAt(uv0+dz,surface)-wetSurfaceAt(uv0-dz,surface));
 gradient*=(1.-smoothstep(97.,120.,xz.y))*(1.-smoothstep(121.,128.,abs(xz.x)));
 float steep=length(gradient);
 float crest=smoothstep(.065,.39,steep)*smoothstep(.06,.27,thickness);
 vec2 velocity=sampledFlow(xz);
 float speed=length(velocity);
 float movingWater=smoothstep(.38,4.4,speed);
 float critical=smoothstep(.46,1.38,speed/sqrt(9.81*max(.12,thickness)))*movingWater;
 float agitation=max(crest,.68*movingWater+.29*critical);

 vec4 swell=texture2D(slopes,xz*.052+vec2(.011,.024)*replayTime)-.5;
 vec2 faceWarp=xz+vec2(.13,.52)*thickness*crest;
 vec4 current=currentDetail(faceWarp,velocity);
 vec4 grain=texture2D(slopes,faceWarp.yx*vec2(.443,.392)+vec2(.057,-.023)*replayTime)-.5;
 vec2 meshSlope=meshNormal.xz*sign(meshNormal.y)
                /max(.00001,abs(meshNormal.y)+1.8*length(meshNormal.xz));
 vec2 boreSlope=mix(-gradient/(1.+1.8*steep),meshSlope,.34*crest);
 vec2 normalSlope=boreSlope+swell.rg*(.25+.17*crest-.14*agitation)
                 +current.rg*(.19+.28*agitation)+grain.gr*(.12+.11*agitation);
 vec3 N=normalize(vec3(normalSlope.x,1.,normalSlope.y));

 // Blend the illustrative surge into resting water at the lateral domain edge.
 float lateral=1.-smoothstep(98.,127.8,abs(xz.x)+3.6*swell.b+1.1*current.b);
 float restingWater=1.-smoothstep(${seaLevel}-.58,${seaLevel}-.02,field.r);
 float coverage=mix(lateral,1.,restingWater);
 // Inundated ground and fast coastal flow suggest suspended sediment.
 float inundated=smoothstep(${seaLevel}-.11,${seaLevel}+.12,field.r);
 float coastal=1.-smoothstep(37.,91.,xz.y);
 float silt=clamp((.76*inundated+.44*coastal*movingWater+.20*crest)
                  *(.87+.31*swell.b+.39*current.b)*lateral,0.,1.);
 float grazing=1.-clamp(dot(N,V),0.,1.);
 float fresnel=.020+.980*pow(grazing,5.);
 float reflected=fresnel*mix(.73,.33,silt)*(1.-.57*agitation);
 vec3 L=normalize(vec3(35.,53.,56.));
 float highlight=pow(clamp(dot(N,normalize(L+V)),0.,1.),mix(124.,37.,agitation))
                *mix(.15,.028,max(agitation,silt));
 vec2 projected=reflection.xy/max(.01,reflection.w);
 vec2 ripple=normalSlope*(.016+.049/max(2.,distanceToEye));
 vec2 blur=vec2(.0021,.0014)*(.7+agitation*2.3+silt*.9);
 vec3 sky=.5*(texture2D(tDiffuse,clamp(projected+ripple+blur,.003,.997)).rgb
             +texture2D(tDiffuse,clamp(projected+ripple-blur,.003,.997)).rgb);
 sky/=max(1.,max(sky.r,max(sky.g,sky.b))*.78);

 // Refracted viewing angle gives the optical path through the water layer.
 float path=thickness/sqrt(.44+.56*V.y*V.y);
 float extinction=1.-exp2(-path*mix(.57,2.35,silt));
 vec3 clean=mix(vec3(.035,.28,.22),vec3(.009,.084,.128),smoothstep(.22,7.,thickness));
 vec3 muddy=mix(vec3(.25,.206,.133),vec3(.115,.102,.073),smoothstep(.06,2.8,thickness));
 vec3 body=mix(clean,muddy,silt)*(.72+.34*max(0.,dot(N,L))+.45*current.b+.22*swell.b);
 float bodyWeight=(1.-reflected)*extinction;
 float alpha=bodyWeight+reflected;
 vec3 col=body*bodyWeight+sky*reflected+vec3(1.,.88,.68)*highlight;

 float edgeDepth=smoothstep(.024,.10,thickness)*(1.-smoothstep(.17,.51,thickness));
 float lace=1.-smoothstep(.018,.108,abs(current.b+.46*grain.b+.28*swell.a-.025));
 float bubbles=smoothstep(.078,.256,.74*grain.a+.45*current.a);
 float patches=smoothstep(-.14,.18,.94*swell.b+.41*current.a+.21*grain.b);
 float ribbons=smoothstep(-.075,.23,current.b+.63*swell.b-.28*grain.b);
 float breaking=crest*(.045+patches*(.54*ribbons+.30*lace+.13*bubbles));
 float stream=.38*critical*patches*(.13+.58*lace+.29*ribbons);
 float wash=edgeDepth*(.18+.53*agitation)*(.13+.60*lace+.27*patches)*(.6+.4*coastal);
 float foam=min(.84,max(breaking,stream)+wash)*lateral;
 vec3 foamColor=mix(vec3(.82,.89,.86),vec3(.58,.56,.47),silt*.55)
               *(.78+.19*max(0.,dot(N,L))+.28*bubbles+.18*ribbons);
 col=mix(col,foamColor,foam);
 alpha=mix(alpha,1.,foam);
 col/=max(alpha,.01);
 col=mix(col,vec3(.36,.51,.62),smoothstep(90.,1120.,distanceToEye));
 gl_FragColor=vec4(col,alpha*coverage*smoothstep(.018,.065,thickness));
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`
export async function ocean(scene:T.Scene,root='/street/coupled'){
  const [data,velocity,img]=await Promise.all([unpack(root+'/bore.i16.gz'),unpack(root+'/flow.i16.gz'),get('/earth/sea.bin').then(r=>r.arrayBuffer())])
  const {flowAt,gauge,edge,velocityMinZ,velocityRows}=hydraulics(data,velocity)
  const spray=addSpray(scene,data,flowAt)
  const slopes=new T.DataTexture(new Uint8Array(img),512,512)
  slopes.wrapS=slopes.wrapT=T.RepeatWrapping;slopes.generateMipmaps=true;slopes.minFilter=T.LinearMipMapLinearFilter;slopes.magFilter=T.LinearFilter;slopes.needsUpdate=true
  const buffer=new Uint16Array(len*4),depths=new T.DataTexture(buffer,w,h,T.RGBAFormat,T.HalfFloatType)
  depths.minFilter=depths.magFilter=T.LinearFilter;depths.needsUpdate=true
  const flowCells=velocityCols*velocityRows
  const currentsBuffer=new Uint16Array(flowCells*4)
  const currents=new T.DataTexture(currentsBuffer,velocityCols,velocityRows,T.RGBAFormat,T.HalfFloatType)
  currents.minFilter=currents.magFilter=T.LinearFilter
  const half=T.DataUtils.toHalfFloat
  for(let i=0;i<len;i++)buffer[i*4]=half(data[i]*.001)
  const plane=new T.PlaneGeometry(256,228,512,456).translate(0,-6,0)
  const vertices=plane.attributes.position
  for(let k=0;k<vertices.count;k++){
    let x=vertices.getX(k),z=-vertices.getY(k)
    if(Math.abs(x)>122)x+=Math.sign(x)*Math.pow((Math.abs(x)-122)/6,3)*2700
    if(z>115)z+=Math.pow((z-115)/5,3)*3000
    vertices.setXY(k,x,-z)
  }
  const mobile=innerWidth<720
  const mirror=new Reflector(plane,{textureWidth:mobile?448:800,textureHeight:mobile?320:480,multisample:0})
  const mat=mirror.material as T.ShaderMaterial
  mirror.name='Street water surface'
  mat.vertexShader=vert;mat.fragmentShader=frag;mat.transparent=true;mat.side=T.DoubleSide;mat.forceSinglePass=true
  mat.uniforms.currents={value:currents};mat.uniforms.depths={value:depths}
  mat.uniforms.velocityMinZ={value:velocityMinZ};mat.uniforms.velocityRows={value:velocityRows}
  mat.uniforms.replayTime={value:0};mat.uniforms.blend={value:0};mat.uniforms.slopes={value:slopes}
  mirror.rotation.x=-Math.PI/2;mirror.frustumCulled=false;mirror.renderOrder=1;scene.add(mirror)
  const line=new T.BufferGeometry(),points=new T.BufferAttribute(new Float32Array(w*3),3)
  line.setAttribute('position',points)
  const boundary=new T.Line(line,new T.LineBasicMaterial({color:0xffb166,depthTest:false,transparent:true,opacity:.96,toneMapped:false}))
  boundary.renderOrder=10;boundary.frustumCulled=false;boundary.visible=false;scene.add(boundary)
  let last=-1,frac=0,prior=-1,enabled=false
  function outline(show:boolean){enabled=show}
  function waterLevel(x:number,z:number){
    const cell=clamp(Math.round(2*(z+land)),0,h-1)*w+clamp(Math.round((x+128)*2),0,w-1)
    const previous=(Math.max(0,last)+1)*len+cell
    return (data[cell]+data[previous]*(1-frac)+data[previous+len]*frac)*.001
  }
  function update(t:number,x:number,z:number){
    const tick=clamp(t*framesPerSecond,0,lastFrame)
    const time=tick/framesPerSecond
    const frame=Math.floor(tick)
    const k=Math.min(lastFrame-1,frame),f=tick-k
    spray(time)
    boundary.visible=enabled&&gauge(time).reach>0
    if(boundary.visible&&prior!==frame){
      for(let x=0;x<w;x++){
        const row=edge[frame*w+x]
        points.setXYZ(x,x*.5-128,data[row*w+x]*.001+.1,row*.5-land)
      }
      points.needsUpdate=true;prior=frame
    }
    if(k!==last){
      const depthBase=(k+1)*len
      for(let i=0;i<len;i++){
        buffer[i*4+1]=half(data[depthBase+i]*.001)
        buffer[i*4+2]=half(data[depthBase+len+i]*.001)
      }
      const velocityStride=flowCells*2
      const velocityBase=k*velocityStride
      for(let i=0;i<flowCells;i++){
        const source=velocityBase+2*i,dest=4*i
        currentsBuffer[dest]=half(velocity[source]*.01)
        currentsBuffer[dest+1]=half(velocity[source+1]*.01)
        currentsBuffer[dest+2]=half(velocity[source+velocityStride]*.01)
        currentsBuffer[dest+3]=half(velocity[source+velocityStride+1]*.01)
      }
      currents.needsUpdate=true
      last=k;depths.needsUpdate=true
    }
    mat.uniforms.replayTime.value=time;mat.uniforms.blend.value=f
    frac=f
    const level=waterLevel(x,z)
    const reflectionLevel=level>0?level:Math.max(seaLevel,Math.min(0,(time-19)*.62+seaLevel))
    mirror.position.y=reflectionLevel
    return level
  }
  return {update,waterLevel,flowAt,gauge,outline,depthFrames:data}
}
