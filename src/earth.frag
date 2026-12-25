uniform sampler2D outerLand,outerMask,atlas, waterTex, land, coast, fineLand, fineCoast, bathymetry, wave;
uniform vec4 domain, area, detail;
uniform vec2 waveSize;
uniform float hasOuter,hasFine, distanceKm, phase, fraction, intensity, grid, contours, coverage, relief;
uniform sampler2D townAtlas, fineHeight;
uniform float townMix,megaNear;
varying vec2 townUV;
varying vec2 geo;
varying vec3 surface;
varying float height;

vec2 coord(vec2 p,vec4 b){return (p-b.xy)/(b.zw-b.xy);}
float inset(vec2 q){return min(min(q.x,q.y),min(1.-q.x,1.-q.y));}
float lines(float p,float width){float d=abs(fract(p+.5)-.5); float w=max(.0001,fwidth(p));return (1.-smoothstep(0.,w*width,d))*(1.-smoothstep(.16,.5,w));}
// Four bilinear taps implement a separable cubic B-spline for the display.
// Both signed height and valid support use the same positive kernel.
vec4 fieldAt(vec2 q){
 vec2 p=q*waveSize-.5;
 vec2 cell=floor(p),a=fract(p),b=1.-a;
 vec2 w0=b*b*b/6.,w3=a*a*a/6.;
 vec2 w1=(4.-6.*a*a+3.*a*a*a)/6.,w2=1.-w0-w1-w3;
 vec2 l=w0+w1,r=w2+w3;
 vec2 lo=(cell-.5+w1/l)/waveSize,hi=(cell+1.5+w3/r)/waveSize;
 return mix(mix(texture2D(wave,lo),texture2D(wave,vec2(hi.x,lo.y)),r.x),
            mix(texture2D(wave,vec2(lo.x,hi.y)),texture2D(wave,hi),r.x),r.y);
}
vec3 planet(vec3 unit,vec3 eye){
 vec3 c=texture2D(atlas,(geo+vec2(180.,90.))/vec2(360.,180.)).rgb;
 float ocean=smoothstep(.01,.13,c.b-c.r);
 vec3 sea=mix(vec3(.018,.074,.135),vec3(.055,.29,.405),min(1.,length(c)*1.1));
 c=mix(c*vec3(1.05,1.09,1.05),sea,ocean*.82);
 float globe=smoothstep(700.,9000.,distanceKm);
 vec3 sun=normalize(vec3(-.82,.72,-.47));
 float l=dot(unit,sun);
 c*=mix(1.,.21+1.06*smoothstep(-.45,.86,l),globe);
 float rim=pow(1.-clamp(dot(unit,eye),0.,1.),3.);
 return c+vec3(.14,.46,.84)*rim*globe;
}
void main(){
 vec3 unit=normalize(surface+vec3(0.,6371.,0.));
 vec3 eye=normalize(cameraPosition-surface);
 vec2 st=coord(geo,domain);
 float inside=inset(st);
 vec3 base=planet(unit,eye);
 #ifdef PLANET
 if(inside>0. && distanceKm<4800.)discard;
 gl_FragColor=vec4(base,1.); return;
 #else
 vec2 u=coord(geo,area),v=coord(geo,detail);
 float m=smoothstep(0.,.008,inset(u));
 float f=hasFine*smoothstep(.0,.025,inset(v));
 vec3 c=texture2D(coast,u).rgb;
 vec3 l=texture2D(land,u).rgb;
 if(f>0.) {c=mix(c,texture2D(fineCoast,v).rgb,f);l=mix(l,texture2D(fineLand,v).rgb,f);}
 float d=length(cameraPosition-surface);
 vec3 normal=normalize(cross(dFdx(surface),dFdy(surface)));
 float terrain=f*(1.-smoothstep(7.,17.,distanceKm));
 // Interpolated longitude loses almost a metre at Lombok. The local Earth
 // frame keeps the ground pattern anchored even at pedestrian distances.
 vec2 p=surface.xz*1000.;
 vec2 dpdx=dFdx(p),dpdy=dFdy(p);
 if(terrain>0. && c.r>.005){
   // Smooth lighting, independent of the triangulation and the water grid.
   // Exclude submerged neighbours from the slope at the beach.
   vec2 px=1./vec2(textureSize(fineHeight,0));
   vec2 slope=vec2(
      max(0.,texture2D(fineHeight,v+vec2(px.x,0.)).r)-max(0.,texture2D(fineHeight,v-vec2(px.x,0.)).r),
      max(0.,texture2D(fineHeight,v+vec2(0.,px.y)).r)-max(0.,texture2D(fineHeight,v-vec2(0.,px.y)).r)
   )/(2.*px*(detail.zw-detail.xy)*vec2(109950.,111200.));
   normal=normalize(mix(normal,normalize(vec3(-slope.x,1.,slope.y)),terrain));
   float steep=smoothstep(.16,.62,length(slope));
   // Reuse the stationary slope LUT. Rotated, mipmapped scales keep the
   // coarse canopy, broken shadows and dry soil legible at grazing angles.
   mat2 turn=mat2(.8,.6,-.6,.8);
   vec4 groves=textureGrad(waterTex,p*.00043,dpdx*.00043,dpdy*.00043)-.5;
   // Two taps along the long pixel axis keep hillside texture at low
   // grazing angles without aliasing in the direction of the horizon.
   vec2 major=dot(dpdx,dpdx)>dot(dpdy,dpdy)?dpdx:dpdy;
   vec2 minor=dot(dpdx,dpdx)>dot(dpdy,dpdy)?dpdy:dpdx;
   vec2 axis=turn*major*.0014;
   vec2 leaf=turn*p*.0028;
   vec4 scrub=.5*(textureGrad(waterTex,leaf-axis*.5,axis,turn*minor*.0028)+
                  textureGrad(waterTex,leaf+axis*.5,axis,turn*minor*.0028))-.5;
   vec4 tufts=textureGrad(waterTex,p*.012,dpdx*.012,dpdy*.012)-.5;
   vec4 grit=textureGrad(waterTex,turn*p*.049,turn*dpdx*.049,turn*dpdy*.049)-.5;
   float lush=smoothstep(.12,.24,(l.g-l.r)/max(.01,l.g+l.r));
   float nearLand=textureLod(fineCoast,v,1.35).r;
   float shore=(1.-smoothstep(.59,.99,nearLand+.17*scrub.b+.08*tufts.r))*
     (1.-smoothstep(2.,8.,height))*(1.-steep);
   float dry=smoothstep(-.16,.25,groves.b+.55*scrub.b+.19*tufts.g);
   vec3 foliage=mix(vec3(.094,.225,.115),vec3(.39,.446,.199),dry);
   float cluster=smoothstep(-.12,.21,scrub.b+.62*tufts.b-.47*groves.b);
   foliage*=.80+.44*cluster+.56*scrub.r+.33*tufts.r+.32*tufts.b;
   vec3 earth=mix(vec3(.42,.342,.252),vec3(.58,.513,.385),dry);
   vec3 soil=mix(l,mix(earth,foliage,lush),.52+.23*lush);
   soil=mix(soil,vec3(.304,.275,.224),steep*(.75-.42*lush));
   vec3 sand=mix(vec3(.48,.41,.30),vec3(.729,.65,.50),
     smoothstep(-.42,2.45,height+.54*scrub.b+.24*tufts.g));
   soil=mix(soil,sand,shore*.94);
   soil*=1.+.20*scrub.g+.25*tufts.a+.29*grit.b+.24*grit.g+.24*grit.a;
   l=mix(l,soil,terrain);
 }
 // Only the land albedo changes. Keep the regional land mask and H77 field.
 if(townMix>0. && inset(townUV)>0.){
   float blend=townMix*smoothstep(0.,.055,inset(townUV));
   vec3 town=texture2D(townAtlas,townUV).rgb;
   // Reuse the stationary high frequency band as ground grain.
   vec2 surfaceUV=townUV*vec2(textureSize(townAtlas,0));
   vec4 grit=texture2D(waterTex,surfaceUV*.019)-.5;
   town*=vec3(.865,.941,1.015)*(1.+.10*grit.z+.19*grit.w);
   l=mix(l,town,blend);
 }
 float h=texture2D(bathymetry,st).r;
 float extra=mix(smoothstep(-3.,3.,h),texture2D(outerMask,st).r,hasOuter);
 float landMask=mix(extra,smoothstep(.30,.70,c.r),m);
 float light=dot(normal,normalize(vec3(-.63,.66,-.42)));
 float edge=clamp((d-distanceKm)/max(20.,distanceKm),0.,1.);
 vec3 rock=mix(mix(base,texture2D(outerLand,st).rgb,hasOuter),mix(vec3(.017,.028,.041),l,1.08),m);
 rock*=mix(vec3(.71,.79,.87),vec3(1.14,1.10,1.06),smoothstep(-.18,.98,light));
 rock+=vec3(.055,.064,.065)*pow(1.-max(dot(normal,eye),0.),3.);
 rock=mix(rock,vec3(.29,.44,.53),edge*.35);
 float air=terrain*(1.-exp(-max(d-.30,0.)*.23));
 rock=mix(rock,vec3(.43,.57,.67),.84*air);
 float lum=dot(rock,vec3(.22,.66,.12));
 rock=mix(vec3(lum),rock,.83)*vec3(1.13,1.015,.91);
 vec2 km=(geo-vec2(116.,-9.))*vec2(109.95,111.2);
 vec4 n0=texture2D(waterTex,km*.024+phase*vec2(.002,-.003))-.5;
 vec4 n1=texture2D(waterTex,km.yx*vec2(.14,.038)-phase*vec2(-.004,.006))-.5;
 vec4 n2=texture2D(waterTex,km*vec2(.14,.48)+phase*.003)-.5;
 vec4 n=n0*.67+n1*.76+n2*.79;
 float dist=c.g*c.g*30.;
 float depth=max(0.,-mix(h,height,m));
 float shelf=exp(-depth*.00135);
 vec3 ocean=mix(vec3(.013,.070,.135),vec3(.033,.216,.298),shelf);
 ocean+=vec3(.0,.033,.049)*smoothstep(5.,45.,km.y);
 float sunlight=pow(max(dot(eye,normalize(vec3(-.41,.61,.69))),0.),11.);
 ocean+=vec3(.048,.086,.106)*sunlight*(.72+n.b*.45);
 ocean+=vec3(.029,.051,.054)*(n.r*.53+n.b*.44+n.g*.23);
 float glints=smoothstep(.21,.54,n.g*.49+n.r*.33+n1.a*.75+n2.g*.37);
 ocean+=vec3(.25,.32,.34)*glints*(.24+sunlight*1.3);
 float shallow=max(c.b*.75,exp(-dist*.85))*(.95+.18*n0.b);
 ocean=mix(ocean,vec3(.065,.53,.535),m*shallow*.76);
 ocean+=vec3(.22,.29,.21)*exp(-dist*4.)*m*(.81+n1.b*.36);
 ocean+=vec3(.23,.29,.27)*m*(1.-smoothstep(0.,.18,dist))*(.64+n.a);
 // In a close replay the displaced sea provides the water. The map's
 // bright reef colour underneath otherwise looks like a second shoreline
 // suspended on the bank. Reveal the damp shelf on exposed high facets.
 if(megaNear>0. && f>0.){
   float shelfEdge=1.-smoothstep(.07,.74,dist);
   vec3 substrate=mix(vec3(.053,.143,.169),vec3(.226,.288,.253),shelfEdge);
   vec3 bank=mix(vec3(.46,.394,.282),vec3(.35,.345,.228),smoothstep(1.,9.,height));
   vec3 bottom=mix(substrate,bank,smoothstep(-.86,.54,height));
   vec4 stone=textureGrad(waterTex,p*.0041,dpdx*.0041,dpdy*.0041)-.5;
   vec4 grain=textureGrad(waterTex,p.yx*.029,dpdx.yx*.029,dpdy.yx*.029)-.5;
   bottom*=.98+.28*stone.b+.26*stone.r+.18*grain.a+.25*grain.g;
   ocean=mix(ocean,bottom,f*megaNear*(1.-smoothstep(3.9,6.2,d)));
 }
 ocean+=contours*vec3(.046,.082,.088)*lines(depth/500.,.92)*smoothstep(100.,480.,depth);
 ocean+=grid*vec3(.072,.105,.115)*max(lines(geo.x*4.,.8),lines(geo.y*4.,.8));
 // Two wet-weighted slices. Interpolate only in wet cells. Dry cell centers remain masked.
 vec4 w=fieldAt(st);
 vec2 field=mix(w.xy,w.zw,fraction);
 float eta=field.x/max(.001,field.y);
 float valid=step(.5,texture2D(wave,st).y)*step(.0,inside);
 float feather=smoothstep(.5,.98,field.y);
 float t=clamp(abs(eta)*2.,0.,1.);
 vec3 low=mix(vec3(.014,.39,.84),vec3(.07,.886,.985),smoothstep(.10,.56,t));
 vec3 high=mix(vec3(.99,.20,.045),vec3(1.,.76,.24),smoothstep(.24,.93,t));
 vec3 color=mix(low,high,step(0.,eta));
 float strength=pow(smoothstep(.027,.56,t),.66);
 float bands=lines(eta/.05,.85);
 color+=vec3(.41,.24,.19)*smoothstep(.48,1.,t);
 float grad=dot(vec2(dFdx(eta),dFdy(eta)),vec2(-1.,-.9));
 float gleam=clamp(grad*32.,-.145,.21);
 vec3 painted=mix(ocean,color,strength*.79)+color*bands*.24*smoothstep(.025,.19,t);
 painted+=gleam*vec3(.63,.86,.93)*smoothstep(0.,.14,t);
 // Highlights follow the computed gradient. They do not change the simulated heights.
 float slope=length(vec2(dFdx(eta),dFdy(eta)))*min(140.,25000./distanceKm);
 float streak=clamp(slope*.79,0.,.54)*smoothstep(.04,.28,t);
 float sparkle=.6+.7*n.a+.54*n1.b+.8*n2.a;
 painted+=vec3(.56,.875,.98)*streak*(sparkle+.12)+vec3(.69,.81,.84)*glints*strength;
 painted+=vec3(.12,.18,.20)*(n.g*.28+n1.r*.5+n2.g*.42)*strength;
 ocean=mix(ocean,painted,intensity*valid*feather);
 if(coverage>.5){
  float mask=1.-valid;
  ocean=mix(ocean,vec3(.48,.56,.6),mask*(.28+.12*lines((km.x+km.y)*.2,1.2)));
  ocean+=.2*vec3(.33,.6,.77)*lines(st.x*420.,.6)*lines(st.y*360.,.6);
 }
 vec3 outColor=mix(ocean,rock,landMask);
 outColor=mix(outColor,base,smoothstep(900.,4300.,distanceKm));
 gl_FragColor=vec4(outColor,1.);
 #endif
}
