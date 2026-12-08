import { shapeDistanceField } from '@open-pencil/core/canvas'
import { tryParseColor } from '@open-pencil/scene-graph/color'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  FRAGMENT_BACKGROUND_INPUT,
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
  needsWebGL2: boolean
) {
  const attributes = {
    alpha: true,
    premultipliedAlpha,
    preserveDrawingBuffer: true,
    antialias: false
  }
  const context = needsWebGL2
    ? canvas.getContext('webgl2', attributes)
    : canvas.getContext('webgl', attributes)
  if (!context || !('createShader' in context))
    throw new Error(needsWebGL2 ? 'This shader needs WebGL 2.' : 'WebGL is unavailable.')
  return context
}

// Keep the authored ES 1.00 source intact while the driver handles native size queries.
const FRAGMENT_COMPATIBILITY = `#define textureCube texture
out vec4 _openPenOutput;
#define gl_FragColor _openPenOutput
`

const EFFECT_TEXTURE_COORDINATES = `
uniform vec2 _openPenUvScale;
uniform vec2 _openPenUvOffset;
vec2 _openPenUV(vec2 uv) { return uv * _openPenUvScale + _openPenUvOffset; }
vec4 _openPenTexture(sampler2D image, vec2 uv) { return texture(image, _openPenUV(uv)); }
vec4 _openPenTexture(sampler2D image, vec2 uv, float bias) {
  return texture(image, _openPenUV(uv), bias);
}
#define texture2D _openPenTexture
`

interface EffectCoordinates {
  origin: Vector
  nodeSize: Size
}

interface ShapeMask extends Size {
  alpha: Uint8Array
}

const OBJECT_INPUT = 'pencil:object'
const SHAPE_INPUT = Symbol('shape distance texture')

function objectAlpha(pixels: ImageData): ShapeMask {
  const { width, height, data } = pixels
  const alpha = new Uint8Array(width * height)
  for (let at = 0; at < alpha.length; at++) alpha[at] = data[at * 4 + 3]
  return { width, height, alpha }
}

/** A detached WebGL player; GLSL is compiled as graphics, never evaluated as JavaScript. */
export function createFragmentRenderer(
  shader: FragmentShader,
  logicalSize?: Size,
  objectPixels?: ImageData,
  effectCoordinates?: EffectCoordinates,
  shapeMask?: ShapeMask,
  rasterInputs?: ReadonlyMap<string, ImageData>,
  backdropPixels?: ImageData
) {
  let gl: WebGLRenderingContext | null = null
  let ownsContext = true
  let program: WebGLProgram | null = null
  let buffer: WebGLBuffer | null = null
  const textures = new Map<string | symbol, { texture: WebGLTexture; unit: number }>()
  let elapsed = 0
  let failure: string | null = null
  const controls = fragmentUniforms(shader.source)
  const hasShapeInput = controls.some((control) => control.automatic === 'sdf')
  const hasBackgroundInput = controls.some(
    (control) =>
      control.type === 'sampler2D' &&
      !control.automatic &&
      (shader.uniforms[control.name] ?? control.value) === FRAGMENT_BACKGROUND_INPUT
  )
  // WebGL 1 restricts wrapping on textures whose dimensions are not powers of two.
  const needsWebGL2 = hasShapeInput || hasBackgroundInput || usesTextureSize(shader.source)
  const effect = hasShapeInput || hasBackgroundInput ? effectCoordinates : undefined

  function effectSource(source: string) {
    if (!effect || !rasterInputs?.size) return source
    const rasterUniforms = new Set<string>()
    for (const control of controls) {
      const value = shader.uniforms[control.name] ?? control.value
      if (
        control.type === 'sampler2D' &&
        !control.automatic &&
        typeof value === 'string' &&
        value !== OBJECT_INPUT &&
        value !== FRAGMENT_BACKGROUND_INPUT &&
        rasterInputs.has(value)
      ) {
        rasterUniforms.add(control.name)
      }
    }
    // Layer inputs are offset into the effect's padded bounds. Raster images use their own UVs.
    const sampling = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|\btexture2D(\s*\(\s*)([A-Za-z_]\w*)(?=\s*,)/g
    return source.replace(sampling, (match: string, start?: string, name?: string) =>
      start && name && rasterUniforms.has(name) ? `texture${start}${name}` : match
    )
  }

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

  function textureUnit(
    context: WebGLRenderingContext,
    input: string | symbol,
    upload: () => void,
    uploadError: string,
    wrap: number = context.CLAMP_TO_EDGE
  ) {
    const cached = textures.get(input)
    if (cached) return cached.unit
    const unit = textures.size
    const limit: unknown = context.getParameter(context.MAX_TEXTURE_IMAGE_UNITS)
    if (typeof limit !== 'number' || unit >= limit)
      throw new Error('This shader uses more textures than WebGL supports.')
    // WebGL permits null when allocation fails.
    const texture = context.createTexture() as WebGLTexture | null
    if (!texture) throw new Error(uploadError)
    textures.set(input, { texture, unit })
    context.activeTexture(context.TEXTURE0 + unit)
    context.bindTexture(context.TEXTURE_2D, texture)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, wrap)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, wrap)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR)
    upload()
    if (context.getError() !== context.NO_ERROR) throw new Error(uploadError)
    return unit
  }

  function bindSampler(
    context: WebGLRenderingContext,
    location: WebGLUniformLocation,
    name: string,
    value: ShaderUniformValue
  ) {
    if (typeof value !== 'string') throw new Error(`Invalid texture for shader uniform ${name}.`)
    const isObject = value === OBJECT_INPUT
    const isBackdrop = value === FRAGMENT_BACKGROUND_INPUT
    let pixels = rasterInputs?.get(value)
    if (isObject) pixels = objectPixels
    if (isBackdrop) pixels = backdropPixels
    if (!pixels) {
      if (isObject) throw new Error('The pencil:object shader input requires a rendered layer.')
      if (isBackdrop)
        throw new Error('The pencil:background shader input requires a rendered backdrop.')
      throw new Error(`The texture for shader uniform ${name} is unavailable.`)
    }
    const unit = textureUnit(
      context,
      value,
      () => {
        // ImageData is top-first, straight RGBA. GLSL samples from the bottom.
        context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true)
        context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
        context.pixelStorei(context.UNPACK_COLORSPACE_CONVERSION_WEBGL, context.NONE)
        context.texImage2D(
          context.TEXTURE_2D,
          0,
          context.RGBA,
          context.RGBA,
          context.UNSIGNED_BYTE,
          pixels
        )
      },
      isObject
        ? 'Could not upload the rendered layer to the shader.'
        : `Could not upload the texture for shader uniform ${name}.`,
      isBackdrop ? context.MIRRORED_REPEAT : context.CLAMP_TO_EDGE
    )
    context.uniform1i(location, unit)
  }

  function setUniform(control: FragmentUniform, value: ShaderUniformValue) {
    if (!gl || !program) return
    const location = gl.getUniformLocation(program, control.name)
    if (location === null) return
    if (control.type === 'sampler2D') {
      bindSampler(gl, location, control.name, value)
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

  function bindShape(context: WebGLRenderingContext, location: WebGLUniformLocation) {
    const format = 'RGBA16F' in context ? context.RGBA16F : undefined
    if (typeof format !== 'number') throw new Error('This shader needs WebGL 2.')
    const unit = textureUnit(
      context,
      SHAPE_INPUT,
      () => {
        const mask = shapeMask ?? (objectPixels && objectAlpha(objectPixels))
        if (!mask) throw new Error('Shader @sdf requires the layer’s rendered shape.')
        const { width, height, alpha } = mask
        const field = shapeDistanceField(
          alpha,
          width,
          height,
          logicalSize?.width ?? width,
          logicalSize?.height ?? height
        )
        // Typed-array uploads start at the OpenGL bottom row. Float gradients already use +Y up.
        const stride = width * 4
        const row = new Float32Array(stride)
        for (let y = 0; y < Math.floor(height / 2); y++) {
          const top = y * stride
          const bottom = (height - y - 1) * stride
          row.set(field.subarray(top, top + stride))
          field.copyWithin(top, bottom, bottom + stride)
          field.set(row, bottom)
        }
        context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false)
        context.texImage2D(
          context.TEXTURE_2D,
          0,
          format,
          width,
          height,
          0,
          context.RGBA,
          context.FLOAT,
          field
        )
      },
      'Could not upload the shape distance texture.'
    )
    context.uniform1i(location, unit)
  }

  function bindUniforms(width: number, height: number) {
    for (const control of controls) {
      if (control.automatic === 'sdf') {
        if (control.type !== 'sampler2D')
          throw new Error('Shader @sdf requires a sampler2D uniform.')
        if (!gl || !program) return
        const location = gl.getUniformLocation(program, control.name)
        if (location !== null) bindShape(gl, location)
        continue
      }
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
    for (const { texture } of textures.values()) gl.deleteTexture(texture)
    textures.clear()
    if (buffer) gl.deleteBuffer(buffer)
    if (program) gl.deleteProgram(program)
    if (ownsContext && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
    gl = null
    program = null
    buffer = null
  }

  function initialize(canvas: HTMLCanvasElement, sharedContext?: WebGLRenderingContext) {
    if (!shader.source.trim()) throw new Error('Choose a shader source file.')
    const context =
      sharedContext ?? openFragmentContext(canvas, objectPixels === undefined, needsWebGL2)
    ownsContext = !sharedContext
    gl = context
    let vertex: WebGLShader | null = null
    let fragment: WebGLShader | null = null
    try {
      const version = needsWebGL2 ? '#version 300 es\n' : ''
      const positionInput = needsWebGL2 ? 'in' : 'attribute'
      vertex = compile(
        context,
        context.VERTEX_SHADER,
        `${version}${positionInput} vec2 position; void main(){gl_Position=vec4(position,0.0,1.0);}`
      )
      const source = effectSource(
        shader.source
          .replace(/^\s*#version\s+100[^\n]*(?:\n|$)/m, '')
          .replace(/\bgl_FragCoord\b/g, '_openPenFragCoord()')
      )
      fragment = compile(
        context,
        context.FRAGMENT_SHADER,
        version +
          'precision highp float;\nuniform vec2 _openPenScale;\nuniform vec2 _openPenOrigin;\n' +
          'vec4 _openPenFragCoord(){return vec4(gl_FragCoord.xy/_openPenScale+_openPenOrigin,gl_FragCoord.zw);}\n' +
          (needsWebGL2
            ? FRAGMENT_COMPATIBILITY +
              '#define texture2DProj textureProj\n' +
              (effect ? EFFECT_TEXTURE_COORDINATES : '#define texture2D texture\n')
            : '') +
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
      const resolution = effect?.nodeSize ?? { width, height }
      if (effect) {
        context.uniform2f(
          context.getUniformLocation(program, '_openPenOrigin'),
          effect.origin.x,
          effect.origin.y
        )
        context.uniform2f(
          context.getUniformLocation(program, '_openPenUvScale'),
          resolution.width / width,
          resolution.height / height
        )
        context.uniform2f(
          context.getUniformLocation(program, '_openPenUvOffset'),
          -effect.origin.x / width,
          -effect.origin.y / height
        )
      }
      bindUniforms(resolution.width, resolution.height)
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
    needsWebGL2,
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
