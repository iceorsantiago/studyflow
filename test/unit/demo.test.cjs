// Demo mode (src/renderer/demo.js): synthetic sample profile, strip, merge refusal, idempotent reset.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../src/renderer/demo.js');
const C = require('../../src/renderer/core.js');

const TODAY = '2027-03-10';
const demo = () => D.generateDemo({ today: TODAY, seed: 7 });
const REAL = () => ({ schema: 1, settings: { modules: { academic: true }, theme: 'x' }, subjects: [{ id: 'u1', name: 'My Course' }], tasks: [{ id: 'ut1', title: 'My task', done: false }], sessions: [], plans: [{ id: 'up1', title: 'Mine' }], goals: [], journals: [] });

test('generated demo validates strictly and survives repair unchanged', () => {
  const d = demo();
  const strict = C.validateState(d);
  assert.deepEqual(strict.problems, []);
  assert.equal(strict.ok, true);
  const repaired = C.validateState(JSON.parse(JSON.stringify(d)), { repair: true });
  assert.equal(repaired.problems.length, 0);
  assert.deepEqual(repaired.data, JSON.parse(JSON.stringify(d)));
  for (const name of D.DATA_COLLECTIONS) for (const r of d[name] || []) assert.equal(r.demo, true, `${name} record ${r.id || r.date} must be tagged`);
});

test('demo content: subjects, semester, classes, tasks, three objectives, goals, sessions, journals, events', () => {
  const d = demo();
  assert.equal(d.semesters.length, 1);
  assert.ok(d.subjects.filter((s) => !s.objective).length >= 3);
  assert.deepEqual(d.subjects.filter((s) => s.objective).map((s) => s.objective.area).sort(), ['career', 'fitness', 'technical']);
  assert.ok(d.plans.some((p) => p.category === 'Class' && p.recurrence === 'weekly'));
  assert.ok(d.plans.some((p) => p.source === 'manual' && p.date > TODAY));
  assert.ok(d.tasks.some((t) => !t.done && t.due >= TODAY) && d.tasks.some((t) => t.done));
  assert.ok(d.goals.length >= 3 && d.sessions.length >= 5 && d.journals.length >= 2);
  const ids = D.DATA_COLLECTIONS.flatMap((n) => (d[n] || []).map((r) => r.id)).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.ok(ids.every((id) => id.startsWith('demo-') || id.startsWith('obj-demo-')));
  assert.ok(d.sessions.every((s) => d.subjects.some((x) => x.id === s.subjectId) && s.endedAt > s.startedAt));
});

test('deterministic: same today and seed give identical data; another seed differs; no clock is read', () => {
  assert.deepEqual(demo(), demo());
  assert.notDeepEqual(D.generateDemo({ today: TODAY, seed: 8 }).sessions, demo().sessions);
  assert.notDeepEqual(D.generateDemo({ today: '2027-06-01', seed: 7 }).tasks, demo().tasks);
  assert.throws(() => D.generateDemo({}), /today/);
  assert.throws(() => D.generateDemo({ today: '2027-02-30' }), /today/);
  const RealDate = Date; let used = 0;
  global.Date = class extends RealDate { constructor(...a) { if (!a.length) used++; super(...a); } static now() { used++; return RealDate.now(); } };
  try { D.generateDemo({ today: TODAY, seed: 7 }); } finally { global.Date = RealDate; }
  assert.equal(used, 0);
});

test('no personal, regional or institutional terms in any generated text', () => {
  const text = JSON.stringify(demo());
  assert.ok(!/[\w.+-]+@[\w-]+\.[\w.]+/.test(text), 'email');
  assert.ok(!/https?:\/\/|www\.|\.(com|org|edu|net|io)\b/i.test(text), 'url');
  assert.ok(!/(\+?\d[\d\s().-]{8,}\d)/.test(text.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '').replace(/\d{4}-\d{2}-\d{2}/g, '')), 'phone');
  assert.ok(!/universit|college|institut|school|academy|campus|facultad|escuela|colegio|polit[eé]cnic/i.test(text), 'institution words');
  assert.ok(!/[^ -~]/.test(text), 'ascii only');
  assert.ok(!/\/home\/|C:\\|\/Users\//.test(text), 'paths');
  assert.ok(!/guess|whos|santiago|icepur/i.test(text), 'developer terms');
  for (const s of demo().subjects) assert.match(s.name, /^Sample /);
});

test('stripDemo removes only demo records; user records stay byte-identical', () => {
  const real = REAL();
  const before = JSON.stringify(real);
  const merged = D.mergeDemo(real, demo(), { allowMixed: true });
  assert.equal(merged.ok, true);
  assert.equal(JSON.stringify(real), before, 'merge does not mutate its input');
  assert.ok(D.status(merged.state).mixed);
  const { state, removed } = D.stripDemo(merged.state);
  assert.ok(removed > 20);
  assert.equal(JSON.stringify(state.subjects), JSON.stringify(real.subjects));
  assert.equal(JSON.stringify(state.tasks), JSON.stringify(real.tasks));
  assert.equal(JSON.stringify(state.plans), JSON.stringify(real.plans));
  assert.equal(JSON.stringify(state.settings), JSON.stringify(real.settings), 'mixed load does not touch settings');
  assert.equal(state.demo, undefined);
  assert.equal(D.hasDemo(state), false);
  // stripping a state with no demo is a no-op
  const again = D.stripDemo(real);
  assert.equal(again.removed, 0);
  assert.equal(JSON.stringify(again.state), before);
});

test('a record that only looks like demo is not removed (tag must be exactly true)', () => {
  const s = { schema: 1, subjects: [{ id: 'demo-fake', name: 'Mine', demo: 'true' }, { id: 'x', name: 'Y', demo: 1 }] };
  assert.equal(D.stripDemo(s).removed, 0);
  assert.equal(D.hasUserRecords(s), true);
});

test('mergeDemo refuses a state with real records unless allowMixed', () => {
  const real = REAL();
  const r = D.mergeDemo(real, demo());
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'has-user-data');
  assert.equal(r.state, undefined);
  for (const only of [{ tasks: [{ id: 'a', title: 'x' }] }, { journals: [{ id: 'j' }] }, { profile: { facts: ['x'] } }, { wellbeing: [{ date: '2027-01-01' }] }]) {
    assert.equal(D.mergeDemo({ schema: 1, ...only }, demo()).ok, false, JSON.stringify(only));
  }
  assert.equal(D.mergeDemo(real, demo(), { allowMixed: true }).ok, true);
  assert.equal(D.mergeDemo(null, demo()).ok, false);
});

test('merge into a clean profile works, enables modules, and strip restores the settings', () => {
  const clean = { schema: 1, settings: { theme: 'x', modules: { academic: false }, modulesChosen: false }, subjects: [], tasks: [] };
  const r = D.mergeDemo(clean, demo());
  assert.equal(r.ok, true);
  assert.equal(C.validateState(r.state).ok, true);
  assert.deepEqual(D.status(r.state), { active: true, mixed: false, count: D.countDemo(r.state) });
  assert.equal(r.state.settings.modules.fitness, true);
  assert.equal(r.state.settings.theme, 'x');
  const back = D.stripDemo(r.state).state;
  assert.deepEqual(back.settings, clean.settings);
  assert.equal(D.hasDemo(back), false);
  assert.equal(D.hasUserRecords(back), false);
});

test('the demo tag and marker survive a JSON round trip and repair', () => {
  const r = D.mergeDemo({ schema: 1 }, demo());
  const round = C.validateState(JSON.parse(JSON.stringify(r.state)), { repair: true }).data;
  assert.equal(round.demo.version, D.VERSION);
  assert.equal(D.countDemo(round), D.countDemo(r.state));
  assert.deepEqual(D.stripDemo(round).state.subjects, []);
});

test('resetDemo is idempotent, never duplicates, and keeps the original settings', () => {
  const clean = { schema: 1, settings: { modules: { academic: false } } };
  const once = D.resetDemo(clean, { today: TODAY, seed: 7 });
  const twice = D.resetDemo(once.state, { today: TODAY, seed: 7 });
  const thrice = D.resetDemo(twice.state, { today: TODAY, seed: 7 });
  assert.equal(JSON.stringify(twice.state), JSON.stringify(once.state));
  assert.equal(JSON.stringify(thrice.state), JSON.stringify(once.state));
  assert.deepEqual(D.stripDemo(thrice.state).state.settings, clean.settings);
  // a reset on a later day replaces the data rather than adding to it
  const later = D.resetDemo(once.state, { today: '2027-04-01', seed: 7 });
  assert.equal(later.state.tasks.length, once.state.tasks.length);
  assert.equal(later.state.semesters.length, 1);
  // refuses real data, like merge
  assert.equal(D.resetDemo(REAL(), { today: TODAY }).ok, false);
  assert.equal(D.resetDemo(REAL(), { today: TODAY, allowMixed: true }).ok, true);
});

test('an id clash with a real record is refused', () => {
  const s = { schema: 1, subjects: [{ id: 'demo-course-a', name: 'Mine' }] };
  const r = D.mergeDemo(s, demo(), { allowMixed: true });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'id-clash');
});
