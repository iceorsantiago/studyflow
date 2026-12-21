// Companion rules (priority, cooldown, idle, typing gate): pure functions from src/renderer/companion.js, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/companion.js');
const R = require('../../src/renderer/cat-rig.js');

const base = (o = {}) => Object.assign({ now: 1e6, last: {}, overlay: null, level: 'calm', focus: false }, o);

test('every reaction has a known priority and a cooldown', () => {
  for (const [id, r] of Object.entries(M.REACTIONS)) {
    assert.ok(M.PRIO[r.prio] > 0, id);
    assert.ok(r.cool >= 0 && r.hold >= 0, id);
  }
  assert.ok(M.PRIO.user > M.PRIO.task && M.PRIO.task > M.PRIO.timer && M.PRIO.timer > M.PRIO.idle);
});

test('Off plays nothing, unknown ids are refused', () => {
  assert.deepEqual(M.allow('typing', base({ level: 'off' })), { ok: false, reason: 'off' });
  assert.equal(M.allow('nope', base()).reason, 'unknown');
  assert.ok(M.allow('typing', base()).ok);
});

test('cooldown: blocked inside it, allowed after; Lively waits less than Calm', () => {
  const s = base({ last: { 'task-done': 1e6 - 3000 } });
  assert.equal(M.allow('task-done', s).reason, 'cooldown');
  assert.ok(M.allow('task-done', Object.assign(s, { now: 1e6 + 1500 })).ok);
  assert.ok(M.cooldownFor('typing', 'lively') < M.cooldownFor('typing', 'calm'));
  const mid = base({ last: { typing: 1e6 - 4000 } });
  assert.equal(M.allow('typing', mid).reason, 'cooldown');
  assert.ok(M.allow('typing', Object.assign({}, mid, { level: 'lively' })).ok);
});

test('priority: a lower reaction never interrupts a higher one that is still holding; equal or higher replaces', () => {
  const holding = { prio: 'task', until: 1e6 + 5000 };
  assert.equal(M.allow('idle-look', base({ overlay: holding })).reason, 'busy');
  assert.equal(M.allow('focus-tick', base({ overlay: holding })).reason, 'busy');
  assert.ok(M.allow('goal-done', base({ overlay: holding })).ok);
  assert.ok(M.allow('typing', base({ overlay: holding })).ok);                     // the user wins
  assert.ok(M.allow('idle-look', base({ overlay: { prio: 'task', until: 1e6 - 1 } })).ok); // expired
  assert.equal(M.allow('task-done', base({ overlay: { prio: 'user', until: 1e6 + 100 } })).reason, 'busy');
});

test('during a focus session only focus-safe reactions play, and quiet ones wait ten times longer', () => {
  assert.equal(M.allow('idle-look', base({ focus: true })).reason, 'focus');
  assert.equal(M.allow('task-done', base({ focus: true })).reason, 'focus');
  assert.equal(M.allow('overdue', base({ focus: true })).reason, 'focus');
  assert.ok(M.allow('focus-tick', base({ focus: true })).ok);
  assert.ok(M.allow('pet', base({ focus: true })).ok);
  assert.ok(M.allow('typing', base({ focus: true })).ok);
  const s = base({ focus: true, last: { typing: 1e6 - 20000 } });
  assert.equal(M.allow('typing', s).reason, 'cooldown');
  assert.ok(M.cooldownFor('typing', 'calm', true) === M.cooldownFor('typing', 'calm', false) * 10);
});

test('Lively-only reactions are refused in Calm', () => {
  assert.equal(M.allow('idle-tail', base()).reason, 'lively-only');
  assert.ok(M.allow('idle-tail', base({ level: 'lively' })).ok);
});

test('state events (timer, idle sleep, late night) are never blocked by cooldown or priority', () => {
  const busy = base({ overlay: { prio: 'user', until: 9e9 }, last: { 'study-start': 1e6 } });
  for (const id of ['study-start', 'study-pause', 'study-stop', 'break-start', 'break-end', 'late-night']) assert.ok(M.allow(id, busy).ok, id);
  assert.ok(M.allow('idle-sleep', busy).ok);
  assert.equal(M.allow('idle-sleep', base({ focus: true })).reason, 'focus');
});

test('typing gate: one reaction at the start of a burst, none while typing on, one again in a long burst, 5 s minimum', () => {
  let st = null, fires = [];
  for (let t = 0; t <= 30000; t += 300) { const g = M.typingGate(st, t); st = g.st; if (g.fire) fires.push(t); }
  assert.equal(fires[0], 0);
  assert.ok(fires.length >= 2 && fires.length <= 4, JSON.stringify(fires));
  fires.slice(1).forEach((t, i) => assert.ok(t - fires[i] >= 5000));
  // a pause of 2 s then a new burst within 5 s of the last fire is still held back
  let g = M.typingGate({ lastKey: 1000, lastFire: 0 }, 3000); assert.equal(g.fire, false);
  g = M.typingGate({ lastKey: 1000, lastFire: 0 }, 6000); assert.equal(g.fire, true);
  // the state holds timestamps only
  assert.deepEqual(Object.keys(g.st).sort(), ['lastFire', 'lastKey']);
});

test('idle stages: active under 2 min, variety, sleep from 10 min', () => {
  assert.equal(M.idleStage(0), 'active'); assert.equal(M.idleStage(119999), 'active');
  assert.equal(M.idleStage(120000), 'variety'); assert.equal(M.idleStage(599999), 'variety');
  assert.equal(M.idleStage(600000), 'sleep'); assert.equal(M.idleStage(1e9), 'sleep');
});

test('idle variety timing is jittered, seeded and level-dependent; Calm never picks the tail flick', () => {
  const a = R.seeded(3), b = R.seeded(3);
  const d1 = [0, 1, 2, 3, 4].map(() => M.nextIdleDelay(a, 'calm')), d2 = [0, 1, 2, 3, 4].map(() => M.nextIdleDelay(b, 'calm'));
  assert.deepEqual(d1, d2);
  assert.ok(new Set(d1).size > 3);
  d1.forEach((d) => assert.ok(d >= 30000 && d <= 80000));
  const r = R.seeded(9); const calm = new Set(), lively = new Set();
  for (let i = 0; i < 300; i++) { calm.add(M.pickIdle(r, 'calm')); lively.add(M.pickIdle(r, 'lively')); }
  assert.ok(!calm.has('idle-tail') && calm.has('idle-look') && calm.has('idle-groom'));
  assert.ok(lively.has('idle-tail'));
  assert.ok(M.nextIdleDelay(() => 0, 'lively') < M.nextIdleDelay(() => 0, 'calm'));
});

test('day parts: late from 22:00 to 05:00, morning from 05:00 to 10:00', () => {
  assert.equal(M.dayPart(21), 'day'); assert.equal(M.dayPart(22), 'late'); assert.equal(M.dayPart(0), 'late'); assert.equal(M.dayPart(4), 'late');
  assert.equal(M.dayPart(5), 'morning'); assert.equal(M.dayPart(9), 'morning'); assert.equal(M.dayPart(10), 'day');
});

test('focus tick every ~25 minutes of an unbroken session', () => {
  assert.equal(M.focusTickDue(24 * 60000, 0), false);
  assert.equal(M.focusTickDue(25 * 60000, 0), true);
  assert.equal(M.focusTickDue(40 * 60000, 25 * 60000), false);
  assert.equal(M.focusTickDue(50 * 60000, 25 * 60000), true);
});

test('tasks in a row: three within 15 minutes is a streak (then it resets); old ones fall out', () => {
  let s = M.streak([], 0); assert.equal(s.hit, false);
  s = M.streak(s.times, 60000); assert.equal(s.hit, false);
  s = M.streak(s.times, 120000); assert.equal(s.hit, true); assert.deepEqual(s.times, []);
  s = M.streak([0, 1000], 20 * 60000); assert.equal(s.hit, false); assert.deepEqual(s.times, [20 * 60000]);
});

test('the table keeps data out: no reaction takes or stores text', () => {
  for (const r of Object.values(M.REACTIONS)) assert.deepEqual(Object.keys(r).filter((k) => !['prio', 'cool', 'hold', 'focus', 'lively', 'state'].includes(k)), []);
});
