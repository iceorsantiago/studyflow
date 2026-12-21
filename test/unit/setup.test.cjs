// SF-001: setup files (import/export of subjects, weekly classes, goals and term) and a neutral first run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../src/renderer/core.js');

const SETUP = {
  studyflowSetup: 1, name: 'Ana', term: { start: '2026-08-13', end: '2026-12-18' }, categories: ['Study', 'Lab work'],
  subjects: [{ name: 'Chemistry', aliases: ['quimica'], target: 3 }, { id: 'bio', name: 'Biology', color: '#123456' }],
  classes: [{ subject: 'quimica', weekday: 1, time: '9:00', hours: 2, location: 'Room 4', kind: 'Lecture' }, { subject: 'bio', weekday: 3, time: '14:00', hours: 1.5 }, { subject: 'Nope', weekday: 1, time: '10:00' }, { subject: 'bio', weekday: 7, time: '10:00' }],
  goals: [{ title: 'Pass Chemistry' }]
};

test('setupRecords builds subjects, weekly classes from the term start, goals and categories, and lists what it skipped', () => {
  const r = C.setupRecords(SETUP, { subjects: [], plans: [], goals: [], settings: { categories: ['Study'] } });
  assert.deepEqual(r.subjects.map((s) => [s.id, s.name, s.aliases]), [['chemistry', 'Chemistry', ['quimica']], ['bio', 'Biology', []]]);
  assert.equal(r.subjects[1].color, '#123456');
  assert.deepEqual(r.plans.map((p) => [p.subjectId, p.weekday, p.time, p.date, p.repeatUntil, p.duration]), [['chemistry', 1, '09:00', '2026-08-18', '2026-12-18', 2], ['bio', 3, '14:00', '2026-08-13', '2026-12-18', 1.5]]);
  assert.equal(r.plans[0].sub, 'Lecture · Room 4');
  assert.equal(r.problems.length, 2);
  assert.deepEqual(r.categories, ['Lab work']);
  assert.equal(r.goals[0].title, 'Pass Chemistry');
  assert.deepEqual(r.settings, { term: SETUP.term, userName: 'Ana' });
});

test('setupRecords never duplicates: importing twice adds nothing, and aliases merge into existing subjects', () => {
  const first = C.setupRecords(SETUP, { subjects: [], plans: [], goals: [] });
  const state = { subjects: first.subjects, plans: first.plans, goals: first.goals, settings: {} };
  const again = C.setupRecords({ ...SETUP, subjects: [...SETUP.subjects, { name: 'chemistry', aliases: ['chem'] }] }, state);
  assert.deepEqual([again.subjects.length, again.plans.length, again.goals.length], [0, 0, 0]);
  assert.deepEqual(again.updated, [{ id: 'chemistry', aliases: ['quimica', 'chem'] }]);
  assert.match(C.setupRecords({ subjects: [] }, state).problems[0], /not a StudyFlow setup file/);
});

test('exportSetup and setupRecords round-trip a timetable', () => {
  const first = C.setupRecords(SETUP, { subjects: [], plans: [], goals: [] });
  const out = C.exportSetup({ subjects: first.subjects, plans: first.plans, goals: first.goals, settings: { term: SETUP.term, categories: ['Study'] } });
  assert.equal(out.studyflowSetup, 1);
  const back = C.setupRecords(out, { subjects: [], plans: [], goals: [] });
  assert.deepEqual(back.plans.map((p) => [p.subjectId, p.weekday, p.time, p.duration, p.location]), first.plans.map((p) => [p.subjectId, p.weekday, p.time, p.duration, p.location]));
});

test('the shipped code holds no personal data and starts neutral', () => {
  const src = ['src/renderer/app.js', 'src/renderer/core.js', 'src/renderer/index.html', 'src/main/main.cjs', 'forge.config.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')).join('\n');
  assert.doesNotMatch(src, /senescyt|P1-A\d|PB-A\d|E1-FIS|ACADEMIC_CONTEXT|Student representation|University meeting/i);
  assert.deepEqual(C.DEFAULT_CATEGORIES, ['Study', 'Class', 'Work', 'Exercise', 'Sleep', 'Meal', 'Break', 'Rest', 'Personal', 'Social', 'Other']);
});

test('SF-001b: grades follow the chosen scale and pass mark instead of assuming /10 and 6', () => {
  const mk = (gradeScale, subject, assessments = []) => { const state = { settings: { gradeScale }, subjects: [subject], assessments }; return C.createCore({ getState: () => state, now: () => new Date('2026-11-01T12:00:00Z') }); };
  // 0–20 with a pass mark of 10: 8 earned, 50% left -> needs 4/20
  let c = mk({ kind: '0-20', pass: 10 }, { id: 'a', name: 'A', gradeMode: 'weighted' }, [{ subjectId: 'a', weight: 50, weightConfirmed: true, points: 16 }, { subjectId: 'a', weight: 50, weightConfirmed: true, points: null, due: '2026-12-01', title: 'Final' }]);
  assert.equal(c.gradePoints(c.subjectById('a')), 8);
  let g = c.gradeGap(c.subjectById('a'));
  assert.equal(g.state, 'needed'); assert.equal(g.required, 4); assert.match(g.text, /4\.0 \/ 20/);
  // percent: 30 points, 40% weight left, pass 60 -> 75% needed
  c = mk({ kind: 'percent' }, { id: 'a', name: 'A', gradeMode: 'weighted' }, [{ subjectId: 'a', weight: 60, weightConfirmed: true, points: 50 }, { subjectId: 'a', weight: 40, weightConfirmed: true, points: null }]);
  g = c.gradeGap(c.subjectById('a'));
  assert.equal(g.required, 75); assert.match(g.text, /75%/);
  // A–F: a C average passes at C; letters parse to grade points
  c = mk({ kind: 'A-F' }, { id: 'a', name: 'A', earned: 2.3 });
  assert.equal(c.gradeScale().pass, 2);
  assert.equal(c.gradeGap(c.subjectById('a')).state, 'passed');
  assert.equal(c.parseGrade('B'), 3); assert.equal(c.parseGrade('a-'), 3.7); assert.ok(Number.isNaN(c.parseGrade('G')));
  assert.equal(c.formatGrade(3.2), 'B (3.2)');
  // out of reach uses the scale's maximum
  c = mk({ kind: '0-100', pass: 70 }, { id: 'a', name: 'A', gradeMode: 'weighted' }, [{ subjectId: 'a', weight: 80, weightConfirmed: true, points: 40 }, { subjectId: 'a', weight: 20, weightConfirmed: true, points: null }]);
  g = c.gradeGap(c.subjectById('a'));
  assert.equal(g.state, 'out-of-reach'); assert.match(g.text, /52\.0 \/ 100/);
  // a pass mark outside the scale falls back to the scale's default; invalid input is NaN
  c = mk({ kind: '0-10', pass: 50 }, { id: 'a', name: 'A' });
  assert.equal(c.gradeScale().pass, 6); assert.ok(Number.isNaN(c.parseGrade('15'))); assert.equal(c.parseGrade(''), null);
});

test('SF-002: changePlan edits or deletes one occurrence, this and future, or a whole weekly series', () => {
  let n = 0; const newId = () => `new${++n}`;
  const series = { id: 'c', title: 'Chem', date: '2026-09-01', time: '09:00', duration: 2, category: 'Class', recurrence: 'weekly', weekday: 1, repeatUntil: '2026-12-15' };
  const base = { plans: [series, { id: 'x', title: 'Gym', date: '2026-10-01', time: '18:00' }], scheduleChanges: [{ id: 'k', kind: 'cancel', planId: 'c', date: '2026-09-08' }] };
  const state = (r) => ({ getState: () => ({ plans: r.plans, scheduleChanges: r.scheduleChanges }) });
  const on = (r, date) => C.createCore(state(r)).plansOn(date).map((p) => `${p.title}@${p.time}`);
  // one occurrence moved to 11:00
  let r = C.changePlan(base, 'c', { scope: 'occurrence', date: '2026-10-06', patch: { time: '11:00' }, newId });
  assert.deepEqual(on(r, '2026-10-06'), ['Chem@11:00']); assert.deepEqual(on(r, '2026-10-13'), ['Chem@09:00']);
  // one occurrence deleted
  r = C.changePlan(base, 'c', { scope: 'occurrence', date: '2026-10-06', remove: true, newId });
  assert.deepEqual(on(r, '2026-10-06'), []); assert.deepEqual(on(r, '2026-10-13'), ['Chem@09:00']);
  // this and future: moved to Thursday from Oct 6; September untouched
  r = C.changePlan(base, 'c', { scope: 'future', date: '2026-10-06', patch: { weekday: 3 }, newId });
  assert.deepEqual(on(r, '2026-09-29'), ['Chem@09:00']); assert.deepEqual(on(r, '2026-10-06'), []); assert.deepEqual(on(r, '2026-10-08'), ['Chem@09:00']);
  assert.equal(r.plans.find((p) => p.id === 'c').repeatUntil, '2026-10-05');
  // this and future deleted
  r = C.changePlan(base, 'c', { scope: 'future', date: '2026-10-06', remove: true, newId });
  assert.deepEqual(on(r, '2026-09-29'), ['Chem@09:00']); assert.deepEqual(on(r, '2026-10-13'), []);
  // from the first day on = the whole series
  r = C.changePlan(base, 'c', { scope: 'future', date: '2026-09-01', remove: true, newId });
  assert.equal(r.plans.some((p) => p.id === 'c'), false); assert.equal(r.scheduleChanges.length, 0);
  // all: edit in place (weekday change moves the start), delete removes its cancellations too
  r = C.changePlan(base, 'c', { scope: 'all', patch: { weekday: 4, time: '10:00' }, newId });
  assert.deepEqual(on(r, '2026-09-04'), ['Chem@10:00']); assert.deepEqual(on(r, '2026-09-01'), []);
  r = C.changePlan(base, 'c', { scope: 'all', remove: true, newId });
  assert.deepEqual([r.plans.map((p) => p.id), r.scheduleChanges], [['x'], []]);
  // a one-off plan ignores the scope
  r = C.changePlan(base, 'x', { scope: 'occurrence', date: '2026-10-01', patch: { time: '19:00' }, newId });
  assert.equal(r.plans.find((p) => p.id === 'x').time, '19:00');
  assert.equal(base.plans.length, 2, 'input not mutated');
});
