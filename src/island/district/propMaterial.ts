import * as T from 'three'

// Distinguish geometry as well as colour. Blender shares its orange swatch
// between a canvas awning, a lacquered cart body and a surfboard, for example.
const S={plain:0,parasol:1,chair:2,awning:3,teak:4,bamboo:5,paint:6,steel:7,
  vinyl:8,rubber:9,lens:10,mirror:11,fruit:12,resin:13,planks:14,scooter:15,tyre:16,rail:17} as const

export function annotateProp(g:T.BufferGeometry,materialName=''){
  const pos=g.getAttribute('position'),colors=g.getAttribute('color')
  const ids=new Uint8Array(pos.count)
  let type:number=S.plain
  if(!materialName){
    if(colors.getX(0)>.8)type=S.lens
    else type=colors.getX(0)>1.5*colors.getY(0)?S.teak:S.steel
  }else if(/canvas|sailcloth|painted trim/.test(materialName)){
    g.computeBoundingBox()
    const size=g.boundingBox!.getSize(new T.Vector3())
    if(size.z>3)type=S.paint
    else if(size.x>2)type=S.parasol
    else if(size.x>1&&g.boundingBox!.max.y>1.7){
      for(let i=0;i<pos.count;i++)ids[i]=pos.getY(i)>1.65?S.awning:S.paint
    }else if(size.x<.4&&size.y>1)type=S.resin
    else if(size.z>1.65)type=S.chair
    else type=S.paint
  }else if(/teak|Teak/.test(materialName)){
    g.computeBoundingBox()
    const size=g.boundingBox!.getSize(new T.Vector3())
    if(size.z>size.x*1.5)type=S.rail
    else if(size.y>size.x*1.3)type=S.bamboo
    else type=g.boundingBox!.max.x<.28&&g.boundingBox!.max.y>.5?S.planks:S.teak
  }else if(/bamboo/.test(materialName))type=S.bamboo
  else if(/lacquer|enamel|resin/.test(materialName)){
    g.computeBoundingBox()
    const size=g.boundingBox!.getSize(new T.Vector3())
    type=size.x<.5&&size.y>.6&&size.z>1.5?S.scooter:S.paint
  }
  else if(/steel|aluminium|zinc/.test(materialName))type=S.steel
  else if(/Seat/.test(materialName))type=S.vinyl
  else if(/Tyre/.test(materialName)){
    g.computeBoundingBox()
    type=g.boundingBox!.max.x<.1?S.tyre:S.rubber
  }else if(/plastic/.test(materialName))type=S.rubber
  else if(/lens|amber/.test(materialName))type=S.lens
  else if(/glass/.test(materialName))type=S.mirror
  else if(/coconut|Mango/.test(materialName))type=S.fruit
  if(type!==S.plain)ids.fill(type)
  g.setAttribute('substrate',new T.BufferAttribute(ids,1))
}

// Object space in metres keeps the weave attached to a floating or rotating
// object. All primitives in a model use one material and no texture fetches.
const varyings=`
  varying vec3 propPoint;
  varying vec4 propFinish;
  varying float propScale;
`
const helpers=`
  float propHash(vec2 p) {
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float propNoise(vec2 p) {
    vec2 i=floor(p),u=fract(p);
    u=u*u*(3.-2.*u);
    return mix(mix(propHash(i),propHash(i+vec2(1,0)),u.x),
      mix(propHash(i+vec2(0,1)),propHash(i+1.),u.x),u.y)-.5;
  }
  float propLine(float d,float width,float px) {
    return (1.-smoothstep(width-px,width+px,abs(d)))*min(1.,width/px);
  }
`
const surface=`
  int kind=int(propFinish.z+.5);
  vec3 p=propPoint;
  float seed=propFinish.w;
  float px=max(.0001,.65*max(length(dFdx(p)),length(dFdy(p))));
  float visibleFine=1.-smoothstep(.0008,.0028,px);
  float visibleMedium=1.-smoothstep(.004,.015,px);
  vec2 q=p.xz+vec2(.51,.93)*p.y+seed*36.;
  float patina=propNoise(6.*q);
  float grain=propNoise(180.*q)*visibleFine;
  float dust=(1.-smoothstep(.01,.28,p.y))*(.105+.07*patina);
  float relief=.0003*grain;
  float roughnessFactor=propFinish.x+.075*patina+.13*grain+.29*dust;
  float metalnessFactor=propFinish.y;
  vec3 albedo=diffuseColor.rgb*(.95+.10*seed+.13*patina+.12*grain);
  if(kind>=${S.parasol}&&kind<=${S.awning}){
    vec2 cloth=p.xz;
    float hem=0.,crease=0.,stitch=0.;
    if(kind==${S.parasol}){
      float r=length(p.xz);
      float panel=fract(atan(p.z,p.x+.00001)*1.27323954);
      float across=r*min(panel,1.-panel)*.785398;
      // Curved rim and eight radial seams follow the actual sewn panels.
      float end=1.31-.077*sin(3.141593*panel)-r;
      cloth=vec2(across,r+.45*max(0.,1.68-p.y));
      crease=propLine(across,.013,px);
      hem=max(propLine(end-.067,.009,px),propLine(end-.094,.003,px));
      stitch=propLine(across-.017,.0018,px);
      float ripple=sin(across*84.+r*5.)*(1.-smoothstep(.01,.16,across))*visibleMedium;
      albedo*=.94+.105*sin(panel*3.141593)+.08*ripple;
      relief+=.0035*ripple;
    }else if(kind==${S.chair}){
      float edge=.313-abs(p.x);
      hem=max(propLine(edge-.047,.013,px),propLine(edge-.077,.0035,px));
      crease=propLine(edge-.016,.005,px);
      stitch=propLine(edge-.025,.002,px);
      float band=propLine(p.z-.695,.015,px)+propLine(p.z-.647,.006,px);
      albedo=mix(albedo,vec3(.90,.80,.60),.65*band);
      relief+=.0017*cos(47.*p.x)*visibleMedium;
    }else{
      float edge=.156*abs(fract((p.x+.708)/.156+.5)-.5);
      crease=propLine(edge,.006,px);
      stitch=propLine(edge-.011,.0015,px);
      hem=propLine(p.y-1.788,.006,px);
      relief+=.0013*sin(90.*p.x+p.z)*visibleMedium;
    }
    float weave=(1.-smoothstep(.00045,.0011,px))*sin(1520.*cloth.x)*cos(1410.*cloth.y);
    float thread=stitch*(.65+.35*cos(cloth.y*483.)*visibleFine);
    albedo*=1.+.11*weave-.32*crease+.14*grain;
    albedo=mix(albedo,vec3(.96,.87,.70),.78*max(thread,hem));
    relief+=.0026*crease+.0008*thread+.00015*weave;
    roughnessFactor=.87+.1*grain;
  }else if(kind==${S.teak}||kind==${S.bamboo}||kind==${S.planks}||kind==${S.rail}){
    vec2 wood=kind==${S.bamboo}?vec2(p.y,p.x+p.z):vec2(p.x,p.z+.56*p.y);
    if(kind==${S.rail})wood=vec2(p.z,p.x+.27*p.y);
    float streak=wood.y+.004*patina+.003*sin(8.*wood.x+seed*12.);
    float fibre=propNoise(vec2(wood.x*3.,streak*56.));
    float rings=sin(streak*440.+5.*fibre)*(1.-smoothstep(.0014,.004,px));
    float joint=kind==${S.planks}?propLine(.083*fract(wood.y/.083)-.0415,.0018,px):0.;
    albedo*=1.+.45*fibre+.11*rings-.60*joint;
    relief+=.001*fibre+.00032*rings-.002*joint;
  }else if(kind==${S.tyre}){
    vec2 wheel=vec2(p.z-(p.z>0. ? .64 : -.58),p.y-.238);
    float tread=propLine(fract(5.73*atan(wheel.x,wheel.y)+abs(p.x)*11.)-.5,.081,px*29.);
    float sidewall=propLine(length(wheel)-.168,.002,px);
    albedo*=1.-.57*tread+.34*sidewall;
    relief+=.00078*sidewall-.0016*tread;
  }else if(kind==${S.vinyl}||kind==${S.rubber}){
    float rib=kind==${S.vinyl}?cos(162.*p.z)*visibleMedium:0.;
    float welt=propLine(p.y-.788,.0019,px)*(.6+.4*cos(520.*p.z)*visibleFine);
    albedo+=vec3(.12,.083,.044)*welt;
    albedo*=1.+.24*grain+.12*rib;
    relief+=.00065*rib+.00065*grain+.0008*welt;
  }else if(kind==${S.fruit}){
    albedo*=vec3(1.+.38*patina,1.+.46*grain,.9);
    roughnessFactor=.55+.21*grain;
  }else if(kind==${S.resin}){
    float band=p.y-1.31+.53*p.x;
    albedo=mix(albedo,vec3(.94,.87,.72),max(propLine(band,.043,px),propLine(band-.091,.013,px)));
    roughnessFactor=.24+.09*patina;
  }else if(kind==${S.steel}||kind==${S.paint}||kind==${S.scooter}){
    if(kind==${S.scooter}){
      // Side panel vents, contrasting pinstripe, and a brass horn badge.
      float side=smoothstep(.115,.165,abs(p.x));
      float vents=0.;
      for(int i=0;i<4;i++){
        vec2 grille=vec2(p.z+.31,(p.y-.59-.018*float(i)+.108*p.z)*1.1);
        grille.x-=clamp(grille.x,-.066,.066);
        vents+=propLine(length(grille),.0045,px)*side;
      }
      float stripe=propLine(p.y-.532+.107*p.z,.002,px)*side*smoothstep(-.64,-.50,p.z)*(1.-smoothstep(.1,.19,p.z));
      float badge=length(vec2(p.x,p.y-.822));
      float disc=propLine(badge,.032,px)*smoothstep(.44,.527,p.z);
      float ring=propLine(badge-.024,.0035,px)*disc;
      albedo=mix(albedo,vec3(.021,.025,.022),clamp(.91*vents+.55*stripe,0.,1.));
      albedo=mix(albedo,vec3(.80,.50,.16),disc);
      albedo=mix(albedo,vec3(.10,.078,.03),ring);
      relief+=.002*disc-.001*ring-.002*vents;
    }
    float scratch=propNoise(q*vec2(15.,390.))*visibleFine;
    float wear=smoothstep(.23,.57,scratch+.41*patina);
    albedo=mix(albedo,vec3(.54,.43,.29),wear*.42);
    relief-=.0004*wear;
    roughnessFactor+=.17*scratch;
  }
  diffuseColor.rgb=mix(albedo,vec3(.30,.219,.139),dust);
  roughnessFactor=clamp(roughnessFactor,.11,1.);
`

const detail=`
  // Surface-gradient bump at both metre and kilometre scene scales.
  vec3 dx=dFdx(-vViewPosition)/propScale,dy=dFdy(-vViewPosition)/propScale;
  vec3 tx=cross(dy,normal),ty=cross(normal,dx);
  float det=dot(dx,tx);
  vec3 tilt=(dFdx(relief)*tx+dFdy(relief)*ty)*sign(det)/max(abs(det),1.e-10);
  normal=normalize(normal-tilt*min(1.,.31/max(.001,length(tilt))));
  if(kind==${S.lens})totalEmissiveRadiance+=.23*diffuseColor.rgb;
  #ifndef USE_ENVMAP
    // A diffuse sky and ground fallback where no reflection probe is bound.
    if(kind==${S.mirror}||kind==${S.steel}||kind==${S.paint}||kind==${S.resin}||kind==${S.scooter}){
      vec3 eye=normalize(vViewPosition);
      vec3 ray=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
      float rim=pow(1.-clamp(dot(eye,normal),0.,1.),4.);
      vec3 reflected=mix(vec3(.26,.18,.11),vec3(.57,.78,.96),smoothstep(-.09,.09,ray.y));
      reflected+=vec3(.30,.26,.19)*(1.-smoothstep(.015,.17,abs(ray.y-.13)));
      totalEmissiveRadiance+=reflected*(.035+.44*rim+.74*metalnessFactor)*(1.-roughnessFactor);
    }
  #endif
`

export function propMaterial(){
  const mat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide})
  mat.onBeforeCompile=shader=>{
    shader.vertexShader=varyings+'attribute vec2 finish; attribute float substrate;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>',`#include <begin_vertex>
      propPoint=position;
      propScale=max(.000001,length(modelMatrix[0].xyz));
      propFinish=vec4(finish,substrate,.5);
      #ifdef USE_INSTANCING
        propFinish.w=fract(float(gl_InstanceID)*.61803399+.31);
      #endif`)
    shader.fragmentShader=varyings+helpers+shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',surface).replace(
      '#include <metalnessmap_fragment>','').replace(
      '#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+detail)
  }
  return mat
}
