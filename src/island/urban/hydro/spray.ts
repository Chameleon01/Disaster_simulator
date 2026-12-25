import * as T from 'three'

export type HydroSprayGrid = { nx:number, ny:number, dx:number, dy:number }
export type HydroSpray = {
  update(a:T.DataTexture,b:T.DataTexture,f:number,t:number):void
  updateRegion(land:T.DataTexture,mask:T.DataTexture,blend:number,t:number,centerX:number,centerY:number):void
  setViewportHeight(height:number):void
  dispose():void
}

const maxParticles=4600
const regionRadius=4
const vertexShader=`
uniform float replayTime;
uniform float viewportHeight;
attribute float strength;
attribute float seed;
attribute float size;
varying float vAlpha;
varying float vSeed;
void main(){
  float phase=replayTime*(1.4+seed*.8)+seed*6.2831853;
  vec3 p=position;
  float spread=seed*6.2831853;
  p.y+=size*.14+strength*(size*.08+mod(phase,1.)*size*.32);
  p.x+=(sin(phase*.73+spread)+.32*sin(phase*1.31))*strength*size*.14;
  p.z+=(cos(phase*.61+spread)+.28*cos(phase*1.19))*strength*size*.14;
  vec4 eye=modelViewMatrix*vec4(p,1.);
  float scale=length(modelMatrix[0].xyz);
  float distanceM=max(0.,-eye.z)/max(.000001,scale);
  float pixels=size*scale*projectionMatrix[1][1]*viewportHeight*.5/max(.001,-eye.z);
  vAlpha=strength*(.24+.22*(.5+.5*sin(phase*1.17)))*(1.-smoothstep(260.,450.,distanceM));
  vSeed=seed;
  gl_PointSize=clamp(pixels,1.,26.);
  gl_Position=projectionMatrix*eye;
}`
const fragmentShader=`
varying float vAlpha;
varying float vSeed;
void main(){
  vec2 q=gl_PointCoord*2.-1.;
  q.x+=q.y*(vSeed-.5)*.28;
  float r=dot(q,q);
  float core=1.-smoothstep(.12,1.,r);
  float lobe=1.-smoothstep(.05,.68,dot(q*vec2(1.18,.82),q*vec2(1.18,.82)));
  float alpha=vAlpha*max(core*.72,lobe*.34);
  if(alpha<.012)discard;
  vec3 mist=mix(vec3(.55,.76,.78),vec3(.86,.96,.94),clamp(core+vSeed*.28,0.,1.));
  gl_FragColor=vec4(mist,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

type Candidate={x:number,y:number,seed:number}
function candidates(nx:number,ny:number,limit=maxParticles):Candidate[]{
  const stride=Math.max(1,Math.ceil(Math.sqrt(nx*ny/limit)))
  const out:Candidate[]=[]
  for(let y=Math.floor(stride/2);y<ny&&out.length<limit;y+=stride)for(let x=Math.floor(stride/2);x<nx&&out.length<limit;x+=stride){
    // A spatial hash makes particle identity stable through seeks and frame changes.
    let h=Math.imul(x+1,0x45d9f3b)^Math.imul(y+1,0x119de1f3)
    h=Math.imul(h^(h>>>16),0x45d9f3b);h^=h>>>16
    out.push({x,y,seed:(h>>>0)/4294967296})
  }
  return out
}
function clamp01(v:number){return Math.max(0,Math.min(1,v))}
function smooth(a:number,b:number,v:number){const x=clamp01((v-a)/(b-a));return x*x*(3-2*x)}
type Read=(x:number,y:number)=>[number,number,number]
function strengthAt(read:Read,nx:number,ny:number,x:number,y:number,dx:number,dy:number){
  const [depth,vx,vy]=read(x,y)
  if(!Number.isFinite(depth)||depth<=.045)return 0
  const gx=(read(Math.min(nx-1,x+1),y)[0]-read(Math.max(0,x-1),y)[0])/(2*dx)
  const gy=(read(x,Math.min(ny-1,y+1))[0]-read(x,Math.max(0,y-1))[0])/(2*dy)
  const slope=Math.hypot(gx,gy)
  // City frames carry encoded velocity. The regional replay does not, so its
  // spray strength is derived from the measured wet-depth gradient only.
  const speed=Math.hypot(vx,vy)
  return smooth(.12,1.1,depth)*Math.max(smooth(.025,.19,slope),.76*smooth(.32,1.65,speed))
}
function halfAt(data:ArrayLike<number>,i:number){
  return T.DataUtils.fromHalfFloat(data[i] as number)*.01
}

/** Deterministic, screen-space mist tied only to wet cells in the supplied SWE frame. */
export function createHydroSpray(scene:T.Object3D,grid:HydroSprayGrid,point:(u:number,v:number)=>T.Vector3):HydroSpray{
  if(!Number.isSafeInteger(grid.nx)||!Number.isSafeInteger(grid.ny)||grid.nx<1||grid.ny<1||
    !Number.isFinite(grid.dx)||grid.dx<=0||!Number.isFinite(grid.dy)||grid.dy<=0)
    throw new Error('Griglia spray idraulico non valida')
  const cells=candidates(grid.nx,grid.ny)
  const geometry=new T.BufferGeometry()
  const capacity=Math.max(cells.length,(regionRadius*2+2)**2)
  const drawPositions=new Float32Array(capacity*3),drawStrengths=new Float32Array(capacity),drawSeeds=new Float32Array(capacity),drawSizes=new Float32Array(capacity)
  geometry.setAttribute('position',new T.BufferAttribute(drawPositions,3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('strength',new T.BufferAttribute(drawStrengths,1).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('seed',new T.BufferAttribute(drawSeeds,1).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('size',new T.BufferAttribute(drawSizes,1).setUsage(T.DynamicDrawUsage))
  geometry.setDrawRange(0,0)
  const material=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:{replayTime:{value:0},viewportHeight:{value:720}},
    transparent:true,depthWrite:false,blending:T.NormalBlending})
  const points=new T.Points(geometry,material)
  points.name='Illustrative hydraulic spray'
  points.frustumCulled=false
  points.renderOrder=4
  scene.add(points)

  let disposed=false,regionCandidates:Candidate[]=[]
  function setTime(t:number){material.uniforms.replayTime.value=Number.isFinite(t)?t:0}
  function draw(nx:number,ny:number,dx:number,dy:number,selected:Candidate[],read:Read,wet:(c:Candidate)=>boolean=()=>true){
    const position=geometry.getAttribute('position') as T.BufferAttribute
    const alpha=geometry.getAttribute('strength') as T.BufferAttribute
    const seed=geometry.getAttribute('seed') as T.BufferAttribute
    const size=geometry.getAttribute('size') as T.BufferAttribute
    let count=0
    for(const c of selected){
      if(c.x>=nx||c.y>=ny||!wet(c))continue
      const [depth]=read(c.x,c.y)
      const strength=strengthAt(read,nx,ny,c.x,c.y,dx,dy)
      if(strength<.04)continue
      const p=point((c.x+.5)/nx,(c.y+.5)/ny)
      position.setXYZ(count,p.x,p.y+depth+.12,p.z)
      alpha.setX(count,strength);seed.setX(count,c.seed)
      size.setX(count,Math.min(5,Math.max(.7,Math.min(dx,dy)*.15)));count++
    }
    position.needsUpdate=true;alpha.needsUpdate=true;seed.needsUpdate=true;size.needsUpdate=true
    geometry.setDrawRange(0,count)
  }

  return {
    update(a,b,f,t){
      if(disposed)return
      const ad=a.image.data as ArrayLike<number>,bd=b.image.data as ArrayLike<number>
      if(ad.length<grid.nx*grid.ny*4||bd.length<grid.nx*grid.ny*4)throw new Error('Frame spray urbano incompleto')
      const mix=clamp01(f)
      const read:Read=(x,y)=>{
        const i=(y*grid.nx+x)*4
        return [(ad[i]+(bd[i]-ad[i])*mix)*.1,
          (ad[i+1]+(bd[i+1]-ad[i+1])*mix-128)*.15,
          (ad[i+2]+(bd[i+2]-ad[i+2])*mix-128)*-.15]
      }
      draw(grid.nx,grid.ny,grid.dx,grid.dy,cells,read)
      setTime(t)
    },
    updateRegion(land,mask,blend,t,centerX,centerY){
      if(disposed)return
      const nx=land.image.width,ny=land.image.height,landData=land.image.data as ArrayLike<number>,maskData=mask.image.data as ArrayLike<number>
      if(nx<1||ny<1||landData.length<nx*ny*2||mask.image.width!==nx||mask.image.height!==ny||maskData.length<nx*ny)
        throw new Error('Campo regionale spray incompleto')
      if(!Number.isFinite(centerX)||!Number.isFinite(centerY))throw new Error('Centro regionale spray non valido')
      const x0=Math.max(0,Math.floor(centerX)-regionRadius),x1=Math.min(nx-1,Math.ceil(centerX)+regionRadius)
      const y0=Math.max(0,Math.floor(centerY)-regionRadius),y1=Math.min(ny-1,Math.ceil(centerY)+regionRadius)
      regionCandidates=[]
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)regionCandidates.push({x,y,seed:((Math.imul(x+19,0x45d9f3b)^Math.imul(y+43,0x119de1f3))>>>0)/4294967296})
      const mix=clamp01(blend)
      const read:Read=(x,y)=>{
        // The field texture is stored north-first and uploaded with flipY=true;
        // caller coordinates and the geometry mapper are west/south based.
        const i=(ny-1-y)*nx+x
        if(maskData[i]!==1)return [0,0,0]
        const h0=halfAt(landData,i*2),h1=halfAt(landData,i*2+1)
        return [h0+(h1-h0)*mix,0,0]
      }
      draw(nx,ny,grid.dx,grid.dy,regionCandidates,read,c=>maskData[(ny-1-c.y)*nx+c.x]===1)
      setTime(t)
    },
    setViewportHeight(height){
      if(Number.isFinite(height)&&height>0)material.uniforms.viewportHeight.value=height
    },
    dispose(){if(disposed)return;disposed=true;points.removeFromParent();geometry.dispose();material.dispose()},
  }
}

export const hydroSprayInternals={candidates,strengthAt}
