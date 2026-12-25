import * as T from 'three'

const U_METERS=.110,V_METERS=.1112

// Road records use local microdegrees. Width is the paved carriageway width;
// a narrow shoulder is added on both sides.
export function buildRoads(
  roads:number[][],
  point:(u:number,v:number)=>T.Vector3
):T.Mesh<T.BufferGeometry,T.ShaderMaterial>|undefined{
  let vertexCount=0,indexCount=0,coordinateSlots=0
  for(const road of roads){
    if(road.length<5||road.length%2!==1||!(road[0]>0))continue
    coordinateSlots=Math.max(coordinateSlots,road.length-1)
    let length=0
    for(let i=3;i<road.length;i+=2){
      const dx=(road[i]-road[i-2])*U_METERS,dz=(road[i+1]-road[i-1])*V_METERS
      length+=Math.hypot(dx,dz)
    }
    const sections=Math.max(1,Math.ceil(length/5-1e-9))+1
    vertexCount+=sections*4
    indexCount+=(sections-1)*18
  }
  if(!vertexCount)return
  const positions=new Float32Array(vertexCount*3)
  const laterals=new Float32Array(vertexCount)
  const distances=new Float32Array(vertexCount)
  const widths=new Float32Array(vertexCount)
  const indices=new Uint32Array(indexCount)
  let vertices=0,triangles=0
  const coords=new Float64Array(coordinateSlots)
  function emit(p:T.Vector3,lateral:number,distance:number,width:number){
    const i=vertices++
    positions[i*3]=p.x;positions[i*3+1]=p.y+.08;positions[i*3+2]=p.z
    laterals[i]=lateral;distances[i]=distance;widths[i]=width
  }
  function quad(a:number,b:number,c:number,d:number){
    indices[triangles++]=a;indices[triangles++]=b;indices[triangles++]=c
    indices[triangles++]=a;indices[triangles++]=c;indices[triangles++]=d
  }
  for(const road of roads){
    if(road.length<5||road.length%2!==1||!(road[0]>0))continue
    const width=T.MathUtils.clamp(road[0],1.2,24),edge=T.MathUtils.clamp(width*.055,.18,.42)
    const half=width*.5,steps:number[]=[]
    let total=0
    for(let i=1;i<road.length;i+=2){
      const x=road[i]*U_METERS,z=road[i+1]*V_METERS
      if(i>1)total+=Math.hypot(x-coords[(i-3)],z-coords[(i-2)])
      coords[i-1]=x;coords[i]=z;steps.push(total)
    }
    const length=total,samples=Math.max(1,Math.ceil(length/5-1e-9)),first=vertices
    let segment=0
    for(let s=0;s<=samples;s++){
      const at=length*s/samples
      while(segment<steps.length-2&&steps[segment+1]<at)segment++
      const span=steps[segment+1]-steps[segment]
      const f=span>1e-8?(at-steps[segment])/span:0
      const ax=coords[segment*2],az=coords[segment*2+1]
      const bx=coords[(segment+1)*2],bz=coords[(segment+1)*2+1]
      const x=T.MathUtils.lerp(ax,bx,f),z=T.MathUtils.lerp(az,bz,f)
      let dx=bx-ax,dz=bz-az
      if(segment>0&&f<.03){dx=bx-coords[(segment-1)*2];dz=bz-coords[(segment-1)*2+1]}
      const norm=Math.hypot(dx,dz)||1,nx=-dz/norm,nz=dx/norm
      for(const side of [-1,1])for(const lateral of [half+edge,half]){
        const ox=nx*lateral*side,oz=nz*lateral*side
        const p=point(x/U_METERS+ox/U_METERS,z/V_METERS+oz/V_METERS)
        emit(p,lateral*side,at,width)
      }
      // Cross-section order: outer-left, road-left, outer-right, road-right.
      if(s){
        const a=first+(s-1)*4,b=first+s*4
        quad(a,a+1,b+1,b);quad(a+2,a+3,b+3,b+2)
        quad(a+1,a+3,b+3,b+1)
      }
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(positions.subarray(0,vertices*3),3))
  geometry.setAttribute('lateral',new T.BufferAttribute(laterals.subarray(0,vertices),1))
  geometry.setAttribute('along',new T.BufferAttribute(distances.subarray(0,vertices),1))
  geometry.setAttribute('roadWidth',new T.BufferAttribute(widths.subarray(0,vertices),1))
  geometry.setIndex(new T.BufferAttribute(indices.subarray(0,triangles),1))
  geometry.computeBoundingSphere()
  const material=new T.ShaderMaterial({
    side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    uniforms:{},
    vertexShader:`
      attribute float lateral, along, roadWidth;
      varying float vLateral, vAlong, vWidth, vRange;
      void main(){
        vLateral=lateral;vAlong=along;vWidth=roadWidth;
        vec4 eye=modelViewMatrix*vec4(position,1.);
        vRange=length(eye.xyz);
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`
      varying float vLateral, vAlong, vWidth, vRange;
      void main(){
        float halfWidth=vWidth*.5;
        float shoulder=clamp(vWidth*.055,.18,.42);
        float aa=max(fwidth(vLateral),.012);
        float edge=1.-smoothstep(halfWidth+shoulder-aa,halfWidth+shoulder+aa,abs(vLateral));
        float paved=1.-smoothstep(halfWidth-aa,halfWidth+aa,abs(vLateral));
        vec3 curb=vec3(.56,.53,.46);
        vec3 asphalt=vec3(.28,.30,.30);
        vec3 color=mix(curb,asphalt,paved);
        float centerWidth=max(.045,vWidth*.009);
        float center=1.-smoothstep(centerWidth-aa,centerWidth+aa,abs(vLateral));
        float dash=step(.44,fract(vAlong/5.5));
        float marking=center*dash*step(7.,vWidth);
        color=mix(color,vec3(.78,.73,.60),marking*.7);
        float fade=1.-smoothstep(3.4,8.2,vRange);
        if(fade<.012||edge<.012)discard;
        gl_FragColor=vec4(color,fade*edge);
      }`
  })
  material.transparent=true
  material.depthWrite=false
  return new T.Mesh(geometry,material)
}

