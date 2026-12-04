# Tracking

`src/gaussian/flow.ts`. No DOM. The engine hands it two grayscale frames and a `Track[]` that this module mutates.

## Frame

The engine draws the camera, or `renderSynthetic`, into a 192×108 buffer and converts it with `grayFromRgba` (Rec. 601 luma). Intrinsics assume a 64° horizontal field of view:

- `FX = FY = (PROC_W / 2) / tan(HFOV / 2)`
- principal point at the center

If you change width, height, or field of view, change them together. Pose and triangulation consume `normRay`, which uses these constants.

## Detect

`detectFeatures` wants at most `maxTracks` (the engine passes 150).

- The image is tiled into 12 px cells. A cell that already holds a track is skipped.
- Every other pixel, inset by 4, gets a 3×3 structure tensor. The score is the smaller eigenvalue of that tensor (Shi–Tomasi).
- A cell keeps its best score. Scores under 28 are dropped.

This is a corner detector, not a blob detector. Low-texture walls will not fill in until a nearby corner has depth and `densify` paints around it.

## Track

`trackFeatures` is pyramidal Lucas–Kanade with one extra level (half resolution, box downsample):

1. Copy `u,v` into `pu,pv` so the pose stage can see the flow.
2. Solve coarse, then fine. If fine fails, retry fine at the coarse prediction.
3. Track backward. If the return trip misses the start by more than 2.6 px, the track is dropped.
4. Compact the array. Dropped tracks do not linger.

`seen` increments only on a successful step. Pose ignores tracks with `seen < 2` via `flowPoints`.

## When to touch this

Change the score floor or the cell size when the scan under-tracks a textured room or over-tracks noise. Say which. Do not “fix” a pose drift bug by spawning more corners until you have looked at inliers in `estimateMotion`.
