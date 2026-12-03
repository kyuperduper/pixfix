/**
 * XynxPix WebGL2 renderer.
 *
 * Pipeline per frame:
 *   1. grid mesh warp  → warp texture (RGBA8, target size)
 *   2. quarter-res separable gaussian → blur texture
 *   3. composite (masks + skin + eyes + grade + grain + compare split) → canvas / FBO
 *
 * All geometry math lives in ../core/warp.js so it can be unit tested in node.
 */
import {
  FULLSCREEN_VERT, MESH_VERT, MESH_FRAG, BLUR_FRAG, COMPOSITE_FRAG,
} from './shaders.js';

function compile(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

function link(gl, vsSrc, fsSrc) {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return p;
}

function program(gl, vs, fs, attributes, uniforms) {
  const p = link(gl, vs, fs);
  const loc = { attributes: {}, uniforms: {} };
  for (const a of attributes) loc.attributes[a] = gl.getAttribLocation(p, a);
  for (const u of uniforms) loc.uniforms[u] = gl.getUniformLocation(p, u);
  return { program: p, ...loc };
}

function makeTexture(gl, filter = gl.LINEAR) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return t;
}

function makeTarget(gl, w, h) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h, ok };
}

const UNIFORM_NAMES = [
  'uWarp', 'uBlur', 'uMask', 'uUnder', 'uSrc', 'uTexel', 'uSize', 'uSplit', 'uShowOrig', 'uSeed',
  'uExposure', 'uContrast', 'uHighlights', 'uShadows', 'uTemp', 'uTint', 'uSat',
  'uClarity', 'uVignette', 'uGrain',
  'uSmooth', 'uTexture', 'uTone', 'uRedness', 'uDark', 'uEyeBright', 'uEyeClarity', 'uTeeth',
];

export class XynxPixRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.gl = gl;
    this.ok = !!gl;
    if (!gl) return;
    this.width = 0;
    this.height = 0;
    this.sourceTex = makeTexture(gl);
    this.maskTex = makeTexture(gl);
    this.underTex = makeTexture(gl);
    this.warpTarget = null;
    this.blurTarget = null;
    this.tmpTarget = null;

    this.mesh = program(gl, MESH_VERT, MESH_FRAG, ['aPos', 'aUv'], ['uTex']);
    this.blur = program(gl, FULLSCREEN_VERT, BLUR_FRAG, ['aPos'], ['uTex', 'uStep']);
    this.comp = program(gl, FULLSCREEN_VERT, COMPOSITE_FRAG, ['aPos'], UNIFORM_NAMES);

    // fullscreen triangle strip quad (-1..1)
    this.quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.quad, gl.STATIC_DRAW);

    this.meshBuf = gl.createBuffer();
    this.uvBuf = gl.createBuffer();
    this.idxBuf = gl.createBuffer();
    this.meshIndexCount = 0;
    this.maskCanvas = null;
    this.hasSource = false;
  }

  get ready() {
    return !!this.gl && this.ok && this.hasSource;
  }

  setSource(bitmap) {
    const gl = this.gl;
    if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    this.hasSource = true;
  }

  setMaskTexture(source, under) {
    const gl = this.gl;
    if (!gl || !source) return;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (under) {
      gl.bindTexture(gl.TEXTURE_2D, this.underTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, under);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  }

  /** Upload the warp mesh (positions in clip space, uvs, indices). */
  setWarpMesh({ positions, uvs, indices }) {
    const gl = this.gl;
    if (!gl) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.meshIndexCount = indices.length;
  }

  _ensureSize(w, h) {
    const gl = this.gl;
    if (this.width === w && this.height === h && this.warpTarget) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    const drop = (t) => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); } };
    drop(this.warpTarget);
    drop(this.blurTarget);
    drop(this.tmpTarget);
    this.warpTarget = makeTarget(gl, w, h);
    const bw = Math.max(2, Math.round(w / 4));
    const bh = Math.max(2, Math.round(h / 4));
    this.tmpTarget = makeTarget(gl, bw, bh);
    this.blurTarget = makeTarget(gl, bw, bh);
  }

  _drawQuad() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(this.comp.attributes.aPos);
    gl.vertexAttribPointer(this.comp.attributes.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Render one frame.
   * @param {object} o
   * @param {number} o.width target width in px
   * @param {number} o.height target height in px
   * @param {object} o.uniforms normalized uniforms from buildUniforms()
   * @param {number} o.split 0..1 divider x (0 = compare off)
   * @param {boolean} o.showOriginal
   * @param {number} o.seed grain seed
   */
  render({ width, height, uniforms, split = 0, showOriginal = false, seed = 0 }) {
    const gl = this.gl;
    if (!gl || !this.hasSource) return false;
    this._ensureSize(Math.max(2, Math.round(width)), Math.max(2, Math.round(height)));

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);

    // --- pass 1: mesh warp ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.warpTarget.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.mesh.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(this.mesh.uniforms.uTex, 0);
    const m = this.mesh.attributes;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf);
    gl.enableVertexAttribArray(m.aPos);
    gl.vertexAttribPointer(m.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.enableVertexAttribArray(m.aUv);
    gl.vertexAttribPointer(m.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.drawElements(gl.TRIANGLES, this.meshIndexCount, gl.UNSIGNED_SHORT, 0);

    // --- pass 2: quarter-res separable blur ---
    gl.useProgram(this.blur.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.tmpTarget.fbo);
    gl.viewport(0, 0, this.tmpTarget.w, this.tmpTarget.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.warpTarget.tex);
    gl.uniform1i(this.blur.uniforms.uTex, 0);
    gl.uniform2f(this.blur.uniforms.uStep, 1 / this.tmpTarget.w, 0);
    this._drawQuad();

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurTarget.fbo);
    gl.viewport(0, 0, this.blurTarget.w, this.blurTarget.h);
    gl.bindTexture(gl.TEXTURE_2D, this.tmpTarget.tex);
    gl.uniform2f(this.blur.uniforms.uStep, 0, 1 / this.blurTarget.h);
    this._drawQuad();

    // --- pass 3: composite to canvas ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.comp.program);
    const u = this.comp.uniforms;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.warpTarget.tex);
    gl.uniform1i(u.uWarp, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTarget.tex);
    gl.uniform1i(u.uBlur, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(u.uMask, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(u.uSrc, 3);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.underTex);
    gl.uniform1i(u.uUnder, 4);

    gl.uniform2f(u.uTexel, 1 / this.width, 1 / this.height);
    gl.uniform2f(u.uSize, this.width, this.height);
    gl.uniform1f(u.uSplit, split);
    gl.uniform1f(u.uShowOrig, showOriginal ? 1 : 0);
    gl.uniform1f(u.uSeed, seed);
    for (const [key, value] of Object.entries(uniforms)) {
      const loc = u[`u${key[0].toUpperCase()}${key.slice(1)}`];
      if (loc) gl.uniform1f(loc, value);
    }

    gl.disable(gl.BLEND);
    this._drawQuad();
    gl.flush();
    return true;
  }

  /** Render at target size and return RGBA pixels (top-down rows). */
  readPixels(width, height, opts) {
    const gl = this.gl;
    if (!gl) return null;
    this.render({ ...opts, width, height });
    const buf = new Uint8Array(this.width * this.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    // WebGL origin is bottom-left → flip vertically
    const flipped = new Uint8ClampedArray(buf.length);
    const row = this.width * 4;
    for (let y = 0; y < this.height; y++) {
      const src = (this.height - 1 - y) * row;
      flipped.set(buf.subarray(src, src + row), y * row);
    }
    return new ImageData(flipped, this.width, this.height);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    for (const t of [this.warpTarget, this.blurTarget, this.tmpTarget]) {
      if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    }
    gl.deleteTexture(this.sourceTex);
    gl.deleteTexture(this.maskTex);
    gl.deleteTexture(this.underTex);
    gl.deleteBuffer(this.quadBuf);
    gl.deleteBuffer(this.meshBuf);
    gl.deleteBuffer(this.uvBuf);
    gl.deleteBuffer(this.idxBuf);
    gl.deleteProgram(this.mesh.program);
    gl.deleteProgram(this.blur.program);
    gl.deleteProgram(this.comp.program);
  }
}

/** Map 0..100 style parameters to normalized shader uniforms. */
export function buildUniforms(params) {
  const n = (v) => (v || 0) / 100;
  return {
    exposure: (params.exposure || 0) / 50,
    contrast: n(params.contrast),
    highlights: n(params.highlights),
    shadows: n(params.shadows),
    temp: n(params.temperature),
    tint: n(params.tint),
    sat: n(params.saturation),
    clarity: n(params.clarity),
    vignette: Math.max(0, n(params.vignette)),
    grain: Math.max(0, n(params.grain)),
    smooth: n(params.skinSmooth),
    texture: n(params.skinTexture),
    tone: n(params.skinTone),
    redness: n(params.redness),
    dark: n(params.darkCircles),
    eyeBright: n(params.eyeBrighten),
    eyeClarity: n(params.eyeClarity),
    teeth: n(params.teethWhite),
  };
}
