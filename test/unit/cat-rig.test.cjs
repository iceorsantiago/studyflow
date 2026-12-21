// Cat rig physics (src/renderer/cat-rig.js): pure functions, seeded, deterministic.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../src/renderer/cat-rig.js');

const rest = [[0, 0], [-10, 20], [-20, 50], [-10, 90], [10, 120], [40, 140]];
const segErr = (t) => { let worst = 0; const p = t.points(); for (let i = 1; i < p.length; i++) worst = Math.max(worst, Math.abs(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) - t.seg) / t.seg); return worst; };

test('seeded generator is deterministic and in [0,1)', () => {
  const a = R.seeded(5), b = R.seeded(5), c = R.seeded(6);
  const xs = [a(), a(), a()], ys = [b(), b(), b()];
  assert.deepEqual(xs, ys);
  assert.notEqual(xs[0], c());
  xs.forEach((x) => assert.ok(x >= 0 && x < 1));
});

test('spring converges, overshoots a little when under-damped, and is stable at huge dt', () => {
  const s = { x: 0, v: 0 }; let peak = 0;
  for (let i = 0; i < 300; i++) { R.spring(s, 1, 12, 0.5, 1 / 60); peak = Math.max(peak, s.x); }
  assert.ok(peak > 1.02 && peak < 1.3, 'overshoot ' + peak);
  assert.ok(Math.abs(s.x - 1) < 1e-3);
  const big = { x: 0, v: 0 };
  for (let i = 0; i < 20; i++) R.spring(big, 1, 40, 0.4, 5); // dt clamped and sub-stepped
  assert.ok(Number.isFinite(big.x) && Math.abs(big.x - 1) < 0.5);
});

test('tail keeps every segment within 2% of its length, even after flicks and a whip', () => {
  const t = R.makeTail({ n: 14, length: 150, rest, floorY: 400 });
  t.root = [0, 0]; const rand = R.seeded(3); let worst = 0;
  t.whip = 1;
  for (let i = 0; i < 900; i++) { if (i % 90 === 0) t.flick(6 + rand() * 6, rand() < 0.5 ? 1 : -1); t.step(1 / 60); worst = Math.max(worst, segErr(t)); }
  assert.ok(worst < 0.02, 'worst segment error ' + worst);
});

test('tail never goes below the floor', () => {
  const t = R.makeTail({ n: 14, length: 150, rest: [[0, 0], [0, 40], [0, 80], [0, 120], [0, 150]], floorY: 100 });
  t.root = [0, 80]; t.gravity = 900;
  for (let i = 0; i < 400; i++) { t.step(1 / 60); t.points().forEach((p) => assert.ok(p[1] <= 100 + 1e-9)); }
});

test('tail settles to its rest shape in a few seconds and lags behind a new target', () => {
  const t = R.makeTail({ n: 14, length: 150, rest, floorY: 400 }); t.root = [0, 0];
  t.gravity = 0; t.settle(2);
  const other = [[0, 0], [20, 20], [45, 40], [80, 50], [115, 45], [145, 30]];
  t.setRest(other); t.step(1 / 30);
  const tip = t.points()[13], target = t.target[13];
  assert.ok(Math.hypot(tip[0] - target[0], tip[1] - target[1]) > 20, 'tip lags');
  t.settle(4);
  const ends = t.points()[13];
  assert.ok(Math.hypot(ends[0] - target[0], ends[1] - target[1]) < 12, 'settled near the new rest shape');
});

test('whip mode swings the tip more than calm mode', () => {
  const run = (w) => { const t = R.makeTail({ n: 14, length: 150, rest, floorY: 400 }); t.root = [0, 0]; t.gravity = 0; t.whip = w; t.settle(1); let lo = 1e9, hi = -1e9; for (let i = 0; i < 180; i++) { t.step(1 / 60); const x = t.points()[13][0]; lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi - lo; };
  assert.ok(run(1) > run(0) + 5);
});

test('IK keeps bone lengths constant, also out of reach, and honours the bend hint', () => {
  const sh = [100, 100];
  for (const target of [[100, 180], [160, 120], [100, 400], [102, 101]]) {
    const r = R.ik2(sh, target, 48, 52, [1, 0]);
    assert.ok(Math.abs(Math.hypot(r.elbow[0] - sh[0], r.elbow[1] - sh[1]) - 48) < 1e-6);
    assert.ok(Math.abs(Math.hypot(r.wrist[0] - r.elbow[0], r.wrist[1] - r.elbow[1]) - 52) < 1e-6);
  }
  assert.ok(R.ik2(sh, [100, 160], 48, 52, [1, 0]).elbow[0] > 100);
  assert.ok(R.ik2(sh, [100, 160], 48, 52, [-1, 0]).elbow[0] < 100);
});

test('pendulum swings, decays, and reacts to a hit', () => {
  const p = R.makePendulum(90, 0.5); p.hit(3);
  let peak = 0; for (let i = 0; i < 120; i++) { p.step(1 / 60); peak = Math.max(peak, Math.abs(p.x)); }
  assert.ok(peak > 0.1);
  for (let i = 0; i < 1200; i++) p.step(1 / 60);
  assert.ok(Math.abs(p.x) < 0.02);
});

test('resample returns equally spaced points along the polyline', () => {
  const pts = R.resample([[0, 0], [100, 0]], 5);
  assert.deepEqual(pts.map((p) => p[0]), [0, 25, 50, 75, 100]);
});

test('the drawn tail never turns more than maxBend at a joint, so the tip cannot hook, even when flicked hard', () => {
  const t = R.makeTail({ n: 14, length: 170, rest, floorY: 400 });
  t.whip = 1;
  let worst = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 40 === 0) t.flick(6, i % 80 ? 1 : -1);
    t.step(1 / 60);
    const p = t.shaped();
    assert.equal(p.length, 14);
    for (let k = 2; k < p.length; k++) {
      const a1 = Math.atan2(p[k - 1][1] - p[k - 2][1], p[k - 1][0] - p[k - 2][0]), a2 = Math.atan2(p[k][1] - p[k - 1][1], p[k][0] - p[k - 1][0]);
      let d = Math.abs(a2 - a1); if (d > Math.PI) d = 2 * Math.PI - d; worst = Math.max(worst, d);
    }
  }
  assert.ok(worst <= t.maxBend + 1e-6, 'worst joint turn ' + worst);
});
