import * as T from 'three'
import type {RollerLayer,Source} from './types'
import {jets,sprayGLSL} from './spray'

const MAX_SOURCES=320

const vertexShader=(dropsPerJet:number)=>/* glsl */ `
uniform float time;
attribute vec4 sourceA;
attribute vec4 sourceB;
attribute float dropSeed;
varying vec2 disk;
varying float coverage;
${sprayGLSL}
void main(){
  // Degenerate off-screen by default for drops not in flight.
  gl_Position=vec4(2.,2.,2.,1.);
  coverage=0.;
  disk=position.xy;
  int dropId=gl_InstanceID%${jets*dropsPerJet};
  float strand=float(dropId/${dropsPerJet});
  float gain=sourceB.z,speed=sourceB.w;
  Jet jet=sprayJet(time,dropSeed,strand,sourceA.w,gain,speed);
  vec3 r=sprayNoise(dropSeed*133.4+float(dropId)*3.79);
  float age=jet.seconds-.16*r.x;
  float vy=jet.ascent*(.71+.46*r.z);
  float life=min(jet.period-.16*r.x,2.*vy/9.81);
  if(age<=0.||age>=life)return;

  vec2 n=sourceB.xy,tangent=vec2(-n.y,n.x);
  vec2 launch=vec2(jet.sideways,jet.forward)+vec2(r.y-.5,r.x-.5)*(.73+1.4*jet.power);
  vec2 travel=sprayTravel(age,speed,launch);
  vec3 center=sourceA.xyz;
  center.xz+=tangent*(jet.across+travel.x+(r.y-.5)*.19)+n*(travel.y-.27);
  center.y+=.062+gain*.14+vy*age-4.905*age*age;

  vec4 eye=modelViewMatrix*vec4(center,1.);
  float scale=length(modelMatrix[0].xyz);
  float distanceM=length(eye.xyz)/scale;
  if(distanceM<.26||distanceM>288.)return;
  // Orient a shaded, elliptical footprint along the projected velocity.
  // Perspective foreshortening makes a drop flying toward us nearly round.
  vec2 motion=(tangent*launch.x+n*(launch.y+min(speed,6.)))*exp(-1.35*age);
  vec3 velocity=mat3(modelViewMatrix)*vec3(motion.x,vy-9.81*age,motion.y)/scale;
  vec2 flow=velocity.xy-eye.xy*(velocity.z/min(eye.z,-.0001));
  float projected=length(flow);
  vec2 up=projected>.001?flow/projected:vec2(0.,1.);
  vec2 side=vec2(up.y,-up.x);
  float radius=(.004+.015*r.x*r.x+.006*r.z)*(.72+.61*jet.power);
  // A subpixel glint still contributes partially to the pixel. Bound this
  // filter in metres and fade with distance instead of enlarging the spray.
  float footprint=max(radius,min(.092,distanceM*.00067));
  float streak=radius+min(.072,projected*.007);
  float major=max(footprint,streak);
  eye.xy+=scale*(side*disk.x*footprint+up*disk.y*major);
  float weight=sqrt(radius*streak/(footprint*major));
  coverage=weight*smoothstep(.26,.8,distanceM)*(1.-smoothstep(142.,288.,distanceM))
    *smoothstep(0.,.046,age)*smoothstep(0.,.09,life-age)*gain;
  gl_Position=projectionMatrix*eye;
}`

const fragmentShader=/* glsl */ `
varying vec2 disk;
varying float coverage;
void main(){
  float r2=dot(disk,disk);
  if(r2>=1.||coverage<.007)discard;
  vec3 n=vec3(disk,sqrt(1.-r2));
  float flash=pow(max(0.,dot(n,vec3(-.24,.52,.82))),15.);
  float rim=1.-n.z;
  vec3 light=mix(vec3(.38,.61,.63),vec3(.89,.97,1.),.5+.46*n.y);
  light+=vec3(.92,.95,.92)*(.71*flash+.26*rim);
  gl_FragColor=vec4(light,coverage*(.72+.27*flash)*(1.-smoothstep(.65,1.,r2)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

/** GPU-evaluated metric droplets with deterministic seekable ballistic motion. */
export function createDrops(parent:T.Object3D):RollerLayer{
  const dropsPerJet=typeof innerWidth==='number'&&innerWidth<800?6:12
  const perSource=jets*dropsPerJet
  const geometry=new T.InstancedBufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([
    -1,-1,0, 1,-1,0, 1,1,0, -1,1,0,
  ],3))
  geometry.setIndex([0,1,2,0,2,3])
  geometry.instanceCount=0

  // One record per source. WebGL reuses it for the full set of droplets.
  const sourceData=new Float32Array(MAX_SOURCES*9)
  const samples=new T.InstancedInterleavedBuffer(sourceData,9,perSource).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('sourceA',new T.InterleavedBufferAttribute(samples,4,0))
  geometry.setAttribute('sourceB',new T.InterleavedBufferAttribute(samples,4,4))
  geometry.setAttribute('dropSeed',new T.InterleavedBufferAttribute(samples,1,8))
  const material=new T.ShaderMaterial({
    uniforms:{time:{value:0}},
    vertexShader:vertexShader(dropsPerJet),fragmentShader,
    transparent:true,depthWrite:false,side:T.FrontSide,
  })
  const mesh=new T.Mesh(geometry,material)
  mesh.name='Metric airborne roller drops'
  mesh.frustumCulled=false
  mesh.renderOrder=8
  mesh.visible=false
  parent.add(mesh)

  function update(sources:readonly Source[],t:number){
    if(!sources.length||!Number.isFinite(t)){
      geometry.instanceCount=0
      mesh.visible=false
      return
    }
    mesh.visible=true
    material.uniforms.time.value=Math.max(0,t)
    const sourceCount=Math.min(sources.length,MAX_SOURCES)
    for(let si=0;si<sourceCount;si++){
      const s=sources[si]
      const source=si*9
      sourceData[source]=s.x;sourceData[source+1]=s.y;sourceData[source+2]=s.z
      sourceData[source+3]=s.width
      sourceData[source+4]=s.nx;sourceData[source+5]=s.nz;sourceData[source+6]=s.strength
      sourceData[source+7]=s.speed
      sourceData[source+8]=s.seed
    }
    geometry.instanceCount=sourceCount*perSource
    samples.clearUpdateRanges()
    samples.addUpdateRange(0,sourceCount*9)
    samples.needsUpdate=true
  }

  function dispose(){
    parent.remove(mesh)
    geometry.dispose();material.dispose()
  }
  return {update,dispose}
}
