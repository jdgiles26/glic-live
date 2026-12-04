import { HFOV } from "@/gaussian/flow";
import { lookAtPose, worldToCam, type Pose, type Vec3 } from "@/gaussian/pose";

export const MAX_SPLATS = 8000;

export type SplatMap = {
  count: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  a: Float32Array;
  rad: Float32Array;
};

export function createMap(): SplatMap {
  return {
    count: 0,
    x: new Float32Array(MAX_SPLATS),
    y: new Float32Array(MAX_SPLATS),
    z: new Float32Array(MAX_SPLATS),
    r: new Float32Array(MAX_SPLATS),
    g: new Float32Array(MAX_SPLATS),
    b: new Float32Array(MAX_SPLATS),
    a: new Float32Array(MAX_SPLATS),
    rad: new Float32Array(MAX_SPLATS),
  };
}

const VERT = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec2 center;
layout(location=2) in vec2 radius;
layout(location=3) in vec4 color;
uniform vec2 view;
out vec2 vLocal;
out vec4 vColor;
void main() {
  vec2 p = center + corner * radius;
  float nx = p.x / view.x * 2.0 - 1.0;
  float ny = 1.0 - p.y / view.y * 2.0;
  gl_Position = vec4(nx, ny, 0.0, 1.0);
  vLocal = corner * 2.0;
  vColor = color;
}
`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vColor;
out vec4 outColor;
void main() {
  float q = dot(vLocal, vLocal);
  if (q > 8.0) discard;
  float g = exp(-0.5 * q);
  float a = vColor.a * g;
  outColor = vec4(vColor.rgb * a, a);
}
`;

const LVERT = `#version 300 es
layout(location=0) in vec2 p;
uniform vec2 view;
void main() {
  float nx = p.x / view.x * 2.0 - 1.0;
  float ny = 1.0 - p.y / view.y * 2.0;
  gl_Position = vec4(nx, ny, 0.0, 1.0);
}
`;

const LFRAG = `#version 300 es
precision highp float;
out vec4 outColor;
void main() {
  outColor = vec4(0.63, 0.64, 0.66, 0.85);
}
`;

export class SplatRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private lineProg: WebGLProgram | null = null;
  private quad: WebGLBuffer | null = null;
  private inst: WebGLBuffer | null = null;
  private lines: WebGLBuffer | null = null;
  private viewLoc: WebGLUniformLocation | null = null;
  private lineView: WebGLUniformLocation | null = null;
  private buf = new Float32Array(MAX_SPLATS * 8);
  private order: { i: number; z: number }[] = [];
  private lineBuf = new Float32Array(1600);

  mount(canvas: HTMLCanvasElement): boolean {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) return false;
    this.gl = gl;
    this.prog = this.link(gl, VERT, FRAG, "corner");
    this.lineProg = this.link(gl, LVERT, LFRAG, "p");
    this.viewLoc = gl.getUniformLocation(this.prog, "view");
    this.lineView = gl.getUniformLocation(this.lineProg, "view");
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.inst = gl.createBuffer()!;
    this.lines = gl.createBuffer()!;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    return true;
  }

  private link(gl: WebGL2RenderingContext, vs: string, fs: string, attrib: string): WebGLProgram {
    const v = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(v, vs);
    gl.compileShader(v);
    const f = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(f, fs);
    gl.compileShader(f);
    const p = gl.createProgram()!;
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.bindAttribLocation(p, 0, attrib);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = `${gl.getShaderInfoLog(v) ?? ""}\n${gl.getShaderInfoLog(f) ?? ""}\n${gl.getProgramInfoLog(p) ?? ""}`;
      throw new Error(log);
    }
    return p;
  }

  draw(
    canvas: HTMLCanvasElement,
    map: SplatMap,
    pose: Pose,
    path: Vec3[],
    scale: number,
  ): void {
    const gl = this.gl;
    if (!gl) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.039, 0.039, 0.043, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const fx = w / 2 / Math.tan(HFOV / 2);
    const fy = fx;
    const cx = w / 2;
    const cy = h / 2;

    let n = 0;
    const order = this.order;
    order.length = 0;
    const count = map.count;
    for (let i = 0; i < count; i++) {
      const cam = worldToCam(pose, [map.x[i], map.y[i], map.z[i]]);
      if (cam[2] < 0.12) continue;
      order.push({ i, z: cam[2] });
    }
    order.sort((a, b) => b.z - a.z);
    const buf = this.buf;
    for (const item of order) {
      const i = item.i;
      const cam = worldToCam(pose, [map.x[i], map.y[i], map.z[i]]);
      const u = (fx * cam[0]) / cam[2] + cx;
      const v = (fy * cam[1]) / cam[2] + cy;
      let rad = ((map.rad[i] * scale * fx) / cam[2]) * 1.15;
      if (rad < 1.2 || rad > 90 || u < -rad || v < -rad || u > w + rad || v > h + rad) continue;
      const o = n * 8;
      buf[o] = u;
      buf[o + 1] = v;
      buf[o + 2] = rad;
      buf[o + 3] = rad * 0.82;
      buf[o + 4] = map.r[i];
      buf[o + 5] = map.g[i];
      buf[o + 6] = map.b[i];
      buf[o + 7] = map.a[i];
      n += 1;
      if (n >= MAX_SPLATS) break;
    }

    gl.useProgram(this.prog);
    gl.uniform2f(this.viewLoc, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, n * 8), gl.DYNAMIC_DRAW);
    const stride = 8 * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 8);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(3, 1);
    if (n > 0) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);

    if (path.length > 1) {
      const lb = this.lineBuf;
      let m = 0;
      const limit = Math.min(path.length, 500);
      const start = path.length - limit;
      for (let i = start; i < path.length && m < 498; i++) {
        const cam = worldToCam(pose, path[i]);
        if (cam[2] < 0.12) continue;
        const o = m * 2;
        lb[o] = (fx * cam[0]) / cam[2] + cx;
        lb[o + 1] = (fy * cam[1]) / cam[2] + cy;
        m += 1;
      }
      if (m > 1) {
        gl.useProgram(this.lineProg);
        gl.uniform2f(this.lineView, w, h);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lines);
        gl.bufferData(gl.ARRAY_BUFFER, lb.subarray(0, m * 2), gl.DYNAMIC_DRAW);
        gl.vertexAttribDivisor(1, 0);
        gl.vertexAttribDivisor(2, 0);
        gl.vertexAttribDivisor(3, 0);
        gl.disableVertexAttribArray(1);
        gl.disableVertexAttribArray(2);
        gl.disableVertexAttribArray(3);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(0, 0);
        gl.drawArrays(gl.LINE_STRIP, 0, m);
      }
    }
  }
}

export function orbitPose(target: Vec3, dist: number, yaw: number, pitch: number): Pose {
  const horiz = Math.cos(pitch);
  const eye: Vec3 = [
    target[0] + Math.sin(yaw) * horiz * dist,
    target[1] - Math.sin(pitch) * dist,
    target[2] + Math.cos(yaw) * horiz * dist,
  ];
  return lookAtPose(eye, target, [0, -1, 0]);
}

export function seedStandby(map: SplatMap): void {
  map.count = 0;
  const push = (x: number, y: number, z: number, r: number, g: number, b: number, rad: number) => {
    if (map.count >= MAX_SPLATS) return;
    const i = map.count++;
    map.x[i] = x;
    map.y[i] = y;
    map.z[i] = z;
    map.r[i] = r;
    map.g[i] = g;
    map.b[i] = b;
    map.a[i] = 0.72;
    map.rad[i] = rad;
  };
  const jitter = (n: number) => ((Math.sin(n * 12.9898) * 43758.5453) % 1) * 0.02;
  for (let iz = 0; iz <= 26; iz++) {
    for (let ix = 0; ix <= 22; ix++) {
      const x = -1.35 + ix * 0.12;
      const z = 0.7 + iz * 0.12;
      const check = (ix + iz) & 1;
      const c = check ? 0.22 : 0.14;
      push(x + jitter(ix + iz), 1.05, z, c, c, c + 0.01, 0.085);
    }
  }
  for (let iy = 0; iy <= 14; iy++) {
    for (let ix = 0; ix <= 20; ix++) {
      const x = -1.3 + ix * 0.13;
      const y = -0.7 + iy * 0.12;
      push(x, y, 3.75, 0.33, 0.3, 0.27, 0.09);
    }
  }
  for (let iz = 0; iz <= 18; iz++) {
    for (let iy = 0; iy <= 12; iy++) {
      const y = -0.55 + iy * 0.13;
      const z = 0.9 + iz * 0.15;
      push(-1.48, y, z, 0.25, 0.29, 0.34, 0.09);
      push(1.48, y, z, 0.36, 0.27, 0.23, 0.09);
    }
  }
  for (let iz = 0; iz <= 10; iz++) {
    for (let ix = 0; ix <= 14; ix++) {
      push(-0.42 + ix * 0.06, 0.58, 1.55 + iz * 0.07, 0.45, 0.38, 0.32, 0.05);
    }
  }
  for (let k = 0; k < 80; k++) {
    const a = (k / 80) * Math.PI * 2;
    const b = ((k * 3) % 80) / 80;
    push(0.02 + Math.cos(a) * 0.12 * b, 0.4 - b * 0.12, 1.82 + Math.sin(a) * 0.1 * b, 0.77, 0.69, 0.58, 0.035);
  }
  for (let iz = 0; iz <= 6; iz++) {
    for (let ix = 0; ix <= 6; ix++) {
      for (let iy = 0; iy <= 5; iy++) {
        if (ix > 0 && ix < 6 && iz > 0 && iz < 6 && iy < 5) continue;
        push(0.66 + ix * 0.06, 0.7 + iy * 0.06, 1.28 + iz * 0.07, 0.58, 0.33, 0.27, 0.045);
        push(-1.05 + ix * 0.06, 0.62 + iy * 0.07, 1.95 + iz * 0.07, 0.24, 0.36, 0.42, 0.045);
      }
    }
  }
}
