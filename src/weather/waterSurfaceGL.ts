import type { Rect } from './types';
import { WATER_FIELD_THRESHOLD, WATER_INSTANCE_FLOATS, WATER_KERNEL_EXTENT } from './waterSurface';

// Two passes:
// 1. Splat every drop kernel additively into a half-float field
//    (R = coverage field, G = field-weighted cap height, B = field-weighted alpha).
// 2. Shade the field once: threshold it into a waterline, derive normals from
//    the height gradient, and apply the same privacy-safe optical model as the
//    Canvas sprites (Fresnel, inverted window crescent, dark contact meniscus,
//    specular). Merged drops, necks and heads share one continuous surface.

const SPLAT_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_shape;   // x, y, radiusX, radiusY
layout(location = 2) in vec4 a_detail;  // angle, alpha, height, variant
uniform vec2 u_resolution;
out vec2 v_local;
out float v_alpha;
out float v_height;
void main() {
  vec2 local = a_corner * ${WATER_KERNEL_EXTENT.toFixed(3)};
  vec2 scaled = local * a_shape.zw;
  float c = cos(a_detail.x);
  float s = sin(a_detail.x);
  vec2 world = a_shape.xy + vec2(c * scaled.x - s * scaled.y, s * scaled.x + c * scaled.y);
  vec2 clip = world / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_local = local;
  v_alpha = a_detail.y;
  v_height = a_detail.z;
}`;

const SPLAT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_local;
in float v_alpha;
in float v_height;
out vec4 outColor;
void main() {
  float extent = ${WATER_KERNEL_EXTENT.toFixed(3)};
  float k = max(0.0, 1.0 - dot(v_local, v_local) / (extent * extent));
  k = k * k * k;
  outColor = vec4(k, k * v_height, k * v_alpha, 0.0);
}`;

const SHADE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
void main() {
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`;

const SHADE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_field;
uniform vec2 u_texel;
uniform float u_pixelScale;
uniform vec4 u_mask;      // protected rect in device pixels, y down; z<=0 disables
uniform float u_canvasHeight;
out vec4 outColor;

const float T = ${WATER_FIELD_THRESHOLD.toFixed(5)};
const vec3 LIGHT_HALF = normalize(vec3(-0.251, -0.311, 0.917));
const float F0 = 0.0204;

float surfaceHeight(vec2 uv) {
  vec3 f = texture(u_field, uv).rgb;
  if (f.r <= T) return 0.0;
  float shape = (f.r - T) / (1.0 - T);
  return sqrt(clamp(shape, 0.0, 1.5)) * (f.g / max(f.r, 1e-4));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 screen = vec2(frag.x, u_canvasHeight - frag.y);
  if (u_mask.z > 0.0 && screen.x > u_mask.x && screen.x < u_mask.x + u_mask.z &&
      screen.y > u_mask.y && screen.y < u_mask.y + u_mask.w) {
    discard;
  }
  vec2 uv = frag * u_texel;
  vec3 field = texture(u_field, uv).rgb;
  float edgeWidth = max(fwidth(field.r) * 1.2, 1e-3);
  float coverage = smoothstep(T - edgeWidth * 0.5, T + edgeWidth, field.r);
  if (coverage <= 0.0) discard;

  // Height is stored in logical pixels; gradients are per device pixel.
  float hl = surfaceHeight(uv - vec2(u_texel.x, 0.0));
  float hr = surfaceHeight(uv + vec2(u_texel.x, 0.0));
  float hd = surfaceHeight(uv - vec2(0.0, u_texel.y));
  float hu = surfaceHeight(uv + vec2(0.0, u_texel.y));
  float slopeScale = u_pixelScale * 0.5;
  // Screen y runs down while texture v runs up.
  vec3 n = normalize(vec3(-(hr - hl) * slopeScale, (hu - hd) * slopeScale, 1.0));

  float rho = clamp(length(n.xy) / 0.92, 0.0, 1.0);
  vec2 dir = length(n.xy) > 1e-4 ? normalize(n.xy) : vec2(0.0);
  vec2 cap = dir * rho;
  float fresnel = F0 + (1.0 - F0) * pow(1.0 - clamp(n.z, 0.0, 1.0), 5.0);
  vec2 reflected = 2.0 * n.z * n.xy;
  float roomLight = clamp(0.18 - reflected.x * 0.26 - reflected.y * 0.54, 0.0, 1.0);
  float upperLeft = clamp(0.5 - n.x * 0.46 - n.y * 0.5, 0.0, 1.0);
  float lowerRight = clamp(0.5 + n.x * 0.48 + n.y * 0.52, 0.0, 1.0);
  float halfDot = clamp(dot(n, LIGHT_HALF), 0.0, 1.0);
  float tightSpecular = pow(halfDot, 78.0);
  float broadSpecular = pow(halfDot, 18.0);
  float contactBand = smoothstep(0.72, 0.94, rho);
  float reflection = fresnel * (0.3 + contactBand * 0.7);
  // The window behind the viewer appears inverted: a bright lower crescent
  // and a darker upper shoulder reflecting the room.
  float lowerCrescent = exp(-pow((rho - 0.74) / 0.16, 2.0)) * smoothstep(0.1, 0.65, cap.y);
  float upperShoulder = smoothstep(0.38, 0.78, rho) * smoothstep(-0.04, 0.55, -cap.y);
  float bright = tightSpecular * 0.42 + broadSpecular * 0.025 + lowerCrescent * 0.94
    + reflection * upperLeft * (0.12 + roomLight * 0.32);
  float dark = upperShoulder * 0.78 + contactBand * (0.16 + lowerRight * 0.2) + reflection * lowerRight * 0.16;
  float body = 0.006 + (1.0 - n.z) * 0.02;
  float alpha = clamp(body + bright * 0.9 + dark * 0.76, 0.0, 0.92);
  float energy = bright + dark;
  float brightMix = energy > 1e-5 ? bright / energy : 0.5;
  vec3 brightColor = (vec3(226.0, 241.0, 242.0) + roomLight * vec3(12.0, 8.6, 9.4)) / 255.0;
  vec3 darkColor = (vec3(2.0, 8.0, 11.0) + roomLight * vec3(11.0, 16.0, 18.0)) / 255.0;
  vec3 color = mix(darkColor, brightColor, brightMix);
  float dropAlpha = clamp(field.b / max(field.r, 1e-4), 0.0, 1.0);
  float outAlpha = alpha * coverage * dropAlpha;
  outColor = vec4(color * outAlpha, outAlpha);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[rainpane] water shader failed', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[rainpane] water program failed', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export class WaterSurfaceRenderer {
  private lost = false;
  private fieldTexture: WebGLTexture | null = null;
  private framebuffer: WebGLFramebuffer | null = null;
  private fieldWidth = 0;
  private fieldHeight = 0;
  private hasContent = false;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly splatProgram: WebGLProgram,
    private readonly shadeProgram: WebGLProgram,
    private readonly splatVao: WebGLVertexArrayObject,
    private readonly shadeVao: WebGLVertexArrayObject,
    private readonly instanceBuffer: WebGLBuffer,
    private readonly uniforms: {
      splatResolution: WebGLUniformLocation | null;
      field: WebGLUniformLocation | null;
      texel: WebGLUniformLocation | null;
      pixelScale: WebGLUniformLocation | null;
      mask: WebGLUniformLocation | null;
      canvasHeight: WebGLUniformLocation | null;
    },
  ) {
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
    });
  }

  static create(canvas: HTMLCanvasElement): WaterSurfaceRenderer | null {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power',
    });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      return null;
    }
    const splatProgram = link(gl, SPLAT_VERTEX, SPLAT_FRAGMENT);
    const shadeProgram = link(gl, SHADE_VERTEX, SHADE_FRAGMENT);
    const splatVao = gl.createVertexArray();
    const shadeVao = gl.createVertexArray();
    const quadBuffer = gl.createBuffer();
    const instanceBuffer = gl.createBuffer();
    if (!splatProgram || !shadeProgram || !splatVao || !shadeVao || !quadBuffer || !instanceBuffer) {
      return null;
    }

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    gl.bindVertexArray(splatVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
    const stride = WATER_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(shadeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    return new WaterSurfaceRenderer(canvas, gl, splatProgram, shadeProgram, splatVao, shadeVao, instanceBuffer, {
      splatResolution: gl.getUniformLocation(splatProgram, 'u_resolution'),
      field: gl.getUniformLocation(shadeProgram, 'u_field'),
      texel: gl.getUniformLocation(shadeProgram, 'u_texel'),
      pixelScale: gl.getUniformLocation(shadeProgram, 'u_pixelScale'),
      mask: gl.getUniformLocation(shadeProgram, 'u_mask'),
      canvasHeight: gl.getUniformLocation(shadeProgram, 'u_canvasHeight'),
    });
  }

  get isLost() {
    return this.lost || this.gl.isContextLost();
  }

  private ensureField(width: number, height: number) {
    const gl = this.gl;
    if (this.fieldTexture && this.fieldWidth === width && this.fieldHeight === height) {
      return true;
    }
    if (this.fieldTexture) gl.deleteTexture(this.fieldTexture);
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    this.fieldTexture = gl.createTexture();
    this.framebuffer = gl.createFramebuffer();
    if (!this.fieldTexture || !this.framebuffer) return false;
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTexture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fieldWidth = width;
    this.fieldHeight = height;
    return complete;
  }

  resize(width: number, height: number, pixelScale: number) {
    const pixelWidth = Math.max(1, Math.floor(width * pixelScale));
    const pixelHeight = Math.max(1, Math.floor(height * pixelScale));
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
  }

  clear() {
    if (!this.hasContent || this.isLost) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.hasContent = false;
  }

  /** Returns false when the frame could not be drawn and Canvas must take over. */
  render(
    instances: Float32Array,
    count: number,
    width: number,
    height: number,
    protectedMask: Rect | null,
  ) {
    if (this.isLost) return false;
    const gl = this.gl;
    const pixelWidth = this.canvas.width;
    const pixelHeight = this.canvas.height;
    const pixelScale = pixelWidth / Math.max(1, width);
    if (!this.ensureField(pixelWidth, pixelHeight)) return false;

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (count > 0) {
      gl.useProgram(this.splatProgram);
      gl.uniform2f(this.uniforms.splatResolution, width, height);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, instances.subarray(0, count * WATER_INSTANCE_FLOATS), gl.STREAM_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.splatVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    if (count > 0) {
      gl.useProgram(this.shadeProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTexture);
      gl.uniform1i(this.uniforms.field, 0);
      gl.uniform2f(this.uniforms.texel, 1 / pixelWidth, 1 / pixelHeight);
      gl.uniform1f(this.uniforms.pixelScale, pixelScale);
      gl.uniform1f(this.uniforms.canvasHeight, pixelHeight);
      if (protectedMask) {
        gl.uniform4f(
          this.uniforms.mask,
          protectedMask.x * pixelScale,
          protectedMask.y * pixelScale,
          protectedMask.width * pixelScale,
          protectedMask.height * pixelScale,
        );
      } else {
        gl.uniform4f(this.uniforms.mask, 0, 0, 0, 0);
      }
      gl.bindVertexArray(this.shadeVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
    this.hasContent = count > 0;
    return true;
  }
}
