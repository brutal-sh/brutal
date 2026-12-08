precision mediump float;
/** @resolution */
uniform vec2 size;
/** @time */
uniform float elapsed;
/** @mouse */
uniform vec2 cursor;
/** @default pencil:background */
uniform sampler2D backdrop;

void main() {
  float band = gl_FragCoord.x / size.x;
  float u = 0.25;
  if (band >= 0.67) {
    u = cursor.x < 60.0 ? 0.25 : 0.75;
  } else if (band >= 0.34) {
    u = mod(elapsed, 1.4) < 0.7 ? 0.75 : 0.25;
  }
  gl_FragColor = texture2D(backdrop, vec2(u, 0.5));
}
