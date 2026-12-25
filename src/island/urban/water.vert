uniform sampler2D frameA, frameB;
uniform float fraction, replayTime;
varying vec2 fieldUV;
varying vec3 surfacePosition, toEye;
varying float depthAtVertex;

void main() {
  fieldUV = uv;
  vec4 state = mix(texture2D(frameA, uv), texture2D(frameB, uv), fraction);
  depthAtVertex = state.r * 25.5;

  // Only wavelengths the 10 m mesh can resolve displace vertices. Finer
  // ripples live in the material normal and cannot create water on dry cells.
  vec2 flow = (state.gb * 255.0 - 128.0) * vec2(.15, -.15);
  vec2 p = position.xz - flow * .46;
  float swell = sin(dot(p, vec2(.037, .062)) - replayTime * .74)
              + .52 * sin(dot(p, vec2(-.079, .036)) - replayTime * 1.05);
  float ripple = .13 * swell * smoothstep(.16, 1.7, depthAtVertex);
  surfacePosition = position + vec3(0.0, depthAtVertex + ripple + .08, 0.0);

  // Model coordinates remain metres inside both the Bay scene and the Earth
  // tangent frame, whose world coordinates are kilometres.
  vec3 worldDelta = cameraPosition - (modelMatrix * vec4(surfacePosition, 1.0)).xyz;
  toEye = (worldDelta * mat3(modelMatrix)) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(surfacePosition, 1.0);
}
