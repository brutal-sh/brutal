precision mediump float;
/** @resolution */
uniform vec2 size;
uniform sampler2D textureImage;
/** @time */
uniform float elapsed;

void main() {
  vec2 texelCenter = (floor(gl_FragCoord.xy / size * 2.0) + 0.5) * 0.5;
  vec4 sampleColor = texture2D(textureImage, texelCenter);
  if (sampleColor.r > 0.5 && elapsed > 0.0) {
    sampleColor.r = step(0.35, mod(elapsed, 0.70));
    sampleColor.g = 1.0;
  }
  gl_FragColor = vec4(sampleColor.rgb * sampleColor.a, sampleColor.a);
}
