uniform sampler2D frameA, frameB, ripples, shore;
uniform float fraction, replayTime;
uniform vec2 gridSize;
varying vec2 fieldUV;
varying vec3 surfacePosition, toEye;
varying float depthAtVertex;
#ifdef REGIONAL_VIEW
uniform sampler2D islandFlow, islandSeaFlow;
varying float coastTint, waterColumn;
varying vec2 regionalSlope;
#endif

vec4 cell(ivec2 p) {
  p=clamp(p,ivec2(0),ivec2(gridSize)-ivec2(1));
  #ifdef REGIONAL_VIEW
  return regional((vec2(p)+.5)/gridSize);
  #else
  return mix(texelFetch(frameA,p,0),texelFetch(frameB,p,0),fraction);
  #endif
}
float wet(vec4 state){
  #ifdef REGIONAL_VIEW
  return state.g*mix(1.,smoothstep(.038,.105,state.b),state.a);
  #else
  return smoothstep(0.,.095,state.r*25.5);
  #endif
}

// Two complementary phases advect fine features while bounding shear.
// A phase has zero weight when its sampling offset resets.
vec4 advect(vec2 p,vec2 drift,float t){
  float a=fract(t),b=fract(t+.5);
  float k=abs(2.*a-1.);
  return mix(texture2D(ripples,p-(a-.5)*drift),
             texture2D(ripples,p-(b-.5)*drift),k*k*(3.-2.*k));
}

void main(){
  vec3 face=cross(dFdx(surfacePosition),dFdy(surfacePosition));
  vec3 depthPosition=vec3(surfacePosition.x,depthAtVertex,surfacePosition.z);
  vec3 depthNormal=cross(dFdx(depthPosition),dFdy(depthPosition));
  #ifdef REGIONAL_VIEW
  vec2 p=(fieldUV-.5)*gridSize*vec2(100.778,-102.107);
  #else
  vec2 p=surfacePosition.xz;
  #endif
  float pixel=max(length(dFdx(p)),length(dFdy(p)));
  vec2 q=clamp(fieldUV*gridSize,vec2(0.),gridSize-.0001);
  ivec2 nearest=ivec2(floor(q));
  vec4 local=cell(nearest);
  float support=wet(local);
  if(support<.001)discard;
  float land=step(.5,local.a);
  #ifdef REGIONAL_VIEW
  vec4 currents=mix(texture2D(islandSeaFlow,fieldUV),texture2D(islandFlow,fieldUV),coastTint);
  vec2 velocity=(mix(currents.rg,currents.ba,islandMix)*255.-128.)*.125;
  float mud=coastTint;
  float thickness=max(.025,waterColumn);
  #else
  vec4 field=mix(texture2D(frameA,fieldUV),texture2D(frameB,fieldUV),fraction);
  vec2 velocity=(field.gb*255.-128.)*vec2(.15,-.15);
  float mud=texture2D(shore,fieldUV).r;
  float thickness=field.r*25.5;
  #endif
  float speed=length(velocity);
  float moving=smoothstep(.15,3.8,speed);
  float slope=length(depthNormal.xz)/max(1.e-7,abs(depthNormal.y));
  float rapid=moving*mix(smoothstep(1.,5.5,speed),
    smoothstep(.36,1.18,speed/sqrt(9.81*max(.12,thickness))),mud);
  #ifdef REGIONAL_VIEW
  float crest=smoothstep(.006,.078,length(regionalSlope));
  #else
  float crest=smoothstep(.032,.28,slope);
  #endif
  crest*=smoothstep(.04,.58,thickness);
  float churn=clamp(max(.87*crest,.56*moving+.54*rapid),0.,1.);

  // All distances are in metres. Broad travelling ripples continue at sea
  // with no velocity record. Only measured currents advect the foam streaks.
  mat2 rot=mat2(.813,.582,-.582,.813);
  vec2 wind=vec2(.28,-.17);
  vec2 drift=velocity+wind;
  vec3 warp=texture2D(ripples,p/687.).rgb-.5;
  vec4 swell=advect(rot*p/189.+warp.rg*.08,rot*drift*(6.1/189.),replayTime/6.1);
  vec2 bent=p+(swell.rg-.5)*1.48+warp.rg*5.8;
  vec4 chop=advect(bent/43.,drift*(3.7/43.),replayTime/3.7);
  // Roll small foam structures over the changing surface, including
  // steep faces. The shortest ripples are elongated across the wind.
  vec2 crestPoint=bent+(chop.rg-.5)*.42
    -depthAtVertex*velocity*inversesqrt(dot(velocity,velocity)+.64)*.48;
  vec4 wake=advect(rot*crestPoint/12.4,rot*velocity*(1.8/12.4),replayTime/1.8);
  mat2 windFrame=mat2(.924,-.382,.382,.924);
  vec2 windScale=vec2(.45,.23);
  vec4 fine=advect(windFrame*(crestPoint+(wake.rg-.5)*.14)*windScale,
                   windFrame*(velocity+.4*wind)*(.81*windScale),replayTime/.81);
  float fineWeight=1.-smoothstep(.045,.55,pixel);
  float patches=clamp(swell.b*.41+chop.b*.32+wake.b*.13+(warp.b+.5)*.14,0.,1.);
  float detail=mix(chop.b,mix(wake.b,fine.b,.38),fineWeight);
  float lace=smoothstep(.38,.72,mix(.55*chop.a+.45*swell.a,.64*wake.a+.36*fine.a,fineWeight));
  // Feather only inside cells that actually contain water. A dry neighbour
  // limits the wash from its side. No noise can extend the flooded footprint.
  vec2 inward=fract(q)-.5,edge=.5-abs(inward);
  float coverage=1.;
  float feather=.17+.24*patches;
  float notch=clamp(.034+(.49-detail)*.22+(.56-patches)*.15,0.,.11);
  #ifdef REGIONAL_VIEW
  feather*=.55;
  notch*=.46;
  #endif
  ivec2 side=ivec2(sign(inward));
  float dx=wet(cell(nearest+ivec2(side.x,0)));
  float dy=wet(cell(nearest+ivec2(0,side.y)));
  float diag=wet(cell(nearest+side));
  // At an L-shaped front two orthogonal neighbours are wet while the
  // diagonal is still dry. Round the inside corner on the wet side only.
  float acrossX=mix(smoothstep(notch,feather,edge.x),1.,dx);
  float acrossY=mix(smoothstep(notch,feather,edge.y),1.,dy);
  float corner=mix(smoothstep(notch,feather,length(edge)),1.,diag);
  coverage=acrossX*acrossY*corner;
  vec2 margin=min(q,gridSize-q);
  float border=mix(smoothstep(0.,9.,min(margin.x,margin.y)),1.,land);

  vec2 slopeXZ=face.xz*sign(face.y)/max(1.e-7,abs(face.y)+abs(face.x)+abs(face.z));
  #ifdef REGIONAL_VIEW
  slopeXZ=regionalSlope;
  #endif
  vec2 ripple=((swell.rg-.5)*rot*.36+(chop.rg-.5)*.51+(wake.rg-.5)*rot*.43+
                (fine.rg-.5)*windScale*windFrame*fineWeight)*(.81+.68*churn);
  vec2 tilt=slopeXZ*mix(.84,.42,mud)+ripple;
  vec3 normal=normalize(vec3(tilt.x,1.,tilt.y));
  vec3 eye=normalize(toEye);
  vec3 reflected=reflect(-eye,normal);
  vec3 sun=normalize(vec3(-.63,.66,-.42));
  float diffuse=max(0.,dot(normal,sun));
  float grazing=1.-clamp(dot(normal,eye),0.,1.);
  float fresnel=.025+.77*pow(grazing,4.7);
  float specular=clamp(dot(normal,normalize(eye+sun)),0.,1.);
  float focus=mix(130.,680.,fineWeight);
  float spark=.0048*focus*pow(specular,focus)+.19*pow(specular,38.);
  float tint=smoothstep(.025,.98,mud);
  // Offshore, eta is an anomaly and is never used as the water-column depth.
  #ifdef REGIONAL_VIEW
  float path=thickness/sqrt(.36+.64*eye.y*eye.y);
  #else
  float path=mix(4.8,thickness,tint)/sqrt(.36+.64*eye.y*eye.y);
  #endif
  float deep=smoothstep(.09,5.,path);
  vec3 sea=mix(vec3(.004,.25,.21),vec3(.001,.084,.14),deep);
  vec3 sediment=mix(vec3(.266,.169,.063),vec3(.090,.076,.035),deep);
  float load=clamp(.05*churn+tint*(.27+.41*patches+.17*detail),0.,.90);
  vec3 body=mix(sea,sediment,load)*(.53+.63*diffuse+.55*(patches-.5)+.26*(detail-.5));
  body*=1.-.42*crest*(1.-diffuse);
  body+=vec3(.004,.16,.13)*crest*(.43+.57*diffuse)*(1.-.86*load);
  float cloud=texture2D(ripples,reflected.xz*.30/max(.17,reflected.y+.16),1.5).b;
  vec3 sky=mix(vec3(.494,.643,.732),vec3(.066,.225,.412),smoothstep(-.02,.55,reflected.y));
  sky=mix(sky,vec3(.83,.89,.92),.42*smoothstep(.48,.83,cloud));
  sky=mix(vec3(.012,.049,.062),sky,smoothstep(-.105,.085,reflected.y));
  vec3 color=mix(body,sky,fresnel*(.96-.34*churn-.18*load));
  color+=vec3(1.,.91,.72)*spark*(1.-.48*load-.26*churn);

  // Separate the aerated lip from broken rafts in fast-moving water.
  // Mip-averaged bubbles must not turn whole streets uniformly white.
  float ribbons=smoothstep(.40,.71,.43*patches+.57*detail+.18*(lace-.5));
  float islands=smoothstep(.32,.68,.64*patches+.36*detail);
  float lip=crest*(.18+.42*ribbons+.42*lace);
  float trails=(.84*rapid+.13*moving)*(.016+islands*(.05+.51*ribbons+.63*lace))
               *mix(1.,.26,smoothstep(.33,2.8,pixel));
  float wash=(1.-coverage)*(.28+.49*detail+.24*lace)*smoothstep(.035,.33,path);
  float foam=clamp(max(lip,trails)+wash,0.,.975);
  vec3 bubbles=mix(vec3(.80,.95,.98),vec3(.94,.79,.57),.79*load);
  color=mix(color,bubbles*(.49+.39*diffuse+.27*detail+.11*lace),foam);
  color=mix(color,vec3(.23,.41,.47),.34*smoothstep(2200.,6300.,length(toEye)));
  float opacity=.35+.60*(1.-exp(-path*mix(.57,.89,tint)));
  float alpha=mix(max(opacity,.84*fresnel),.98,foam)*coverage*border*support;
  #ifdef REGIONAL_VIEW
  alpha*=islandNear*(1.-smoothstep(4150.,6350.,length(toEye)));
  #endif
  if(alpha<.002)discard;
  gl_FragColor=vec4(color,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
