# GLIC Live

Monocular Gaussian map in the browser. A camera (or a built-in scan) is tracked, posed, and lifted into a live splat field you can orbit.

This is an independent stand-in for the *idea* in [Gaussian-LIC](https://arxiv.org/abs/2404.06926) (Lang et al., Zhejiang University, arXiv:2404.06926). It is not that system, not a port of [APRIL-ZJU/Gaussian-LIC](https://github.com/APRIL-ZJU/Gaussian-LIC), and it does not use LiDAR. Pose comes from image motion. Splats are colored point ellipses, not an optimized 3D Gaussian radiance field.

## Bottom line

| | |
|---|---|
| Input | Rear camera, or the synthetic room scan |
| Tracker | Shi–Tomasi corners, pyramidal Lucas–Kanade |
| Pose | 6-DoF velocity from the interaction matrix, optional phone gyro |
| Map | Isotropic splats, 8,000 cap, drawn in WebGL2 |
| Out | On-screen map, sitrep JSON, map PNG |

Open the app, choose **Watch a scan** if you have no camera, and drag the map. **Method** explains the four stages with the live counts.

## Run

Node 22.

```bash
npm install
npm test
npm run dev
```

Production check:

```bash
npm run typecheck
npm run build
npm run preview
```

The camera needs a secure context (`https` or `localhost`). If permission is denied, the scan path uses the same tracker.

## Layout

```text
src/gaussian/flow.ts       corners and Lucas–Kanade
src/gaussian/pose.ts       camera model, velocity, triangulation
src/gaussian/engine.ts     session loop, sitrep export
src/gaussian/renderer.ts   WebGL2 splat field
src/gaussian/synthetic.ts  the built-in room
src/view/live-app.tsx      viewer
docs/techniques/           what the math is doing
docs/agent/                how an agent should change it
docs/agent/AGENTS.md       operating contract
```

Pure math stays in `flow.ts` and `pose.ts`. Those files do not touch the DOM. `engine.ts` owns the frame loop. `renderer.ts` only draws.

## Pipeline

Each processed frame (about 14 Hz, 192×108, 64° horizontal field of view):

1. **Detect.** Minimum-eigenvalue corners, one survivor per 12 px cell.
2. **Track.** Half-resolution guess, full-resolution Lucas–Kanade, forward-backward gate at 2.6 px.
3. **Pose.** Flow is stacked into the Chaumette interaction matrix and solved for translation and rotation. One median trim rejects outliers. Motion is rejected when the image barely moves or when it blurs. Optional `devicemotion` rotation is removed from the flow before the solve.
4. **Lift.** A track is born after it is seen, then midpoint-triangulated against its birth ray. The color at that pixel becomes a splat. Every third step, confident tracks densify their neighborhood.

The strip under the map is those four counts: new corners, live tracks, pose inliers, triangulated tracks. Lock is the inlier ratio.

Scale is monocular. The floor prior only guesses a starting depth from the image row. Path length is integrated translation, not a surveyed meter.

## Sitrep

**Method → Sitrep JSON** writes `glic-live.sitrep.v1`:

- pose, path, lock, and the four stage counts
- a decimated cloud (at most about 1,200 points) with `splatStride` so a reader can tell it is not the full field

**Map PNG** is the current WebGL frame. The context keeps the drawing buffer so the export is not blank.

Do not break the schema name without a version bump and a note in `docs/techniques/map.md`.

## Agent workflow

Read [docs/agent/AGENTS.md](docs/agent/AGENTS.md) before editing. The short version:

1. Read the technique note for the file you will touch.
2. Write down what must stay true (frame size, camera axes, sitrep schema, “no LiDAR” wording).
3. Change the smallest surface. Do not mix a renderer change into a pose change.
4. `npm test`, `npm run typecheck`, `npm run build`.
5. Run **Watch a scan**. Counts on the strip should move, the map should fill, orbit should still drag.
6. Check the list in [docs/agent/REVIEW.md](docs/agent/REVIEW.md).

Technique notes:

- [Tracking](docs/techniques/tracking.md)
- [Pose](docs/techniques/pose.md)
- [Map](docs/techniques/map.md)
- [Workflow](docs/agent/WORKFLOW.md)

## Keys

Space starts or stops a scan. C opens the camera. 1 / 2 / 3 are Split, Follow, Orbit. R resets. M opens Method. Esc closes it.

## What this will not do

- No LiDAR, no inertial navigation solution, no bundle adjustment, no differentiable splat training.
- No accounts, no network calls, no uploaded frames.
- No claim that the path is metric or that the picture is a trained Gaussian Splatting render.

## License

MIT. See [LICENSE](LICENSE). Gaussian-LIC is cited as prior work and remains under its own license.
