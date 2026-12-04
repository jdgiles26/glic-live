# Map

`src/gaussian/renderer.ts`, plus `upsertSplat`, `densify`, and `spawn` in `engine.ts`.

## What a splat is here

A splat is a colored, isotropic screen-space Gaussian. Attributes per point: world `x,y,z`, color `r,g,b`, opacity `a`, radius `rad`. There is no quaternion, no anisotropic covariance, and no photometric loss. Drawing projects the point, expands a quad by `rad * splatScale`, and evaluates `exp(-0.5 r²)` in the fragment shader. Premultiplied alpha, back-to-front by camera depth.

That is why this README does not say “3D Gaussian Splatting” as a method name. The picture can look soft and photo-like. It is not a trained radiance field. Gaussian-LIC initializes Gaussians from LiDAR and optimizes them. This map never does.

Cap is `MAX_SPLATS` (8000). `spawn` returns -1 at the cap. `occupied` hashes a 6 cm cell so densify does not stack copies. The first insert into an empty cell is the one that claims it.

## How points arrive

1. A triangulated track calls `upsertSplat`. If it already owns an index, position lerps by 0.4, color by 0.2, opacity climbs toward 0.9, radius lerps by 0.2. Radius is about `7/FX * Z`, clamped to `[0.02, 0.22]`.
2. Every third processed frame, `densify` samples a 3×3 neighborhood (±8 px) around tracks with `conf >= 4`, at that track’s depth, and spawns until 160 new points or the cap.

Color is the source pixel at the feature, not a baked texture.

Standby calls `seedStandby` so the opening view is a small field, not a blank viewport. `reset` rebuilds that seed. A live session starts from an empty map.

## Camera views

- **Follow** uses the tracking pose while a session is live.
- **Orbit** and **Split** use `orbitPose` around the cloud centroid. Drag yaws and pitches. Wheel and pinch set distance in `[0.35, 14]`.
- Split shows the tracked image on the side (or above, on a narrow screen) with the feature boxes.

The path polyline is the camera center, sampled when it moves more than 2 cm, capped at 700 points. It is hidden in standby.

## Sitrep v1

`LiveMapper.sitrep()` returns JSON:

```json
{
  "schema": "glic-live.sitrep.v1",
  "capturedAt": "ISO-8601",
  "phase": "standby | starting | live | demo | review | error",
  "pose": { "x": 0, "y": 0, "z": 0, "yawDeg": 0 },
  "pathMeters": 0,
  "lock": 0,
  "tracks": 0,
  "detected": 0,
  "inliers": 0,
  "lifted": 0,
  "splats": 0,
  "splatStride": 1,
  "path": [{ "x": 0, "y": 0, "z": 0 }],
  "cloud": [{ "x": 0, "y": 0, "z": 0, "r": 0, "g": 0, "b": 0 }]
}
```

`cloud` keeps at most about 1,200 points. `splatStride` is the step. Consumers must not treat `cloud.length` as the splat count; `splats` is the count. Coordinates are rounded to 1e-4, colors to 1e-3.

`mapPng()` reads the canvas as PNG. The WebGL context is created with `preserveDrawingBuffer: true` for that reason. Do not turn it off unless export is removed in the same change.

Schema changes:

- New optional field: keep `glic-live.sitrep.v1` and document it here.
- Removed or renamed field: bump to `v2` and keep a reader note for v1.

## Floor prior

`initDepth` is only a seed for a new track’s `Z`. With the floor prior on, pixels below the horizon get a depth from the row (`1.05 / y`, clamped). It is not a ground-plane fit. The tool toggles it for the next seeds; it does not rebuild the map.
