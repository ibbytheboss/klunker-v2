/*
 * KGL — Klunker Graphics Library
 * --------------------------------
 * A from-scratch, zero-dependency WebGL2 renderer for Klunker.io.
 * No Three.js, no external assets, no build step: import and go.
 *
 *   import { KGL, makeBoxMesh } from './kgl.js';
 *   const kgl = new KGL(canvas);
 *   kgl.resize(innerWidth, innerHeight, devicePixelRatio);
 *   kgl.render(scene);
 *
 * Scene contract (all units are metres, angles in radians):
 *   scene.camera  {x,y,z, yaw,pitch,fov}
 *                   yaw=0 looks along -Z; yaw decreases turning right.
 *                   pitch>0 looks up. fov in radians (values > PI are
 *                   treated as degrees, so 75 and 1.31 both work).
 *   scene.boxes   [{x,y,z, w,h,d, color, emissive?}]
 *                   x/y/z is the box CENTRE, w/h/d full extents,
 *                   color is 0xRRGGBB, emissive 0..~1.5 drives the
 *                   procedural lit-window grid on side faces.
 *   scene.boxesRef (optional) identity token for scene.boxes.
 *                   Static geometry is rebuilt ONLY when this changes
 *                   (falling back to the scene.boxes array identity).
 *                   Mutating boxes in place without bumping the ref
 *                   intentionally does not rebuild.
 *   scene.players [{x,y,z, yaw,pitch, color, weapon, crouch, alive, reload}]
 *                   x/y/z is the FEET position. weapon is one of
 *                   'rifle'|'pistol'|'sniper'|'smg'|'shotgun'.
 *                   reload is a 0..1 fraction while reloading (0/unset = ready).
 *   scene.tracers [{ax,ay,az, bx,by,bz, life, color}]
 *                   life is a 0..1 remaining-life fraction (1 = just fired).
 *   scene.particles [{x,y,z, vx,vy,vz, life,maxLife, color, size}]
 *                   Positions are authoritative: the CALLER integrates
 *                   velocity (the renderer is stateless per frame).
 *                   life/maxLife is the remaining-life fraction.
 *   scene.sky     {sunYaw} azimuth of the sun (same convention as yaw).
 *
 * Draw calls for a full scene: sky 1 + static boxes 1 + soldiers 1 +
 * blobs 1 + tracers 1 + particles 1 = 6 (fewer when a system is empty).
 *
 * Rendering model: hemisphere + directional (sunset) lighting, baked
 * per-vertex contact AO + shader AO striping near box bottoms,
 * procedural emissive windows, linear fog matched to the sky horizon,
 * Narkowicz ACES filmic tonemap, additive tracers/particles.
 * There are deliberately no shadow maps and no post chain: blob
 * shadows only, which is what keeps this at 60+ FPS on weak GPUs.
 */

'use strict';

/* ------------------------------------------------------------------ */
/* Tunables (edit here to restyle the whole game)                      */
/* ------------------------------------------------------------------ */

const QUALITY_PRESETS = {
  high: { dprCap: 2.0,  maxParticles: 4096, maxTracers: 256, fogNear: 42, fogFar: 175, windows: 1 },
  med:  { dprCap: 1.5,  maxParticles: 2048, maxTracers: 192, fogNear: 36, fogFar: 145, windows: 1 },
  low:  { dprCap: 1.0,  maxParticles: 768,  maxTracers: 128, fogNear: 30, fogFar: 115, windows: 0 },
};

const SUN_ELEVATION = 0.40;          // radians above horizon (sunset rake)
const EXPOSURE = 1.12;
const NEAR_PLANE = 0.08;
const FAR_PLANE = 600;
const FOG_HEX = 0xe07a4a;            // warm haze, also the sky horizon
const ZENITH_HEX = 0x46598c;         // dusky blue up top
const GROUND_HAZE_HEX = 0x7a4b2e;

// Linear-space lighting constants.
const SKY_AMBIENT = [0.30, 0.38, 0.55];
const GROUND_AMBIENT = [0.38, 0.25, 0.17];
const SUN_COLOR = [1.30, 0.88, 0.55];

// Box vertex layout (interleaved Float32, stride 14):
//   0..2  position (world, metres)
//   3..5  normal
//   6..8  base colour (sRGB 0..1, converted in shader)
//   9..10 window UV in metres along the face (never used on caps)
//   11    emissive strength
//   12    baked AO multiplier
//   13    per-box seed for window hash variation
const BOX_STRIDE = 14;
const MAX_PARTICLES_HARD = 4096;
const MAX_TRACERS_HARD = 256;
const MAX_BLOBS_HARD = 256;
const MAX_PLAYERS_HARD = 64;
const MAX_PLAYER_BOXES = 32; // per soldier incl. weapon segments (max ~25 used)
const TRACER_DRAW_ORDER = [0, 1, 2, 2, 1, 3];

const EMPTY_LIST = [];

/* ------------------------------------------------------------------ */
/* Small helpers (no allocation in the hot path: callers pass scratch) */
/* ------------------------------------------------------------------ */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function srgbToLinear(c) { return Math.pow(clamp(c, 0, 1), 2.2); }

// Decode a colour (0xRRGGBB number, '#rrggbb' string, or [r,g,b] 0..1)
// into out[offset..offset+2] as sRGB 0..1, scaled by mul.
function decodeColor(out, offset, color, mul) {
  const m = (mul === undefined) ? 1 : mul;
  if (typeof color === 'string') color = parseInt(color.replace('#', ''), 16);
  if (Array.isArray(color)) {
    out[offset] = clamp(color[0] || 0, 0, 1) * m;
    out[offset + 1] = clamp(color[1] || 0, 0, 1) * m;
    out[offset + 2] = clamp(color[2] || 0, 0, 1) * m;
    return;
  }
  const hex = (typeof color === 'number') ? color : 0x888888;
  out[offset] = ((hex >> 16) & 255) / 255 * m;
  out[offset + 1] = ((hex >> 8) & 255) / 255 * m;
  out[offset + 2] = (hex & 255) / 255 * m;
}

function hexToLinearArray(hex) {
  const tmp = [0, 0, 0];
  decodeColor(tmp, 0, hex, 1);
  return [srgbToLinear(tmp[0]), srgbToLinear(tmp[1]), srgbToLinear(tmp[2])];
}

// Column-major 4x4 multiply: out = a * b. out must not alias a or b.
function mat4Multiply(out, a, b) {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
}

/* ------------------------------------------------------------------ */
/* Unit box geometry                                                   */
/*                                                                     */
/* 24 vertices (4 per face, flat shading), 36 indices. Every quad is  */
/* wound CCW seen from outside so cross(b-a, c-a) points along the   */
/* stored face normal; verified by the demo's ?selftest=1 mode.       */
/* ------------------------------------------------------------------ */

const BOX_FACES = [
  // +Y top
  { n: [0, 1, 0],  c: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
  // -Y bottom
  { n: [0, -1, 0], c: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
  // +Z
  { n: [0, 0, 1],  c: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  // -Z
  { n: [0, 0, -1], c: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
  // +X
  { n: [1, 0, 0],  c: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
  // -X
  { n: [-1, 0, 0], c: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
];

// Corner emission order per face for non-indexed output (a,b,c, a,c,d).
const FACE_TRIS = [0, 1, 2, 0, 2, 3];

export function makeBoxMesh() {
  const positions = new Float32Array(24 * 3);
  const normals = new Float32Array(24 * 3);
  const uvs = new Float32Array(24 * 2);
  const indices = new Uint16Array(36);
  for (let f = 0; f < 6; f++) {
    const face = BOX_FACES[f];
    const base = f * 4;
    for (let k = 0; k < 4; k++) {
      const c = face.c[k];
      const o = (base + k) * 3;
      positions[o] = c[0]; positions[o + 1] = c[1]; positions[o + 2] = c[2];
      normals[o] = face.n[0]; normals[o + 1] = face.n[1]; normals[o + 2] = face.n[2];
      const uo = (base + k) * 2;
      if (face.n[1] !== 0) { uvs[uo] = c[0] + 0.5; uvs[uo + 1] = c[2] + 0.5; }
      else if (face.n[0] !== 0) { uvs[uo] = c[2] + 0.5; uvs[uo + 1] = c[1] + 0.5; }
      else { uvs[uo] = c[0] + 0.5; uvs[uo + 1] = c[1] + 0.5; }
    }
    const io = f * 6;
    indices[io] = base; indices[io + 1] = base + 1; indices[io + 2] = base + 2;
    indices[io + 3] = base; indices[io + 4] = base + 2; indices[io + 5] = base + 3;
  }
  return { positions, normals, uvs, indices, vertexCount: 24, indexCount: 36 };
}

/* Append one oriented box into a non-indexed interleaved array.
 * axesA/B/C are the unit world directions of the box local X/Y/Z,
 * halfX/Y/Z the half extents along them. Returns the new cursor. */
function pushBox(arr, cur, cx, cy, cz,
                 axx, axy, axz, bx, by, bz, gx, gy, gz,
                 hx, hy, hz, r, g, b, emissive, aoScale, seed) {
  for (let f = 0; f < 6; f++) {
    const face = BOX_FACES[f];
    const fnx = face.n[0], fny = face.n[1], fnz = face.n[2];
    const nx = axx * fnx + bx * fny + gx * fnz;
    const ny = axy * fnx + by * fny + gy * fnz;
    const nz = axz * fnx + bz * fny + gz * fnz;
    for (let t = 0; t < 6; t++) {
      const c = face.c[FACE_TRIS[t]];
      const ox = c[0] * hx * 2, oy = c[1] * hy * 2, oz = c[2] * hz * 2; // unit corners are ±0.5, extents are half-size
      arr[cur]     = cx + axx * ox + bx * oy + gx * oz;
      arr[cur + 1] = cy + axy * ox + by * oy + gy * oz;
      arr[cur + 2] = cz + axz * ox + bz * oy + gz * oz;
      arr[cur + 3] = nx; arr[cur + 4] = ny; arr[cur + 5] = nz;
      arr[cur + 6] = r; arr[cur + 7] = g; arr[cur + 8] = b;
      const mx = ox + hx, my = oy + hy, mz = oz + hz; // metres from min corner
      if (fny !== 0) { arr[cur + 9] = mx; arr[cur + 10] = mz; }
      else if (fnx !== 0) { arr[cur + 9] = mz; arr[cur + 10] = my; }
      else { arr[cur + 9] = mx; arr[cur + 10] = my; }
      arr[cur + 11] = emissive;
      let ao;
      if (fny < -0.5) ao = 0.42;
      else if (fny > 0.5) ao = 0.94;
      else ao = (c[1] < 0) ? 0.58 : 1.0;   // contact darkening at the base
      arr[cur + 12] = ao * aoScale;
      arr[cur + 13] = seed;
      cur += BOX_STRIDE;
    }
  }
  return cur;
}

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

const COMMON_FRAG = `
  vec3 acesFilm(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
`;

const SKY_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  out vec2 vP;
  void main() {
    vP = aPos.xy;
    gl_Position = vec4(aPos.xy, 1.0, 1.0);
  }
`;

const SKY_FS = `#version 300 es
  precision highp float;
  in vec2 vP;
  uniform vec3 uCamRight, uCamUp, uCamFwd, uSunDir;
  uniform vec3 uZenith, uHorizon, uGroundHaze;
  uniform float uTanF, uAspect, uExposure;
  out vec4 outColor;
  ${COMMON_FRAG}
  void main() {
    vec3 dir = normalize(uCamFwd + uCamRight * (vP.x * uTanF * uAspect) + uCamUp * (vP.y * uTanF));
    float h = dir.y;
    vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
    if (h < 0.0) col = mix(uHorizon, uGroundHaze, clamp(-h * 3.5, 0.0, 1.0));
    float sd = max(dot(dir, uSunDir), 0.0);
    col += vec3(1.0, 0.42, 0.14) * pow(sd, 6.0) * 0.38;
    col += vec3(1.0, 0.55, 0.20) * pow(sd, 32.0) * 0.60;
    float disc = smoothstep(0.9990, 0.99965, sd);
    col += vec3(1.35, 0.78, 0.36) * disc * 2.4;
    col = mix(col, uHorizon, smoothstep(0.14, 0.0, abs(h)) * 0.55);
    outColor = vec4(acesFilm(col * uExposure), 1.0);
  }
`;

const BOX_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNormal;
  layout(location = 2) in vec3 aColor;
  layout(location = 3) in vec2 aWin;
  layout(location = 4) in vec3 aData;
  uniform mat4 uVP;
  out vec3 vNormal;
  out vec3 vColor;
  out vec2 vWin;
  out vec3 vData;
  out float vDist;
  void main() {
    vNormal = aNormal;
    vColor = aColor;
    vWin = aWin;
    vData = aData;
    vec4 wp = uVP * vec4(aPos, 1.0);
    gl_Position = wp;
    vDist = wp.w;
  }
`;

const BOX_FS = `#version 300 es
  precision highp float;
  in vec3 vNormal;
  in vec3 vColor;
  in vec2 vWin;
  in vec3 vData;
  in float vDist;
  uniform vec3 uSunDir, uSunColor, uSkyAmb, uGroundAmb, uFogColor;
  uniform vec2 uFog;
  uniform float uExposure, uWindowDetail;
  out vec4 outColor;
  ${COMMON_FRAG}
  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }
  void main() {
    vec3 N = normalize(vNormal);
    vec3 albedo = pow(vColor, vec3(2.2));
    float ndl = dot(N, uSunDir);
    float wrap = clamp((ndl + 0.35) / 1.35, 0.0, 1.0);
    vec3 hemi = mix(uGroundAmb, uSkyAmb, N.y * 0.5 + 0.5);
    vec3 col = albedo * (hemi * 0.9 + uSunColor * wrap * 1.15);

    float ao = vData.y;
    float isSide = 1.0 - abs(N.y);
    // Baked-AO striping: contact gradient rising ~1.35 m from a wall base.
    ao *= mix(1.0, mix(0.60, 1.0, smoothstep(0.0, 1.35, vWin.y)), isSide);

    // Procedural lit windows on emissive side faces.
    if (vData.x > 0.001 && isSide > 0.5 && uWindowDetail > 0.5) {
      vec2 cellSize = vec2(1.15, 1.5);
      vec2 cell = floor(vWin / cellSize);
      vec2 f = fract(vWin / cellSize);
      vec2 wm = step(vec2(0.28, 0.30), f) * step(f, vec2(0.72, 0.74));
      float mask = wm.x * wm.y;
      float h = hash12(cell + vData.z * 91.7);
      float lit = step(0.48, h);
      col *= 1.0 - mask * (1.0 - lit) * 0.35;
      col += vec3(1.0, 0.58, 0.22) * (mask * lit) * vData.x * 1.7;
    }

    col *= ao;
    float fogF = smoothstep(uFog.x, uFog.y, vDist);
    col = mix(col, uFogColor, fogF);
    outColor = vec4(acesFilm(col * uExposure), 1.0);
  }
`;

const BLOB_VS = `#version 300 es
  layout(location = 0) in vec2 aCorner;
  layout(location = 1) in vec3 iPos;
  in float iScale;
  uniform mat4 uVP;
  out vec2 vUv;
  void main() {
    vUv = aCorner;
    vec3 world = vec3(iPos.x + aCorner.x * iScale, iPos.y, iPos.z + aCorner.y * iScale);
    gl_Position = uVP * vec4(world, 1.0);
  }
`;

const BLOB_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    float d = length(vUv);
    float a = smoothstep(1.0, 0.15, d) * 0.46;
    outColor = vec4(vec3(0.02, 0.015, 0.01), a);
  }
`;


const PARTICLE_VS = `#version 300 es
  layout(location = 0) in vec2 aCorner;
  layout(location = 1) in vec3 iPos;
  layout(location = 2) in vec3 iCol;
  layout(location = 3) in vec2 iData;
  uniform mat4 uVP;
  uniform vec3 uCamRight, uCamUp;
  out vec2 vUv;
  out vec3 vCol;
  out float vAlpha;
  void main() {
    vUv = aCorner;
    vCol = iCol;
    vAlpha = iData.y;
    vec3 world = iPos + (uCamRight * aCorner.x + uCamUp * aCorner.y) * iData.x;
    gl_Position = uVP * vec4(world, 1.0);
  }
`;

const PARTICLE_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  in vec3 vCol;
  in float vAlpha;
  out vec4 outColor;
  void main() {
    float d = length(vUv);
    if (d > 1.0) discard;
    float soft = smoothstep(1.0, 0.08, d);
    float core = smoothstep(0.42, 0.0, d);
    float i = (soft * 0.72 + core * 0.75) * vAlpha;
    outColor = vec4(vCol * i * 1.7, 1.0);
  }
`;

const TRACER_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aCol;
  layout(location = 2) in vec2 aData;
  uniform mat4 uVP;
  out vec3 vCol;
  out vec2 vUv;
  void main() {
    vCol = aCol;
    vUv = aData;
    gl_Position = uVP * vec4(aPos, 1.0);
  }
`;

const TRACER_FS = `#version 300 es
  precision highp float;
  in vec3 vCol;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    float edge = 1.0 - abs(vUv.y);
    float head = mix(1.0, 0.28, vUv.x);
    float i = vUv.y >= -1.0 && vUv.x >= 0.0 ? 1.0 : 0.0;
    outColor = vec4(vCol * edge * head * i * 2.3, 1.0);
  }
`;

/* ------------------------------------------------------------------ */
/* GL plumbing                                                         */
/* ------------------------------------------------------------------ */

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('KGL shader compile failed: ' + log);
  }
  return sh;
}

function makeProgram(gl, vsSrc, fsSrc, uniformNames) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('KGL program link failed: ' + gl.getProgramInfoLog(prog));
  }
  const u = {};
  for (let i = 0; i < uniformNames.length; i++) {
    u[uniformNames[i]] = gl.getUniformLocation(prog, uniformNames[i]);
  }
  return { prog, u };
}

function makeBuffer(gl, target, data, usage) {
  const buf = gl.createBuffer();
  gl.bindBuffer(target, buf);
  gl.bufferData(target, data, usage);
  return buf;
}

function setAttrib(gl, loc, size, stride, offset, divisor) {
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
  if (divisor) gl.vertexAttribDivisor(loc, divisor);
}

// Quad corners shared by blob + particle billboards (CCW, -1..1).
const QUAD_CORNERS = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 2, 1, 3]);

/* ------------------------------------------------------------------ */
/* KGL renderer                                                        */
/* ------------------------------------------------------------------ */

export class KGL {
  constructor(canvas) {
    if (!canvas) throw new Error('KGL: canvas is required');
    const gl = canvas.getContext('webgl2', {
      antialias: true, depth: true, stencil: false, alpha: false,
      powerPreference: 'high-performance', desynchronized: true,
    });
    if (!gl) throw new Error('KGL: WebGL2 is not available in this browser');
    this.canvas = canvas;
    this.gl = gl;
    this.quality = 'high';
    this._preset = QUALITY_PRESETS.high;
    this._resScale = 1.0;
    this._rawDpr = 1;
    this._autoQuality = false;
    this._frameMsAvg = 16;
    this._slowTime = 0;
    this._fastTime = 0;
    this.stats = { drawCalls: 0, triangles: 0, boxes: 0, players: 0, particles: 0, tracers: 0 };
    this.getStats = () => this.stats;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.clearColor(0.05, 0.04, 0.03, 1);

    // Scratch matrices / vectors (reused every frame, never allocated).
    this._view = new Float32Array(16);
    this._proj = new Float32Array(16);
    this._vp = new Float32Array(16);
    this._right = new Float32Array(3);
    this._upv = new Float32Array(3);
    this._fwd = new Float32Array(3);
    this._sunDir = new Float32Array(3);
    this._fogLinear = hexToLinearArray(FOG_HEX);

    // Dynamic scratch buffers (grown once, refilled in place).
    this._playerScratch = new Float32Array(MAX_PLAYERS_HARD * MAX_PLAYER_BOXES * 36 * BOX_STRIDE);
    this._particleScratch = new Float32Array(MAX_PARTICLES_HARD * 8);
    this._tracerScratch = new Float32Array(MAX_TRACERS_HARD * 48);
    this._tmpCol = [0, 0, 0];
    this._playerVertCount = 0;
    this._playerCountOut = 0;
    this._tanF = 1;
    this._defaultCam = { x: 0, y: 2, z: 6, yaw: 0, pitch: 0, fov: 1.31 };

    this._buildPrograms();
    this._buildStaticState();
    this._boxVertCount = 0;
    this._staticKey = null;
    this._staticInit = false;
    this._destroyed = false;

    this.resize(canvas.clientWidth || 960, canvas.clientHeight || 540,
      (typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1));
  }

  /* ---------------- programs & VAOs ---------------- */

  _buildPrograms() {
    const gl = this.gl;
    this._sky = makeProgram(gl, SKY_VS, SKY_FS,
      ['uCamRight', 'uCamUp', 'uCamFwd', 'uSunDir', 'uZenith', 'uHorizon', 'uGroundHaze', 'uTanF', 'uAspect', 'uExposure']);
    this._box = makeProgram(gl, BOX_VS, BOX_FS,
      ['uVP', 'uSunDir', 'uSunColor', 'uSkyAmb', 'uGroundAmb', 'uFogColor', 'uFog', 'uExposure', 'uWindowDetail']);
    this._blob = makeProgram(gl, BLOB_VS, BLOB_FS, ['uVP']);
    this._particle = makeProgram(gl, PARTICLE_VS, PARTICLE_FS, ['uVP', 'uCamRight', 'uCamUp']);
    this._tracer = makeProgram(gl, TRACER_VS, TRACER_FS, ['uVP']);
  }

  _buildStaticState() {
    const gl = this.gl;

    // Sky fullscreen triangle.
    this._skyVAO = gl.createVertexArray();
    gl.bindVertexArray(this._skyVAO);
    makeBuffer(gl, gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW);
    setAttrib(gl, 0, 3, 0, 0, 0);
    gl.bindVertexArray(null);

    // Billboarding quad shared (attrib 0) by blob + particle VAOs.
    this._quadBuf = makeBuffer(gl, gl.ARRAY_BUFFER, QUAD_CORNERS, gl.STATIC_DRAW);
    this._quadIdx = makeBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, QUAD_INDICES, gl.STATIC_DRAW);

    // Static merged boxes (filled by _rebuildBoxes).
    this._boxVAO = gl.createVertexArray();
    gl.bindVertexArray(this._boxVAO);
    this._boxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this._boxBuf);
    this._setupBoxAttribs();
    gl.bindVertexArray(null);

    // Dynamic soldier boxes (same layout).
    this._playerVAO = gl.createVertexArray();
    gl.bindVertexArray(this._playerVAO);
    this._playerBuf = makeBuffer(gl, gl.ARRAY_BUFFER, this._playerScratch.byteLength, gl.DYNAMIC_DRAW);
    this._setupBoxAttribs();
    gl.bindVertexArray(null);

    // Blob shadows: instanced quads.
    this._blobPos = new Float32Array(MAX_BLOBS_HARD * 3);
    this._blobScale = new Float32Array(MAX_BLOBS_HARD);
    this._blobVAO = gl.createVertexArray();
    gl.bindVertexArray(this._blobVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._quadBuf);
    setAttrib(gl, 0, 2, 0, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._quadIdx);
    this._blobPosBuf = makeBuffer(gl, gl.ARRAY_BUFFER, this._blobPos.byteLength, gl.DYNAMIC_DRAW);
    setAttrib(gl, 1, 3, 0, 0, 1);
    this._blobScaleBuf = makeBuffer(gl, gl.ARRAY_BUFFER, this._blobScale.byteLength, gl.DYNAMIC_DRAW);
    setAttrib(gl, 2, 1, 0, 0, 1);
    gl.bindVertexArray(null);

    // Particles: instanced billboards.
    this._particleVAO = gl.createVertexArray();
    gl.bindVertexArray(this._particleVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._quadBuf);
    setAttrib(gl, 0, 2, 0, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._quadIdx);
    this._particleBuf = makeBuffer(gl, gl.ARRAY_BUFFER, this._particleScratch.byteLength, gl.DYNAMIC_DRAW);
    setAttrib(gl, 1, 3, 32, 0, 1);   // iPos
    setAttrib(gl, 2, 3, 32, 12, 1);  // iCol
    setAttrib(gl, 3, 2, 32, 24, 1);  // iData (size, alpha)
    gl.bindVertexArray(null);

    // Tracers: pre-expanded quads, non-instanced.
    this._tracerVAO = gl.createVertexArray();
    gl.bindVertexArray(this._tracerVAO);
    this._tracerBuf = makeBuffer(gl, gl.ARRAY_BUFFER, this._tracerScratch.byteLength, gl.DYNAMIC_DRAW);
    setAttrib(gl, 0, 3, 32, 0, 0);   // aPos
    setAttrib(gl, 1, 3, 32, 12, 0);  // aCol
    setAttrib(gl, 2, 2, 32, 24, 0);  // aData (u along, v across)
    gl.bindVertexArray(null);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  _setupBoxAttribs() {
    const gl = this.gl;
    const S = BOX_STRIDE * 4;
    setAttrib(gl, 0, 3, S, 0, 0);             // aPos
    setAttrib(gl, 1, 3, S, 12, 0);            // aNormal
    setAttrib(gl, 2, 3, S, 24, 0);            // aColor
    setAttrib(gl, 3, 2, S, 36, 0);            // aWin
    setAttrib(gl, 4, 3, S, 44, 0);            // aData
  }

  /* ---------------- public API ---------------- */

  resize(w, h, dpr) {
    if (this._destroyed) return;
    const cssW = Math.max(1, Math.round(w || 1));
    const cssH = Math.max(1, Math.round(h || 1));
    let d = (dpr === undefined || dpr === null) ? 1 : dpr;
    if (!(d > 0)) d = 1;
    this._rawDpr = d;
    d = Math.min(d, this._preset.dprCap) * this._resScale;
    this._cssW = cssW; this._cssH = cssH; this._dpr = d;
    const cw = Math.max(1, Math.round(cssW * d));
    const ch = Math.max(1, Math.round(cssH * d));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.canvas.style.width = cssW + 'px';
    this.canvas.style.height = cssH + 'px';
  }

  setQuality(q) {
    let name = q;
    if (typeof q === 'number') name = q <= 0 ? 'low' : (q === 1 ? 'med' : 'high');
    if (!QUALITY_PRESETS[name]) name = 'high';
    this.quality = name;
    this._preset = QUALITY_PRESETS[name];
    if (this._cssW) this.resize(this._cssW, this._cssH, this._rawDpr);
  }

  setAutoQuality(on) { this._autoQuality = !!on; }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    const gl = this.gl;
    try {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch (e) { /* already gone */ }
  }

  /* ---------------- static map geometry ---------------- */

  _rebuildBoxes(boxes) {
    const gl = this.gl;
    const n = boxes ? boxes.length : 0;
    const arr = new Float32Array(Math.max(n * 36 * BOX_STRIDE, 1));
    let cur = 0;
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      const w = b.w || 1, h = b.h || 1, d = b.d || 1;
      decodeColor(this._tmpCol, 0, b.color === undefined ? 0x8a8f98 : b.color, 1);
      const seed = (i * 0.61803398875) % 7 + 0.13;
      cur = pushBox(arr, cur, b.x || 0, b.y || 0, b.z || 0,
        1, 0, 0, 0, 1, 0, 0, 0, 1,
        w / 2, h / 2, d / 2,
        this._tmpCol[0], this._tmpCol[1], this._tmpCol[2],
        b.emissive || 0, 1.0, seed);
    }
    gl.bindVertexArray(this._boxVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._boxBuf);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    this._setupBoxAttribs();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this._boxVertCount = n * 36;
  }

  /* ---------------- players (box-built soldiers) ---------------- */

  // Solid colours for gear parts (0..1 sRGB triples, no allocation).
  _gearScratch() {
    if (!this._gear) {
      this._gear = {
        skin: [0.87, 0.66, 0.52], helmet: [0.22, 0.24, 0.18],
        vest: [0.16, 0.17, 0.15], dark: [0.10, 0.11, 0.12],
        metal: [0.42, 0.44, 0.48], wood: [0.42, 0.28, 0.16],
        skinDark: [0.55, 0.42, 0.33], boot: [0.12, 0.10, 0.08],
        lamp: [1.0, 0.62, 0.20], accent: [0.85, 0.62, 0.22],
      };
    }
    return this._gear;
  }

  _fillPlayers(players) {
    const arr = this._playerScratch;
    const gear = this._gearScratch();
    const tmp = this._tmpCol;
    let cur = 0;
    let count = 0;
    // Unit axes for yaw around Y (pitch applied per-part below).
    // yaw=0 faces -Z; forward F = (-sinYaw, 0, -cosYaw).
    // Local X (right) = (cosYaw, 0, -sinYaw); local Z (rear) = (sinYaw, 0, cosYaw).
    for (let i = 0; i < players.length && count < MAX_PLAYERS_HARD; i++) {
      if (cur + MAX_PLAYER_BOXES * 36 * BOX_STRIDE > arr.length) break;
      const p = players[i];
      if (!p || p.alive === false) continue;
      const px = p.x || 0, py = p.y || 0, pz = p.z || 0;
      const yaw = p.yaw || 0;
      const pitch = p.pitch || 0;
      const crouch = p.crouch ? 1 : 0;
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      const RX = cy, RY = 0, RZ = -sy;        // local +X (soldier's right)
      const BX = sy, BY = 0, BZ = cy;         // local +Z (soldier's rear)
      const FX = -sy, FY = 0, FZ = -cy;       // local -Z (forward)

      decodeColor(tmp, 0, p.color === undefined ? 0x5a6b4a : p.color, 1);
      const cr = tmp[0], cg = tmp[1], cb = tmp[2];

      // Legs (two) — darker shade of the team colour via aoScale.
      const legH = crouch ? 0.40 : 0.78;
      const bent = crouch ? 0.34 : 0.0;
      for (let s = -1; s <= 1; s += 2) {
        // centre = feet + right*0.11*s + fwd*bent*0.5, height centre legH/2
        const lx = px + RX * (0.11 * s) + FX * (bent * 0.5);
        const lz = pz + RZ * (0.11 * s) + FZ * (bent * 0.5);
        cur = pushBox(arr, cur, lx, py + legH / 2, lz,
          RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
          0.085, legH / 2, 0.095, cr, cg, cb, 0, 0.72, i + 0.31);
      }
      // Boots.
      for (let s = -1; s <= 1; s += 2) {
        const lx = px + RX * (0.11 * s) + FX * (bent * 0.5 + 0.05);
        const lz = pz + RZ * (0.11 * s) + FZ * (bent * 0.5 + 0.05);
        cur = pushBox(arr, cur, lx, py + 0.06, lz,
          RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
          0.095, 0.06, 0.15, gear.boot[0], gear.boot[1], gear.boot[2], 0, 0.55, i + 0.32);
      }

      // Torso (team colour) at waist height.
      const torsoH = 0.62, torsoW = 0.46, torsoD = 0.26;
      const waistY = py + legH;
      const chestC = waistY + torsoH / 2;
      cur = pushBox(arr, cur, px, chestC, pz,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        torsoW / 2, torsoH / 2, torsoD / 2, cr, cg, cb, 0, 1.0, i + 0.33);
      // Vest plate (front).
      cur = pushBox(arr, cur, px + FX * (torsoD / 2 + 0.03), waistY + torsoH * 0.55, pz + FZ * (torsoD / 2 + 0.03),
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.17, 0.22, 0.035, gear.vest[0], gear.vest[1], gear.vest[2], 0, 1.0, i + 0.34);
      // Belt.
      cur = pushBox(arr, cur, px, waistY + 0.08, pz,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.24, 0.07, 0.145, gear.vest[0], gear.vest[1], gear.vest[2], 0, 1.0, i + 0.35);
      // Shoulder pads.
      for (let s = -1; s <= 1; s += 2) {
        cur = pushBox(arr, cur, px + RX * (0.26 * s), waistY + torsoH - 0.06, pz + RZ * (0.26 * s),
          RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
          0.09, 0.10, 0.12, cr, cg, cb, 0, 1.0, i + 0.36);
      }

      // Arms: shoulders angled forward to grip the weapon.
      const shoulderY = waistY + torsoH - 0.10;
      for (let s = -1; s <= 1; s += 2) {
        const sx = px + RX * (0.30 * s), sz = pz + RZ * (0.30 * s);
        const ex = sx + RX * (0.05 * s) + FX * 0.10;
        const ez = sz + RZ * (0.05 * s) + FZ * 0.10;
        const ey = shoulderY - 0.26;
        const hx2 = ex + FX * 0.16 - RX * (0.16 * s);
        const hz2 = ez + FZ * 0.16 - RZ * (0.16 * s);
        const hy2 = ey - 0.16;
        cur = this._pushLimb(arr, cur, sx, shoulderY, sz, ex, ey, ez, 0.075, cr, cg, cb, i + 0.37);
        cur = this._pushLimb(arr, cur, ex, ey, ez, hx2, hy2, hz2, 0.065, gear.skin[0], gear.skin[1], gear.skin[2], i + 0.38);
        // Hand.
        cur = pushBox(arr, cur, hx2, hy2, hz2, RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
          0.05, 0.05, 0.05, gear.skin[0], gear.skin[1], gear.skin[2], 0, 1.0, i + 0.39);
      }

      // Head + helmet + visor.
      const neckY = waistY + torsoH;
      const headC = neckY + 0.14;
      cur = pushBox(arr, cur, px, headC, pz,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.13, 0.14, 0.13, gear.skin[0], gear.skin[1], gear.skin[2], 0, 1.0, i + 0.40);
      cur = pushBox(arr, cur, px, headC + 0.10, pz,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.16, 0.09, 0.16, gear.helmet[0], gear.helmet[1], gear.helmet[2], 0, 1.0, i + 0.41);
      // Visor band (front).
      cur = pushBox(arr, cur, px + FX * 0.145, headC + 0.02, pz + FZ * 0.145,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.11, 0.045, 0.02, gear.dark[0], gear.dark[1], gear.dark[2], 0, 1.0, i + 0.42);
      // Backpack.
      cur = pushBox(arr, cur, px + BX * 0.20, waistY + torsoH * 0.55, pz + BZ * 0.20,
        RX, RY, RZ, 0, 1, 0, BX, BY, BZ,
        0.17, 0.24, 0.08, gear.vest[0], gear.vest[1], gear.vest[2], 0, 1.0, i + 0.43);

      // Weapon — held at chest height, pitched with aim.
      const reload = clamp(p.reload || 0, 0, 1);
      const wob = reload > 0 ? Math.sin(reload * 12.0) * 0.18 : 0;
      const wp = pitch + wob;                       // weapon pitch (radians)
      const cwP = Math.cos(wp), swP = Math.sin(wp);
      // Weapon axes: spine along forward pitched by wp.
      const WX = RX, WY = 0, WZ = RZ;                       // right stays horizontal
      const VX = FX * cwP, VY = swP, VZ = FZ * cwP;         // spine (forward+up)
      const UX = -FX * swP, UY = cwP, UZ = -FZ * swP;       // spine-local up
      const gx = px + FX * 0.30, gy = shoulderY - 0.02, gz = pz + FZ * 0.30;
      const weapon = p.weapon || 'rifle';
      cur = this._pushWeapon(arr, cur, weapon, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, i);

      count++;
    }
    this._playerVertCount = cur / BOX_STRIDE;
    this._playerCountOut = count;
    return this._playerVertCount;
  }

  // Box stretched between two points (limb): spine along B-A.
  // The C axis passed to pushBox is -spine so (side, up, C) stays
  // right-handed (side x up = -spine); the box is symmetric along its
  // spine, so the volume is unchanged but the winding stays outward.
  _pushLimb(arr, cur, ax, ay, az, bx, by, bz, half, r, g, b, seed) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    dx /= len; dy /= len; dz /= len;
    // pick a stable side axis not parallel to the spine
    let sx = 1, sy2 = 0, sz = 0;
    if (Math.abs(dx) > 0.9) { sx = 0; sy2 = 1; sz = 0; }
    // side = normalize(cross(spine, up))
    let cx = dy * sz - dz * sy2, cy2 = dz * sx - dx * sz, cz = dx * sy2 - dy * sx;
    const cl = Math.sqrt(cx * cx + cy2 * cy2 + cz * cz) || 1e-6;
    cx /= cl; cy2 /= cl; cz /= cl;
    const ux = cy2 * dz - cz * dy, uy = cz * dx - cx * dz, uz = cx * dy - cy2 * dx;
    const mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2;
    return pushBox(arr, cur, mx, my, mz,
      cx, cy2, cz, ux, uy, uz, -dx, -dy, -dz,
      half, half, len / 2, r, g, b, 0, 1.0, seed);
  }

  // One weapon segment: centre located in the grip frame, then a box.
  _weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ,
             along, upOff, rightOff, hx, hy, hz, col, seed) {
    const cx = gx + VX * along + UX * upOff + WX * rightOff;
    const cy = gy + VY * along + UY * upOff + WY * rightOff;
    const cz = gz + VZ * along + UZ * upOff + WZ * rightOff;
    // (WX, UX, VX) is left-handed (det -1); pass -V as the C axis so the
    // frame is right-handed and box winding stays outward. The box is
    // symmetric along its spine, so the volume is unchanged.
    return pushBox(arr, cur, cx, cy, cz, WX, WY, WZ, UX, UY, UZ, -VX, -VY, -VZ,
      hx, hy, hz, col[0], col[1], col[2], 0, 1.0, seed);
  }

  _pushWeapon(arr, cur, kind, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, idx) {
    const gear = this._gearScratch();
    const dark = gear.dark, metal = gear.metal, wood = gear.wood, accent = gear.accent;
    const seed = idx + 0.5;
    if (kind === 'pistol') {
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.00, 0.00, 0, 0.030, 0.045, 0.10, metal, seed); // slide
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.06, -0.08, 0, 0.032, 0.09, 0.045, dark, seed);  // grip
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.10, 0.01, 0, 0.022, 0.030, 0.03, dark, seed);    // muzzle nub
    } else if (kind === 'smg') {
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.04, 0, 0, 0.035, 0.055, 0.16, dark, seed);                        // receiver
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.24, 0.01, 0, 0.020, 0.028, 0.07, metal, seed);                    // barrel
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.05, -0.11, 0, 0.028, 0.09, 0.035, metal, seed);                   // mag
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.01, -0.07, 0, 0.030, 0.06, 0.04, dark, seed);                    // grip
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.15, 0, 0, 0.028, 0.040, 0.05, dark, seed);                       // stock
    } else if (kind === 'shotgun') {
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.10, 0, 0, 0.038, 0.05, 0.30, wood, seed);                         // body+forend
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.42, 0.02, 0, 0.028, 0.032, 0.13, metal, seed);                    // barrel
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.42, -0.05, 0, 0.024, 0.020, 0.12, wood, seed);                    // pump tube
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.14, -0.05, 0, 0.034, 0.07, 0.05, dark, seed);                    // grip
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.24, 0, 0, 0.032, 0.045, 0.06, wood, seed);                       // stock
    } else if (kind === 'sniper') {
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.02, 0, 0, 0.034, 0.05, 0.22, dark, seed);                         // receiver
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.34, 0.01, 0, 0.016, 0.020, 0.24, metal, seed);                    // long barrel
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.02, 0.09, 0, 0.028, 0.035, 0.11, metal, seed);                    // scope
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.05, -0.10, 0, 0.026, 0.08, 0.035, dark, seed);                   // mag
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.14, -0.05, 0, 0.030, 0.06, 0.04, dark, seed);                    // grip
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.26, -0.01, 0, 0.030, 0.045, 0.07, dark, seed);                   // stock
    } else { // rifle (default)
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.05, 0, 0, 0.034, 0.052, 0.20, dark, seed);                        // receiver
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.30, 0.01, 0, 0.018, 0.026, 0.12, metal, seed);                    // barrel
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.10, -0.10, 0, 0.026, 0.08, 0.035, metal, seed);                   // mag
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.02, -0.07, 0, 0.028, 0.06, 0.04, dark, seed);                    // grip
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, 0.16, 0.05, 0, 0.020, 0.022, 0.05, accent, seed);                   // sight post
      cur = this._weaponSeg(arr, cur, gx, gy, gz, WX, WY, WZ, UX, UY, UZ, VX, VY, VZ, -0.18, 0, 0, 0.028, 0.040, 0.06, dark, seed);                       // stock
    }
    return cur;
  }

  /* ---------------- tracers ---------------- */

  _fillTracers(tracers) {
    const arr = this._tracerScratch;
    const max = Math.min(tracers.length, this._preset.maxTracers, MAX_TRACERS_HARD);
    const width = 0.055;
    let cur = 0;
    let drawn = 0;
    for (let i = 0; i < max; i++) {
      const t = tracers[i];
      if (!t) continue;
      const life = t.life === undefined ? 1 : t.life;
      if (!(life > 0)) continue;
      let ax = t.ax || 0, ay = t.ay || 0, az = t.az || 0;
      let bx = t.bx || 0, by = t.by || 0, bz = t.bz || 0;
      let dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!(len > 1e-5)) continue;
      dx /= len; dy /= len; dz /= len;
      // Side axis perpendicular to the beam (foreshortening tolerant).
      let sx = -dz, sz = dx;
      const sl = Math.sqrt(sx * sx + sz * sz);
      if (sl < 1e-4) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
      sx *= width; sz *= width;
      const tail = Math.min(len, 0.9);
      ax = bx - dx * tail; ay = by - dy * tail; az = bz - dz * tail;
      decodeColor(this._tmpCol, 0, t.color === undefined ? 0xffd27a : t.color, life);
      const r = this._tmpCol[0], g = this._tmpCol[1], b = this._tmpCol[2];
      // Quad: tail(+side) head(-side) tail(-side) head(+side), tris 0,1,2 2,1,3.
      // Quad corners: 0 tail(+side) 1 head(-side) 2 tail(-side) 3 head(+side).
      const c0x = ax + sx, c0y = ay, c0z = az + sz, c0u = 0, c0v = 1;
      const c1x = bx - sx, c1y = by, c1z = bz - sz, c1u = 1, c1v = 1;
      const c2x = ax - sx, c2y = ay, c2z = az - sz, c2u = 0, c2v = -1;
      const c3x = bx + sx, c3y = by, c3z = bz + sz, c3u = 1, c3v = -1;
      for (let k = 0; k < 6; k++) {
        const vi = TRACER_DRAW_ORDER[k];
        let vx, vy, vz, vu, vv;
        if (vi === 0) { vx = c0x; vy = c0y; vz = c0z; vu = c0u; vv = c0v; }
        else if (vi === 1) { vx = c1x; vy = c1y; vz = c1z; vu = c1u; vv = c1v; }
        else if (vi === 2) { vx = c2x; vy = c2y; vz = c2z; vu = c2u; vv = c2v; }
        else { vx = c3x; vy = c3y; vz = c3z; vu = c3u; vv = c3v; }
        arr[cur] = vx; arr[cur + 1] = vy; arr[cur + 2] = vz;
        arr[cur + 3] = r; arr[cur + 4] = g; arr[cur + 5] = b;
        arr[cur + 6] = vu; arr[cur + 7] = vv;
        cur += 8;
      }
      drawn++;
    }
    return drawn;
  }

  /* ---------------- particles & blobs ---------------- */

  _fillParticles(particles) {
    const arr = this._particleScratch;
    const max = Math.min(particles.length, this._preset.maxParticles, MAX_PARTICLES_HARD);
    let n = 0;
    for (let i = 0; i < max; i++) {
      const p = particles[i];
      if (!p) continue;
      const maxLife = p.maxLife || 0;
      let frac;
      if (maxLife > 0) frac = clamp((p.life || 0) / maxLife, 0, 1);
      else frac = clamp(p.life || 0, 0, 1);
      if (!(frac > 0)) continue;
      const fadeIn = clamp(frac * 10, 0, 1);
      const alpha = frac * fadeIn;
      const size = (p.size === undefined ? 0.14 : p.size) * (0.55 + 0.45 * frac);
      decodeColor(this._tmpCol, 0, p.color === undefined ? 0xffc98a : p.color, 1);
      const o = n * 8;
      arr[o] = p.x || 0; arr[o + 1] = p.y || 0; arr[o + 2] = p.z || 0;
      arr[o + 3] = this._tmpCol[0]; arr[o + 4] = this._tmpCol[1]; arr[o + 5] = this._tmpCol[2];
      arr[o + 6] = size; arr[o + 7] = alpha;
      n++;
    }
    return n;
  }

  _fillBlobs(players) {
    const pos = this._blobPos, sc = this._blobScale;
    let n = 0;
    for (let i = 0; i < players.length && n < MAX_BLOBS_HARD; i++) {
      const p = players[i];
      if (!p || p.alive === false) continue;
      const crouch = p.crouch ? 1 : 0;
      pos[n * 3] = p.x || 0;
      pos[n * 3 + 1] = (p.y || 0) + 0.03;
      pos[n * 3 + 2] = p.z || 0;
      sc[n] = crouch ? 0.62 : 0.52;
      n++;
    }
    return n;
  }

  /* ---------------- camera ---------------- */

  _updateCamera(cam) {
    const yaw = cam.yaw || 0;
    const pitch = clamp(cam.pitch || 0, -1.55, 1.55);
    let fov = cam.fov === undefined ? 1.31 : cam.fov;
    if (fov > Math.PI) fov = fov * Math.PI / 180; // tolerate degrees
    fov = clamp(fov, 0.15, 2.6);

    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    // Forward (yaw=0 -> -Z; pitch>0 up), right, up.
    const fx = -sy * cp, fy = sp, fz = -cy * cp;
    const rx = cy, ry = 0, rz = -sy;
    const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    this._fwd[0] = fx; this._fwd[1] = fy; this._fwd[2] = fz;
    this._right[0] = rx; this._right[1] = ry; this._right[2] = rz;
    this._upv[0] = ux; this._upv[1] = uy; this._upv[2] = uz;

    const cx = cam.x || 0, cyy = cam.y || 0, cz = cam.z || 0;
    const view = this._view;
    view[0] = rx; view[1] = ux; view[2] = -fx; view[3] = 0;
    view[4] = ry; view[5] = uy; view[6] = -fy; view[7] = 0;
    view[8] = rz; view[9] = uz; view[10] = -fz; view[11] = 0;
    view[12] = -(rx * cx + ry * cyy + rz * cz);
    view[13] = -(ux * cx + uy * cyy + uz * cz);
    view[14] = (fx * cx + fy * cyy + fz * cz);
    view[15] = 1;

    const aspect = (this.canvas.width || 1) / (this.canvas.height || 1);
    const tanF = Math.tan(fov / 2);
    this._tanF = tanF;
    const proj = this._proj;
    for (let i = 0; i < 16; i++) proj[i] = 0;
    proj[0] = 1 / (aspect * tanF);
    proj[5] = 1 / tanF;
    proj[10] = FAR_PLANE / (NEAR_PLANE - FAR_PLANE);
    proj[11] = -1;
    proj[14] = (FAR_PLANE * NEAR_PLANE) / (NEAR_PLANE - FAR_PLANE);
    mat4Multiply(this._vp, proj, view);
    return aspect;
  }

  _autoTune(dtMs) {
    if (!this._autoQuality) return;
    this._frameMsAvg = this._frameMsAvg * 0.92 + dtMs * 0.08;
    const avg = this._frameMsAvg;
    if (avg > 20) {
      this._slowTime += dtMs / 1000;
      this._fastTime = 0;
      if (this._slowTime > 1.5) {
        this._slowTime = 0;
        if (this._resScale > 0.55) {
          this._resScale = Math.max(0.55, this._resScale - 0.12);
          if (this._cssW) this.resize(this._cssW, this._cssH, this._rawDpr);
        }
      }
    } else if (avg < 12) {
      this._fastTime += dtMs / 1000;
      this._slowTime = 0;
      if (this._fastTime > 4 && this._resScale < 1.0) {
        this._fastTime = 0;
        this._resScale = Math.min(1.0, this._resScale + 0.08);
        if (this._cssW) this.resize(this._cssW, this._cssH, this._rawDpr);
      }
    } else { this._slowTime = 0; this._fastTime = 0; }
  }

  /* ---------------- render ---------------- */

  _applyBoxUniforms(u, sd) {
    const gl = this.gl;
    gl.uniformMatrix4fv(u.uVP, false, this._vp);
    gl.uniform3fv(u.uSunDir, sd);
    gl.uniform3fv(u.uSunColor, SUN_COLOR);
    gl.uniform3fv(u.uSkyAmb, SKY_AMBIENT);
    gl.uniform3fv(u.uGroundAmb, GROUND_AMBIENT);
    gl.uniform3fv(u.uFogColor, this._fogLinear);
    gl.uniform2f(u.uFog, this._preset.fogNear, this._preset.fogFar);
    gl.uniform1f(u.uExposure, EXPOSURE);
    gl.uniform1f(u.uWindowDetail, this._preset.windows ? 1 : 0);
  }

  render(scene) {
    if (this._destroyed || !scene) return;
    const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
    const gl = this.gl;
    const cam = scene.camera || this._defaultCam;
    const aspect = this._updateCamera(cam);

    if (!this._zenLin) {
      this._zenLin = hexToLinearArray(ZENITH_HEX);
      this._horLin = hexToLinearArray(FOG_HEX);
      this._grdLin = hexToLinearArray(GROUND_HAZE_HEX);
    }

    const sunYaw = (scene.sky && typeof scene.sky.sunYaw === 'number') ? scene.sky.sunYaw : -0.7;
    const sy = Math.sin(sunYaw), cy = Math.cos(sunYaw);
    const ce = Math.cos(SUN_ELEVATION), se = Math.sin(SUN_ELEVATION);
    const sd = this._sunDir;
    sd[0] = -sy * ce; sd[1] = se; sd[2] = -cy * ce;

    const cw = this.canvas.width || 1, ch = this.canvas.height || 1;
    gl.viewport(0, 0, cw, ch);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const stats = this.stats;
    stats.drawCalls = 0; stats.triangles = 0;
    stats.boxes = 0; stats.players = 0; stats.particles = 0; stats.tracers = 0;

    /* --- sky (fullscreen, no depth write) --- */
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    {
      const p = this._sky;
      gl.useProgram(p.prog);
      gl.uniform3fv(p.u.uCamRight, this._right);
      gl.uniform3fv(p.u.uCamUp, this._upv);
      gl.uniform3fv(p.u.uCamFwd, this._fwd);
      gl.uniform3fv(p.u.uSunDir, sd);
      gl.uniform3fv(p.u.uZenith, this._zenLin);
      gl.uniform3fv(p.u.uHorizon, this._horLin);
      gl.uniform3fv(p.u.uGroundHaze, this._grdLin);
      gl.uniform1f(p.u.uTanF, this._tanF || 1);
      gl.uniform1f(p.u.uAspect, aspect);
      gl.uniform1f(p.u.uExposure, EXPOSURE);
      gl.bindVertexArray(this._skyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      stats.drawCalls++; stats.triangles += 1;
    }
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);

    /* --- static map boxes (merged, rebuilt only on ref change) --- */
    const boxes = scene.boxes || EMPTY_LIST;
    const key = (scene.boxesRef !== undefined) ? scene.boxesRef : boxes;
    if (!this._staticInit || key !== this._staticKey) {
      this._rebuildBoxes(boxes);
      this._staticKey = key;
      this._staticInit = true;
    }
    stats.boxes = this._boxVertCount / 36;
    if (this._boxVertCount > 0) {
      const p = this._box;
      gl.useProgram(p.prog);
      this._applyBoxUniforms(p.u, sd);
      gl.bindVertexArray(this._boxVAO);
      gl.drawArrays(gl.TRIANGLES, 0, this._boxVertCount);
      stats.drawCalls++; stats.triangles += this._boxVertCount / 3;
    }

    /* --- players (merged dynamic boxes, one draw) --- */
    const players = scene.players || EMPTY_LIST;
    const playerVerts = this._fillPlayers(players);
    stats.players = this._playerCountOut;
    if (playerVerts > 0) {
      const p = this._box;
      gl.useProgram(p.prog);
      this._applyBoxUniforms(p.u, sd);
      gl.bindVertexArray(this._playerVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._playerBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._playerScratch, 0, playerVerts * BOX_STRIDE);
      gl.drawArrays(gl.TRIANGLES, 0, playerVerts);
      stats.drawCalls++; stats.triangles += playerVerts / 3;
    }

    /* --- blob shadows (instanced, alpha blend) --- */
    const blobN = this._fillBlobs(players);
    if (blobN > 0) {
      const p = this._blob;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uVP, false, this._vp);
      gl.bindVertexArray(this._blobVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._blobPosBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._blobPos, 0, blobN * 3);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._blobScaleBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._blobScale, 0, blobN);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._quadIdx);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, blobN);
      stats.drawCalls++; stats.triangles += blobN * 2;
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
    }

    /* --- tracers (additive) --- */
    const tracerN = this._fillTracers(scene.tracers || EMPTY_LIST);
    stats.tracers = tracerN;
    if (tracerN > 0) {
      const p = this._tracer;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uVP, false, this._vp);
      gl.bindVertexArray(this._tracerVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._tracerBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._tracerScratch, 0, tracerN * 48);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, tracerN * 6);
      stats.drawCalls++; stats.triangles += tracerN * 2;
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
    }

    /* --- particles (instanced billboards, additive) --- */
    const partN = this._fillParticles(scene.particles || EMPTY_LIST);
    stats.particles = partN;
    if (partN > 0) {
      const p = this._particle;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uVP, false, this._vp);
      gl.uniform3fv(p.u.uCamRight, this._right);
      gl.uniform3fv(p.u.uCamUp, this._upv);
      gl.bindVertexArray(this._particleVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._particleBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._particleScratch, 0, partN * 8);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._quadIdx);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, partN);
      stats.drawCalls++; stats.triangles += partN * 2;
      gl.depthMask(true);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    if (t0) this._autoTune(performance.now() - t0);
  }
}
