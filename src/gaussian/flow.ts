import type { FlowPoint } from "@/gaussian/pose";

export type Track = {
  u: number;
  v: number;
  pu: number;
  pv: number;
  Z: number;
  conf: number;
  gi: number;
  seen: number;
  bx: number;
  by: number;
  bCx: number;
  bCy: number;
  bCz: number;
  bdx: number;
  bdy: number;
  bdz: number;
  born: boolean;
  ok: boolean;
};

export const PROC_W = 192;
export const PROC_H = 108;
export const HFOV = (64 * Math.PI) / 180;
export const FX = PROC_W / 2 / Math.tan(HFOV / 2);
export const FY = FX;
export const CX = PROC_W / 2;
export const CY = PROC_H / 2;

const HALF = 3;

function sample(img: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const i00 = img[y0 * w + x0];
  const i10 = img[y0 * w + x1];
  const i01 = img[y1 * w + x0];
  const i11 = img[y1 * w + x1];
  return (i00 * (1 - tx) + i10 * tx) * (1 - ty) + (i01 * (1 - tx) + i11 * tx) * ty;
}

function lk(
  prev: Float32Array,
  curr: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
): { x: number; y: number } | null {
  if (x0 < HALF + 1 || y0 < HALF + 1 || x0 >= w - HALF - 1 || y0 >= h - HALF - 1) return null;
  let x = x0;
  let y = y0;
  for (let iter = 0; iter < 6; iter++) {
    let a00 = 0;
    let a01 = 0;
    let a11 = 0;
    let b0 = 0;
    let b1 = 0;
    for (let wy = -HALF; wy <= HALF; wy++) {
      for (let wx = -HALF; wx <= HALF; wx++) {
        const px = x0 + wx;
        const py = y0 + wy;
        const gx =
          (sample(prev, w, h, px + 1, py) - sample(prev, w, h, px - 1, py)) * 0.5;
        const gy =
          (sample(prev, w, h, px, py + 1) - sample(prev, w, h, px, py - 1)) * 0.5;
        const it = sample(curr, w, h, x + wx, y + wy) - sample(prev, w, h, px, py);
        a00 += gx * gx;
        a01 += gx * gy;
        a11 += gy * gy;
        b0 += -gx * it;
        b1 += -gy * it;
      }
    }
    const det = a00 * a11 - a01 * a01;
    if (det < 20) return null;
    const du = (a11 * b0 - a01 * b1) / det;
    const dv = (a00 * b1 - a01 * b0) / det;
    x += du;
    y += dv;
    if (x < HALF + 1 || y < HALF + 1 || x >= w - HALF - 1 || y >= h - HALF - 1) return null;
    if (du * du + dv * dv < 0.02 * 0.02) break;
  }
  return { x, y };
}

function downsample(src: Float32Array, w: number, h: number): { img: Float32Array; w: number; h: number } {
  const w2 = w >> 1;
  const h2 = h >> 1;
  const img = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      img[y * w2 + x] =
        (src[y * 2 * w + x * 2] +
          src[y * 2 * w + x * 2 + 1] +
          src[(y * 2 + 1) * w + x * 2] +
          src[(y * 2 + 1) * w + x * 2 + 1]) *
        0.25;
    }
  }
  return { img, w: w2, h: h2 };
}

export function grayFromRgba(rgba: Uint8ClampedArray, w: number, h: number, out: Float32Array): void {
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[i] = rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114;
  }
}

export function trackFeatures(
  prev: Float32Array,
  curr: Float32Array,
  w: number,
  h: number,
  tracks: Track[],
): number {
  const hp = downsample(prev, w, h);
  const hc = downsample(curr, w, h);
  let ok = 0;
  for (const t of tracks) {
    t.pu = t.u;
    t.pv = t.v;
    const coarse = lk(hp.img, hc.img, hp.w, hp.h, t.u * 0.5, t.v * 0.5);
    let fine = lk(prev, curr, w, h, t.u, t.v);
    if (!fine && coarse) fine = lk(prev, curr, w, h, coarse.x * 2, coarse.y * 2);
    if (!fine) {
      t.ok = false;
      continue;
    }
    const back = lk(curr, prev, w, h, fine.x, fine.y);
    if (!back || Math.hypot(back.x - t.u, back.y - t.v) > 2.6) {
      t.ok = false;
      continue;
    }
    t.u = fine.x;
    t.v = fine.y;
    t.ok = true;
    t.seen += 1;
    ok += 1;
  }
  // compact failures
  let dst = 0;
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i].ok) tracks[dst++] = tracks[i];
  }
  tracks.length = dst;
  return ok;
}

export function detectFeatures(
  gray: Float32Array,
  w: number,
  h: number,
  tracks: Track[],
  maxTracks: number,
): void {
  if (tracks.length >= maxTracks) return;
  const cell = 12;
  const cols = Math.floor(w / cell);
  const rows = Math.floor(h / cell);
  const best = new Float32Array(cols * rows);
  const bx = new Int16Array(cols * rows);
  const by = new Int16Array(cols * rows);
  best.fill(-1);
  const taken = new Uint8Array(cols * rows);
  for (const t of tracks) {
    const c = Math.floor(t.u / cell);
    const r = Math.floor(t.v / cell);
    if (c >= 0 && r >= 0 && c < cols && r < rows) taken[r * cols + c] = 1;
  }
  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      const c = Math.floor(x / cell);
      const r = Math.floor(y / cell);
      const idx = r * cols + c;
      if (taken[idx]) continue;
      let a = 0;
      let b = 0;
      let cc = 0;
      for (let wy = -1; wy <= 1; wy++) {
        for (let wx = -1; wx <= 1; wx++) {
          const i = (y + wy) * w + (x + wx);
          const gx = (gray[i + 1] - gray[i - 1]) * 0.5;
          const gy = (gray[i + w] - gray[i - w]) * 0.5;
          a += gx * gx;
          b += gx * gy;
          cc += gy * gy;
        }
      }
      const score = (a + cc) * 0.5 - Math.sqrt(((a - cc) * 0.5) * ((a - cc) * 0.5) + b * b);
      if (score > best[idx]) {
        best[idx] = score;
        bx[idx] = x;
        by[idx] = y;
      }
    }
  }
  for (let i = 0; i < best.length && tracks.length < maxTracks; i++) {
    if (best[i] < 28 || taken[i]) continue;
    tracks.push(makeTrack(bx[i], by[i]));
  }
}

export function makeTrack(u: number, v: number): Track {
  return {
    u,
    v,
    pu: u,
    pv: v,
    Z: 2,
    conf: 0,
    gi: -1,
    seen: 1,
    bx: 0,
    by: 0,
    bCx: 0,
    bCy: 0,
    bCz: 0,
    bdx: 0,
    bdy: 0,
    bdz: 0,
    born: false,
    ok: true,
  };
}

export function flowPoints(tracks: Track[]): FlowPoint[] {
  const out: FlowPoint[] = [];
  for (const t of tracks) {
    if (t.seen < 2) continue;
    const x = (t.pu - CX) / FX;
    const y = (t.pv - CY) / FY;
    const x1 = (t.u - CX) / FX;
    const y1 = (t.v - CY) / FY;
    out.push({ x, y, vx: x1 - x, vy: y1 - y, Z: t.conf >= 3 ? t.Z : 2 });
  }
  return out;
}

export function normRay(u: number, v: number): [number, number, number] {
  const x = (u - CX) / FX;
  const y = (v - CY) / FY;
  const n = Math.hypot(x, y, 1);
  return [x / n, y / n, 1 / n];
}
