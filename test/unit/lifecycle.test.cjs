// Semester lifecycle (src/renderer/lifecycle.js): closure, results, carry-over, planned semesters, modes.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../src/renderer/lifecycle.js');
const C = require('../../src/renderer/core.js');

const base = () => ({
  settings: { term: { start: '2026-08-13', end: '2026-12-18' } },
  subjects: [{ id: 'physics', name: 'Physics II', earned: 1.3 }, { id: 'os', name: 'Operating Systems', earned: 2.6 }, { id: 'web', name: 'Web', earned: 4.5 }, { id: 'club', name: 'Club', kind: 'project' }],
  plans: [], tasks: [{ id: 't1', title: 'x', done: false }, { id: 't2', title: 'y', done: true }], sessions: []
});

test('first run wraps existing courses (not projects) into one active semester, idempotently', () => {
  const s = base();
  assert.equal(L.ensureLifecycle(s, { today: '2026-12-18', current: { code: '2026SEM02' } }), true);
  assert.equal(s.semesters.length, 1);
  assert.deepEqual(s.semesters[0].subjectIds, ['physics', 'os', 'web']);
  assert.equal(s.semesters[0].name, '2026 Semester 02');
  assert.equal(s.mode, 'academic');
  assert.equal(L.ensureLifecycle(s, { today: '2026-12-18' }), false);
});

test('a passed end date only suggests; it never closes', () => {
  const s = base(); L.ensureLifecycle(s, { today: '2026-12-19', current: { code: '2026SEM02' } });
  assert.equal(L.suggestStatus(s.semesters[0], '2026-12-19').suggested, 'grades_pending');
  assert.equal(s.semesters[0].status, 'active');
});

test('failed and passed subjects close the semester; pending ones keep it open as grades_pending', () => {
  const s = base(); L.ensureLifecycle(s, { today: '2026-12-18', current: { code: '2026SEM02' } });
  assert.equal(L.recordResult(s, '2026SEM02', 'physics', { outcome: 'failed' }), '');
  assert.equal(L.recordResult(s, '2026SEM02', 'os', { outcome: 'failed' }), '');
  const r = L.closeSemester(s, '2026SEM02', '2026-12-18');
  assert.equal(r.status, 'grades_pending');
  assert.equal(s.subjects.some((x) => x.archived), false, 'nothing archived while a result is missing');
  assert.equal(s.carryOver.length, 2);
  assert.equal(L.setStatus(s, '2026SEM02', 'closed'), 'Some subjects still have no result, so the semester cannot be closed yet.');
  L.recordResult(s, '2026SEM02', 'web', { outcome: 'passed', finalGrade: 7.2 });
  assert.equal(L.closeSemester(s, '2026SEM02', '2026-12-20').status, 'closed');
  assert.equal(s.subjects.find((x) => x.id === 'web').archived, true);
  assert.equal(s.subjects.find((x) => x.id === 'club').archived, undefined, 'projects are not touched');
  assert.equal(s.carryOver.length, 2, 'no duplicate carry-over on a second close pass');
  assert.equal(s.tasks.every((t) => t.semesterId === '2026SEM02'), true);
  assert.equal(s.tasks.length, 2, 'tasks are kept');
});

test('invalid results are refused', () => {
  const s = base(); L.ensureLifecycle(s, { current: { code: '2026SEM02' } });
  assert.match(L.recordResult(s, '2026SEM02', 'physics', { outcome: 'maybe' }), /Result must be/);
  assert.match(L.recordResult(s, '2026SEM02', 'nope', { outcome: 'passed' }), /not part/);
  assert.match(L.recordResult(s, '2026SEM02', 'physics', { outcome: 'passed', finalGrade: 'abc' }), /valid number/);
  assert.match(L.recordResult(s, 'zzz', 'physics', { outcome: 'passed' }), /does not exist/);
});

test('next semester is registered planned, hidden, never overwrites, activates only after the old one is done', () => {
  const s = base(); L.ensureLifecycle(s, { today: '2026-12-18', current: { code: '2026SEM02' } });
  const rec = C.setupRecords({ studyflowSetup: 1, subjects: [{ name: 'Algorithms', code: 'CS201', credits: 4, instructor: 'Dr X' }], classes: [{ subject: 'Algorithms', weekday: 0, time: '09:00', hours: 2 }] }, s, { today: '2027-01-11' });
  assert.deepEqual(rec.problems, []);
  const before = s.subjects.filter((x) => !x.archived).length;
  const r = L.registerSemester(s, { code: '2027sem01', start: '2027-01-11', end: '2027-05-21' }, rec);
  assert.equal(r.ok, true);
  assert.equal(s.subjects.filter((x) => !x.archived).length, before, 'lists unchanged while planned');
  const alg = s.subjects.find((x) => x.name === 'Algorithms');
  assert.equal(alg.credits, 4); assert.equal(alg.archived, true); assert.equal(alg.plannedFor, '2027SEM01');
  assert.match(L.registerSemester(s, { code: '2027SEM01', start: '2027-01-11', end: '2027-05-21' }, rec).error, /never overwritten/);
  assert.match(L.registerSemester(s, { code: '<bad>', start: '2027-01-11', end: '2027-05-21' }, rec).error, /short label/);
  assert.match(L.activateSemester(s, '2027SEM01').error, /still/);
  L.recordResult(s, '2026SEM02', 'physics', { outcome: 'failed' }); L.recordResult(s, '2026SEM02', 'os', { outcome: 'failed' }); L.recordResult(s, '2026SEM02', 'web', { outcome: 'passed' });
  L.closeSemester(s, '2026SEM02');
  L.setMode(s, 'vacation');
  assert.equal(L.activateSemester(s, '2027SEM01', '2027-01-11').ok, true);
  assert.equal(s.mode, 'academic');
  assert.equal(alg.archived, false); assert.equal(alg.plannedFor, undefined);
  assert.equal(s.carryOver.filter((c) => !c.resolved).length, 2, 'failed subjects still carried over');
});

test('modes switch both ways and are logged; academic needs an active semester', () => {
  const s = base(); L.ensureLifecycle(s, { current: { code: '2026SEM02' } });
  assert.equal(L.setMode(s, 'transition', '2026-12-18').ok, true);
  assert.equal(L.setMode(s, 'vacation', '2026-12-19').ok, true);
  s.semesters[0].status = 'closed';
  assert.match(L.setMode(s, 'academic').error, /needs an active semester/);
  s.semesters[0].status = 'active';
  assert.equal(L.setMode(s, 'academic').ok, true);
  assert.equal(s.modeLog.length, 3);
  s.sessions.push({ id: 's', subjectId: 'os', startedAt: '2026-10-01T10:00:00.000Z', endedAt: '2026-10-01T12:00:00.000Z' });
  assert.equal(L.retrospective(s, '2026SEM02').rows.find((r) => r.id === 'os').hours, 2);
  assert.match(L.setMode(s, 'weird').error, /Unknown/);
});

test('subjects can be added to an existing planned semester with classes and evaluation components; repeats are skipped', () => {
  const s = base(); L.ensureLifecycle(s, { today: '2026-12-18', current: { code: '2026SEM02' } });
  L.registerSemester(s, { code: '2027SEM01', start: '2027-01-04', end: '2027-06-30' }, { subjects: [], plans: [] });
  Object.assign(s.semesters.find((x) => x.id === '2027SEM01'), { classesStart: '2027-02-15', classesEnd: '2027-06-04' });
  const rec = C.setupRecords({ studyflowSetup: 1, term: { start: '2027-02-15', end: '2027-06-04' }, subjects: [{ name: 'Algorithms', code: 'CS201', credits: 4 }], classes: [{ subject: 'Algorithms', weekday: 0, time: '09:00', hours: 2 }] }, s);
  const a = L.addToPlanned(s, '2027SEM01', rec, [{ id: 'a1', subjectId: rec.subjects[0].id, title: 'Midterm', weight: 30, weightConfirmed: true }]);
  assert.deepEqual([a.ok, a.added], [true, 1]);
  assert.equal(s.plans.find((p) => p.subjectId === rec.subjects[0].id).repeatUntil, '2027-06-04');
  assert.equal(s.plans.find((p) => p.subjectId === rec.subjects[0].id).date, '2027-02-15');
  assert.equal(s.assessments.length, 1);
  assert.deepEqual(L.addToPlanned(s, '2027SEM01', rec).skipped, ['Algorithms']);
  assert.equal(s.subjects.filter((x) => x.name === 'Algorithms').length, 1);
  s.semesters.find((x) => x.id === '2026SEM02').status = 'closed';
  assert.match(L.addToPlanned(s, '2026SEM02', rec).error, /planned or active/);
});

test('a semester code can be any short label, kept in upper case', () => {
  assert.equal(L.normalizeCode('  fall   2027 '), 'FALL 2027');
  assert.equal(L.normalizeCode('2027 sem 01'), '2027SEM01');
  assert.equal(L.CODE_OK.test('2027-1'), true);
  assert.equal(L.CODE_OK.test('<x>'), false);
  assert.equal(L.CODE_OK.test('x'.repeat(25)), false);
});

test('a calendar saved with the semester code is found even when the semester has no calendarId', () => {
  const s = { semesters: [{ id: 'Spring 2027', code: 'Spring 2027', status: 'planned' }], academicCalendars: [{ id: 'SPRING 2027', events: [] }, { id: 'OTHER', events: [] }] };
  assert.equal(L.calendarFor(s, s.semesters[0]).id, 'SPRING 2027');
  s.semesters[0].calendarId = 'OTHER'; assert.equal(L.calendarFor(s, s.semesters[0]).id, 'OTHER');
  assert.equal(L.calendarFor({ academicCalendars: [] }, { code: 'x' }), undefined);
});

test('subjects from the first-run setup (no semester) can be moved into a planned semester and then activated', () => {
  const s = base(); s.settings.term = { start: '2026-12-18', end: '2027-04-17' };
  s.semesters = []; s.modeLog = []; s.mode = 'academic'; s.subjects = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', archived: true }, { id: 'p', name: 'Proj', kind: 'project' }];
  s.plans = [{ id: 'pl1', subjectId: 'a', title: 'A class' }, { id: 'pl2', subjectId: 'p', title: 'P' }]; s.assessments = [{ id: 'as1', subjectId: 'a' }];
  const r = L.registerSemester(s, { code: 'Spring 2027', start: '2026-12-18', end: '2027-04-17' }, { subjects: [], plans: [] });
  assert.equal(r.ok, true);
  assert.equal(L.unassignedSubjects(s).length, 1, 'only active courses count (not archived, not projects)');
  const moved = L.adoptUnassigned(s, 'SPRING 2027');
  assert.equal(moved.ok, true); assert.equal(moved.count, 1);
  assert.equal(s.subjects[0].semesterId, 'SPRING 2027'); assert.equal(s.plans[0].semesterId, 'SPRING 2027'); assert.equal(s.assessments[0].semesterId, 'SPRING 2027');
  assert.equal(s.plans[1].semesterId, undefined);
  assert.deepEqual(s.semesters[0].subjectIds, ['a']);
  assert.equal(L.adoptUnassigned(s, 'nope').ok, false);
  assert.equal(L.activateSemester(s, 'SPRING 2027', '2026-12-18').ok, true);
  assert.equal(s.subjects[0].archived, undefined);
});

test('an unnamed first semester is named in words, never with two ISO dates', () => {
  const s = base();
  L.ensureLifecycle(s, { today: '2026-12-19' });
  const name = s.semesters[0].name;
  assert.doesNotMatch(name, /\d{4}-\d{2}-\d{2}/);
  assert.match(name, /^Semester starting /);
  assert.match(name, /2026/);
});
