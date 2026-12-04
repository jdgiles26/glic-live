# Agent contract

You are editing GLIC Live, a browser monocular mapper. Read this file, then the technique note for the code you will change. The product voice is specific and plain. Do not market it as Gaussian-LIC, LiDAR SLAM, or a trained radiance field.

## Invariants

- Camera frame is X right, Y down, Z forward. `Pose.R` is camera-to-world, row-major. `Pose.C` is the camera center in world.
- Processing resolution stays 192×108 unless `flow.ts` intrinsics (`FX`, `FY`, `CX`, `CY`, `HFOV`) move with it, in the same change.
- Track lifetime, pose fit, and splat insert stay in that order inside `captureAndTrack`.
- `flow.ts` and `pose.ts` stay free of DOM, WebGL, and React.
- Sitrep schema is `glic-live.sitrep.v1`. Adding a field is fine. Renaming or removing one needs a new schema string and a note in `docs/techniques/map.md`.
- The viewer must still run with no camera. **Watch a scan** is the fallback and the demo.
- No network, no accounts, no analytics, no persisted personal video.

## Where to edit

| Task | File | Do not also edit |
|---|---|---|
| Corner score, window, pyramid | `src/gaussian/flow.ts` | renderer |
| Velocity model, triangulation gate | `src/gaussian/pose.ts` | React |
| When a splat is born, caps, priors | `src/gaussian/engine.ts` | shader, unless the attribute layout changes |
| Draw order, splat shader | `src/gaussian/renderer.ts` | pose math |
| Labels, sheet, keys | `src/view/live-app.tsx` and `src/styles.css` | tracker thresholds |

One concern per change. If a threshold moves, say the old value, the new value, and what failure it targets.

## Loop

1. Read [WORKFLOW.md](WORKFLOW.md) and the matching file under `docs/techniques/`.
2. State the contract you will keep, in a sentence, before editing.
3. Implement. Match the existing style: no new framework, no new color, no comments that restate the code.
4. Verify with the commands in WORKFLOW. A typecheck pass is not a working map.
5. Review against [REVIEW.md](REVIEW.md). If a check fails, fix it. Do not weaken the check.

## Honesty rules

- Say “monocular” and “stand-in” when describing the system.
- Depth is up to scale. Do not print units as if they were surveyed, except the path figure the UI already labels in meters as an integrated guess.
- If a change makes the synthetic room diverge or freeze, that is a failed change even if the tests stay green.

## Tests

`src/gaussian/pose.test.ts` covers the linear solve, a forward step, and triangulation in front of and behind the camera. Add a case when you change a rejection rule. Do not delete a rejection test to make a looser gate pass.
