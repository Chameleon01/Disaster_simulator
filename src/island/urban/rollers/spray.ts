// Each source spans a short section of the moving crest. Mist and droplets
// share its release sites and clocks. No accumulated simulation state means
// scrubbing the replay or reordering the contour leaves the spray unchanged.
export const jets = 5
export const sprayGLSL = /* glsl */ `
vec3 sprayNoise(float key){
  vec3 p=fract(vec3(key)*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.xxy+p.yzz)*p.zyx);
}
struct Jet {
  float seconds;
  float period;
  float across;
  float ascent;
  float sideways;
  float forward;
  float power;
};
Jet sprayJet(float clockS,float seed,float strand,float width,float gain,float speed){
  vec3 r=sprayNoise(seed*179.3+strand*7.71);
  float period=.81+.49*r.y;
  float beat=clockS/period+r.x;
  vec3 variation=sprayNoise(seed*59.+strand*47.+mod(floor(beat),127.));
  float intensity=smoothstep(.25,4.8,speed);
  float power=gain*(.38+.62*intensity)*(.58+.59*variation.z);
  Jet jet;
  jet.period=period;
  jet.seconds=fract(beat)*period;
  jet.across=((strand+.5+.77*(r.z-.5))/${jets}.-.5)*width;
  jet.power=power;
  jet.ascent=1.24+gain*.84+power*2.94;
  jet.sideways=(variation.x-.5)*(.53+1.25*power);
  jet.forward=(.22+variation.y*.98)*power;
  return jet;
}
// Distances relative to a translating front, with horizontal drag on spray.
// The crest already moves with the simulation: do not advect it twice.
vec2 sprayTravel(float seconds,float speed,vec2 launch){
  float drift=(1.-exp(-1.35*seconds))/1.35;
  return launch*drift+vec2(0.,min(speed,6.)*(drift-seconds));
}
`
