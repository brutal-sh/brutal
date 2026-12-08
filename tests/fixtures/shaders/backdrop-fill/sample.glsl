precision mediump float;
/** @resolution */
uniform vec2 size;
/** @default pencil:background */
uniform sampler2D backdrop;
void main() {
  float band = gl_FragCoord.x / size.x;
  float u = band < 0.34 ? 0.75 : (band < 0.67 ? 1.75 : -0.75);
  vec4 sampleColor = texture2D(backdrop, vec2(u, 0.5));
  gl_FragColor = vec4(sampleColor.rgb, 1.0);
}
