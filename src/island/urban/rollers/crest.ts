import * as T from 'three'
import type {RollerLayer} from './types'
import {turbulence} from '../texture'

// Crest cross-section in the tangent plane, from the moving lip towards the
// trailing aerated water. The outer cells taper into the underlying surface.
const vertex=/* glsl */ `
attribute vec4 anchor;
attribute vec2 section;
attribute vec4 motion;
uniform float clockS;
varying vec3 localPoint;
varying vec2 foamUV;
varying vec2 edgeUV;
varying vec4 energy;
void main(){
  vec2 n=motion.xy, tangent=vec2(-n.y,n.x);
  float gain=motion.z, speed=motion.w, seed=anchor.w;
  float phase=seed*31.417;
  float u=position.x, v=position.y;
  float across=u*section.x;
  float twist=phase+across*2.95;
  float a=sin(twist+clockS*1.92);
  float b=cos(2.71*twist-clockS*3.19+.68*a);
  float r=sin(5.41*twist+2.7*v+clockS*4.2);
  float intensity=clamp(.25+.55*gain+.26*smoothstep(.4,7.,speed),0.,1.);
  // The shoulder folds under the foam. Only its short trailing part
  // extends from the sampled lip, never an extra wave in front of it.
  float width=(.48+intensity*1.54)*(.94+.16*a-.08*b);
  float peak=.286+.082*a+.040*b;
  float lip=exp(-pow(abs(v-peak)*mix(7.4,3.3,step(peak,v)),1.6));
  float cap=(1.-smoothstep(.12,.54,abs(u)))*smoothstep(.0,.12,v)*(1.-smoothstep(.62,1.,v));
  float offset=(.14+.06*b+.046*r+v)*width;
  offset-=min(.18*width,.29)*gain*lip*(.61+.32*a+.19*b);
  float lift=(.025+gain*(.14+.34*intensity))*(.89+.28*a+.17*b+.12*r);
  vec3 p=anchor.xyz;
  p.xz+=tangent*across-n*offset;
  p.y+=.019+cap*lift*(.25+.75*lip);
  localPoint=p;
  edgeUV=vec2(u,v);
  foamUV=vec2(across,offset)+vec2(seed*37.,-clockS*(.39+.38*intensity));
  energy=vec4(gain,lip,cap,section.y);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`

const fragment=/* glsl */ `
uniform sampler2D foam;
uniform float clockS;
varying vec3 localPoint;
varying vec2 foamUV;
varying vec2 edgeUV;
varying vec4 energy;
void main(){
  vec4 banks=texture2D(foam,foamUV*vec2(.182,.144));
  vec4 curl=texture2D(foam,foamUV*.43+.19*(banks.rg-.5));
  vec2 coords=foamUV*vec2(.78,1.3)+.25*(curl.xy-.5);
  vec4 lather=texture2D(foam,coords+vec2(clockS*.036,clockS*.19));
  vec3 normal=cross(dFdx(localPoint),dFdy(localPoint));
  normal=normalize(normal*(normal.y<0.?-1.:1.)+vec3(.0,1.e-9,.0));
  normal.xz+=(curl.rg+lather.rg-1.)*.66;
  float diffuse=max(dot(normalize(normal),vec3(-.63,.66,-.42)),0.);
  float cellular=smoothstep(.25,.73,max(banks.a,max(curl.a,lather.a)));
  float caves=.31*banks.b+.17*curl.b+.16*lather.b+.24*cellular+.23*energy.y;
  float white=smoothstep(.39,.75,caves);
  float mask=smoothstep(.0,.075,edgeUV.y)*(1.-smoothstep(.48,.97,edgeUV.y));
  mask*=1.-smoothstep(.24,.50,abs(edgeUV.x));
  mask*=smoothstep(.20,.51,caves+.12*energy.z);
  mask*=.12+.88*smoothstep(.13,.68,.72*banks.b+.28*curl.b+.19*energy.y);
  float opacity=mask*energy.x*(.68+.31*white)*(.64+.36*smoothstep(.16,.70,lather.b+.4*cellular));
  if(opacity<.012)discard;
  vec3 body=mix(vec3(.035,.179,.16),vec3(.219,.157,.089),energy.w);
  body*=.69+.53*diffuse+.31*curl.b;
  vec3 bubbles=mix(vec3(.87,.97,.99),vec3(.96,.91,.79),energy.w);
  bubbles*=.61+.38*diffuse+.23*lather.b;
  gl_FragColor=vec4(mix(body,bubbles,white),opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const capacity=320
export function createCrest(parent:T.Object3D):RollerLayer{
  const g=new T.InstancedBufferGeometry()
  const verts:number[]=[],faces:number[]=[]
  const mobile=typeof innerWidth==='number'&&innerWidth<800
  const n=mobile?22:36,m=mobile?7:10
  for(let v=0;v<=m;v++)for(let i=0;i<=n;i++){
    verts.push(i/n-.5,v/m,1)
    if(v<m&&i<n){
      const k=v*(n+1)+i
      faces.push(k,k+n+1,k+1,k+1,k+n+1,k+n+2)
    }
  }
  g.setAttribute('position',new T.Float32BufferAttribute(verts,3))
  g.setIndex(faces)
  const put=(name:string)=>{
    const a=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage)
    g.setAttribute(name,a)
    return a
  }
  const anchor=put('anchor'),motion=put('motion')
  const section=new T.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(T.DynamicDrawUsage)
  g.setAttribute('section',section)
  const foam=turbulence()
  const uniforms={clockS:{value:0},foam:{value:foam}}
  const mat=new T.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,
    uniforms,side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true})
  const mesh=new T.Mesh(g,mat)
  mesh.name='Bordo di spuma · fronte attivo'
  mesh.frustumCulled=false
  mesh.renderOrder=6
  mesh.visible=false
  g.instanceCount=0
  parent.add(mesh)
  return {
    update(sources,t){
      uniforms.clockS.value=t
      const count=Math.min(sources.length,capacity)
      for(let i=0;i<count;i++){
        const p=sources[i]
        anchor.setXYZW(i,p.x,p.y,p.z,p.seed)
        motion.setXYZW(i,p.nx,p.nz,p.strength,p.speed)
        section.setXY(i,p.width*1.29,p.land?1:0)
      }
      mesh.visible=count>0
      g.instanceCount=count
      if(count)for(const attr of [anchor,motion,section]){
        attr.clearUpdateRanges()
        attr.addUpdateRange(0,count*attr.itemSize)
        attr.needsUpdate=true
      }
    },
    dispose(){
      mesh.removeFromParent()
      foam.dispose()
      mat.dispose()
      g.dispose()
    }
  }
}
