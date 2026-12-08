/** @mouse */
uniform vec2 cursor;
void main() {
  gl_FragColor = vec4(cursor / 255.0, 0.5, 1.0);
}
