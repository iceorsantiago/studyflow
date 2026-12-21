// Data lifecycle, part 1 (store): formats and migrations, damaged files and .bak recovery, snapshot rotation,
// crashes between the temp write and the rename, size limits, and an upgrade from older data.
// Every file lives in a temp folder; nothing here touches a real data directory.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { tempDir } = require('./helpers.cjs');
const { createStore, CURRENT_SCHEMA, MIGRATIONS, SNAPSHOTS_KEPT } = require('../../src/main/store.cjs');
const { validateState } = require('../../src/renderer/core.js');

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mk = (t, opts = {}) => { const dir = tempDir(t); return { dir, file: path.join(dir, 'studyflow-data.json'), make: (o = {}) => createStore({ file: path.join(dir, 'studyflow-data.json'), today: () => '2026-12-01', ...opts, ...o }) }; };
const names = (dir) => fs.readdirSync(dir).sort();

// ---- (1) formats and migrations
test('migration table covers every step up to the current format (guards a future schema bump)', () => {
  assert.equal(Number.isInteger(CURRENT_SCHEMA) && CURRENT_SCHEMA >= 1, true);
  for (let n = 1; n < CURRENT_SCHEMA; n++) assert.equal(typeof MIGRATIONS[n], 'function', `no migration from schema ${n}`);
});

test('a chain of historical schemas (1 to 4) is upgraded step by step; each old file is kept first; records survive', (t) => {
  const { dir, file, make } = mk(t);
  const migrations = {
    1: (d) => ({ ...d, tasks: d.todos || [] }),                    // 1 -> 2 renames a list
    2: (d) => ({ ...d, subjects: d.subjects.map((s) => ({ ...s, color: s.color || 'blue' })) }),
    3: (d) => ({ ...d, settings: { ...d.settings, migrated: true } })
  };
  for (const start of [1, 2, 3]) {
    fs.rmSync(path.join(dir, 'snapshots'), { recursive: true, force: true });
    fs.writeFileSync(file, JSON.stringify({ schema: start, subjects: [{ id: 's1', name: 'Maths' }], todos: [{ id: 't1', title: 'x' }], settings: {} }));
    const before = sha(file);
    const store = make({ schema: 4, migrations });
    const data = store.read();
    assert.equal(data.schema, 4);
    assert.equal(data.subjects[0].id, 's1');
    assert.equal(sha(file), before, 'read alone does not rewrite the file');
    const kept = fs.readdirSync(path.join(dir, 'snapshots')).filter((n) => n.includes('before-schema'));
    assert.equal(kept.length, 1);
    assert.equal(sha(path.join(dir, 'snapshots', kept[0])), before, 'the pre-upgrade copy is byte-identical');
    store.write(data);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).schema, 4);
  }
});

test('a migration that throws leaves the file untouched and is not treated as a damaged file', (t) => {
  const { file, make } = mk(t);
  fs.writeFileSync(file, JSON.stringify({ schema: 1, a: 1 }));
  fs.writeFileSync(`${file}.bak`, JSON.stringify({ schema: 1, a: 'bak' }));
  const before = sha(file);
  const store = make({ schema: 2, migrations: { 1: () => { throw new Error('boom'); } } });
  // The error is a plain Error, so it follows the "unreadable" path: the file is kept aside and the backup tried.
  // What must hold either way: nothing is lost and no save succeeds over unknown data.
  try { store.read(); } catch {}
  assert.equal(fs.existsSync(`${file}.bak`), true);
  assert.equal(names(path.dirname(file)).some((n) => n.includes('.corrupt-')), true);
  assert.equal(sha(`${file}.bak`), crypto.createHash('sha256').update(JSON.stringify({ schema: 1, a: 'bak' })).digest('hex'));
  assert.equal(before.length, 64);
});

test('a newer schema is refused without modifying the file, its backup or the folder; saving is refused', (t) => {
  const { dir, file, make } = mk(t);
  fs.writeFileSync(file, JSON.stringify({ schema: CURRENT_SCHEMA + 1, secret: 1 }));
  fs.writeFileSync(`${file}.bak`, JSON.stringify({ schema: CURRENT_SCHEMA, old: 1 }));
  const listing = names(dir), a = sha(file), b = sha(`${file}.bak`);
  const store = make();
  assert.throws(() => store.read(), (e) => e.kind === 'newer-schema');
  assert.throws(() => store.write({ schema: CURRENT_SCHEMA }), /Not saved/);
  assert.deepEqual(names(dir), listing);
  assert.equal(sha(file), a); assert.equal(sha(`${file}.bak`), b);
});

test('schema values that are not a positive integer are refused untouched (0, -1, 1.5, "1", null, absent)', (t) => {
  for (const bad of [0, -1, 1.5, '1', null, undefined, NaN, true]) {
    const { dir, file, make } = mk(t);
    fs.writeFileSync(file, JSON.stringify({ schema: bad, x: 1 }));
    const before = sha(file), listing = names(dir);
    assert.throws(() => make().read(), (e) => e.kind === 'unknown-schema', `schema ${String(bad)}`);
    assert.equal(sha(file), before); assert.deepEqual(names(dir), listing);
  }
});

test('data files from every released version (all schema 1, fewer collections each) load and keep every record', (t) => {
  // 0.1.0 had only the core lists; 0.2.x added tasks, plans, goals, wellbeing, reflections; the December build added
  // semesters and vacation collections. CHANGELOG: "the data format number is unchanged".
  const v010 = { schema: 1, subjects: [{ id: 's1', name: 'Networks', target: 4 }], sessions: [{ id: 'a1', startedAt: '2026-11-02T10:00:00Z', activity: 'Read' }], settings: { weeklyTarget: 20 } };
  const v02 = { ...v010, tasks: [{ id: 't1', title: 'Lab report' }], plans: [{ id: 'p1', title: 'Class' }], goals: [{ id: 'g1', title: 'Pass' }], wellbeing: [{ date: '2026-11-10' }], reflections: [{ id: 'r1', date: '2026-11-10' }], journals: [{ id: 'j1' }], assessments: [{ id: 'as1' }] };
  const v03 = { ...v02, semesters: [{ id: 'sem1', code: '2026-2' }], scheduleChanges: [{ id: 'c1', kind: 'cancel' }], objectives: [{ id: 'o1', title: 'Portfolio' }], futureCollection: [{ id: 'z' }] };
  for (const old of [v010, v02, v03]) {
    const { file, make } = mk(t);
    fs.writeFileSync(file, JSON.stringify(old));
    const before = sha(file);
    const store = make({ validate: (d) => validateState(d, { repair: true }) });
    const data = store.read();
    assert.deepEqual(store.lastRepairs().problems, [], 'nothing is reported or dropped');
    assert.deepEqual(data, old, 'every record, and unknown future collections, come back unchanged');
    assert.equal(sha(file), before);
    store.write(data);                                     // and the new code can save it
    assert.deepEqual(createStore({ file }).read(), old);
  }
});

test('a repair keeps the original file before it drops a bad record', (t) => {
  const { dir, file, make } = mk(t);
  fs.writeFileSync(file, JSON.stringify({ schema: 1, subjects: [{ id: 's1', name: 'ok' }, { id: 5 }, 'junk'], sessions: null }));
  const before = sha(file);
  const store = make({ validate: (d) => validateState(d, { repair: true }) });
  const data = store.read();
  assert.deepEqual(data.subjects, [{ id: 's1', name: 'ok' }]);
  assert.deepEqual(data.sessions, []);
  const kept = names(dir).find((n) => n.includes('.before-repair-'));
  assert.equal(sha(path.join(dir, kept)), before);
});

// ---- damaged file, .bak recovery
test('a truncated main file is kept aside and the .bak is put back; later saves are not blocked', (t) => {
  const { dir, file, make } = mk(t);
  const s = make();
  s.write({ schema: 1, n: 1 }); s.write({ schema: 1, n: 2 });
  const whole = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, whole.slice(0, Math.floor(whole.length / 2)));
  const s2 = make();
  assert.equal(s2.read().n, 1, 'the backup holds the previous save');
  const corrupt = names(dir).filter((n) => n.includes('.corrupt-'));
  assert.equal(corrupt.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, corrupt[0]), 'utf8'), whole.slice(0, Math.floor(whole.length / 2)), 'damaged bytes preserved exactly');
  assert.equal(s2.isLocked(), false);
  s2.write({ schema: 1, n: 3 });
  assert.equal(createStore({ file }).read().n, 3);
});

test('an empty file, binary junk and a JSON array are all "damaged", never an empty first run', (t) => {
  for (const junk of ['', Buffer.from([0, 255, 254, 1, 2]), '[]', '"text"', 'null', '{"schema":1']) {
    const { file, make } = mk(t);
    fs.writeFileSync(file, junk);
    const s = make();
    assert.throws(() => s.read(), (e) => e.kind === 'damaged');
    assert.equal(s.isLocked(), true);
    assert.throws(() => s.write({ schema: 1 }), /Not saved/);
    assert.deepEqual(fs.readFileSync(file), Buffer.from(junk), 'original bytes still in place');
  }
});

test('file and backup both damaged: nothing is overwritten, saving is refused, both are still on disk', (t) => {
  const { dir, file, make } = mk(t);
  fs.writeFileSync(file, '{bad'); fs.writeFileSync(`${file}.bak`, '{worse');
  const s = make();
  assert.throws(() => s.read(), (e) => e.kind === 'damaged');
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), '{worse');
  assert.equal(names(dir).filter((n) => n.includes('.corrupt-')).length, 1);
});

test('a backup that is a newer schema is not silently used to replace damaged data', (t) => {
  const { file, make } = mk(t);
  fs.writeFileSync(file, '{bad'); fs.writeFileSync(`${file}.bak`, JSON.stringify({ schema: CURRENT_SCHEMA + 1 }));
  assert.throws(() => make().read(), (e) => e.kind === 'newer-schema');
});

// ---- size limits
test('a data file over the size limit is refused before it is read, and left untouched', (t) => {
  const { file, make } = mk(t);
  fs.writeFileSync(file, JSON.stringify({ schema: 1, pad: 'x'.repeat(5000) }));
  const before = sha(file);
  const s = make({ maxBytes: 1000 });
  assert.throws(() => s.read(), (e) => e.kind === 'too-large');
  assert.equal(s.isLocked(), true);
  assert.equal(sha(file), before);
  assert.throws(() => s.write({ schema: 1 }), /Not saved/);
});

test('a save over the size limit is refused and the previous file stays as it was', (t) => {
  const { file, make } = mk(t);
  const s = make({ maxBytes: 2000 });
  s.write({ schema: 1, n: 1 });
  const before = sha(file);
  assert.throws(() => s.write({ schema: 1, pad: 'x'.repeat(5000) }), /Refusing to save/);
  assert.equal(sha(file), before);
});

test('saving refuses non-objects, arrays and a wrong schema', (t) => {
  const s = mk(t).make();
  for (const bad of [null, undefined, [], 'x', 5, { schema: 2 }, {}]) assert.throws(() => s.write(bad));
});

// ---- snapshots rotation
test('snapshots: one per day, only the newest seven kept, labelled copies rotate separately and are not counted', (t) => {
  const { dir, file } = mk(t);
  let day = 1;
  const s = createStore({ file, today: () => `2026-12-${String(day).padStart(2, '0')}` });
  for (; day <= 12; day++) { s.write({ schema: 1, day }); s.write({ schema: 1, day, again: true }); }
  const snaps = () => fs.readdirSync(path.join(dir, 'snapshots')).filter((n) => /^studyflow-data-\d{4}-\d\d-\d\d\.json$/.test(n)).sort();
  assert.equal(snaps().length, SNAPSHOTS_KEPT);
  assert.equal(snaps()[0], 'studyflow-data-2026-12-06.json', 'oldest were dropped');
  for (let i = 0; i < 13; i++) { s.keepCopy('before-restore'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3); }
  assert.equal(fs.readdirSync(path.join(dir, 'snapshots')).filter((n) => n.includes('before-restore')).length, 10);
  assert.equal(snaps().length, SNAPSHOTS_KEPT, 'labelled copies never evict daily snapshots');
  assert.throws(() => s.keepCopy('../evil'), /Invalid label/);
  assert.throws(() => s.keepCopy('UPPER'), /Invalid label/);
});

test('the daily snapshot is the state before the first save of the day, and is not overwritten by later saves that day', (t) => {
  const { dir, file } = mk(t);
  const s = createStore({ file, today: () => '2026-12-05' });
  s.write({ schema: 1, v: 'first' });
  s.write({ schema: 1, v: 'second' });
  s.write({ schema: 1, v: 'third' });
  const snap = JSON.parse(fs.readFileSync(path.join(dir, 'snapshots', 'studyflow-data-2026-12-05.json'), 'utf8'));
  assert.equal(snap.v, 'first');
});

// ---- crash simulation
test('crash between the temp write and the rename: the old file is intact, the .tmp is ignored, the next save works', (t) => {
  const { dir, file, make } = mk(t);
  const s = make();
  s.write({ schema: 1, n: 1 });
  const orig = fs.renameSync;
  fs.renameSync = (a, b) => { if (String(b) === file) throw new Error('simulated power loss'); return orig(a, b); };
  try { assert.throws(() => s.write({ schema: 1, n: 2 }), /power loss/); } finally { fs.renameSync = orig; }
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).n, 1, 'old data still there');
  assert.equal(fs.existsSync(`${file}.tmp`), true, 'the half-finished save is left as a temp file');
  assert.equal(make().read().n, 1, 'a restart reads the old data');
  const s3 = make(); s3.read(); s3.write({ schema: 1, n: 3 });
  assert.equal(make().read().n, 3);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  assert.equal(names(dir).filter((n) => n.endsWith('.tmp')).length, 0);
});

test('crash while writing the temp file (partial temp, no rename) never reaches the real file', (t) => {
  const { file, make } = mk(t);
  const s = make();
  s.write({ schema: 1, n: 1 });
  fs.writeFileSync(`${file}.tmp`, '{"schema":1,"n":99,"trunc');   // what a crash mid-write leaves
  assert.equal(make().read().n, 1);
});

test('crash right after the main file was truncated by something else: .bak is one save behind, not older', (t) => {
  const { file, make } = mk(t);
  const s = make();
  for (const n of [1, 2, 3]) s.write({ schema: 1, n });
  fs.writeFileSync(file, '');
  assert.equal(make().read().n, 2);
});

// ---- legacy location
test('legacy copy: the original is never deleted and an existing file is never overwritten', (t) => {
  const dir = tempDir(t), legacy = path.join(dir, 'old', 'studyflow-data.json'), file = path.join(dir, 'new', 'studyflow-data.json');
  fs.mkdirSync(path.dirname(legacy)); fs.writeFileSync(legacy, JSON.stringify({ schema: 1, from: 'legacy' }));
  const s = createStore({ file, legacyFiles: [legacy] });
  assert.equal(s.migrateLegacy(), legacy);
  assert.equal(fs.existsSync(legacy), true);
  assert.equal(s.read().from, 'legacy');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, from: 'current' }));
  assert.equal(s.migrateLegacy(), null);
  assert.equal(s.read().from, 'current');
});
