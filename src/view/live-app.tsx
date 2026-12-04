import { Camera, Download, FlipHorizontal, Pause, Play, RotateCcw, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { INITIAL_SNAP, LiveMapper, type Snap, type ViewMode } from "@/gaussian/engine";

export function LiveApp() {
  const mapRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef<LiveMapper | null>(null);
  const runningRef = useRef(false);
  const [snap, setSnap] = useState<Snap>(INITIAL_SNAP);
  const [brief, setBrief] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    const view = viewRef.current;
    const video = videoRef.current;
    if (!map || !view || !video) return;
    const engine = new LiveMapper();
    engineRef.current = engine;
    engine.mount(map, view, video);
    const unsub = engine.subscribe(setSnap);
    return () => {
      unsub();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const engine = engineRef.current;
      if (e.key === "Escape") {
        setBrief(false);
        return;
      }
      if (e.key === "m" || e.key === "M") {
        setBrief((open) => !open);
        return;
      }
      if (!engine) return;
      if (e.key === " ") {
        e.preventDefault();
        if (runningRef.current) engine.stop();
        else engine.startDemo();
      } else if (e.key === "c" || e.key === "C") {
        void engine.openCamera();
      } else if (e.key === "1") engine.setView("split");
      else if (e.key === "2") engine.setView("follow");
      else if (e.key === "3") engine.setView("orbit");
      else if (e.key === "r" || e.key === "R") engine.reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const running = snap.phase === "live" || snap.phase === "demo" || snap.phase === "starting";
  runningRef.current = snap.phase === "live" || snap.phase === "demo";
  const showView = snap.phase === "live" || snap.phase === "demo";

  function saveJson() {
    const engine = engineRef.current;
    if (!engine) return;
    const body = JSON.stringify(engine.sitrep(), null, 2);
    const href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    download(`glic-live-${fileStamp()}.json`, href);
    URL.revokeObjectURL(href);
    setNotice("Sitrep saved. The cloud is decimated so the file stays small.");
  }

  function savePng() {
    const href = engineRef.current?.mapPng();
    if (!href) {
      setNotice("The map frame was not ready.");
      return;
    }
    download(`glic-live-${fileStamp()}.png`, href);
    setNotice("Map frame saved.");
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <Mark />
          <div>
            <h1>GLIC Live</h1>
            <p>Gaussian map from the camera</p>
          </div>
        </div>
        <div className="pill">
          <span className={snap.phase === "live" || snap.phase === "demo" ? "dot on" : "dot"} />
          {label(snap.phase)}
        </div>
      </header>

      <section className={snap.view === "split" && showView ? "stage split" : "stage"} aria-label="Gaussian map">
        <canvas ref={mapRef} className="map" />
        <div className="view-wrap" style={{ display: showView ? undefined : "none" }}>
          <canvas ref={viewRef} />
          <span>{snap.phase === "demo" ? "Scan" : "Camera"}</span>
        </div>
        <p className="hint">{snap.message}</p>
        <ol className="pipe" aria-label="Pipeline">
          <Pipe name="Detect" value={showView ? snap.detected : null} />
          <Pipe name="Track" value={showView ? snap.tracks : null} />
          <Pipe name="Pose" value={showView ? snap.inliers : null} />
          <Pipe name="Lift" value={showView ? snap.lifted : null} />
        </ol>
      </section>

      <video ref={videoRef} className="video-sink" playsInline muted autoPlay />

      <section className="dock" aria-label="Controls">
        <div className="row">
          {running ? (
            <button type="button" className="btn primary" onClick={() => engineRef.current?.stop()}>
              <Pause size={18} strokeWidth={1.75} />
              Stop
            </button>
          ) : (
            <>
              <button type="button" className="btn primary" onClick={() => void engineRef.current?.openCamera()}>
                <Camera size={18} strokeWidth={1.75} />
                Open camera
              </button>
              <button type="button" className="btn ghost" onClick={() => engineRef.current?.startDemo()}>
                <Play size={18} strokeWidth={1.75} />
                Watch a scan
              </button>
            </>
          )}
        </div>

        <div className="seg" role="group" aria-label="View">
          <ViewButton current={snap.view} id="split" label="Split" onPick={(view) => engineRef.current?.setView(view)} />
          <ViewButton current={snap.view} id="follow" label="Follow" onPick={(view) => engineRef.current?.setView(view)} />
          <ViewButton current={snap.view} id="orbit" label="Orbit" onPick={(view) => engineRef.current?.setView(view)} />
        </div>

        <div className="stats">
          <div className="stat">
            <b>{snap.splats.toLocaleString("en-US")}</b>
            <span>Splats</span>
          </div>
          <div className="stat">
            <b>{showView ? snap.tracks : "—"}</b>
            <span>Tracks</span>
          </div>
          <div className="stat">
            <b>{snap.fps > 0 ? Math.round(snap.fps) : "—"}</b>
            <span>Fps</span>
          </div>
          <div className="stat">
            <b>{showView ? `${Math.round(snap.lock * 100)}%` : "—"}</b>
            <span>Lock</span>
          </div>
        </div>

        <p className="pose">
          x {snap.x.toFixed(2)}&nbsp;&nbsp;y {snap.y.toFixed(2)}&nbsp;&nbsp;z {snap.z.toFixed(2)}
          &nbsp;&nbsp;yaw {snap.yaw.toFixed(0)}°&nbsp;&nbsp;path {snap.meters.toFixed(2)} m
        </p>

        <div className="tools">
          <button type="button" className="btn quiet" onClick={() => void engineRef.current?.flipCamera()}>
            <FlipHorizontal size={15} strokeWidth={1.75} />
            {snap.facing === "environment" ? "Rear" : "Front"}
          </button>
          <button
            type="button"
            className="btn quiet"
            aria-pressed={snap.imu === "on"}
            onClick={() => void engineRef.current?.enableMotion()}
          >
            <Smartphone size={15} strokeWidth={1.75} />
            {snap.imu === "on" ? "Motion on" : snap.imu === "denied" ? "Motion blocked" : "Use motion"}
          </button>
          <button type="button" className="btn quiet" aria-pressed={snap.floor} onClick={() => engineRef.current?.setFloor(!snap.floor)}>
            Floor prior
          </button>
          <button type="button" className="btn quiet" aria-expanded={brief} onClick={() => setBrief(true)}>
            Method
          </button>
          <button type="button" className="btn quiet" onClick={() => engineRef.current?.reset()}>
            <RotateCcw size={15} strokeWidth={1.75} />
            Reset
          </button>
        </div>
      </section>

      {brief ? (
        <div className="sheet-back" onClick={() => setBrief(false)}>
          <div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="brief-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-head">
              <h2 id="brief-title">Method</h2>
              <button type="button" className="btn quiet icon" onClick={() => setBrief(false)} aria-label="Close">
                <X size={16} strokeWidth={1.75} />
              </button>
            </div>
            <p className="sheet-lead">
              A monocular stand-in for Gaussian-LIC. The lab system fuses LiDAR, inertial, and camera on a GPU.
              Here parallax replaces the laser. Phone rotation is used only if you allow motion.
            </p>
            <ol className="steps">
              <li>
                <b>Detect</b>
                <span>Shi–Tomasi corners on a 192×108 frame, one per 12 px cell. New this tick: {snap.detected}.</span>
              </li>
              <li>
                <b>Track</b>
                <span>Two-level Lucas–Kanade with a forward-backward check. Live tracks: {snap.tracks}.</span>
              </li>
              <li>
                <b>Pose</b>
                <span>Six-degree velocity from the image Jacobian, one outlier trim. Inliers: {snap.inliers}.</span>
              </li>
              <li>
                <b>Lift</b>
                <span>Midpoint triangulation, then an isotropic splat. Locked tracks: {snap.lifted}.</span>
              </li>
            </ol>
            <label className="scale">
              <span>Splat size {snap.splatScale.toFixed(2)}</span>
              <input
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                value={snap.splatScale}
                onChange={(e) => engineRef.current?.setSplatScale(Number(e.target.value))}
              />
            </label>
            <div className="row">
              <button type="button" className="btn ghost" onClick={saveJson}>
                <Download size={16} strokeWidth={1.75} />
                Sitrep JSON
              </button>
              <button type="button" className="btn ghost" onClick={savePng}>
                <Download size={16} strokeWidth={1.75} />
                Map PNG
              </button>
            </div>
            {notice ? <p className="notice">{notice}</p> : null}
            <p className="keys">
              Space scan or stop · C camera · 1 split · 2 follow · 3 orbit · R reset · M method
            </p>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function Pipe({ name, value }: { name: string; value: number | null }) {
  return (
    <li>
      <span>{name}</span>
      <b>{value == null ? "—" : value.toLocaleString("en-US")}</b>
    </li>
  );
}

function ViewButton({
  current,
  id,
  label,
  onPick,
}: {
  current: ViewMode;
  id: ViewMode;
  label: string;
  onPick: (view: ViewMode) => void;
}) {
  return (
    <button type="button" aria-pressed={current === id} onClick={() => onPick(id)}>
      {label}
    </button>
  );
}

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <ellipse cx="8" cy="13" rx="6" ry="4" fill="currentColor" opacity="0.28" />
      <ellipse cx="13" cy="9" rx="5" ry="3.4" fill="currentColor" opacity="0.55" />
      <ellipse cx="12.5" cy="13.5" rx="2.7" ry="2" fill="currentColor" />
    </svg>
  );
}

function label(phase: Snap["phase"]): string {
  switch (phase) {
    case "live":
      return "Live";
    case "demo":
      return "Scan";
    case "starting":
      return "Starting";
    case "review":
      return "Paused";
    case "error":
      return "Camera";
    default:
      return "Standby";
  }
}

function download(name: string, href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function fileStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}
