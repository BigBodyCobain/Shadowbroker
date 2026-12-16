/**
 * Day and night on the 3D globe, shaded per pixel from the real Sun direction, and a
 * thin atmosphere rim around the planet that is brighter on the sunlit side.
 *
 * The flat map's night polygon has a hard edge that a wide blurred line only half
 * hides, and on a sphere that blur shows up as dark streaks. This layer instead
 * draws a sphere over the planet and darkens each pixel by how far the Sun is
 * below its horizon: full daylight, a soft twilight band, then night. One small
 * mesh, one draw call.
 *
 * It follows MapLibre's globe camera, and its flat camera at close zoom, the same
 * way the 3D satellites and aircraft do.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MaplibreMap } from 'maplibre-gl';
import { invert4, spherePoint } from '@/components/map/altitudeObjectsLayer';

export const GLOBE_NIGHT_LAYER_ID = 'sb-globe-night';
const NIGHT_STRENGTH = 0.74;
const STEP_DEG = 2;
const MAX_MERC_LAT = 85.051129;

const VS = `#version 300 es
layout(location=0) in vec3 a_sphere;
layout(location=1) in vec2 a_merc;
uniform mat4 u_main;
uniform mat4 u_fallback;
uniform float u_t;
out vec3 v_n;
void main() {
  vec4 g = u_main * vec4(a_sphere, 1.0);
  vec4 f = u_fallback * vec4(a_merc, 0.0, 1.0);
  vec4 p = u_t > 0.999 ? g : (u_t < 0.001 ? f : mix(f, g, u_t));
  gl_Position = vec4(p.xy, 0.0, p.w);
  v_n = a_sphere;
}`;

// Night shading for a unit surface normal: premultiplied colour and alpha.
const SHADE_GLSL = `
vec4 shade(vec3 n) {
  float d = dot(n, u_sun); // sine of the Sun's height above this point's horizon
  // Day above +2 degrees, deepening through twilight to full night at -12 degrees.
  // (smoothstep needs its edges in rising order, so invert it rather than swap them.)
  float night = 1.0 - smoothstep(-0.21, 0.035, d);
  // By day the land darkens gently as the Sun gets lower, so the globe reads as lit, not flat.
  // Steeper towards the terminator (up to 22%), barely at all under the Sun.
  float dayShade = 0.22 * pow(1.0 - clamp(d, 0.0, 1.0), 1.5) * (1.0 - night);
  float a = night * u_strength + dayShade;
  // Deep navy night, warming towards dusk just past the terminator. The tint only ever
  // darkens (premultiplied, alpha-weighted), so it cannot show as a bright streak.
  float dusk = exp(-pow((d + 0.06) / 0.07, 2.0));
  vec3 rgb = mix(vec3(0.01, 0.02, 0.045), vec3(0.16, 0.06, 0.05), dusk * 0.8);
  return vec4(rgb * a, a);
}`;

const FS = `#version 300 es
precision highp float;
uniform vec3 u_sun;
uniform vec3 u_eye;
uniform float u_cull_back;
uniform float u_strength;
in vec3 v_n;
out vec4 fragColor;
${SHADE_GLSL}
void main() {
  vec3 n = normalize(v_n);
  // On the globe the far hemisphere lands on the same pixels as the near one: skip it.
  if (u_cull_back > 0.5 && dot(n, u_eye - n) < 0.0) discard;
  fragColor = shade(n);
}`;

// Fully flat (zoom 12+), the sphere mesh's big triangles reach behind the camera and are
// clipped away. Instead one full-screen triangle works out, per pixel, the ground point
// under it from the inverse flat camera, and shades that.
const FLAT_VS = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FLAT_FS = `#version 300 es
precision highp float;
uniform vec3 u_sun;
uniform float u_strength;
uniform mat4 u_inv;
uniform vec4 u_view; // viewport x, y, width, height
out vec4 fragColor;
${SHADE_GLSL}
void main() {
  vec2 ndc = (gl_FragCoord.xy - u_view.xy) / u_view.zw * 2.0 - 1.0;
  vec4 a = u_inv * vec4(ndc, -1.0, 1.0);
  vec4 b = u_inv * vec4(ndc, 1.0, 1.0);
  vec3 p0 = a.xyz / a.w;
  vec3 p1 = b.xyz / b.w;
  float k = -p0.z / (p1.z - p0.z); // where this pixel's ray meets the ground (z = 0)
  if (!(k >= 0.0 && k <= 1.0)) discard;
  vec2 m = mix(p0.xy, p1.xy, k); // mercator, 0..1
  float lng = (m.x * 2.0 - 1.0) * 3.14159265;
  float lat = atan(sinh(3.14159265 * (1.0 - 2.0 * m.y)));
  fragColor = shade(vec3(sin(lng) * cos(lat), sin(lat), cos(lng) * cos(lat)));
}`;

// Atmosphere rim: a slightly larger shell around the planet. Each pixel looks at how close
// its view ray passes to the planet: just outside the edge it glows, fading out over the
// shell's thickness; just inside the edge it brightens a little. Brighter towards the Sun.
const HALO_VS = `#version 300 es
layout(location=0) in vec3 a_sphere;
uniform mat4 u_main;
uniform float u_radius;
out vec3 v_p;
void main() {
  v_p = a_sphere * u_radius;
  vec4 p = u_main * vec4(v_p, 1.0);
  gl_Position = vec4(p.xy, 0.0, p.w);
}`;

const HALO_FS = `#version 300 es
precision highp float;
uniform vec3 u_eye;
uniform vec3 u_sun;
uniform float u_radius;
uniform float u_halo;
in vec3 v_p;
out vec4 fragColor;
void main() {
  vec3 d = normalize(v_p - u_eye);
  float tc = -dot(u_eye, d); // where the ray passes closest to the planet's centre
  if (dot(v_p - u_eye, d) > tc) discard; // far half of the shell: drawn once, from the near half
  vec3 closest = u_eye + d * tc;
  float dist = length(closest);
  float glow;
  if (dist >= 1.0) {
    float x = clamp((u_radius - dist) / (u_radius - 1.0), 0.0, 1.0);
    glow = x * x;
  } else {
    glow = smoothstep(0.85, 1.0, dist) * 0.5;
  }
  float light = 0.12 + 0.88 * smoothstep(-0.35, 0.45, dot(normalize(closest), u_sun));
  float a = glow * light * 0.6 * u_halo;
  vec3 col = mix(vec3(0.22, 0.5, 1.0), vec3(0.6, 0.85, 1.0), glow);
  fragColor = vec4(col * a, a);
}`;

const HALO_RADIUS = 1.06;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const prog = gl.createProgram();
  if (!prog) return null;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('[globe night] shader error', gl.getShaderInfoLog(sh));
      return null;
    }
    gl.attachShader(prog, sh);
    gl.deleteShader(sh);
  }
  gl.linkProgram(prog);
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
}

/** Latitude/longitude grid: unit-sphere position (3) and mercator x, y (2) per vertex. */
export function buildNightMesh(step = STEP_DEG): { vertices: Float32Array; indices: Uint16Array } {
  const cols = Math.round(360 / step) + 1;
  const rows = Math.round(180 / step) + 1;
  const vertices = new Float32Array(cols * rows * 5);
  let v = 0;
  for (let r = 0; r < rows; r++) {
    const lat = -90 + r * step;
    const ml = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat)) * (Math.PI / 180);
    const my = (1 - Math.log(Math.tan(Math.PI / 4 + ml / 2)) / Math.PI) / 2;
    for (let c = 0; c < cols; c++) {
      const lng = -180 + c * step;
      const p = spherePoint(lng, lat);
      vertices.set([p[0], p[1], p[2], (lng + 180) / 360, my], v);
      v += 5;
    }
  }
  const indices = new Uint16Array((rows - 1) * (cols - 1) * 6);
  let i = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + cols;
      indices.set([a, b, a + 1, a + 1, b, b + 1], i);
      i += 6;
    }
  }
  return { vertices, indices };
}

export class GlobeNightLayer implements CustomLayerInterface {
  readonly id = GLOBE_NIGHT_LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: MaplibreMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private count = 0;
  private sun: [number, number, number] = [1, 0, 0];
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private haloProg: WebGLProgram | null = null;
  private haloU: Record<string, WebGLUniformLocation | null> = {};
  private flatProg: WebGLProgram | null = null;
  private flatVao: WebGLVertexArrayObject | null = null;
  private flatU: Record<string, WebGLUniformLocation | null> = {};
  private nightOn = true;

  /** Day/night shading on or off; the atmosphere rim stays either way. */
  setNightVisible(on: boolean) {
    if (on === this.nightOn) return;
    this.nightOn = on;
    this.map?.triggerRepaint();
  }

  /** Sun direction from the point where it is overhead. */
  setSubsolarPoint(lng: number, lat: number) {
    this.sun = spherePoint(lng, lat);
    this.map?.triggerRepaint();
  }

  onAdd(map: MaplibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    if (!('createVertexArray' in gl)) return;
    const g = gl as WebGL2RenderingContext;
    this.gl = g;
    this.prog = compile(g, VS, FS);
    this.haloProg = compile(g, HALO_VS, HALO_FS);
    this.flatProg = compile(g, FLAT_VS, FLAT_FS);
    if (this.flatProg) {
      for (const name of ['u_sun', 'u_strength', 'u_inv', 'u_view']) {
        this.flatU[name] = g.getUniformLocation(this.flatProg, name);
      }
      this.flatVao = g.createVertexArray();
    }
    if (!this.prog) return;
    if (this.haloProg) {
      for (const name of ['u_main', 'u_radius', 'u_eye', 'u_sun', 'u_halo']) {
        this.haloU[name] = g.getUniformLocation(this.haloProg, name);
      }
    }
    for (const name of ['u_main', 'u_fallback', 'u_t', 'u_sun', 'u_eye', 'u_cull_back', 'u_strength']) {
      this.uniforms[name] = g.getUniformLocation(this.prog, name);
    }
    const { vertices, indices } = buildNightMesh();
    this.count = indices.length;
    this.vao = g.createVertexArray();
    g.bindVertexArray(this.vao);
    const vbo = g.createBuffer()!;
    g.bindBuffer(g.ARRAY_BUFFER, vbo);
    g.bufferData(g.ARRAY_BUFFER, vertices, g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0);
    g.enableVertexAttribArray(1);
    g.vertexAttribPointer(1, 2, g.FLOAT, false, 20, 12);
    const ibo = g.createBuffer()!;
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, ibo);
    g.bufferData(g.ELEMENT_ARRAY_BUFFER, indices, g.STATIC_DRAW);
    g.bindVertexArray(null);
    g.bindBuffer(g.ARRAY_BUFFER, null);
    this.buffers = [vbo, ibo];
  }

  onRemove(_map: MaplibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    const g = gl as WebGL2RenderingContext;
    if (this.vao) g.deleteVertexArray(this.vao);
    for (const b of this.buffers) g.deleteBuffer(b);
    if (this.prog) g.deleteProgram(this.prog);
    if (this.haloProg) g.deleteProgram(this.haloProg);
    if (this.flatProg) g.deleteProgram(this.flatProg);
    if (this.flatVao) g.deleteVertexArray(this.flatVao);
    this.flatProg = null;
    this.flatVao = null;
    this.vao = null;
    this.prog = null;
    this.haloProg = null;
    this.buffers = [];
    this.map = null;
    this.gl = null;
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const g = this.gl;
    if (!g || !this.prog || !this.vao) return;
    const proj = args.defaultProjectionData;
    const t = Math.min(1, Math.max(0, proj.projectionTransition ?? 1));
    let eye: number[] = [0, 0, 0];
    let cull = 0;
    // Through MapLibre's blend to its flat camera the main matrix is still the globe camera:
    // keep culling the far side, or it shades the near side as if it were night. Once the
    // blend is done (t = 0) the main matrix is the flat camera: there is no far side, and an
    // "eye" from it would cull everything.
    if (t >= 0.001) {
      const inv = invert4(proj.mainMatrix);
      if (inv) {
        // The camera is the point every view ray passes through: clip (0, 0, 1, 0) mapped back.
        const w = inv[11];
        if (Math.abs(w) > 1e-12) {
          eye = [inv[8] / w, inv[9] / w, inv[10] / w];
          cull = 1;
        }
      }
    }
    const u = this.uniforms;
    g.disable(g.DEPTH_TEST);
    g.disable(g.STENCIL_TEST);
    g.disable(g.CULL_FACE);
    g.enable(g.BLEND);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    g.bindVertexArray(this.vao);
    // The rim needs the globe camera; it fades out as the view closes in on the ground.
    const zoom = this.map?.getZoom() ?? 0;
    const halo = cull ? Math.min(1, Math.max(0, (6.5 - zoom) / 2.5)) : 0;
    if (halo > 0 && this.haloProg) {
      const h = this.haloU;
      g.useProgram(this.haloProg);
      g.uniformMatrix4fv(h.u_main, false, Float32Array.from(proj.mainMatrix));
      g.uniform1f(h.u_radius, HALO_RADIUS);
      g.uniform3f(h.u_eye, eye[0], eye[1], eye[2]);
      g.uniform3f(h.u_sun, this.sun[0], this.sun[1], this.sun[2]);
      g.uniform1f(h.u_halo, halo);
      g.drawElements(g.TRIANGLES, this.count, g.UNSIGNED_SHORT, 0);
    }
    if (!this.nightOn) {
      g.bindVertexArray(null);
      return;
    }
    const flatInv = t < 0.001 && this.flatProg && this.flatVao ? invert4(proj.fallbackMatrix) : null;
    if (flatInv) {
      const f = this.flatU;
      g.useProgram(this.flatProg);
      g.bindVertexArray(this.flatVao);
      g.uniformMatrix4fv(f.u_inv, false, Float32Array.from(flatInv));
      const vp = g.getParameter(g.VIEWPORT) as Int32Array;
      g.uniform4f(f.u_view, vp[0], vp[1], vp[2], vp[3]);
      g.uniform3f(f.u_sun, this.sun[0], this.sun[1], this.sun[2]);
      g.uniform1f(f.u_strength, NIGHT_STRENGTH);
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindVertexArray(null);
      return;
    }
    g.useProgram(this.prog);
    g.uniformMatrix4fv(u.u_main, false, Float32Array.from(proj.mainMatrix));
    g.uniformMatrix4fv(u.u_fallback, false, Float32Array.from(proj.fallbackMatrix));
    g.uniform1f(u.u_t, t);
    g.uniform3f(u.u_sun, this.sun[0], this.sun[1], this.sun[2]);
    g.uniform3f(u.u_eye, eye[0], eye[1], eye[2]);
    g.uniform1f(u.u_cull_back, cull);
    g.uniform1f(u.u_strength, NIGHT_STRENGTH);
    g.drawElements(g.TRIANGLES, this.count, g.UNSIGNED_SHORT, 0);
    g.bindVertexArray(null);
  }
}
