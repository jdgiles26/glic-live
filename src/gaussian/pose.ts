/** Camera frame: X right, Y down, Z forward. R_wc maps camera vectors into world. */

export type Vec3 = [number, number, number];

export type Pose = {
  /** Row-major, camera-to-world. */
  R: Float64Array;
  C: Vec3;
};

export function identityPose(): Pose {
  return {
    R: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    C: [0, 0, 0],
  };
}

export function clonePose(p: Pose): Pose {
  return { R: new Float64Array(p.R), C: [p.C[0], p.C[1], p.C[2]] };
}

export function solve3(A: Float64Array, b: Float64Array): Vec3 | null {
  const M = [
    [A[0], A[1], A[2], b[0]],
    [A[3], A[4], A[5], b[1]],
    [A[6], A[7], A[8], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    let best = Math.abs(M[col][col]);
    for (let r = col + 1; r < 3; r++) {
      const v = Math.abs(M[r][col]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (best < 1e-12) return null;
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
    const div = M[col][col];
    for (let c = col; c < 4; c++) M[col][c] /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c < 4; c++) M[r][c] -= f * M[col][c];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

/** Rodrigues exponential of a rotation vector. */
export function rodrigues(w: Vec3): Float64Array {
  const th = Math.hypot(w[0], w[1], w[2]);
  const R = new Float64Array(9);
  if (th < 1e-12) {
    R[0] = 1;
    R[4] = 1;
    R[8] = 1;
    return R;
  }
  const kx = w[0] / th;
  const ky = w[1] / th;
  const kz = w[2] / th;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const v = 1 - c;
  R[0] = c + kx * kx * v;
  R[1] = kx * ky * v - kz * s;
  R[2] = kx * kz * v + ky * s;
  R[3] = ky * kx * v + kz * s;
  R[4] = c + ky * ky * v;
  R[5] = ky * kz * v - kx * s;
  R[6] = kz * kx * v - ky * s;
  R[7] = kz * ky * v + kx * s;
  R[8] = c + kz * kz * v;
  return R;
}

export function mulMat(A: Float64Array, B: Float64Array): Float64Array {
  const R = new Float64Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      R[r * 3 + c] =
        A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
    }
  }
  return R;
}

export function mulVec(R: Float64Array, v: Vec3): Vec3 {
  return [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ];
}

/** World point to camera coordinates. */
export function worldToCam(pose: Pose, p: Vec3): Vec3 {
  const dx = p[0] - pose.C[0];
  const dy = p[1] - pose.C[1];
  const dz = p[2] - pose.C[2];
  const R = pose.R;
  return [
    R[0] * dx + R[3] * dy + R[6] * dz,
    R[1] * dx + R[4] * dy + R[7] * dz,
    R[2] * dx + R[5] * dy + R[8] * dz,
  ];
}

export function camToWorld(pose: Pose, p: Vec3): Vec3 {
  const w = mulVec(pose.R, p);
  return [w[0] + pose.C[0], w[1] + pose.C[1], w[2] + pose.C[2]];
}

export type FlowPoint = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  Z: number;
};

function solveN(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M: number[][] = [];
  for (let r = 0; r < n; r++) {
    const row = new Array<number>(n + 1);
    for (let c = 0; c < n; c++) row[c] = A[r * n + c];
    row[n] = b[r];
    M.push(row);
  }
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (best < 1e-12) return null;
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = M[i][n];
  return x;
}

/**
 * Joint linear solve for camera twist [tx, ty, tz, ωx, ωy, ωz]
 * from the Chaumette interaction matrix. One outlier trim, then a refit.
 */
export function fitCameraVelocity(pts: FlowPoint[]): {
  omega: Vec3;
  trans: Vec3;
  inliers: number;
  total: number;
} | null {
  if (pts.length < 8) return null;

  const fit = (list: FlowPoint[]): Float64Array | null => {
    const A = new Float64Array(36);
    const b = new Float64Array(6);
    for (const p of list) {
      const Z = Math.max(0.25, p.Z);
      const rows = [
        [-1 / Z, 0, p.x / Z, p.x * p.y, -1 - p.x * p.x, p.y, p.vx],
        [0, -1 / Z, p.y / Z, 1 + p.y * p.y, -p.x * p.y, -p.x, p.vy],
      ];
      for (const row of rows) {
        for (let i = 0; i < 6; i++) {
          b[i] += row[i] * row[6];
          for (let j = 0; j < 6; j++) A[i * 6 + j] += row[i] * row[j];
        }
      }
    }
    for (let i = 0; i < 6; i++) A[i * 6 + i] += 1e-6;
    return solveN(A, b, 6);
  };

  const residual = (p: FlowPoint, x: Float64Array): number => {
    const Z = Math.max(0.25, p.Z);
    const vx =
      (-1 / Z) * x[0] +
      (p.x / Z) * x[2] +
      p.x * p.y * x[3] +
      (-1 - p.x * p.x) * x[4] +
      p.y * x[5];
    const vy =
      (-1 / Z) * x[1] +
      (p.y / Z) * x[2] +
      (1 + p.y * p.y) * x[3] +
      -p.x * p.y * x[4] +
      -p.x * x[5];
    return Math.hypot(p.vx - vx, p.vy - vy);
  };

  let used = pts;
  let x = fit(used);
  if (!x) return null;
  const mag = used.map((p) => residual(p, x as Float64Array));
  const sorted = mag.slice().sort((a, c) => a - c);
  const med = sorted[sorted.length >> 1] ?? 0;
  const gate = Math.max(1e-4, med * 2.5);
  const inliers = used.filter((_, i) => mag[i] <= gate);
  if (inliers.length >= 8 && inliers.length < used.length) {
    const refined = fit(inliers);
    if (refined) {
      x = refined;
      used = inliers;
    }
  }
  return {
    trans: [x[0], x[1], x[2]],
    omega: [x[3], x[4], x[5]],
    inliers: used.length,
    total: pts.length,
  };
}

export function integratePose(pose: Pose, omega: Vec3, trans: Vec3): void {
  const dC = mulVec(pose.R, trans);
  pose.C[0] += dC[0];
  pose.C[1] += dC[1];
  pose.C[2] += dC[2];
  pose.R = mulMat(pose.R, rodrigues(omega));
}

export function yawOf(pose: Pose): number {
  const fx = pose.R[2];
  const fz = pose.R[8];
  return Math.atan2(fx, fz);
}

/** Midpoint triangulation of two world-space rays. Returns world point. */
export function triangulate(
  c1: Vec3,
  d1: Vec3,
  c2: Vec3,
  d2: Vec3,
): Vec3 | null {
  const b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
  const w0x = c1[0] - c2[0];
  const w0y = c1[1] - c2[1];
  const w0z = c1[2] - c2[2];
  const d = d1[0] * w0x + d1[1] * w0y + d1[2] * w0z;
  const e = d2[0] * w0x + d2[1] * w0y + d2[2] * w0z;
  const denom = 1 - b * b;
  if (Math.abs(denom) < 1e-6) return null;
  const s = (b * e - d) / denom;
  const t = (e - b * d) / denom;
  if (s < 0.2 || t < 0.2) return null;
  const p1: Vec3 = [c1[0] + d1[0] * s, c1[1] + d1[1] * s, c1[2] + d1[2] * s];
  const p2: Vec3 = [c2[0] + d2[0] * t, c2[1] + d2[1] * t, c2[2] + d2[2] * t];
  const gap = Math.hypot(p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]);
  const depth = Math.hypot(p1[0] - c2[0], p1[1] - c2[1], p1[2] - c2[2]);
  if (gap > Math.max(0.08, depth * 0.08)) return null;
  return [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5, (p1[2] + p2[2]) * 0.5];
}

export function lookAtPose(eye: Vec3, target: Vec3, worldUp: Vec3): Pose {
  let fx = target[0] - eye[0];
  let fy = target[1] - eye[1];
  let fz = target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // right = normalize(cross(forward, worldUp))? We want camera Y generally aligned with -worldUp
  // down = opposite of worldUp projected. right = normalize(cross(worldUp, forward)) is unstable.
  // right = normalize(cross(forward, worldUp))
  let rx = fy * worldUp[2] - fz * worldUp[1];
  let ry = fz * worldUp[0] - fx * worldUp[2];
  let rz = fx * worldUp[1] - fy * worldUp[0];
  let rl = Math.hypot(rx, ry, rz);
  if (rl < 1e-6) {
    rx = 1;
    ry = 0;
    rz = 0;
    rl = 1;
  }
  rx /= rl;
  ry /= rl;
  rz /= rl;
  // down so that right × down = forward → down = cross(forward, right)
  let dx = fy * rz - fz * ry;
  let dy = fz * rx - fx * rz;
  let dz = fx * ry - fy * rx;
  const dl = Math.hypot(dx, dy, dz) || 1;
  dx /= dl;
  dy /= dl;
  dz /= dl;
  return {
    C: [eye[0], eye[1], eye[2]],
    R: new Float64Array([rx, dx, fx, ry, dy, fy, rz, dz, fz]),
  };
}
