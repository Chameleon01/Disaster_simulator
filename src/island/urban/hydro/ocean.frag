uniform sampler2D ripples, islandLand, islandMask;
uniform float replayTime, islandNear, islandMix;
varying vec2 fieldUV, velocity;
varying vec3 surfacePosition, toEye;
varying float waterColumn, coastTint, breaker, wakeStrength, support;

// Keep the physical support tied to the source texel even when the mesh
// overlaps a dry coast. The two shoreline channels encode -(depthCm+1).
float isWet(ivec2 p) {
  float id=texelFetch(islandMask,p,0).r*255.;
  vec2 pair=texelFetch(islandLand,p,0).rg;
  float cm=mix(pair.x,pair.y,islandMix);
  if(id>1.5)return 0.;
  return id>.5?step(5.,cm):max(step(6.,-cm),step(-.5,cm));
}

// Two bounded lookbacks keep the patterns attached to the velocity field
// without letting shear tear the texture. At a reset the old phase is dark.
vec4 advect(vec2 p,vec2 current,float period){
  float a=fract(replayTime/period),b=fract(a+.5);
  float k=abs(2.*a-1.);
  return mix(texture2D(ripples,p-current*((a-.5)*period)),
             texture2D(ripples,p-current*((b-.5)*period)),k*k*(3.-2.*k));
}

// The small periodic textures contain capillary normals and bubble seams.
// At kilometre scale even a large texture repeats visibly. Bend its coordinates
// with two independent broad eddies and vary foam coverage in world space.
float knot(vec2 p){
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.x+a.y)*a.z);
}
float field(vec2 p){
  vec2 i=floor(p),s=fract(p);
  s=s*s*(3.-2.*s);
  return mix(mix(knot(i),knot(i+vec2(1,0)),s.x),
             mix(knot(i+vec2(0,1)),knot(i+vec2(1,1)),s.x),s.y);
}

void main(){
  vec2 grid=vec2(textureSize(islandMask,0));
  vec2 q=fieldUV*grid;
  // Geographic texture anchoring gives the same animated pattern after
  // recentering the adaptive mesh or returning to the same replay time.
  vec2 p=(q-grid*.5)*vec2(100.778,-102.107);
  float distanceM=length(toEye);
  float pixel=max(length(dFdx(p)),length(dFdy(p)));
  vec3 face=cross(dFdx(surfacePosition),dFdy(surfacePosition));
  if(support<=.001||waterColumn<=.001||distanceM>=6350.||
     any(lessThan(q,vec2(0.)))||any(greaterThanEqual(q,grid)))discard;
  ivec2 cell=ivec2(q),last=ivec2(grid)-1;
  if(isWet(cell)<.5)discard;

  float h=max(.01,waterColumn);
  float tide=clamp(support,0.,1.);
  float silt=smoothstep(.02,.98,coastTint);
  float front=clamp(breaker,0.,1.);
  float wake=clamp(wakeStrength,0.,1.);
  float speed=length(velocity);
  float rapid=smoothstep(.38,1.24,speed*inversesqrt(9.81*max(.17,h)))
              *smoothstep(.55,3.8,speed);
  float churn=max(front,max(.72*wake,.52*rapid));
  float nearWeight=1.-smoothstep(.05,.46,pixel);
  mat2 turn=mat2(.812,.584,-.584,.812);
  mat2 turnChop=mat2(.924,-.382,.382,.924);
  vec2 wind=vec2(.37,-.19);
  vec2 drift=velocity+wind;
  vec2 eddy=vec2(field(turn*p/117.),field(turnChop*p/168.+34.67))-.5;
  vec2 coast=p+eddy*78.;
  float pool=field(turnChop*coast/44.);
  vec3 warp=texture2D(ripples,coast/943.).rgb-.5;
  vec4 swell=advect(turn*coast/237.+warp.rg*.048,turn*drift/237.,7.2);
  // Vary the chop scale over the bay. Using the low-frequency swell for
  // this warp also lets rafts of foam split and curl with the flow.
  vec2 bent=p+eddy*25.+(swell.rg-.5)*1.27+warp.rg*8.3
             +vec2(swell.b-.5,pool-.5)*3.2;
  vec4 chop=advect(turnChop*bent/47.,turnChop*drift/47.,3.2);
  // Project down the front as well as across it. An XZ-only projection
  // would stretch bubbles into vertical stripes on a steep surge.
  vec2 crestPoint=bent+(chop.rg-.5)*.61
    -surfacePosition.y*velocity*inversesqrt(dot(velocity,velocity)+.64)*.66;
  vec4 fringe=advect(turn*crestPoint/10.7,turn*velocity/10.7,1.55);
  vec2 windScale=vec2(.45,.23);
  vec4 grain=advect(turnChop*(crestPoint+(fringe.rg-.5)*.13)*windScale,
                    turnChop*(velocity+.42*wind)*windScale,.78);
  // At altitude a 47 m chop tile subtends dozens of pixels. Keep its
  // signed slopes, never repeat its broad foam pattern across an entire bay.
  float stream=field(turn*coast/16.+(swell.rg-.5)*.52);
  float foamField=field(turnChop*bent/6.7+(chop.rg-.5)*.47);
  float patches=.18*swell.b+.37*stream+.32*pool+.13*(warp.b+.5);
  float flecks=mix(.49*foamField+.22*stream+.12*swell.b+.17*(warp.b+.5),
                   .43*fringe.b+.26*grain.b+.31*chop.b,nearWeight);

  // A narrow irregular transition inside the last wetted cell softens
  // grid corners. It never extrapolates a wave into the next dry cell.
  vec2 inward=fract(q)-.5,edge=.5-abs(inward);
  ivec2 side=ivec2(sign(inward));
  float ex=isWet(clamp(cell+ivec2(side.x,0),ivec2(0),last));
  float ey=isWet(clamp(cell+ivec2(0,side.y),ivec2(0),last));
  float corner=isWet(clamp(cell+side,ivec2(0),last));
  float edgeDist=min(min(edge.x+ex,edge.y+ey),length(edge)+corner);
  float edgeNoise=.11*(patches-.5)+.047*(flecks-.5);
  float edgeCover=smoothstep(.002,.153,edgeDist+edgeNoise);
  vec2 margin=min(q,grid-q);
  float coverage=tide*edgeCover*islandNear*smoothstep(0.,8.,min(margin.x,margin.y))
               *(1.-smoothstep(4150.,6350.,distanceM));

  // Read the displaced face, preserving the darker steep shoulder under
  // the foam. The vector encoded by a rotated texture must turn back too.
  vec2 slope=face.xz*sign(face.y)/max(1.e-10,abs(face.y)+.45*length(face.xz));
  float steep=smoothstep(.037,.47,length(slope));
  vec2 normalDetail=(swell.rg-.5)*turn*.31+(chop.rg-.5)*turnChop*.44
                  +(fringe.rg-.5)*turn*.36+(grain.rg-.5)*windScale*turnChop*nearWeight;
  vec2 tilt=slope*(.66+.36*front)+normalDetail*(.79+1.04*churn);
  vec3 N=normalize(vec3(tilt.x,1.,tilt.y));
  vec3 eye=toEye/max(distanceM,.0001);
  vec3 light=normalize(vec3(-.63,.66,-.42));
  float sunlight=max(dot(N,light),0.);
  float grazing=1.-clamp(dot(N,eye),0.,1.);
  float fresnel=.021+.94*pow(grazing,5.);
  vec3 reflection=reflect(-eye,N);
  // Reflect the district sky gradient. Mip-filter the cloud layer in
  // direction space so tiny facets do not blink in a moving camera.
  float cloud=texture2D(ripples,reflection.xz*.30/max(.17,reflection.y+.16),1.5).b;
  vec3 sky=mix(vec3(.494,.643,.732),vec3(.066,.225,.412),
               smoothstep(-.02,.55,reflection.y));
  sky=mix(sky,vec3(.83,.89,.92),.42*smoothstep(.48,.83,cloud));
  sky=mix(vec3(.012,.049,.062),sky,smoothstep(-.105,.085,reflection.y));
  float gloss=clamp(dot(N,normalize(eye+light)),0.,1.);
  // Broaden the sun glint as the capillary normals fall below a pixel.
  float focus=mix(130.,680.,nearWeight);
  float glints=(.0048*focus*pow(gloss,focus)+.19*pow(gloss,38.))*(1.-.57*steep);

  // Refracted path length. A low, sediment-laden wash transmits less
  // light than the turquoise shelf even at equal depth.
  float path=h*inversesqrt(.44+.56*eye.y*eye.y);
  float load=clamp(silt*(.49+.54*patches+.15*flecks)+.07*rapid+.04*wake,0.,.96);
  float deep=smoothstep(.20,8.8,path*(1.+.59*(patches-.5)));
  vec3 sea=mix(vec3(.004,.222,.198),vec3(.001,.043,.094),deep);
  vec3 mud=mix(vec3(.272,.180,.069),vec3(.081,.062,.032),smoothstep(.05,3.6,path));
  vec3 body=mix(sea,mud,load);
  body*=.53+.63*sunlight+.42*(patches-.5)+.30*(flecks-.5);
  float shoulder=steep*(1.-.52*front)*max(wake,churn);
  body*=1.-.78*shoulder;
  // Light through the upper face gives the white lip a translucent edge.
  float scatter=front*(.43+.57*sunlight)+.27*wake*flecks;
  body+=vec3(.004,.157,.127)*scatter*(1.-.86*load);
  float reflectionWeight=fresnel*(.77-.36*churn-.19*load);
  float transmitted=exp2(-path*mix(.68,1.86,load));
  float bodyWeight=(1.-reflectionWeight)*(1.-transmitted);
  float alpha=bodyWeight+reflectionWeight;
  vec3 color=body*bodyWeight+sky*reflectionWeight
            +vec3(1.,.91,.72)*glints*(1.-.68*churn-.20*load)*alpha;

  // Opaque aerated water at the breaking lip, fragmented rafts behind
  // it and fine streaks only in swift shallow flow. White coverage is
  // driven by the reconstructed front, never by absolute sea level.
  float lace=smoothstep(.38,.71,mix(.55*chop.a+.45*swell.a,
                                  .62*fringe.a+.38*grain.a,nearWeight));
  float ribbons=smoothstep(.39,.68,.42*patches+.58*flecks+.23*(lace-.5));
  float islands=smoothstep(.34,.67,.62*patches+.38*flecks);
  float foamCore=smoothstep(.09,.85,front*(1.+1.21*(flecks-.5)+.76*(patches-.5)));
  float whiteLip=foamCore*(.32+.47*ribbons+.43*lace);
  float broken=wake*(.008+.59*islands*(.03+.48*ribbons+.61*lace));
  float trails=rapid*(.009+.25*ribbons*lace+.034*islands);
  float distanceFoam=mix(1.,.16,smoothstep(.33,2.8,pixel));
  float wash=(1.-smoothstep(.13,.78,h))*smoothstep(.04,.17,h)
             *(.10+.60*churn)*(.28+.37*islands+.35*lace);
  float foam=clamp(max(whiteLip,(broken+trails)*distanceFoam)+wash,0.,.985);
  vec3 foamTint=mix(vec3(.80,.95,.98),vec3(.94,.79,.57),load*.79);
  foamTint*=.49+.39*sunlight+.27*flecks+.11*lace;
  color=mix(color,foamTint,foam);
  alpha=mix(alpha,1.,foam);
  if(alpha*coverage<.002)discard;
  color/=max(.001,alpha);
  color=mix(color,vec3(.32,.50,.61),.45*smoothstep(1800.,6200.,distanceM));
  gl_FragColor=vec4(color,alpha*coverage);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
