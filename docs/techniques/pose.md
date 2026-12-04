# Pose

`src/gaussian/pose.ts` and `LiveMapper.estimateMotion` in `engine.ts`.

## Model

A pose is a camera center `C` and a camera-to-world rotation `R` (row-major). Camera axes: X right, Y down, Z forward. `yawOf` is `atan2(R[2], R[8])`, the forward vector’s yaw.

`integratePose(pose, omega, trans)` applies translation in the camera frame (`R * trans` added to `C`) and rotation on the right (`R ← R * exp([ω]×)`). `omega` and `trans` are one processing step, not a rate. The engine clamps them (`0.08` rad and `0.09` units) after a successful fit so one bad frame cannot fling the camera.

## Fit

`fitCameraVelocity` stacks the Chaumette interaction matrix. For a point with normalized image coordinates `(x, y)`, depth `Z`, and flow `(vx, vy)`:

```text
vx = (-1/Z) tx + (x/Z) tz + x y ωx + (-1 - x²) ωy + y ωz
vy = (-1/Z) ty + (y/Z) tz + (1 + y²) ωx - x y ωy - x ωz
```

The normal equations are 6×6 with a `1e-6` ridge. `solveN` is Gaussian elimination. Fewer than 8 points returns null.

One outlier pass: residual against the first fit, gate at `max(1e-4, 2.5 × median)`, refit on inliers if at least 8 remain. The returned `inliers` and `total` are what the UI calls Pose and what Lock divides.

## Gates in the engine

`estimateMotion` refuses to integrate in three cases:

| Condition | Lock | Why |
|---|---|---|
| Fewer than 12 flow points | 0 | Not enough for a stable 6-DoF fit |
| Median pixel flow under 0.45 | high, no motion | Holding still should not random-walk |
| Median pixel flow over 14 | 0.2, no motion | Blur or a dropped frame |

Below an inlier ratio of `0.42` the fit is kept for the Lock number and not integrated.

Optional gyro: if the user allowed motion, `rotationRate` is integrated between frames and subtracted from flow with the rotational half of the interaction matrix before the solve. It is then added back onto `omega`. No accelerometer. No bias estimate. If the event has no `rotationRate`, the control flips to unavailable.

## Triangulation

`triangulate(c1, d1, c2, d2)` is the midpoint of two world rays. It returns null when:

- the rays are nearly parallel (`|1 - b²| < 1e-6`)
- either intersection is closer than 0.2 along its ray
- the gap between the two closest points is larger than `max(0.08, 0.08 × depth)`

`liftTracks` also rejects camera-frame depths outside `[0.3, 8]`. A track’s depth is a blend: the first hit replaces `Z`, later hits are `0.65` old + `0.35` new.

Birth happens once `seen >= 3`. The birth ray and the birth camera center stay on the track and are the first ray of the pair. The baseline must be at least `0.025` before a solve is attempted.

## Tests

`pose.test.ts` locks the identity solve, a singular rejection, a pure forward step, a two-view point at z = 2, and a behind-camera rejection. Extend that file when you change `triangulate` or `solve3`. The 6×6 fitter is covered only by the scan in the viewer; if you change the interaction rows, add a synthetic `FlowPoint` test with a known twist.
