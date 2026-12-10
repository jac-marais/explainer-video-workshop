import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const space = createRequire(import.meta.url)('../../templates/composition/motion-modules/space.js');
const { cameraPose, projectPoint, checkView, checkPoint, lerpView, addKey, sampleKeys, TILT_MAX, NEAR } = space;
const PLAN = { x: 960, y: 540, width: 1920, tilt: 0, yaw: 0 };
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const at = (pose, point) => projectPoint(pose, point);
const length = (v) => Math.hypot(...v);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test('plan view maps the plate one to one onto the frame', () => {
  const pose = cameraPose(PLAN);
  for (const [x, y] of [[0, 0], [1920, 0], [0, 1080], [1920, 1080], [960, 540], [100, 900]]) {
    const p = at(pose, [x, y]);
    assert.equal(p.visible, true);
    close(p.x, x, 1e-6);
    close(p.y, y, 1e-6);
  }
});

test('width sets distance from the horizontal field of view', () => {
  const fov = 30, aspect = 16 / 9, expected = (w) => w / (2 * aspect * Math.tan((fov * Math.PI) / 360));
  for (const width of [480, 1920, 6000]) close(cameraPose({ ...PLAN, width }).distance, expected(width), 1e-9);
  const half = cameraPose({ ...PLAN, width: 960 });
  // Halving the width doubles the scale, so a point 100 units right lands 200 px right of centre.
  close(at(half, [1060, 540]).x, 960 + 200, 1e-6);
  for (const view of [{ ...PLAN, tilt: 55, yaw: 30 }, { ...PLAN, width: 700, tilt: 20, yaw: -70 }]) {
    const pose = cameraPose(view), offset = view.width / 2;
    const left = at(pose, [view.x - offset * pose.right[0], view.y + offset * pose.right[1]]);
    const right = at(pose, [view.x + offset * pose.right[0], view.y - offset * pose.right[1]]);
    close(left.x, 0, 1e-6);
    close(right.x, 1920, 1e-6);
  }
});

test('the target projects to the frame centre for any tilt and yaw', () => {
  for (const tilt of [0, 10, 45, TILT_MAX]) {
    for (const yaw of [-170, -30, 0, 45, 90, 400]) {
      const p = at(cameraPose({ x: 300, y: 820, width: 1200, tilt, yaw }), [300, 820]);
      close(p.x, 960, 1e-6);
      close(p.y, 540, 1e-6);
    }
  }
});

test('the camera basis is orthonormal and right handed without a singularity at tilt 0', () => {
  for (const tilt of [0, 30, TILT_MAX]) {
    for (const yaw of [0, 33, -120]) {
      const { right, up, back, eye, target, distance } = cameraPose({ x: 10, y: 20, width: 900, tilt, yaw });
      for (const v of [right, up, back]) close(length(v), 1, 1e-12);
      close(dot(right, up), 0, 1e-12);
      close(dot(right, back), 0, 1e-12);
      close(dot(up, back), 0, 1e-12);
      // right x up = back, so the camera looks along -back as Three.js cameras do.
      const crossed = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
      crossed.forEach((c, k) => close(c, back[k], 1e-12));
      close(length(eye.map((e, k) => e - target[k])), distance, 1e-9);
      assert.ok(eye[2] > 0, 'the eye stays above the plate');
    }
  }
});

test('tilt and yaw orient the camera', () => {
  const plan = cameraPose(PLAN);
  assert.deepEqual(plan.back, [0, -0, 1]);
  // Tilt 60 with yaw 0 pulls the camera down the plate, toward +y, and lowers it.
  const tilted = cameraPose({ ...PLAN, tilt: 60 });
  close(tilted.eye[0], 960, 1e-9);
  close(tilted.eye[1], -540 - tilted.distance * Math.sin(Math.PI / 3), 1e-9);
  close(tilted.eye[2], tilted.distance * 0.5, 1e-9);
  // Near points look larger than far points under tilt, so the frame is a perspective.
  const near = at(tilted, [1060, 740]), far = at(tilted, [1060, 340]);
  assert.ok(near.x - 960 > 0 && far.x - 960 > 0 && near.x - 960 > far.x - 960);
  assert.ok(near.y > 540 && far.y < 540);
  // Positive yaw orbits the camera toward +x.
  const orbit = cameraPose({ ...PLAN, tilt: 60, yaw: 90 });
  assert.ok(orbit.eye[0] > 960 + orbit.distance * 0.8);
  close(orbit.eye[1], -540, 1e-9);
  // Yaw 180 turns the plan view upside down.
  const turned = at(cameraPose({ ...PLAN, yaw: 180 }), [1060, 640]);
  close(turned.x, 860, 1e-6);
  close(turned.y, 440, 1e-6);
});

test('elevated points move toward the viewer', () => {
  const plan = cameraPose(PLAN);
  // A raised point off centre spreads outward in plan view because it is closer to the camera.
  const ground = at(plan, [1460, 540, 0]), raised = at(plan, [1460, 540, 200]);
  close(ground.x, 1460, 1e-6);
  close(raised.x, 960 + 500 * plan.distance / (plan.distance - 200), 1e-6);
  close(raised.depth, plan.distance - 200, 1e-9);
  // Under tilt, a raised point above the target rises on screen.
  const tilted = cameraPose({ ...PLAN, tilt: 50 });
  assert.ok(at(tilted, [960, 540, 150]).y < 540 - 50);
  close(at(tilted, [960, 540, 150]).x, 960, 1e-6);
});

test('points behind the camera or before the near plane are not visible', () => {
  const plan = cameraPose(PLAN);
  assert.equal(at(plan, [960, 540, plan.distance + 50]).visible, false);
  assert.equal(at(plan, [960, 540, plan.distance - NEAR / 2]).visible, false);
  assert.equal(at(plan, [960, 540, plan.distance - NEAR * 2]).visible, true);
  const tilted = cameraPose({ ...PLAN, tilt: 70 });
  // A floor point beyond the eye, further down the plate, lies behind a tilted camera.
  assert.equal(at(tilted, [960, 540 + tilted.distance * 2, 0]).visible, false);
  assert.equal(at(tilted, [960, 540 + tilted.distance * 0.5, 0]).visible, true);
  assert.equal(projectPoint(plan, [960, 540, plan.distance - 5], { near: 1 }).visible, true);
  assert.equal(projectPoint(plan, [960, 540, plan.distance - NEAR]).visible, true);
  assert.equal(projectPoint(plan, [960, 540, plan.distance - space.FAR]).visible, true);
  assert.equal(projectPoint(plan, [960, 540, plan.distance - space.FAR - 1]).visible, false);
  // Off-screen points in front of the near plane still project with visible: true.
  const offscreen = at(plan, [3000, -400, 0]);
  assert.equal(offscreen.visible, true);
  close(offscreen.x, 3000, 1e-6);
  close(offscreen.y, -400, 1e-6);
});

test('custom frame sizes scale the projection', () => {
  const pose = cameraPose({ x: 960, y: 540, width: 1000, tilt: 0, yaw: 0 }, { aspect: 1 });
  const center = projectPoint(pose, [960, 540], { width: 500, height: 500 });
  close(center.x, 250, 1e-9);
  close(center.y, 250, 1e-9);
  // 250 plate units right and 100 down map to half-scale on a 500 x 500 frame.
  const offset = projectPoint(pose, [960 + 250, 540 + 100], { width: 500, height: 500 });
  close(offset.x, 375, 1e-6);
  close(offset.y, 300, 1e-6);
});

test('views and points are validated and converted to world space', () => {
  assert.deepEqual(checkView({ x: 1, y: 2, width: 3 }), { x: 1, y: 2, width: 3, tilt: 0, yaw: 0 });
  for (const bad of [null, 'wide', {}, { ...PLAN, x: NaN }, { ...PLAN, y: Infinity }, { ...PLAN, width: 0 }, { ...PLAN, width: -5 },
    { ...PLAN, width: '100' }, { ...PLAN, tilt: -1 }, { ...PLAN, tilt: TILT_MAX + 0.01 }, { ...PLAN, tilt: 90 }, { ...PLAN, yaw: NaN }]) {
    assert.throws(() => cameraPose(bad), /space:/);
  }
  assert.deepEqual(checkPoint([1, 2]), [1, 2, 0]);
  assert.deepEqual(space.toWorld([10, 25]), [10, -25, 0]);
  assert.deepEqual(space.toWorld([10, 25, 40]), [10, -25, 40]);
  assert.deepEqual(space.lerpPoint([0, 10, 20], [100, 30, 60], 0.25), [25, 15, 30]);
  for (const bad of [[1], [1, 2, 3, 4], [1, NaN], [1, 2, '3'], 'x', null]) assert.throws(() => checkPoint(bad), /space:/);
  assert.throws(() => projectPoint(cameraPose(PLAN), [NaN, 0]), /space:/);
});

test('channels sample eased moves in order and reject overlaps', () => {
  const linear = (p) => p, mix = (a, b, p) => a + (b - a) * p;
  assert.equal(sampleKeys(7, [], 2.5, mix), 7);
  const keys = [];
  assert.equal(addKey(keys, { at: 1, dur: 2, to: 10, ease: linear }), 3);
  addKey(keys, { at: 3, dur: 0, to: 20, ease: linear });
  addKey(keys, { at: 3, dur: 0, to: 25, ease: linear });
  addKey(keys, { at: 5, dur: 1, to: 30, ease: (p) => p * p });
  // Floating-point adjacent segments within 1e-9 are accepted.
  addKey(keys, { at: 6 - 5e-10, dur: 1, to: 40, ease: linear });
  const values = [-1, 0, 1, 2, 3, 4, 5.5, 7, 9].map((t) => sampleKeys(0, keys, t, mix));
  assert.deepEqual(values, [0, 0, 0, 5, 25, 25, 26.25, 40, 40]);
  close(sampleKeys(0, keys, 6, mix), 30, 1e-7);
  // Seek order cannot change a sample because sampling is a pure function of time.
  assert.equal(sampleKeys(0, keys, 2, mix), 5);
  assert.throws(() => addKey(keys, { at: 5.5, dur: 1, to: 1, ease: linear }), /before the previous move/);
  // Earlier non-overlapping moves added out of chronological order are also rejected.
  assert.throws(() => addKey(keys, { at: 0, dur: 0.5, to: 1, ease: linear }), /before the previous move/);
  // Moves starting at time 0 handle both instant cuts and timed moves.
  const atZeroCut = [];
  addKey(atZeroCut, { at: 0, dur: 0, to: 9, ease: linear });
  assert.equal(sampleKeys(0, atZeroCut, 0, mix), 9);
  const atZeroMove = [];
  addKey(atZeroMove, { at: 0, dur: 2, to: 10, ease: linear });
  assert.deepEqual([0, 1, 2].map((t) => sampleKeys(0, atZeroMove, t, mix)), [0, 5, 10]);
  for (const bad of [{ at: -1, dur: 1 }, { at: 7, dur: -1 }, { at: NaN, dur: 1 }, { at: 7, dur: Infinity }]) {
    assert.throws(() => addKey(keys, { ...bad, to: 0, ease: linear }), /space:/);
  }
  assert.throws(() => addKey(keys, { at: 7, dur: 1, to: 0 }), /ease function/);
});

test('camera views interpolate with geometric zoom and clamp overshooting tilt', () => {
  const a = { x: 0, y: 0, width: 400, tilt: 0, yaw: -10 }, b = { x: 100, y: 50, width: 1600, tilt: 40, yaw: 30 };
  assert.deepEqual(lerpView(a, b, 0), a);
  assert.deepEqual(lerpView(a, b, 1), b);
  const mid = lerpView(a, b, 0.5);
  assert.deepEqual([mid.x, mid.y, mid.tilt, mid.yaw], [50, 25, 20, 10]);
  close(mid.width, 800, 1e-9);
  // Overshooting eases (p < 0 or p > 1) keep tilt inside 0..TILT_MAX so cameraPose never throws.
  const under = lerpView({ ...PLAN, tilt: 50 }, { ...PLAN, tilt: 0 }, 1.2);
  assert.equal(under.tilt, 0);
  assert.ok(cameraPose(under).distance > 0);
  const over = lerpView({ ...PLAN, tilt: 20 }, { ...PLAN, tilt: TILT_MAX }, 1.25);
  assert.equal(over.tilt, TILT_MAX);
  assert.ok(cameraPose(over).distance > 0);
});
