uniform sampler2D islandSurface, islandMask, islandSea, islandSeaFlow, islandFlow, crestTimes;
uniform float islandMix, replayTime, megaNear;
attribute float groundM;
varying vec2 fieldUV, velocity;
varying vec3 surfacePosition,toEye;
varying float waterColumn, coastTint, breaker, wakeStrength, support;

// The mesh lies on the reference sphere. Column thickness h is measured
// from the solver bed, not from the unrelated visual relief under the vertex.
// In particular the heights of dry land must not contribute to the free surface.
void tap(ivec2 p,float weight,inout vec4 stage,inout vec4 front){
  vec4 ab=texelFetch(islandSurface,p,0);
  float cell=texelFetch(islandMask,p,0).r*255.;
  if(cell>1.5)return;
  vec2 physical=mix(ab.rg,ab.ba,islandMix);
  float wet=smoothstep(.03,.19,physical.y);
  float at=texelFetch(crestTimes,p,0).r;
  if(at>=0.)front.xy+=weight*vec2(at,1.);
  front.z+=weight*cell;
  if(physical.y<0.)front.w+=weight;
  stage+=weight*wet*vec4(physical,(ab.b-ab.r)*.05,1.);
}

void main(){
  fieldUV=uv;
  vec2 dimensions=vec2(1200.,1040.);
  vec2 g=clamp(uv*dimensions-.5,vec2(0.),dimensions-1.001);
  ivec2 i=ivec2(floor(g));
  vec2 f=fract(g);
  vec4 stage=vec4(0.);
  vec4 front=vec4(0.);
  tap(i,(1.-f.x)*(1.-f.y),stage,front);
  tap(i+ivec2(1,0),f.x*(1.-f.y),stage,front);
  tap(i+ivec2(0,1),(1.-f.x)*f.y,stage,front);
  tap(i+ivec2(1,1),f.x*f.y,stage,front);
  coastTint=front.z;
  vec4 currents=mix(texture2D(islandSeaFlow,uv),texture2D(islandFlow,uv),coastTint);
  velocity=(mix(currents.rg,currents.ba,islandMix)*255.-128.)*.125;
  float speed=length(velocity);
  vec4 wide=texture2D(islandSea,uv);
  vec2 deep=mix(wide.rg,wide.ba,islandMix);
  float seaLevel=deep.r/max(.001,deep.g);
  vec3 state=stage.xyz/max(.0001,stage.w);
  // Dry taps at the inland toe have no height. Only explicitly delegated
  // deep-water samples may pull a wet surface toward the offshore series.
  float weight=stage.w/max(.0001,stage.w+front.w);
  float h=mix(40.,max(0.,state.y),weight);
  float eta=mix(seaLevel,state.x,weight);
  float rise=state.z*weight;
  float age=front.y>.3 ? replayTime-front.x/front.y : 100000.;
  // Subcell reconstruction of the rising lip, only where water moves.
  // The lip is bounded by local water depth, velocity head and stage change.
  float energy=smoothstep(.003,.045,rise)*smoothstep(.08,.82,h)
      *(1.-smoothstep(14.,34.,h))*smoothstep(.42,2.55,speed+rise*24.);
  float head=min(min(2.8,.74*h),min(max(0.,rise)*12.,.26+speed*speed/17.));
  float span=clamp(.56+.09*head,.52,.96);
  vec2 p=(uv-.5)*dimensions*vec2(100.778,-102.107);
  // Small variations along the front keep the turbulent lip broken.
  float wrinkle=.31*sin(dot(p,vec2(.21,.19))+replayTime*.54)
               +.21*sin(dot(p,vec2(.57,-.38))-replayTime*1.12)
               +.16*cos(dot(p,vec2(-.29,.71))+replayTime*1.87);
  float surge=.29*sin(dot(p,vec2(.073,.151))+.24*replayTime)
             +.17*cos(dot(p,vec2(.217,-.086))-.45*replayTime);
  float phase=(age+surge)/span+wrinkle*.50;
  float lip=phase<0.?exp(-phase*phase*2.2):exp(-phase*.62);
  float trough=smoothstep(0.,span*1.4,-age)*(1.-smoothstep(5.,17.,-age));
  float lift=energy*head*(lip*(1.+.18*wrinkle)-.82*trough);
  breaker=energy*(phase<0.?exp(-phase*phase*.74):exp(-phase*.28));
  wakeStrength=energy*smoothstep(-.15,1.1,age)*(1.-smoothstep(1.8,21.,age));
  // Slight capillary motion is tied to the current, independent of mesh scale.
  float ripple=(sin(dot(p,vec2(.24,.39))-replayTime*1.85)
              +.54*sin(dot(p,vec2(-.47,.16))-replayTime*1.21)
              +.32*sin(dot(p,vec2(.9,-.15))-replayTime*2.14))
              *(.024+.042*smoothstep(.4,4.,speed)+.052*wakeStrength)
              *smoothstep(.15,1.4,h);
  float level=max(0.,eta)+megaNear*clamp(eta,-9.,0.)+lift+ripple;
  // The numerical and display DEMs have different resolution. An early
  // wet cell may still intersect a raised bank. Clip at the bank instead
  // of bending the surface up to it. Leave the final cut to the depth test.
  float risingLand=smoothstep(.15,.94,coastTint)*step(.001,rise);
  float wash=mix(1.,smoothstep(-1.8,.35,age+surge+wrinkle*.33),risingLand);
  float valid=mix(deep.g,1.,weight)*smoothstep(.0001,.018,stage.w+front.w);
  support=wash*valid;
  float toe=smoothstep(-1.45,.04,age+surge+wrinkle*.33);
  level=mix(level,min(groundM,level),risingLand*(1.-toe));
  waterColumn=max(0.,mix(h,level-groundM,smoothstep(.4,.94,coastTint)));
  surfacePosition=position+vec3(0.,level+.052,0.);
  vec3 delta=cameraPosition-(modelMatrix*vec4(surfacePosition,1.)).xyz;
  toEye=(delta*mat3(modelMatrix))/dot(modelMatrix[0].xyz,modelMatrix[0].xyz);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(surfacePosition,1.);
}
