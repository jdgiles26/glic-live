import {
  CX,
  CY,
  detectFeatures,
  flowPoints,
  FX,
  FY,
  grayFromRgba,
  normRay,
  PROC_H,
  PROC_W,
  trackFeatures,
  type Track,
} from "@/gaussian/flow";
import {
  camToWorld,
  clonePose,
  fitCameraVelocity,
  identityPose,
  integratePose,
  mulVec,
  triangulate,
  worldToCam,
  yawOf,
  type Pose,
  type Vec3,
} from "@/gaussian/pose";
import { createMap, MAX_SPLATS, orbitPose, seedStandby, SplatRenderer, type SplatMap } from "@/gaussian/renderer";
import { renderSynthetic } from "@/gaussian/synthetic";

export type ViewMode = "follow" | "orbit" | "split";
export type Phase = "standby" | "starting" | "live" | "demo" | "review" | "error";

export type Snap = {
  phase: Phase;
  message: string;
  splats: number;
  tracks: number;
  fps: number;
  meters: number;
  lock: number;
  detected: number;
  inliers: number;
  lifted: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  imu: "off" | "on" | "denied" | "unavailable";
  facing: "environment" | "user";
  view: ViewMode;
  floor: boolean;
  splatScale: number;
};

export const INITIAL_SNAP: Snap = {
  phase: "standby",
  message: "Standby render. Open the camera, or watch a scan through the same tracker.",
  splats: 0,
  tracks: 0,
  fps: 0,
  meters: 0,
  lock: 0,
  detected: 0,
  inliers: 0,
  lifted: 0,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  imu: "off",
  facing: "environment",
  view: "orbit",
  floor: true,
  splatScale: 1,
};

const MAX_TRACKS = 150;

function clampMag(v: Vec3, max: number): Vec3 {
  const m = Math.hypot(v[0], v[1], v[2]);
  if (m <= max || m < 1e-9) return v;
  const s = max / m;
  return [v[0] * s, v[1] * s, v[2] * s];
}

function initDepth(v: number, floor: boolean): number {
  if (!floor) return 2;
  const y = (v - CY) / FY;
  if (y > 0.12) return Math.min(5, Math.max(0.45, 1.05 / y));
  if (y > -0.05) return 3.2;
  return 2.4;
}

export class LiveMapper {
  private mapCanvas: HTMLCanvasElement | null = null;
  private viewCanvas: HTMLCanvasElement | null = null;
  private video: HTMLVideoElement | null = null;
  private renderer = new SplatRenderer();
  private map: SplatMap = createMap();
  private pose: Pose = identityPose();
  private tracks: Track[] = [];
  private path: Vec3[] = [];
  private hash = new Map<string, number>();
  private prevGray = new Float32Array(PROC_W * PROC_H);
  private currGray = new Float32Array(PROC_W * PROC_H);
  private hasPrev = false;
  private proc: HTMLCanvasElement | null = null;
  private procCtx: CanvasRenderingContext2D | null = null;
  private image: ImageData | null = null;
  private raf = 0;
  private last = 0;
  private fpsT = 0;
  private frames = 0;
  private fps = 0;
  private lastProc = 0;
  private lastPub = 0;
  private meters = 0;
  private lock = 0;
  private listeners = new Set<(s: Snap) => void>();
  private snap: Snap = { ...INITIAL_SNAP };
  private stream: MediaStream | null = null;
  private simTime = 0;
  private yaw = 0.55;
  private pitch = 0.32;
  private dist = 2.6;
  private dragging = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: number | null = null;
  private autoOrbit = true;
  private reduceMotion = false;
  private imuOn = false;
  private imuAcc: Vec3 = [0, 0, 0];
  private imuT = 0;
  private webglOk = false;
  private lastKf = identityPose();
  private step = 0;
  private detected = 0;
  private inliers = 0;
  private lifted = 0;

  mount(map: HTMLCanvasElement, view: HTMLCanvasElement, video: HTMLVideoElement): void {
    this.mapCanvas = map;
    this.viewCanvas = view;
    this.video = video;
    this.proc = document.createElement("canvas");
    this.proc.width = PROC_W;
    this.proc.height = PROC_H;
    this.procCtx = this.proc.getContext("2d", { willReadFrequently: true });
    this.image = this.procCtx?.createImageData(PROC_W, PROC_H) ?? null;
    try {
      this.webglOk = this.renderer.mount(map);
    } catch {
      this.webglOk = false;
    }
    this.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    seedStandby(this.map);
    this.snap = { ...this.snap, splats: this.map.count };
    map.addEventListener("pointerdown", this.onDown);
    map.addEventListener("pointermove", this.onMove);
    map.addEventListener("pointerup", this.onUp);
    map.addEventListener("pointercancel", this.onUp);
    map.addEventListener("wheel", this.onWheel, { passive: false });
    this.last = performance.now();
    this.fpsT = this.last;
    this.raf = requestAnimationFrame(this.loop);
    this.publish(true);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.stopStream();
    window.removeEventListener("devicemotion", this.onMotion);
    this.mapCanvas?.removeEventListener("pointerdown", this.onDown);
    this.mapCanvas?.removeEventListener("pointermove", this.onMove);
    this.mapCanvas?.removeEventListener("pointerup", this.onUp);
    this.mapCanvas?.removeEventListener("pointercancel", this.onUp);
    this.mapCanvas?.removeEventListener("wheel", this.onWheel);
  }

  subscribe(fn: (s: Snap) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  setView(view: ViewMode): void {
    this.snap = { ...this.snap, view };
    if (view === "orbit" || view === "split") this.autoOrbit = false;
    this.publish(true);
  }

  setFloor(floor: boolean): void {
    this.snap = { ...this.snap, floor };
    this.publish(true);
  }

  setSplatScale(splatScale: number): void {
    this.snap = { ...this.snap, splatScale };
    this.publish(true);
  }

  async enableMotion(): Promise<void> {
    const ctor = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof ctor.requestPermission === "function") {
      try {
        const res = await ctor.requestPermission();
        if (res !== "granted") {
          this.snap = { ...this.snap, imu: "denied" };
          this.publish(true);
          return;
        }
      } catch {
        this.snap = { ...this.snap, imu: "denied" };
        this.publish(true);
        return;
      }
    }
    this.imuT = performance.now();
    window.addEventListener("devicemotion", this.onMotion);
    this.imuOn = true;
    this.snap = { ...this.snap, imu: "on" };
    this.publish(true);
  }

  async openCamera(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.fail("This browser has no camera API. Watch a scan instead.");
      return;
    }
    this.snap = { ...this.snap, phase: "starting", message: "Starting camera…" };
    this.publish(true);
    this.stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: this.snap.facing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      this.stream = stream;
      if (this.video) {
        this.video.srcObject = stream;
        this.video.playsInline = true;
        this.video.muted = true;
        await this.video.play();
      }
      this.beginSession("live");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.fail("Camera permission was blocked. Allow it, or watch a scan.");
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        this.fail("No camera was found. You can still watch a scan.");
      } else {
        this.fail("The camera could not start. You can still watch a scan.");
      }
    }
  }

  startDemo(): void {
    this.stopStream();
    this.beginSession("demo");
  }

  async flipCamera(): Promise<void> {
    const facing = this.snap.facing === "environment" ? "user" : "environment";
    this.snap = { ...this.snap, facing };
    this.publish(true);
    if (this.snap.phase === "live" || this.stream) await this.openCamera();
  }

  stop(): void {
    const keep = this.map.count > 12 && (this.snap.phase === "live" || this.snap.phase === "demo");
    this.stopStream();
    this.hasPrev = false;
    this.tracks = [];
    if (keep) {
      this.snap = {
        ...this.snap,
        phase: "review",
        view: "orbit",
        message: "Capture paused. Orbit the map, or start again to clear it.",
        tracks: 0,
      };
      this.autoOrbit = false;
    } else {
      this.reset(false);
    }
    this.publish(true);
  }

  reset(publish = true): void {
    this.stopStream();
    this.pose = identityPose();
    this.tracks = [];
    this.path = [];
    this.hash.clear();
    this.hasPrev = false;
    this.meters = 0;
    this.lock = 0;
    this.detected = 0;
    this.inliers = 0;
    this.lifted = 0;
    this.simTime = 0;
    this.map = createMap();
    seedStandby(this.map);
    this.yaw = 0.55;
    this.pitch = 0.32;
    this.dist = 2.6;
    this.autoOrbit = !this.reduceMotion;
    this.snap = {
      ...this.snap,
      phase: "standby",
      message: INITIAL_SNAP.message,
      splats: this.map.count,
      tracks: 0,
      meters: 0,
      lock: 0,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      view: "orbit",
    };
    if (publish) this.publish(true);
  }

  private beginSession(phase: "live" | "demo"): void {
    this.pose = identityPose();
    this.tracks = [];
    this.path = [[0, 0, 0]];
    this.hash.clear();
    this.hasPrev = false;
    this.meters = 0;
    this.lock = 0;
    this.detected = 0;
    this.inliers = 0;
    this.lifted = 0;
    this.simTime = 0;
    this.map = createMap();
    this.lastKf = identityPose();
    this.snap = {
      ...this.snap,
      phase,
      view: phase === "demo" ? "split" : "split",
      message:
        phase === "demo"
          ? "Synthetic room, same tracker. Drag the map to orbit."
          : "Move slowly. Corners lock first, then surfaces fill in.",
      splats: 0,
      tracks: 0,
      meters: 0,
      lock: 0,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
    };
    this.autoOrbit = false;
    this.publish(true);
  }

  private fail(message: string): void {
    this.snap = { ...this.snap, phase: "error", message };
    this.publish(true);
  }

  private stopStream(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
  }

  private onMotion = (e: DeviceMotionEvent): void => {
    const rr = e.rotationRate;
    if (!rr) {
      if (this.snap.imu === "on") {
        this.snap = { ...this.snap, imu: "unavailable" };
        this.imuOn = false;
      }
      return;
    }
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.imuT) / 1000));
    this.imuT = now;
    this.imuAcc[0] += ((rr.beta ?? 0) * Math.PI) / 180 * dt;
    this.imuAcc[1] += ((rr.alpha ?? 0) * Math.PI) / 180 * dt;
    this.imuAcc[2] += ((rr.gamma ?? 0) * Math.PI) / 180 * dt;
  };

  private onDown = (e: PointerEvent): void => {
    this.mapCanvas?.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.dragging = true;
    this.autoOrbit = false;
    if (this.snap.view === "follow") this.setView("orbit");
    this.pinch = null;
  };

  private onMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size >= 2) {
      const pts = [...this.pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (this.pinch != null && this.pinch > 0) {
        this.dist = Math.min(14, Math.max(0.35, this.dist * (this.pinch / d)));
      }
      this.pinch = d;
      return;
    }
    this.yaw -= dx * 0.007;
    this.pitch = Math.min(1.15, Math.max(-0.2, this.pitch + dy * 0.005));
  };

  private onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0) this.dragging = false;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.dist = Math.min(14, Math.max(0.35, this.dist * Math.exp(e.deltaY * 0.0012)));
    this.autoOrbit = false;
  };

  private loop = (now: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.frames += 1;
    if (now - this.fpsT > 500) {
      this.fps = (this.frames * 1000) / (now - this.fpsT);
      this.frames = 0;
      this.fpsT = now;
    }
    const phase = this.snap.phase;
    if (!document.hidden && (phase === "live" || phase === "demo") && now - this.lastProc > 70) {
      this.lastProc = now;
      if (phase === "demo") this.simTime += 0.07 * 1.35;
      this.captureAndTrack();
    }
    if (phase === "standby" && this.autoOrbit && !this.dragging) this.yaw += dt * 0.18;
    this.drawView();
    this.drawMap();
    this.publish(false);
  };

  private captureAndTrack(): void {
    if (!this.procCtx || !this.image) return;
    if (this.snap.phase === "demo") {
      renderSynthetic(this.image.data, this.simTime);
      this.procCtx.putImageData(this.image, 0, 0);
    } else if (this.video && this.video.readyState >= 2) {
      const vw = this.video.videoWidth || 4;
      const vh = this.video.videoHeight || 3;
      const srcAspect = vw / vh;
      const dstAspect = PROC_W / PROC_H;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (srcAspect > dstAspect) {
        sw = vh * dstAspect;
        sx = (vw - sw) / 2;
      } else {
        sh = vw / dstAspect;
        sy = (vh - sh) / 2;
      }
      this.procCtx.drawImage(this.video, sx, sy, sw, sh, 0, 0, PROC_W, PROC_H);
      this.image = this.procCtx.getImageData(0, 0, PROC_W, PROC_H);
    } else {
      return;
    }
    grayFromRgba(this.image.data, PROC_W, PROC_H, this.currGray);
    let spawned = 0;
    if (!this.hasPrev) {
      this.prevGray.set(this.currGray);
      this.hasPrev = true;
      const before = this.tracks.length;
      detectFeatures(this.currGray, PROC_W, PROC_H, this.tracks, MAX_TRACKS);
      spawned = this.tracks.length - before;
      this.seedDepth(before);
      this.detected = spawned;
      this.inliers = 0;
      this.lifted = 0;
      return;
    }
    trackFeatures(this.prevGray, this.currGray, PROC_W, PROC_H, this.tracks);
    this.estimateMotion();
    this.liftTracks();
    const before = this.tracks.length;
    if (this.tracks.length < MAX_TRACKS - 10) {
      detectFeatures(this.currGray, PROC_W, PROC_H, this.tracks, MAX_TRACKS);
      spawned = this.tracks.length - before;
      this.seedDepth(before);
    }
    this.detected = spawned;
    let lifted = 0;
    for (const t of this.tracks) if (t.conf > 0) lifted += 1;
    this.lifted = lifted;
    this.step += 1;
    if (this.step % 3 === 0) this.densify();
    this.prevGray.set(this.currGray);
  }

  private seedDepth(from: number): void {
    for (let i = from; i < this.tracks.length; i++) {
      const t = this.tracks[i];
      t.Z = initDepth(t.v, this.snap.floor);
    }
  }

  private estimateMotion(): void {
    const pts = flowPoints(this.tracks);
    if (pts.length < 12) {
      this.lock = 0;
      this.inliers = 0;
      this.imuAcc = [0, 0, 0];
      return;
    }
    let medianPx = 0;
    const mags = pts.map((p) => Math.hypot(p.vx * FX, p.vy * FY)).sort((a, b) => a - b);
    medianPx = mags[mags.length >> 1] ?? 0;
    if (medianPx < 0.45) {
      this.lock = Math.min(1, pts.length / 80);
      this.inliers = pts.length;
      this.imuAcc = [0, 0, 0];
      return;
    }
    if (medianPx > 14) {
      this.lock = 0.2;
      this.inliers = 0;
      this.imuAcc = [0, 0, 0];
      return;
    }

    const imu = this.imuOn ? ([this.imuAcc[0], this.imuAcc[1], this.imuAcc[2]] as Vec3) : null;
    this.imuAcc = [0, 0, 0];
    if (imu && Math.hypot(imu[0], imu[1], imu[2]) > 1e-4) {
      for (const p of pts) {
        const rvx = p.x * p.y * imu[0] + (-1 - p.x * p.x) * imu[1] + p.y * imu[2];
        const rvy = (1 + p.y * p.y) * imu[0] - p.x * p.y * imu[1] - p.x * imu[2];
        p.vx -= rvx;
        p.vy -= rvy;
      }
    }
    const fit = fitCameraVelocity(pts);
    if (!fit) {
      this.inliers = 0;
      return;
    }
    let omega = fit.omega;
    let trans = fit.trans;
    if (imu) omega = [omega[0] + imu[0], omega[1] + imu[1], omega[2] + imu[2]];
    const inlierRatio = fit.total > 0 ? fit.inliers / fit.total : 0;
    this.lock = inlierRatio;
    this.inliers = fit.inliers;
    if (inlierRatio < 0.42) return;
    omega = clampMag(omega, 0.08);
    trans = clampMag(trans, 0.09);
    const before = this.pose.C.slice() as Vec3;
    integratePose(this.pose, omega, trans);
    const step = Math.hypot(
      this.pose.C[0] - before[0],
      this.pose.C[1] - before[1],
      this.pose.C[2] - before[2],
    );
    this.meters += step;
    if (step > 0.01 || Math.hypot(omega[0], omega[1], omega[2]) > 0.01) {
      const c = this.pose.C;
      const last = this.path[this.path.length - 1];
      if (!last || Math.hypot(c[0] - last[0], c[1] - last[1], c[2] - last[2]) > 0.02) {
        this.path.push([c[0], c[1], c[2]]);
        if (this.path.length > 700) this.path.shift();
      }
    }
  }

  private liftTracks(): void {
    const moved = Math.hypot(
      this.pose.C[0] - this.lastKf.C[0],
      this.pose.C[1] - this.lastKf.C[1],
      this.pose.C[2] - this.lastKf.C[2],
    );
    for (const t of this.tracks) {
      if (!t.born && t.seen >= 3) {
        const rayC = normRay(t.u, t.v);
        const rayW = mulVec(this.pose.R, rayC);
        t.bdx = rayW[0];
        t.bdy = rayW[1];
        t.bdz = rayW[2];
        t.bCx = this.pose.C[0];
        t.bCy = this.pose.C[1];
        t.bCz = this.pose.C[2];
        t.bx = (t.u - CX) / FX;
        t.by = (t.v - CY) / FY;
        t.born = true;
      }
      if (!t.born) continue;
      const base = Math.hypot(this.pose.C[0] - t.bCx, this.pose.C[1] - t.bCy, this.pose.C[2] - t.bCz);
      if (base < 0.025) continue;
      const rayC = normRay(t.u, t.v);
      const rayW = mulVec(this.pose.R, rayC);
      const p = triangulate([t.bCx, t.bCy, t.bCz], [t.bdx, t.bdy, t.bdz], this.pose.C, rayW);
      if (!p) continue;
      const cam = worldToCam(this.pose, p);
      if (cam[2] < 0.3 || cam[2] > 8) continue;
      t.Z = t.conf === 0 ? cam[2] : t.Z * 0.65 + cam[2] * 0.35;
      t.conf += 1;
      this.upsertSplat(t, p);
    }
    if (moved > 0.05) this.lastKf = clonePose(this.pose);
  }

  private upsertSplat(t: Track, p: Vec3): void {
    const rgba = this.sample(t.u, t.v);
    const rad = Math.min(0.22, Math.max(0.02, (7 / FX) * t.Z));
    if (t.gi >= 0 && t.gi < this.map.count) {
      const i = t.gi;
      this.map.x[i] += (p[0] - this.map.x[i]) * 0.4;
      this.map.y[i] += (p[1] - this.map.y[i]) * 0.4;
      this.map.z[i] += (p[2] - this.map.z[i]) * 0.4;
      this.map.r[i] += (rgba[0] - this.map.r[i]) * 0.2;
      this.map.g[i] += (rgba[1] - this.map.g[i]) * 0.2;
      this.map.b[i] += (rgba[2] - this.map.b[i]) * 0.2;
      this.map.a[i] = Math.min(0.9, this.map.a[i] + 0.04);
      this.map.rad[i] = this.map.rad[i] * 0.8 + rad * 0.2;
      return;
    }
    const i = this.spawn(p[0], p[1], p[2], rgba[0], rgba[1], rgba[2], 0.62, rad);
    if (i >= 0) t.gi = i;
  }

  private densify(): void {
    if (this.map.count >= MAX_SPLATS - 2) return;
    let added = 0;
    const offs = [-8, 0, 8];
    for (const t of this.tracks) {
      if (t.conf < 4 || added > 160) break;
      for (const oy of offs) {
        for (const ox of offs) {
          if (ox === 0 && oy === 0) continue;
          const u = t.u + ox;
          const v = t.v + oy;
          if (u < 2 || v < 2 || u >= PROC_W - 2 || v >= PROC_H - 2) continue;
          const x = (u - CX) / FX;
          const y = (v - CY) / FY;
          const p = camToWorld(this.pose, [x * t.Z, y * t.Z, t.Z]);
          if (this.occupied(p[0], p[1], p[2])) continue;
          const rgba = this.sample(u, v);
          const rad = Math.min(0.18, Math.max(0.025, (6 / FX) * t.Z));
          const i = this.spawn(p[0], p[1], p[2], rgba[0], rgba[1], rgba[2], 0.5, rad);
          if (i >= 0) added += 1;
        }
      }
    }
  }

  private occupied(x: number, y: number, z: number): boolean {
    const q = 0.06;
    const k = `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
    if (this.hash.has(k)) return true;
    this.hash.set(k, 1);
    return false;
  }

  private spawn(x: number, y: number, z: number, r: number, g: number, b: number, a: number, rad: number): number {
    if (this.map.count >= MAX_SPLATS) return -1;
    if (this.occupied(x, y, z) && a > 0.55) {
      /* anchor points still need a home; occupied() already inserted the key */
    }
    const i = this.map.count++;
    this.map.x[i] = x;
    this.map.y[i] = y;
    this.map.z[i] = z;
    this.map.r[i] = r;
    this.map.g[i] = g;
    this.map.b[i] = b;
    this.map.a[i] = a;
    this.map.rad[i] = rad;
    return i;
  }

  private sample(u: number, v: number): [number, number, number] {
    const data = this.image?.data;
    if (!data) return [0.5, 0.5, 0.5];
    const x = Math.max(0, Math.min(PROC_W - 1, Math.round(u)));
    const y = Math.max(0, Math.min(PROC_H - 1, Math.round(v)));
    const o = (y * PROC_W + x) * 4;
    return [data[o] / 255, data[o + 1] / 255, data[o + 2] / 255];
  }

  private drawView(): void {
    const canvas = this.viewCanvas;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const phase = this.snap.phase;
    if (phase !== "live" && phase !== "demo") return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(canvas.clientHeight * dpr));
    if (w < 4 || h < 4) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.imageSmoothingEnabled = true;
    if (this.proc) ctx.drawImage(this.proc, 0, 0, w, h);
    ctx.lineWidth = Math.max(1, dpr);
    for (const t of this.tracks) {
      const x = (t.u / PROC_W) * w;
      const y = (t.v / PROC_H) * h;
      ctx.strokeStyle = t.conf > 1 ? "rgba(244,244,245,0.9)" : "rgba(244,244,245,0.45)";
      ctx.strokeRect(x - 3, y - 3, 6, 6);
    }
  }

  private drawMap(): void {
    if (!this.mapCanvas || !this.webglOk) return;
    const pose = this.cameraPose();
    this.renderer.draw(this.mapCanvas, this.map, pose, this.snap.phase === "standby" ? [] : this.path, this.snap.splatScale);
  }

  private cameraPose(): Pose {
    if (this.snap.view === "follow" && (this.snap.phase === "live" || this.snap.phase === "demo")) {
      return this.pose;
    }
    return orbitPose(this.centroid(), this.dist, this.yaw, this.pitch);
  }

  private centroid(): Vec3 {
    const n = this.map.count;
    if (n < 8 || this.snap.phase === "standby") return [0, 0.25, 2.15];
    let x = 0;
    let y = 0;
    let z = 0;
    let c = 0;
    const step = Math.max(1, Math.floor(n / 800));
    for (let i = 0; i < n; i += step) {
      x += this.map.x[i];
      y += this.map.y[i];
      z += this.map.z[i];
      c += 1;
    }
    return [x / c, y / c, z / c];
  }

  private publish(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastPub < 200) return;
    this.lastPub = now;
    const yawDeg = (yawOf(this.pose) * 180) / Math.PI;
    let message = this.snap.message;
    if (this.map.count > 80 && (this.snap.phase === "live" || this.snap.phase === "demo")) {
      if (message.startsWith("Move slowly") || message.startsWith("Synthetic")) {
        message =
          this.snap.phase === "demo"
            ? "Map is filling in. Drag it to orbit, or switch to Follow."
            : "Map is growing. Drag to orbit, and keep panning slowly.";
      }
    }
    const next: Snap = {
      ...this.snap,
      message,
      splats: this.map.count,
      tracks: this.tracks.length,
      fps: this.fps,
      meters: this.meters,
      lock: this.lock,
      detected: this.detected,
      inliers: this.inliers,
      lifted: this.lifted,
      x: this.pose.C[0],
      y: this.pose.C[1],
      z: this.pose.C[2],
      yaw: yawDeg,
    };
    this.snap = next;
    for (const fn of this.listeners) fn(next);
  }

  sitrep(): Sitrep {
    const n = this.map.count;
    const stride = Math.max(1, Math.ceil(n / 1200));
    const cloud: SitrepPoint[] = [];
    for (let i = 0; i < n; i += stride) {
      cloud.push({
        x: round4(this.map.x[i]),
        y: round4(this.map.y[i]),
        z: round4(this.map.z[i]),
        r: round3(this.map.r[i]),
        g: round3(this.map.g[i]),
        b: round3(this.map.b[i]),
      });
    }
    return {
      schema: "glic-live.sitrep.v1",
      capturedAt: new Date().toISOString(),
      phase: this.snap.phase,
      pose: {
        x: round4(this.pose.C[0]),
        y: round4(this.pose.C[1]),
        z: round4(this.pose.C[2]),
        yawDeg: round3(this.snap.yaw),
      },
      pathMeters: round4(this.meters),
      lock: round3(this.lock),
      tracks: this.tracks.length,
      detected: this.detected,
      inliers: this.inliers,
      lifted: this.lifted,
      splats: n,
      splatStride: stride,
      path: this.path.map((p) => ({ x: round4(p[0]), y: round4(p[1]), z: round4(p[2]) })),
      cloud,
    };
  }

  mapPng(): string | null {
    if (!this.mapCanvas || !this.webglOk) return null;
    try {
      return this.mapCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }
}

export type SitrepPoint = {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
};

export type Sitrep = {
  schema: "glic-live.sitrep.v1";
  capturedAt: string;
  phase: Phase;
  pose: { x: number; y: number; z: number; yawDeg: number };
  pathMeters: number;
  lock: number;
  tracks: number;
  detected: number;
  inliers: number;
  lifted: number;
  splats: number;
  splatStride: number;
  path: { x: number; y: number; z: number }[];
  cloud: SitrepPoint[];
};

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
