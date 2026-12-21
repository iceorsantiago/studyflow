// SF-005: the shape check used on restore (strict), on load (repair) and before every save.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { validateState } = require('../../src/renderer/core.js');
const { createStore } = require('../../src/main/store.cjs');

// The shape of a real export (every collection the app writes, with realistic records).
const realExport = () => ({
  schema: 1, backupType: 'full', backupCreatedAt: '2026-11-10T20:00:00.000Z', updatedAt: '2026-11-10T19:59:00.000Z',
  settings: { categories: ['Study', 'Class', 'Gym'], weeklyTarget: 12, ollamaModel: 'qwen2.5:7b' },
  subjects: [{ id: 'chem', name: 'Chemistry', short: 'Chemistry', color: '#d7a06b', target: 3, units: [{ id: 'u1', name: 'Bonds', topics: [] }] }],
  sessions: [{ id: 's1', category: 'Study', subjectId: 'chem', activity: 'Read ch. 4', startedAt: '2026-11-10T14:00:00.000Z', endedAt: '2026-11-10T15:00:00.000Z', status: 'finished', pauses: [] }],
  tasks: [{ id: 't1', title: 'Lab report', due: '2026-11-12', done: false }],
  plans: [{ id: 'p1', title: 'Chemistry', date: '2026-09-01', time: '09:00', duration: 2, category: 'Class', recurrence: 'weekly', weekday: 1 }],
  assessments: [{ id: 'a1', title: 'Midterm', subjectId: 'chem', weight: 30, points: null }],
  goals: [{ id: 'g1', title: 'Study 12 h a week', metric: { kind: 'study-week' } }],
  documents: [{ path: '/home/u/Documents/syllabus.pdf', name: 'syllabus.pdf' }], ignoredSources: ['/home/u/old.pdf'],
  meetings: [{ id: 'm1', type: 'Other', purpose: 'Advisor' }], journals: [{ id: 'j1', date: '2026-11-10', text: 'Studied' }],
  aiQueue: [{ id: 'q1', status: 'Queued', title: 'Note' }], scheduleChanges: [{ id: 'c1', kind: 'cancel', planId: 'p1', date: '2026-11-11' }],
  pendingQuestions: [{ id: 'pq', title: 'Gym' }], weeklyReviews: [], audit: [{ id: 'au', action: 'x' }], futureField: { kept: true }
});

test('validateState accepts a real export and keeps unknown keys', () => {
  const r = validateState(realExport());
  assert.equal(r.ok, true, r.problems.join(' | '));
  assert.deepEqual(r.data.futureField, { kept: true });
});

test('validateState rejects each malformed collection with a readable reason', () => {
  const cases = [
    [{ tasks: 'oops' }, /"tasks" should be a list but is string/],
    [{ plans: null }, /"plans" should be a list but is empty \(null\)/],
    [{ goals: 5 }, /"goals" should be a list but is number/],
    [{ subjects: [{ id: 'x' }] }, /subjects\[0\] is missing name/],
    [{ sessions: [42] }, /sessions\[0\] is not a record/],
    [{ tasks: [{ id: 't', title: '  ' }] }, /tasks\[0\] is missing title/],
    [{ aiQueue: [{ id: 'q' }] }, /aiQueue\[0\] is missing status/],
    [{ ignoredSources: [1, 'ok'] }, /"ignoredSources" has 1 entries that are not text/],
    [{ settings: [] }, /"settings" should be a group/],
    [{ settings: { categories: 'Study' } }, /settings.categories/],
    [{ schema: 2 }, /format 2 is not 1/]
  ];
  for (const [patch, re] of cases) {
    const r = validateState({ ...realExport(), ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.problems.join(' '), re);
  }
  assert.equal(validateState('nope').ok, false);
  assert.equal(validateState([]).ok, false);
});

test('validateState in repair mode turns broken lists into empty ones and drops broken records only', () => {
  const bad = { ...realExport(), tasks: 'oops', plans: null, goals: 5, subjects: [{ id: 'x' }, { id: 'ok', name: 'Fine' }] };
  const r = validateState(bad, { repair: true });
  assert.equal(r.ok, true);
  assert.deepEqual([r.data.tasks, r.data.plans, r.data.goals], [[], [], []]);
  assert.deepEqual(r.data.subjects.map((s) => s.id), ['ok']);
  assert.equal(r.problems.length, 4);
  assert.equal(bad.tasks, 'oops', 'the input is not mutated');
});

test('store repairs a malformed file on load, reports it and keeps the original', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const raw = JSON.stringify({ schema: 1, subjects: [{ id: 'x' }], sessions: [{ id: 's' }], tasks: 'oops', plans: null, goals: 5 });
  fs.writeFileSync(file, raw);
  const store = createStore({ file, validate: (d) => validateState(d, { repair: true }) });
  const data = store.read();
  assert.deepEqual([data.tasks, data.plans, data.goals, data.subjects], [[], [], [], []]);
  const rep = store.lastRepairs();
  assert.equal(rep.problems.length, 4);
  assert.equal(fs.readFileSync(path.join(dir, rep.kept), 'utf8'), raw);
  // a clean file reports nothing and keeps no copy
  fs.writeFileSync(file, JSON.stringify(realExport()));
  store.read();
  assert.deepEqual(store.lastRepairs().problems, []);
});

test('store keeps a labelled copy before a restore, at most 10 per label', (t) => {
  const dir = tempDir(t);
  const store = createStore({ file: path.join(dir, 'studyflow-data.json') });
  assert.equal(store.keepCopy('before-restore'), null, 'nothing to keep yet');
  store.write({ schema: 1, n: 1 });
  assert.throws(() => store.keepCopy('../x'), /Invalid label/);
  for (let i = 0; i < 12; i++) store.keepCopy('before-restore');
  // names include milliseconds; equal names overwrite, so count is between 1 and 10
  const n = fs.readdirSync(store.snapshotDir).filter((x) => x.startsWith('studyflow-data-before-restore-')).length;
  assert.ok(n >= 1 && n <= 10, String(n));
});

test('SF-007: save errors lose the IPC wrapper and file-system codes become plain sentences', () => {
  const { cleanError, saveErrorText } = require('../../src/renderer/core.js');
  const ipc = (m) => new Error(`Error invoking remote method 'store:save': Error: ${m}`);
  assert.equal(cleanError(ipc('boom')), 'boom');
  assert.equal(cleanError('plain'), 'plain');
  assert.match(saveErrorText(ipc("EACCES: permission denied, open '/x/studyflow-data.json.tmp'")), /^The data folder cannot be written \(permission denied\)/);
  assert.match(saveErrorText(ipc('ENOSPC: no space left on device, write')), /disk is full/);
  assert.match(saveErrorText(ipc('EROFS: read-only file system')), /mounted read-only/);
  assert.equal(saveErrorText(ipc('Not saved: the data file on disk could not be opened.')), 'the data file on disk could not be opened.');
  assert.doesNotMatch(saveErrorText(ipc('EACCES: x')), /invoking|remote method|EACCES/);
});
