import assert from "node:assert/strict";
import { test } from "node:test";
import { identityPose, integratePose, solve3, triangulate, yawOf, type Vec3 } from "./pose.ts";

test("solve3 recovers an identity system", () => {
  const A = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const b = new Float64Array([2, -3, 0.5]);
  const x = solve3(A, b);
  assert.ok(x);
  assert.equal(x[0], 2);
  assert.equal(x[1], -3);
  assert.equal(x[2], 0.5);
});

test("solve3 returns null on a singular matrix", () => {
  const A = new Float64Array([1, 2, 3, 2, 4, 6, 0, 0, 1]);
  const b = new Float64Array([1, 2, 3]);
  assert.equal(solve3(A, b), null);
});

test("integratePose walks the camera forward in world", () => {
  const pose = identityPose();
  integratePose(pose, [0, 0, 0], [0, 0, 0.2]);
  assert.ok(Math.abs(pose.C[2] - 0.2) < 1e-9);
  assert.equal(pose.C[0], 0);
  assert.equal(yawOf(pose), 0);
});

test("triangulate meets two rays on a point in front", () => {
  const d2 = unit([-0.4, 0, 2]);
  const p = triangulate([0, 0, 0], [0, 0, 1], [0.4, 0, 0], d2);
  assert.ok(p);
  assert.ok(Math.abs(p[0]) < 0.05, `x ${p[0]}`);
  assert.ok(Math.abs(p[1]) < 1e-6);
  assert.ok(Math.abs(p[2] - 2) < 0.05, `z ${p[2]}`);
});

test("triangulate rejects a ray pair behind the cameras", () => {
  const p = triangulate([0, 0, 0], [0, 0, -1], [0.4, 0, 0], [0, 0, -1]);
  assert.equal(p, null);
});

function unit(v: Vec3): Vec3 {
  const m = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / m, v[1] / m, v[2] / m];
}
