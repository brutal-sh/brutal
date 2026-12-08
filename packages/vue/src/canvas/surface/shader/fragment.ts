import { tryParseColor } from '@open-pencil/scene-graph/color'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  fragmentUniforms,
  type FragmentShader,
  type FragmentUniform,
  type ShaderUniformValue
} from '@open-pencil/scene-graph/shaders'

function usesTextureSize(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*/g, ' ')
  return /\btextureSize\b/.test(code)
}

export function openFragmentContext(
  canvas: HTMLCanvasElement,
  premultipliedAlpha: boolean,
  textureSize: boolean
) {
  const attributes = {
    alpha: true,
    premultipliedAlpha,
    preserveDrawingBuffer: true,
    antialias: false
  }
  const context = textureSize
    ? canvas.getContext('webgl2', attributes)
    : canvas.getContext('webgl', attributes)
  if (!context || !('createShader' in context))
    throw new Error(textureSize ? 'This shader needs WebGL 2.' : 'WebGL is unavailable.')
  return context
}

// Keep the authored ES 1.00 source intact while the driver handles native size queries.
const TEXTURE_SIZE_COMPATIBILITY = `#define texture2D texture
#define texture2DProj textureProj
#define textureCube texture
out vec4 _openPenOutput;
#define gl_FragColor _openPenOutput
`

/** A detached WebGL player; GLSL is compiled as graphics, never evaluated as JavaScript. */
export function createFragmentRenderer(
  shader: FragmentShader,
  logicalSize?: Size,
  objectPixels?: ImageData
) {
  let gl: WebGLRenderingContext | null = null
  let ownsContext = true
  let program: WebGLProgram | null = null
  let buffer: WebGLBuffer | null = null
  let objectTexture: WebGLTexture | null = null
  let elapsed = 0
  let failure: string | null = null
  const controls = fragmentUniforms(shader.source)
  const textureSize = usesTextureSize(shader.source)

  function compile(context: WebGLRenderingContext, type: number, source: string) {
    const compiled = context.createShader(type)
    if (!compiled) throw new Error('Could not allocate a shader.')
    context.shaderSource(compiled, source)
    context.compileShader(compiled)
    if (!context.getShaderParameter(compiled, context.COMPILE_STATUS)) {
      const message = context.getShaderInfoLog(compiled) || 'Shader compilation failed.'
      context.deleteShader(compiled)
      throw new Error(message)
    }
    return compiled
  }

  function bindSampler(
    context: WebGLRenderingContext,
    location: WebGLUniformLocation,
    value: ShaderUniformValue
  ) {
    if (value !== 'pencil:object') throw new Error('This shader texture source is not supported.')
    if (!objectPixels) throw new Error('The pencil:object shader input requires a rendered layer.')
    if (!objectTexture) {
      objectTexture = context.createTexture()
      context.activeTexture(context.TEXTURE0)
      context.bindTexture(context.TEXTURE_2D, objectTexture)
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE)
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE)
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR)
      context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR)
      // ImageData starts at the top. GLSL's fragment and texture coordinates start at the bottom.
      context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true)
      context.pixelStorei(context.UNPACK_COLORSPACE_CONVERSION_WEBGL, context.NONE)
      context.texImage2D(
        context.TEXTURE_2D,
        0,
        context.RGBA,
        context.RGBA,
        context.UNSIGNED_BYTE,
        objectPixels
      )
      if (context.getError() !== context.NO_ERROR)
        throw new Error('Could not upload the rendered layer to the shader.')
    }
    context.uniform1i(location, 0)
  }

  function setUniform(control: FragmentUniform, value: ShaderUniformValue) {
    if (!gl || !program) return
    const location = gl.getUniformLocation(program, control.name)
    if (location === null) return
    if (control.type === 'sampler2D') {
      bindSampler(gl, location, value)
      return
    }
    let numbers: number[]
    if (control.color && typeof value === 'string') {
      const color = tryParseColor(value)
      if (!color) throw new Error(`Invalid color for shader uniform ${control.name}.`)
      numbers = [color.r, color.g, color.b, color.a].slice(0, control.size)
    } else if (Array.isArray(value)) numbers = value
    else numbers = [typeof value === 'boolean' ? Number(value) : Number(value)]
    if (numbers.length !== control.size || !numbers.every(Number.isFinite))
      throw new Error(`Invalid value for shader uniform ${control.name}.`)
    if (control.integer || control.type === 'bool') {
      const integers = Int32Array.from(numbers)
      if (control.size === 1) gl.uniform1iv(location, integers)
      else if (control.size === 2) gl.uniform2iv(location, integers)
      else if (control.size === 3) gl.uniform3iv(location, integers)
      else gl.uniform4iv(location, integers)
    } else {
      const floats = Float32Array.from(numbers)
      if (control.size === 1) gl.uniform1fv(location, floats)
      else if (control.size === 2) gl.uniform2fv(location, floats)
      else if (control.size === 3) gl.uniform3fv(location, floats)
      else gl.uniform4fv(location, floats)
    }
  }

  function bindUniforms(width: number, height: number) {
    for (const control of controls) {
      if (control.automatic === 'sdf') throw new Error('Shader @sdf input is not supported yet.')
      let value = shader.uniforms[control.name] ?? control.value
      if (control.automatic === 'resolution') value = [width, height]
      if (control.automatic === 'time') value = 0
      if (control.automatic === 'mouse') value = [width / 2, height / 2]
      setUniform(control, value)
    }
  }

  function dispose() {
    if (!gl) return
    gl.useProgram(null)
    if (objectTexture) gl.deleteTexture(objectTexture)
    if (buffer) gl.deleteBuffer(buffer)
    if (program) gl.deleteProgram(program)
    if (ownsContext && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
    gl = null
    program = null
    buffer = null
    objectTexture = null
  }

  function initialize(canvas: HTMLCanvasElement, sharedContext?: WebGLRenderingContext) {
    if (!shader.source.trim()) throw new Error('Choose a shader source file.')
    const context =
      sharedContext ?? openFragmentContext(canvas, objectPixels === undefined, textureSize)
    ownsContext = !sharedContext
    gl = context
    let vertex: WebGLShader | null = null
    let fragment: WebGLShader | null = null
    try {
      const version = textureSize ? '#version 300 es\n' : ''
      const positionInput = textureSize ? 'in' : 'attribute'
      vertex = compile(
        context,
        context.VERTEX_SHADER,
        `${version}${positionInput} vec2 position; void main(){gl_Position=vec4(position,0.0,1.0);}`
      )
      const source = shader.source
        .replace(/^\s*#version\s+100[^\n]*(?:\n|$)/m, '')
        .replace(/\bgl_FragCoord\b/g, '_openPenFragCoord()')
      fragment = compile(
        context,
        context.FRAGMENT_SHADER,
        version +
          'precision highp float;\nuniform vec2 _openPenScale;\nvec4 _openPenFragCoord(){return vec4(gl_FragCoord.xy/_openPenScale,gl_FragCoord.zw);}\n' +
          (textureSize ? TEXTURE_SIZE_COMPATIBILITY : '') +
          source
      )
      program = context.createProgram()
      context.attachShader(program, vertex)
      context.attachShader(program, fragment)
      context.linkProgram(program)
      if (!context.getProgramParameter(program, context.LINK_STATUS))
        throw new Error(context.getProgramInfoLog(program) || 'Shader linking failed.')
      context.useProgram(program)
      buffer = context.createBuffer()
      context.bindBuffer(context.ARRAY_BUFFER, buffer)
      context.bufferData(
        context.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        context.STATIC_DRAW
      )
      const position = context.getAttribLocation(program, 'position')
      context.enableVertexAttribArray(position)
      context.vertexAttribPointer(position, 2, context.FLOAT, false, 0, 0)
      const width = logicalSize?.width || canvas.width
      const height = logicalSize?.height || canvas.height
      context.uniform2f(
        context.getUniformLocation(program, '_openPenScale'),
        canvas.width / width,
        canvas.height / height
      )
      bindUniforms(width, height)
      context.viewport(0, 0, canvas.width, canvas.height)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
      dispose()
      throw error
    } finally {
      if (vertex) context.deleteShader(vertex)
      if (fragment) context.deleteShader(fragment)
    }
  }

  function renderFrame({
    deltaSeconds = 0,
    pointer
  }: { deltaSeconds?: number; waitForGpu?: boolean; pointer?: Vector } = {}) {
    if (!gl || !program) return
    elapsed += deltaSeconds
    for (const control of controls) {
      if (control.automatic === 'time') setUniform(control, elapsed)
      if (control.automatic === 'mouse' && pointer) setUniform(control, [pointer.x, pointer.y])
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.flush()
  }

  return {
    textureSize,
    async initialize(canvas: HTMLCanvasElement) {
      initialize(canvas)
    },
    async renderFrame(options?: Parameters<typeof renderFrame>[0]) {
      renderFrame(options)
    },
    drawStill(canvas: HTMLCanvasElement, sharedContext?: WebGLRenderingContext) {
      initialize(canvas, sharedContext)
      if (sharedContext) {
        sharedContext.clearColor(0, 0, 0, 0)
        sharedContext.clear(sharedContext.COLOR_BUFFER_BIT)
      }
      renderFrame()
    },
    getFailureReason: () => failure,
    dispose
  }
}
