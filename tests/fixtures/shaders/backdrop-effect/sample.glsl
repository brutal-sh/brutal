precision mediump float;

/** @resolution */
uniform vec2 size;
/** @default pencil:object */
uniform sampler2D artwork;
/** @default pencil:background */
uniform sampler2D backdrop;

void main() {
  float band = gl_FragCoord.x / size.x;
  vec4 sampleColor;
  if (band < 0.16) {
    sampleColor = texture2D(artwork, vec2(0.5));
  } else if (band < 0.32) {
    sampleColor = texture2D(backdrop, vec2(0.25, 0.5));
  } else if (band < 0.48) {
    sampleColor = texture2D(backdrop, vec2(0.75, 0.5));
  } else if (band < 0.64) {
    sampleColor = texture2D(backdrop, vec2(-0.75, 0.5));
  } else if (band < 0.76) {
    sampleColor = texture2D(backdrop, vec2(1.75, 0.5));
  } else {
    sampleColor = texture2D(backdrop, vec2(0.80, 0.5));
  }
  // An empty input must show black rather than letting the original scene through.
  gl_FragColor = vec4(sampleColor.rgb, 1.0);
}
