# Review

Use this before calling a change done. A no is a fix, not a follow-up issue, unless it needs a sensor this repo cannot have.

## Product

- [ ] A person who has never read the paper can start a scan and orbit a map.
- [ ] Copy still says this is monocular, and still points at Gaussian-LIC as prior work rather than as this codebase.
- [ ] No camera is not a dead end. The scan runs the same `captureAndTrack` path.
- [ ] Primary actions are still reachable with a thumb. Quiet tools may wrap. Nothing scrolls sideways.
- [ ] Keys still match the line in the Method sheet.

## Pipeline

- [ ] Detect runs on the grayscale frame, not on the color buffer.
- [ ] A failed forward-backward check drops the track instead of teleporting it.
- [ ] Pose does not integrate when the inlier ratio is under the gate in `estimateMotion`.
- [ ] A point behind the camera, or with a ray gap over the gate, does not become a splat.
- [ ] `MAX_SPLATS` is still enforced in `spawn`.
- [ ] Standby still draws a seed field so the first screen is not an empty canvas.

## Contract

- [ ] `npm test` passes, including any new rejection case.
- [ ] `npm run typecheck` and `npm run build` pass.
- [ ] Sitrep still starts with `glic-live.sitrep.v1`, or the schema string and `docs/techniques/map.md` moved together.
- [ ] No new dependency for a one-off helper.
- [ ] No fetch, websocket, or storage of the camera image.

## Diff hygiene

- [ ] The diff does not reformat unrelated files.
- [ ] Numbers that changed are named in the technique note (old, new, why).
- [ ] The viewer and the tracker were not restyled in the same change unless the request was visual.
