import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateFibonacciSphere,
  projectOrbitNodes,
  rotatePoint3D,
  stepOrbitVelocity,
} from "./planetOrbit.ts";

test("generateFibonacciSphere 返回单位球面点且首点朝向正前方", () => {
  assert.deepEqual(generateFibonacciSphere(0), []);
  const pts = generateFibonacciSphere(7);
  assert.equal(pts.length, 7);

  for (const p of pts) {
    const norm = Math.hypot(p.x, p.y, p.z);
    assert.ok(Math.abs(norm - 1) < 1e-6, `Expected unit vector norm, got ${norm}`);
    assert.ok(Math.abs(p.y) <= 0.79, `Expected clamped y, got ${p.y}`);
  }

  assert.ok(pts[0].z > 0.7, `Expected first node front-facing, got z=${pts[0].z}`);
  assert.ok(Math.abs(pts[0].x) < 1e-6, `Expected first node centered on X, got x=${pts[0].x}`);
});

test("rotatePoint3D 保持向量长度并正确旋转 90 度", () => {
  const p = { x: 0, y: 0, z: 1 };
  const rYaw = rotatePoint3D(p, Math.PI / 2, 0);
  assert.ok(Math.abs(rYaw.x - 1) < 1e-6);
  assert.ok(Math.abs(rYaw.y) < 1e-6);
  assert.ok(Math.abs(rYaw.z) < 1e-6);

  const sample = { x: 0.36, y: -0.48, z: 0.8 };
  const rBoth = rotatePoint3D(sample, 1.23, -0.65);
  assert.ok(
    Math.abs(Math.hypot(rBoth.x, rBoth.y, rBoth.z) - Math.hypot(sample.x, sample.y, sample.z)) < 1e-6
  );
});

test("projectOrbitNodes 正确区分前景/后景缩放、透明度与 zIndex 区间", () => {
  const pts = generateFibonacciSphere(7);
  const projected = projectOrbitNodes(pts, 0, 0, 150, 560);
  assert.equal(projected.length, 7);

  const front = projected.filter((n) => n.isFront);
  const back = projected.filter((n) => !n.isFront);
  assert.ok(front.length > 0 && back.length > 0);

  const maxBack = back.reduce((a, b) => (a.z < b.z ? a : b));
  const maxFront = front.reduce((a, b) => (a.z > b.z ? a : b));

  assert.ok(maxFront.scale > maxBack.scale);
  assert.ok(maxFront.opacity >= 0.85 && maxFront.opacity <= 1.0);
  assert.ok(maxBack.opacity >= 0.18 && maxBack.opacity <= 0.38);
  assert.ok(maxFront.opacity > maxBack.opacity);
  assert.ok(maxFront.zIndex >= 22 && maxFront.zIndex <= 36);
  assert.ok(maxBack.zIndex >= 10 && maxBack.zIndex <= 19);
});

test("projectOrbitNodes 正确避让前景邻近重叠标签且后景标签保持零偏移", () => {
  const crowded = [
    { x: 0, y: 0.02, z: 0.99 },
    { x: 0.05, y: 0.04, z: 0.98 },
    { x: 0, y: 0.02, z: -0.95 },
  ];
  const projected = projectOrbitNodes(crowded, 0, 0, 180, 720);
  const [n0, n1, back] = projected;

  assert.equal(n0.isFront, true);
  assert.equal(n1.isFront, true);
  assert.equal(back.isFront, false);
  assert.equal(back.labelOffsetY, 0);

  const separatedDy = Math.abs(n1.y + n1.labelOffsetY - (n0.y + n0.labelOffsetY));
  assert.ok(separatedDy >= 31.9, `Expected >= 32px label separation, got ${separatedDy}`);
  assert.ok(n0.labelOffsetY <= 0);
  assert.ok(n1.labelOffsetY > 0);
});

test("stepOrbitVelocity 正确处理惯性衰减与悬停暂停", () => {
  const s1 = stepOrbitVelocity({ vx: 0.1, vy: -0.05 }, 0.9, 0.004, false);
  assert.ok(Math.abs(s1.vx - 0.09) < 1e-9);
  assert.ok(Math.abs(s1.vy - -0.045) < 1e-9);
  assert.ok(Math.abs(s1.dYaw - 0.094) < 1e-9);
  assert.ok(Math.abs(s1.dPitch - -0.045) < 1e-9);

  const paused = stepOrbitVelocity({ vx: 0.05, vy: 0.02 }, 0.9, 0.004, true);
  assert.equal(paused.dYaw, 0);
  assert.equal(paused.dPitch, 0);
});
