import * as T from 'three'
import type {RollerLayer} from './types'

import {jets as lobes,sprayGLSL} from './spray'

const capacity=320
// The meshes only bound the optical integral. Lighting and coverage depend
// on the actual chord along the viewing ray, including in a low street view.
const vertex=/* glsl */`
attribute vec4 releasePoint;
attribute vec4 dynamics;
attribute float breadth;
uniform float clockS;
varying vec3 entryPoint,rayDirection,pattern;
varying float opacity;
${sprayGLSL}
void main(){
  float idx=float(gl_InstanceID%${lobes});
  vec2 n=dynamics.xy,tangent=vec2(-n.y,n.x);
  float strength=dynamics.z;
  float speed=dynamics.w;
  float seed=releasePoint.w;
  Jet jet=sprayJet(clockS,seed,idx,breadth,strength,speed);
  float age=jet.seconds/jet.period;
  float travel=jet.seconds*.74;
  float u=sin(age*3.141593);
  float power=jet.power;
  vec2 drift=sprayTravel(travel,speed,vec2(jet.sideways,jet.forward));
  vec3 center=releasePoint.xyz;
  center.xz+=tangent*(jet.across+drift.x)+n*(drift.y-.33);
  // An entrained spray cloud expands, bends back and dissipates while
  // the faster, individually resolved drops leave it on ballistic arcs.
  center.y+=.052+strength*.11+(.045+.033*jet.ascent*jet.ascent)*u;
  vec3 radii=vec3(
    (.18+.095*breadth)*(.7+age*.78),
    (.16+.47*power)*(.48+.66*u),
    (.29+.17*strength+.055*min(6.,speed))*(.50+.96*age)
  )*(.56+.58*strength);
  vec2 lean=vec2(.37*jet.sideways,.53*jet.forward-.74*age);
  vec3 sphere=position*radii;
  sphere.xz+=lean*sphere.y;
  vec3 p=center+vec3(0.,sphere.y,0.);
  p.xz+=sphere.x*tangent+sphere.z*n;
  vec4 eye=modelViewMatrix*vec4(p,1.);
  vec3 fromCamera=normalize(eye.xyz*mat3(modelViewMatrix));
  vec3 dir=vec3(dot(fromCamera.xz,tangent),fromCamera.y,dot(fromCamera.xz,n));
  dir.xz-=lean*dir.y;
  rayDirection=dir/radii;
  entryPoint=position;
  pattern=vec3(seed*4.+idx*.9,.27*idx-.19*travel,seed+.36*travel);
  float distM=length(eye.xyz)/length(modelMatrix[0].xyz);
  opacity=strength*(.57+.69*power)*u*(1.-smoothstep(235.,460.,distM))*smoothstep(.4,1.8,distM);
  gl_Position=projectionMatrix*eye;
}
`

const fragment=/* glsl */`
uniform highp sampler3D density;
varying vec3 entryPoint,rayDirection,pattern;
varying float opacity;
void main(){
  if(opacity<.01)discard;
  vec3 ray=normalize(rayDirection);
  vec3 mid=entryPoint-ray*dot(ray,entryPoint);
  float halfChord=sqrt(max(0.,1.-dot(mid,mid)));
  vec3 delta=ray*halfChord*.4;
  float mass=0.,lit=0.;
  for(int i=0;i<5;i++){
    vec3 local=mid+delta*(float(i)-2.);
    vec3 uvw=pattern+local*vec3(.149,.08,.131);
    float ripple=textureLod(density,uvw,.0).r;
    float grain=textureLod(density,uvw*3.17+vec3(.1,.17,.08),.0).r;
    float cloud=smoothstep(.34,.68,ripple*.64+grain*.36);
    float w=cloud*(1.-smoothstep(.14,1.,dot(local,local)));
    mass+=w;
    lit+=w*(.32+.46*local.y+.47*grain);
  }
  float alpha=1.-exp(-.82*mass*halfChord*opacity);
  if(alpha<.009)discard;
  vec3 light=mix(vec3(.26,.38,.39),vec3(1.,1.,.97),clamp(lit/max(.001,mass),0.,1.));
  gl_FragColor=vec4(light,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

function makeNoise(){
  const n=32,raw=new Uint8Array(n*n*n)
  let s=137477
  for(let i=0;i<raw.length;i++){
    s=(Math.imul(s,1664525)+1013904223)>>>0
    raw[i]=s>>>24
  }
  const tex=new T.Data3DTexture(raw,n,n,n)
  tex.format=T.RedFormat
  tex.minFilter=tex.magFilter=T.LinearFilter
  tex.wrapS=tex.wrapT=tex.wrapR=T.RepeatWrapping
  tex.needsUpdate=true
  return tex
}

export function createSpindrift(parent:T.Object3D):RollerLayer{
  const g=new T.InstancedBufferGeometry()
  const hull=new T.IcosahedronGeometry(1,1)
  g.setAttribute('position',hull.getAttribute('position'))
  const put=(name:string,size:number)=>{
    const a=new T.InstancedBufferAttribute(new Float32Array(capacity*size),size,false,lobes)
    a.setUsage(T.DynamicDrawUsage)
    g.setAttribute(name,a)
    return a
  }
  const origin=put('releasePoint',4),flow=put('dynamics',4),width=put('breadth',1)
  const noise=makeNoise(),uniforms={clockS:{value:0},density:{value:noise}}
  const material=new T.ShaderMaterial({
    vertexShader:vertex,fragmentShader:fragment,uniforms,transparent:true,depthWrite:false,
  })
  const mesh=new T.Mesh(g,material)
  mesh.frustumCulled=false
  mesh.visible=false
  mesh.name='Spuma in sospensione'
  mesh.renderOrder=7
  g.instanceCount=0
  parent.add(mesh)
  return {
    update(sources,t){
      const count=Math.min(sources.length,capacity)
      uniforms.clockS.value=t
      g.instanceCount=count*lobes
      mesh.visible=count>0
      if(!count)return
      for(let i=0;i<count;i++){
        const p=sources[i]
        origin.setXYZW(i,p.x,p.y,p.z,p.seed)
        flow.setXYZW(i,p.nx,p.nz,p.strength,p.speed)
        width.setX(i,p.width)
      }
      for(const attr of [origin,flow,width]){
        attr.clearUpdateRanges()
        attr.addUpdateRange(0,count*attr.itemSize)
        attr.needsUpdate=true
      }
    },
    dispose(){
      mesh.removeFromParent()
      material.dispose()
      g.dispose()
      hull.dispose()
      noise.dispose()
    }
  }
}
