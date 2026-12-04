import { CX, CY, FX, FY, PROC_H, PROC_W } from "@/gaussian/flow";

/**
 * A small furnished corner the demo camera flies through.
 * Same pinhole as the tracker, so parallax is real — not a painted video.
 */
export function renderSynthetic(pixels: Uint8ClampedArray, time: number): void {
  const w = PROC_W;
  const h = PROC_H;
  const tri = (t: number) => {
    const x = t - Math.floor(t);
    return x < 0.5 ? x * 2 : (1 - x) * 2;
  };
  const z = 0.25 + tri(time * 0.16) * 1.15;
  const x = Math.sin(time * 0.55) * 0.48;
  const yaw = Math.sin(time * 0.42) * 0.42;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const eyeX = x;
  const eyeY = 0;
  const eyeZ = z;
  const fwdX = sy;
  const fwdY = 0;
  const fwdZ = cy;
  const rightX = cy;
  const rightY = 0;
  const rightZ = -sy;
  const downX = 0;
  const downY = 1;
  const downZ = 0;

  const boxes: Box[] = [
    { min: [-0.55, 0.58, 1.55], max: [0.5, 1.05, 2.25], color: [168, 132, 92] },
    { min: [0.62, 0.62, 1.25], max: [1.08, 1.05, 1.72], color: [196, 72, 54] },
    { min: [-1.15, 0.55, 1.9], max: [-0.62, 1.05, 2.42], color: [48, 112, 150] },
    { min: [-0.15, 0.28, 1.7], max: [0.18, 0.58, 1.95], color: [230, 196, 140] },
  ];

  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const nx = (u - CX) / FX;
      const ny = (v - CY) / FY;
      let dx = rightX * nx + downX * ny + fwdX;
      let dy = rightY * nx + downY * ny + fwdY;
      let dz = rightZ * nx + downZ * ny + fwdZ;
      const inv = 1 / Math.hypot(dx, dy, dz);
      dx *= inv;
      dy *= inv;
      dz *= inv;
      const hit = nearest(eyeX, eyeY, eyeZ, dx, dy, dz, boxes);
      const o = (v * w + u) * 4;
      pixels[o] = hit[0];
      pixels[o + 1] = hit[1];
      pixels[o + 2] = hit[2];
      pixels[o + 3] = 255;
    }
  }
}

type Box = { min: [number, number, number]; max: [number, number, number]; color: [number, number, number] };

function shade(r: number, g: number, b: number, ny: number, nz: number): [number, number, number] {
  const light = 0.62 + 0.28 * Math.max(0, -ny) + 0.18 * Math.max(0, -nz);
  return [clamp8(r * light), clamp8(g * light), clamp8(b * light)];
}

function clamp8(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function nearest(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  boxes: Box[],
): [number, number, number] {
  let bestT = 1e9;
  let color: [number, number, number] = [12, 12, 14];

  if (dy > 1e-4) {
    const t = (1.05 - oy) / dy;
    if (t > 0.05 && t < bestT) {
      const x = ox + dx * t;
      const z = oz + dz * t;
      if (x > -1.75 && x < 1.75 && z > 0.05 && z < 4.5) {
        bestT = t;
        const check = (Math.floor(x * 2.2) + Math.floor(z * 2.2)) & 1;
        const base = check ? 188 : 42;
        color = shade(base, base - 6, base - 12, 1, 0);
      }
    }
  }
  if (dy < -1e-4) {
    const t = (-1.25 - oy) / dy;
    if (t > 0.05 && t < bestT) {
      const x = ox + dx * t;
      const z = oz + dz * t;
      if (x > -1.75 && x < 1.75 && z > 0.05 && z < 4.5) {
        bestT = t;
        color = shade(28, 28, 30, -1, 0);
      }
    }
  }
  // back wall z = 4.15
  if (dz > 1e-4) {
    const t = (4.15 - oz) / dz;
    if (t > 0.05 && t < bestT) {
      const x = ox + dx * t;
      const y = oy + dy * t;
      if (x > -1.7 && x < 1.7 && y > -1.2 && y < 1.05) {
        bestT = t;
        const panel = (Math.floor((x + 1.7) * 3) + Math.floor((y + 1.2) * 3)) & 1;
        const frame = x > -0.45 && x < 0.5 && y > -0.15 && y < 0.72;
        const inner = x > -0.32 && x < 0.37 && y > -0.02 && y < 0.58;
        if (inner) color = shade(panel ? 214 : 150, panel ? 196 : 120, 96, 0, 1);
        else if (frame) color = shade(18, 16, 14, 0, 1);
        else color = shade(panel ? 150 : 70, panel ? 128 : 58, panel ? 108 : 48, 0, 1);
      }
    }
  }
  if (dx > 1e-4) {
    const t = (1.7 - ox) / dx;
    if (t > 0.05 && t < bestT) {
      const y = oy + dy * t;
      const z = oz + dz * t;
      if (y > -1.2 && y < 1.05 && z > 0.1 && z < 4.2) {
        bestT = t;
        const panel = (Math.floor(z * 3) + Math.floor((y + 1.2) * 3)) & 1;
        color = shade(panel ? 168 : 72, panel ? 118 : 48, panel ? 96 : 40, 0, 0);
      }
    }
  }
  if (dx < -1e-4) {
    const t = (-1.7 - ox) / dx;
    if (t > 0.05 && t < bestT) {
      const y = oy + dy * t;
      const z = oz + dz * t;
      if (y > -1.2 && y < 1.05 && z > 0.1 && z < 4.2) {
        bestT = t;
        const panel = (Math.floor(z * 3) + Math.floor((y + 1.2) * 3)) & 1;
        color = shade(panel ? 96 : 40, panel ? 120 : 58, panel ? 150 : 78, 0, 0);
      }
    }
  }

  for (const box of boxes) {
    const hit = rayBox(ox, oy, oz, dx, dy, dz, box);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      color = shade(box.color[0], box.color[1], box.color[2], hit.ny, hit.nz);
    }
  }
  return color;
}

function rayBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: Box,
): { t: number; ny: number; nz: number } | null {
  const o = [ox, oy, oz];
  const d = [dx, dy, dz];
  const b0 = box.min;
  const b1 = box.max;
  let tmin = 0.05;
  let tmax = 1e9;
  let face = 0;
  for (let i = 0; i < 3; i++) {
    const di = d[i];
    if (Math.abs(di) < 1e-8) {
      if (o[i] < b0[i] || o[i] > b1[i]) return null;
      continue;
    }
    let t0 = (b0[i] - o[i]) / di;
    let t1 = (b1[i] - o[i]) / di;
    let f = i + 1;
    if (t0 > t1) {
      const s = t0;
      t0 = t1;
      t1 = s;
      f = -(i + 1);
    }
    if (t0 > tmin) {
      tmin = t0;
      face = f;
    }
    tmax = Math.min(tmax, t1);
    if (tmax < tmin) return null;
  }
  const ny = face === -2 ? -1 : face === 2 ? 1 : 0;
  const nz = face === -3 ? -1 : face === 3 ? 1 : 0;
  return { t: tmin, ny, nz };
}
