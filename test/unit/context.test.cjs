// Structured AI context (src/renderer/context.js). All fixtures are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const X = require('../../src/renderer/context.js');

const TODAY = '2026-12-18';
const mk = () => ({
  mode: 'transition',
  subjects: [
    { id: 'physics', name: 'Physics II', earned: 1.3, pass: 7 }, { id: 'os', name: 'Operating Systems', earned: 2.6, pass: 7 },
    { id: 'web', name: 'Web', earned: 4.5, pass: 7 }, { id: 'net', name: 'Networks', earned: 9, pass: 7 }
  ],
  semesters: [
    { id: '2026SEM02', code: '2026SEM02', start: '2026-08-13', end: '2026-12-18', status: 'grades_pending', subjectIds: ['physics', 'os', 'web', 'net'],
      results: { physics: { outcome: 'failed', finalGrade: null, recordedOn: TODAY, source: 'you' }, os: { outcome: 'failed', finalGrade: null, recordedOn: TODAY, source: 'you' }, web: { outcome: 'passed', finalGrade: null, recordedOn: TODAY, source: 'you' } } },
    { id: '2027SEM01', code: '2027SEM01', start: '2027-03-01', end: '2027-07-10', status: 'planned', subjectIds: [] },
    { id: '2026SEM01', code: '2026SEM01', start: '2026-03-01', end: '2026-07-10', status: 'closed', subjectIds: [], results: {} }
  ],
  carryOver: [{ id: 'c1', semesterId: '2026SEM02', subjectId: 'physics', name: 'Physics II', reason: 'failed', action: '', resolved: false, createdOn: TODAY }],
  tasks: [
    { id: 't1', title: 'Lab report', due: '2026-12-20', semesterId: '2026SEM02' },
    { id: 't2', title: 'Late essay', due: '2027-01-30', semesterId: '2026SEM02', dependsOn: ['t1'] },
    { id: 't3', title: 'Study plan', source: 'ai' }, { id: 't4', title: 'Old', semesterId: '2026SEM01' }
  ],
  goals: [{ title: 'Pass OS', status: 'Active', due: '2027-07-01' }, { title: 'Learn Rust', status: 'Done' }, { title: 'Run 5k', status: 'proposed', aiSuggested: true }],
  profile: { facts: [{ text: 'I am in a computer science club', source: 'you' }, { text: 'Seems to prefer mornings', source: 'ai' }] },
  skills: [{ name: 'Python', rating: 4 }, { name: 'Rust' }],
  academicCalendars: []
});
const lineOf = (c, re) => Object.values(c.tiers).flat().find((l) => re.test(l.text));

test('tiers, tags and passed/failed/pending are distinguished', () => {
  const c = X.buildContext(mk(), { today: TODAY, purpose: 'closure' });
  assert.deepEqual(Object.keys(c.tiers), ['verified', 'calendar', 'confirmed', 'analytics', 'ai', 'assumptions']);
  assert.match(c.text, /\[verified · you, 2026-12-18\] Physics II: failed \(carried over\)/);
  assert.match(c.text, /Web: passed/);
  assert.match(c.text, /Networks: pending/);
  assert.equal(lineOf(c, /Goal \(completed\): Learn Rust/).tier, 'confirmed');
  assert.equal(lineOf(c, /Goal \(active\): Pass OS/).tier, 'confirmed');
  assert.equal(lineOf(c, /Goal \(proposed\): Run 5k/).tier, 'ai');
  assert.equal(lineOf(c, /Study plan/).tier, 'ai');
  assert.equal(lineOf(c, /prefer mornings/).tier, 'ai');
  assert.equal(lineOf(c, /computer science club/).tier, 'verified');
  assert.match(c.text, /Current mode: transition/);
  assert.match(c.text, /2026SEM01 \(historical|2026 Semester 01 \(historical/);
  assert.match(c.text, /\(planned, status planned\)/);
  assert.match(c.text, /due 2027-01-30; depends on "Lab report" \(open\) - blocked/);
});

test('missing items', () => {
  const c = X.buildContext(mk(), { today: TODAY, purpose: 'career' });
  assert.ok(c.missing.some((m) => /planned but has no subjects/.test(m)));
  assert.ok(c.missing.some((m) => /No academic calendar for 2027 Semester 01/.test(m)));
  assert.ok(c.missing.some((m) => /Networks: result is pending/.test(m)));
  assert.ok(c.missing.some((m) => /Unrated skills: Rust/.test(m)));
  assert.ok(c.missing.some((m) => /Physics II: no decision/.test(m)));
});

test('contradictions', () => {
  const s = mk();
  s.semesters[2].status = 'closed';
  const c = X.buildContext(s, { today: TODAY });
  assert.ok(c.contradictions.some((m) => /Web: unverified: your recorded points \(4\.5\) are below the pass mark \(7\).*I am using the result you gave/.test(m)));
  assert.ok(c.contradictions.some((m) => /closed but 1 task/.test(m)));
  assert.ok(c.contradictions.some((m) => /Late essay.*after 2026 Semester 02 ends/.test(m)));
  s.semesters[0].results.web.finalGrade = 8;
  assert.ok(!X.buildContext(s, { today: TODAY }).contradictions.some((m) => /Web: unverified/.test(m)));
});

test('truncation drops lowest tiers first and stays bounded', () => {
  const s = mk();
  s.assumptions = Array.from({ length: 30 }, (_, i) => `guess number ${i} about something`);
  const full = X.buildContext(s, { today: TODAY, maxChars: 100000 });
  assert.match(full.text, /guess number 29/);
  const cut = X.buildContext(s, { today: TODAY, maxChars: full.text.length - 300 });
  assert.ok(cut.text.length <= full.text.length - 300);
  assert.match(cut.text, /omitted to fit/);
  assert.match(cut.text, /Physics II: failed/);
  assert.ok(!/guess number 29/.test(cut.text));
  const tiny = X.buildContext(s, { today: TODAY, maxChars: 1700 });
  assert.ok(tiny.text.length <= 1700);
  assert.ok(!/guess number/.test(tiny.text));
  assert.match(tiny.text, /Current mode/);
});

test('deterministic, recomputed, does not mutate', () => {
  const s = mk(), before = JSON.stringify(s);
  const a = X.buildContext(s, { today: TODAY }), b = X.buildContext(s, { today: TODAY });
  assert.equal(a.text, b.text);
  assert.equal(JSON.stringify(s), before);
  s.semesters[0].results.os.outcome = 'passed';
  assert.match(X.buildContext(s, { today: TODAY }).text, /Operating Systems: passed/);
});

test('sourceOf, explain and rules', () => {
  assert.deepEqual(X.sourceOf({ source: 'ai' }), { tier: 'ai', source: 'ai', date: '' });
  assert.equal(X.sourceOf({ status: 'proposed' }).tier, 'ai');
  assert.equal(X.sourceOf({ aiSuggested: true }).tier, 'ai');
  assert.equal(X.sourceOf({ recordedOn: '2026-12-18' }, 'verified').date, '2026-12-18');
  const e = X.explain('Retake Physics II', [{ source: 'you', recordedOn: TODAY, tier: 'verified' }, 'custom']);
  assert.match(e.text, /Retake Physics II \(because: \[verified · you, 2026-12-18\]; custom\)/);
  assert.match(X.explain('x', []).text, /guess/);
  for (const w of ['never invent', 'inference as fact', 'missing', 'ambiguity', 'source tag']) assert.match(X.RULES.toLowerCase(), new RegExp(w));
});

test('no personal data in the module source', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/renderer/context.js'), 'utf8');
  assert.doesNotMatch(src, /gmail\.com|github\.com\/[a-z]|linkedin\.com\/in/i);
});
