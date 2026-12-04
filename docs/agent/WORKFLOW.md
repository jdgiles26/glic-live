# Workflow

How an agent should take a change from a sentence to something that can be merged.

## 1. Triage

Decide which row of the table in [AGENTS.md](AGENTS.md) you are in. If the request crosses two rows (a new pose gate *and* a new button), do the math first, prove it, then the button.

Reject work that needs a sensor this repo does not have. The answer is a documented limit, not a fake LiDAR packet.

## 2. Contract

Before editing, write four lines for yourself:

- Input that changes (pixel flow, a threshold, a button).
- Output a person can see (a count, the map, a file).
- Invariant you will not break (see AGENTS.md).
- How you will know it failed (scan freezes, lock stuck at 0, sitrep missing `schema`).

If you cannot name the failure, you do not understand the change yet.

## 3. Implement

- Read the function you are about to call. The names are short on purpose; the comments in `pose.ts` around the interaction matrix are the spec.
- Keep allocations out of the per-corner loops. The detect loop already walks every other pixel.
- Viewer state comes from `Snap`. Add a field there instead of a second store.
- Controls that are not the primary action live in the Method sheet or the quiet tool row. One primary button: Open camera, or Stop.

## 4. Verify

From a clean checkout:

```bash
npm test
npm run typecheck
npm run build
```

Then, in the running app:

1. **Watch a scan.** Within a few seconds Detect, Track, Pose, and Lift are not all dashes, and Splats climbs past the standby seed.
2. Drag the map. Orbit yaw and pitch respond. Pinch or wheel changes distance.
3. Switch Follow, then Orbit. Follow should ride the scan camera; Orbit should not jump the session.
4. Stop. The map remains and the phase reads Paused.
5. Open Method. Move splat size. Export JSON and confirm `schema` is `glic-live.sitrep.v1` and `cloud.length` is at most about 1,200.
6. Reset returns to the standby field.

Camera check when you touched `openCamera` or the facing toggle: deny permission and confirm the error copy still offers the scan.

## 5. Review

Walk [REVIEW.md](REVIEW.md). Update the technique note if a threshold, schema, or stage order changed. Do not add a second README.

## 6. Hand-off

The commit message says what changed in the pipeline, not “polish” or “update UI”. Example: `Reject pose updates when median flow exceeds 14 px`.

Do not commit `node_modules`, `dist`, or frames from a real camera.
