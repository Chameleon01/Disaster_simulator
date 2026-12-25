uniform sampler2D heightMap, fineHeight, bathymetry;
uniform vec4 domain, area, detail, townArea;
varying vec2 townUV;
uniform float hasFine, exaggeration, megaNear;
varying vec2 geo;
varying vec3 surface;
varying float height;
const float r=6371.;
const float ref=-0.153588974;
vec2 coord(vec2 p,vec4 b){return (p-b.xy)/(b.zw-b.xy);}
float inset(vec2 q){return min(min(q.x,q.y),min(1.-q.x,1.-q.y));}
vec3 earth(vec2 p,float altitude){
 vec2 a=radians(p-vec2(116.32,0.));
 // Half angles avoid subtracting two radii of ~6371 km at city scale.
 float b=radians(p.y+8.8);
 float q=sin(a.x*.5),s=sin(b*.5),extra=-2.*q*q*cos(a.y);
 vec3 offset=vec3(cos(a.y)*sin(a.x),-2.*s*s+extra*cos(ref),-sin(b)+extra*sin(ref));
 return (r+altitude)*offset+vec3(0.,altitude,0.);
}
void main(){
 geo=position.xy;
 townUV=coord(geo,townArea);
 height=0.;
 #ifndef PLANET
 vec2 uv0=coord(geo,area),uv1=coord(geo,detail);
 float h=texture2D(bathymetry,coord(geo,domain)).r;
 h=mix(h,texture2D(heightMap,uv0).r,smoothstep(0.,.006,inset(uv0)));
 if(hasFine>.5 && inset(uv1)>0.)h=mix(h,texture2D(fineHeight,uv1).r,smoothstep(.0,.03,inset(uv1)));
 height=h;
 #endif
 // Reveal the lowered water surface in a close earthquake replay. Keep the
 // original terrain, coast classification and all other views unchanged.
 surface=earth(geo,(max(height,0.)*exaggeration-megaNear*clamp(-height,0.,9.))*.001);
 gl_Position=projectionMatrix*viewMatrix*vec4(surface,1.);
}
