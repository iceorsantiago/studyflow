// Vacation plan (src/renderer/vacation.js): workouts, objectives, skills, applications, career tasks, safe weeks, reviews.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const V = require('../../src/renderer/vacation.js');

const O = require('../../src/renderer/objectives.js');
const T = require('../../src/renderer/taskops.js');
const REAL = { objectives: O, taskops: T };
// The original tests exercise the stand-alone behaviour; the shared-model tests below pass REAL explicitly.
V.setDeps({ objectives: null, taskops: null });
const fresh = () => { const s = {}; V.ensureVacation(s); return s; };
const TODAY = '2027-01-13'; // a Wednesday

test('ensureVacation is idempotent and keeps existing data', () => {
  const s = { workouts: [{ id: 'w1' }] };
  assert.equal(V.ensureVacation(s), true);
  assert.equal(V.ensureVacation(s), false);
  assert.equal(s.workouts.length, 1);
  assert.equal(s.financeEnabled, false);
});

test('workout validation failures', () => {
  const s = fresh();
  const bad = [
    { date: '2027-13-40', type: 'gym', minutes: 30 }, { date: TODAY, type: 'yoga', minutes: 30 },
    { date: TODAY, type: 'gym', minutes: 0 }, { date: TODAY, type: 'gym', minutes: 481 },
    { date: TODAY, type: 'gym', minutes: 30, rpe: 11 }, { date: TODAY, type: 'gym', minutes: 30, rpe: 0 },
    { date: TODAY, type: 'run', minutes: 30, distanceKm: -1 },
    { date: TODAY, type: 'gym', minutes: 30, exercises: [{ name: 'x', sets: [{ reps: 0, weight: 10 }] }] },
    { date: TODAY, type: 'gym', minutes: 30, exercises: [{ name: 'x', sets: [{ reps: 5, weight: -2 }] }] },
    { date: TODAY, type: 'gym', minutes: 30, exercises: [{ name: '', sets: [] }] }
  ];
  for (const w of bad) { const r = V.addWorkout(s, w); assert.equal(r.ok, false, JSON.stringify(w)); assert.ok(r.error); }
  assert.equal(s.workouts.length, 0);
  const good = V.addWorkout(s, { date: TODAY, type: 'gym', minutes: 45, rpe: 7, exercises: [{ name: 'Squat', sets: [{ reps: 5, weight: 40 }] }] });
  assert.equal(good.ok, true);
  assert.equal(s.workouts[0].source, 'recorded');
  assert.equal(V.removeWorkout(s, 'nope').ok, false);
  assert.equal(V.removeWorkout(s, good.workout.id).ok, true);
});

test('fitnessStats: weekly sessions, streaks, consecutive days', () => {
  const s = fresh();
  for (const d of ['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01', '2027-01-11', '2027-01-12', '2027-01-13']) V.addWorkout(s, { date: d, type: 'gym', minutes: 40 });
  const st = V.fitnessStats(s, TODAY, { weeklyTarget: 3 });
  assert.deepEqual(st.weeks.map((w) => w.sessions), [3, 3, 0, 3].slice(0, 4).map((x, i) => [3, 3, 0, 3][i]));
  assert.equal(st.consecutiveTrainingDays, 3);
  assert.equal(st.restDays, 0);
  assert.ok(st.bestStreakWeeks >= 2);
  assert.equal(st.weeks.length, 4);
  const empty = V.fitnessStats(fresh(), TODAY);
  assert.equal(empty.currentStreakWeeks, 0);
  assert.equal(empty.restDays, null);
});

test('suggestTrainingWeek is safe, deterministic, an estimate, with no loads', () => {
  for (const experience of ['new', 'some', 'regular']) for (let daysPerWeek = 0; daysPerWeek <= 9; daysPerWeek++) {
    const a = V.suggestTrainingWeek({ daysPerWeek, experience });
    assert.deepEqual(a, V.suggestTrainingWeek({ daysPerWeek, experience }));
    assert.equal(a.estimate, true);
    assert.ok(a.days.length >= 2 && a.days.length <= 5);
    assert.ok(a.restDays >= 2);
    const set = new Set(a.days.map((d) => d.dow));
    for (const d of set) { let n = 1, c = d; while (set.has((c + 1) % 7) && n < 8) { n++; c = (c + 1) % 7; } assert.ok(n <= 3, 'run of ' + n); }
    assert.ok(a.notes.some((n) => /ramp up/i.test(n)));
    assert.doesNotMatch(JSON.stringify(a), /\b\d+\s?(kg|lb|lbs|%)\b|1rm|one-rep/i);
  }
  const mw = V.suggestTrainingWeek({ daysPerWeek: 5, experience: 'regular', available: [1, 2, 3, 4, 5] });
  assert.ok(mw.days.every((d) => d.dow >= 1 && d.dow <= 5));
  assert.ok(mw.days.length <= 3 || mw.days.length <= 5);
  assert.equal(V.suggestTrainingWeek({ daysPerWeek: 5, experience: 'new' }).days.length, 3);
});

test('objectives: proposed never counts until accepted; origin and validation', () => {
  const s = fresh();
  assert.equal(V.addObjective(s, { area: 'nope', title: 'x' }).ok, false);
  assert.equal(V.addObjective(s, { area: 'fitness', title: '' }).ok, false);
  assert.equal(V.addObjective(s, { area: 'fitness', title: 'x', due: 'soon' }).ok, false);
  const mine = V.addObjective(s, { area: 'fitness', title: 'Run 5k', target: 5, unit: 'km' }).objective;
  assert.equal(mine.status, 'active');
  const ai = V.addObjective(s, { area: 'career', title: 'Idea', source: 'ai', status: 'active' }).objective;
  assert.equal(ai.status, 'proposed');
  assert.deepEqual(V.commitments(s).map((o) => o.id), [mine.id]);
  assert.equal(V.updateObjective(s, ai.id, { status: 'done' }).ok, false);
  assert.equal(V.acceptObjective(s, mine.id).ok, false);
  assert.equal(V.acceptObjective(s, ai.id).ok, true);
  assert.equal(V.commitments(s).length, 2);
  V.updateObjective(s, mine.id, { current: 2.5 });
  assert.equal(V.objectiveProgress(s.objectives[0]), 0.5);
  assert.equal(V.updateObjective(s, mine.id, { source: 'ai' }).objective.source, 'you');
});

test('skills template is unrated and gaps separate rated from unrated', () => {
  const s = fresh();
  assert.equal(V.seedSkills(s), 12);
  assert.equal(V.seedSkills(s), 0);
  for (const k of ['Linux', 'Git', 'Docker', 'CI/CD', 'Python', 'Bash', 'Cloud basics', 'Monitoring', 'Infrastructure as code', 'Networking', 'SQL', 'Testing']) assert.ok(s.skills.some((x) => x.name === k), k);
  assert.ok(s.skills.every((x) => x.level === null && x.evidence === ''));
  let g = V.skillGaps(s);
  assert.equal(g.gaps.length, 0);
  assert.equal(g.notYetRated.length, 12);
  assert.equal(V.setSkill(s, 's1', { level: 5 }).ok, false);
  assert.equal(V.setSkill(s, 's1', { level: 1 }).ok, true);
  assert.equal(V.setSkill(s, 's2', { level: 3, target: 2 }).ok, true);
  g = V.skillGaps(s);
  assert.deepEqual(g.gaps.map((x) => x.name), ['Linux']);
  assert.equal(g.notYetRated.length, 10);
  assert.equal(V.addSkill(s, 'linux').ok, false);
  assert.equal(V.setCareerTarget(s, { roles: ['DevOps engineer'], notes: 'n' }).ok, true);
  assert.equal(V.setCareerTarget(s, { roles: 'x' }).ok, false);
});

test('applications: history, stalled, summary, validation', () => {
  const s = fresh();
  assert.equal(V.addApplication(s, { company: '', role: 'r' }).ok, false);
  assert.equal(V.addApplication(s, { company: 'Acme', role: 'r', status: 'weird' }).ok, false);
  assert.equal(V.addApplication(s, { company: 'Acme', role: 'r', appliedOn: 'x' }).ok, false);
  const a = V.addApplication(s, { company: 'Acme', role: 'Junior DevOps', status: 'applied', appliedOn: '2026-12-20' }, { today: '2026-12-20' }).application;
  const b = V.addApplication(s, { company: 'Globex', role: 'SRE', status: 'target' }, { today: '2027-01-12' }).application;
  const c = V.addApplication(s, { company: 'Initech', role: 'Dev', status: 'applied' }, { today: '2026-12-25' }).application;
  assert.equal(V.updateApplication(s, c.id, { status: 'rejected' }, { today: '2027-01-05' }).ok, true);
  assert.deepEqual(c.history.map((h) => h.status), ['applied', 'rejected']);
  assert.equal(V.updateApplication(s, 'zz', {}).ok, false);
  assert.equal(V.updateApplication(s, a.id, { status: 'nope' }).ok, false);
  assert.deepEqual(V.stalledApplications(s, TODAY).map((x) => x.id), [a.id]);
  assert.equal(V.stalledApplications(s, TODAY, 30).length, 0);
  V.updateApplication(s, a.id, { status: 'screening', nextStep: 'call' }, { today: '2027-01-10' });
  assert.equal(V.stalledApplications(s, TODAY).length, 0);
  const sum = V.pipelineSummary(s);
  assert.equal(sum.total, 3);
  assert.equal(sum.open, 2);
  assert.equal(sum.byStatus.rejected, 1);
  void b;
});

test('career tasks: template is proposed, tracking only, accept before done', () => {
  const s = fresh();
  const r = V.seedVacation(s, { today: TODAY, vacationEnds: '2027-02-28' });
  assert.equal(r.ok, true);
  assert.ok(s.careerTasks.length >= 6);
  assert.ok(s.careerTasks.every((t) => t.source === 'template' && t.status === 'proposed' && t.done === false));
  const tracks = new Set(s.careerTasks.map((t) => t.track));
  for (const t of ['github', 'linkedin', 'portfolio', 'interview', 'learning']) assert.ok(tracks.has(t), t);
  assert.ok(s.careerTasks.some((t) => /audit/i.test(t.title) && /before changing/i.test(t.title)));
  assert.ok(s.careerTasks.some((t) => /verif/i.test(t.title)));
  const id = s.careerTasks[0].id;
  assert.equal(V.setCareerTaskDone(s, id, true).ok, false);
  assert.equal(V.acceptCareerTask(s, id).ok, true);
  assert.equal(V.acceptCareerTask(s, id).ok, false);
  assert.equal(V.setCareerTaskDone(s, id, true, { today: TODAY }).ok, true);
  assert.equal(V.addCareerTask(s, { track: 'x', title: 't' }).ok, false);
  assert.equal(V.addCareerTask(s, { track: 'github', title: 't', due: '31/12' }).ok, false);
  assert.equal(V.addCareerTask(s, { track: 'github', title: 'mine' }).task.status, 'accepted');
});

test('seedVacation is idempotent, proposes only, and never overwrites existing items', () => {
  const s = fresh();
  V.seedVacation(s, { today: TODAY });
  const snap = JSON.stringify(s);
  V.seedVacation(s, { today: TODAY });
  assert.equal(JSON.stringify(s), snap);
  assert.ok(s.objectives.every((o) => o.status === 'proposed' && o.source === 'template'));
  assert.equal(V.commitments(s).length, 0);
  assert.equal(V.seedVacation(fresh(), { vacationEnds: 'bad' }).ok, false);
  const own = fresh();
  V.addObjective(own, { area: 'personal', title: 'Read' });
  V.seedVacation(own, {});
  assert.equal(own.objectives.length, 1);
  assert.ok(own.careerTasks.length > 0);
});

test('reviews use consistency wording and no shaming language', () => {
  const s = fresh();
  V.seedVacation(s, {});
  const empty = V.weeklyReview(s, '2027-01-11');
  V.addWorkout(s, { date: '2027-01-12', type: 'run', minutes: 30 });
  V.acceptCareerTask(s, 't1'); V.setCareerTaskDone(s, 't1', true, { today: '2027-01-12' });
  const app = V.addApplication(s, { company: 'Acme', role: 'r', status: 'applied' }, { today: '2027-01-11' }).application;
  V.updateApplication(s, app.id, { status: 'interview' }, { today: '2027-01-12' });
  V.acceptObjective(s, 'o1');
  const full = V.weeklyReview(s, '2027-01-11');
  assert.equal(full.workouts, 1);
  assert.equal(full.careerTasksDone, 1);
  assert.equal(full.applicationsMoved, 1);
  assert.equal(full.objectives.length, 1);
  const month = V.monthlySummary(s, '2027-01-01');
  assert.equal(month.monthEnd, '2027-01-31');
  assert.equal(month.workouts, 1);
  const banned = /\b(fail(ed|ure|ing)?|lazy|laziness|should have|shouldn't have|slack(ed|ing)?|behind|disappoint\w*|guilty|excuses?|worthless|only \d+)\b/i;
  for (const r of [empty, full, month, V.monthlySummary(fresh(), '2027-02-01')]) { assert.doesNotMatch(r.summary, banned); assert.match(r.summary, /consisten|showing up|matters more/i); }
  assert.match(empty.summary, /fine/);
});

test('weeklyLoad warns on overload and on everything packed; cap is configurable', () => {
  const s = fresh();
  assert.equal(V.weeklyLoad(s, {}).overloaded, false);
  V.addObjective(s, { area: 'fitness', title: 'a', hours: 8 });
  V.addObjective(s, { area: 'career', title: 'b', hours: 8 });
  V.addObjective(s, { area: 'technical', title: 'c', hours: 8 });
  V.addObjective(s, { area: 'personal', title: 'p', source: 'ai', hours: 50 }); // proposed: ignored
  const l = V.weeklyLoad(s, { hoursAvailable: 30 });
  assert.equal(l.totalHours, 24);
  assert.ok(l.warnings.some((w) => /all busy/.test(w)));
  assert.equal(l.warnings.length, 1);
  const tight = V.weeklyLoad(s, { hoursAvailable: 20 });
  assert.ok(tight.warnings.some((w) => /free/.test(w)));
  assert.equal(V.weeklyLoad(s, { hoursAvailable: 100 }).overloaded, false);
  V.seedVacation(fresh(), {});
  const t = fresh(); V.seedVacation(t, {}); V.acceptCareerTask(t, 't1');
  assert.equal(V.weeklyLoad(t, {}).byArea.career, 2);
});

test('finance is gated by financeEnabled', () => {
  const s = fresh();
  assert.equal(V.addExpense(s, { date: TODAY, amount: 5, category: 'food' }).ok, false);
  assert.equal(V.financeSummary(s, '2027-01-01'), null);
  s.financeEnabled = true;
  assert.equal(V.addExpense(s, { date: TODAY, amount: -5 }).ok, false);
  assert.equal(V.addExpense(s, { date: 'x', amount: 5 }).ok, false);
  assert.equal(V.addExpense(s, { date: TODAY, amount: 5.256, category: 'food' }).ok, true);
  V.addExpense(s, { date: '2027-02-01', amount: 9 });
  const f = V.financeSummary(s, '2027-01-01');
  assert.equal(f.total, 5.26);
  assert.deepEqual(f.byCategory, { food: 5.26 });
  s.financeEnabled = 'yes';
  assert.equal(V.financeSummary(s, '2027-01-01'), null);
});

test('the module hard-codes no personal data', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/renderer/vacation.js'), 'utf8');
  assert.doesNotMatch(src, /gmail\.com|linkedin\.com\/in|github\.com\//i);
  const s = fresh(); V.seedVacation(s, { today: TODAY });
  assert.doesNotMatch(JSON.stringify(s), /@/i);
});

// ---- Vacation is a lens over the shared model (objectives + tasks) ----
const OPTS = { deps: REAL, today: TODAY };

test('accepting "Train 3 sessions per week" creates one real objective with 3 plans and no duplicate', () => {
  const s = fresh();
  V.seedVacation(s, { today: TODAY });
  const o = s.objectives.find((x) => /3|Train/.test(x.title) && x.unit === 'sessions per week');
  assert.equal(o.status, 'proposed');
  assert.equal(s.subjects?.length || 0, 0, 'a proposal creates nothing shared');
  const r = V.acceptObjective(s, o.id, OPTS);
  assert.equal(r.ok, true);
  assert.equal(o.status, 'active');
  assert.ok(o.linkedSubjectId);
  const habits = s.subjects.filter((x) => x.projectKind === 'habit');
  assert.equal(habits.length, 1);
  assert.equal(habits[0].id, o.linkedSubjectId);
  assert.equal(s.plans.filter((p) => p.objectiveId === habits[0].id).length, 3);
  assert.equal(habits[0].target, 3.75, '4 h a week over 3 sessions rounds to 1.25 h each');
  // migrate afterwards does not create a second one
  const m = V.migrateVacation(s, REAL, { today: TODAY });
  assert.equal(m.objectives, 0);
  assert.equal(s.subjects.filter((x) => x.projectKind === 'habit').length, 1);
});

test('own Gym objective (5 days x 2 h) is created straight into the shared model', () => {
  const s = fresh();
  const r = V.addObjective(s, { area: 'fitness', title: 'Gym', timesPerWeek: 5, hoursPerSession: 2, hours: 10 }, OPTS);
  assert.equal(r.ok, true);
  assert.ok(r.shared.ok);
  assert.equal(s.plans.filter((p) => p.objectiveId === r.objective.linkedSubjectId).length, 5);
  assert.equal(V.addObjective(s, { area: 'fitness', title: 'x', timesPerWeek: 9 }, OPTS).ok, false);
  const load = V.weeklyLoad(s, {});
  assert.equal(load.byArea.fitness, 10);
  assert.equal(load.totalHours, 10);
});

test('objectives without a frequency become one real task, kept in sync both ways', () => {
  const s = fresh();
  const r = V.addObjective(s, { area: 'technical', title: 'Finish one project', target: 1, unit: 'project', hours: 6, due: '2027-02-01' }, OPTS);
  assert.equal(r.ok, true);
  const o = r.objective;
  assert.ok(o.taskId && !o.linkedSubjectId);
  const task = s.tasks.find((t) => t.id === o.taskId);
  assert.equal(task.due, '2027-02-01');
  assert.equal(task.estimateHours, 6);
  assert.equal(s.tasks.length, 1);
  assert.equal(V.updateObjective(s, o.id, { status: 'done' }, OPTS).ok, true);
  assert.equal(task.done, true);
  assert.equal(V.migrateVacation(s, REAL, { today: TODAY }).objectives, 0);
  assert.equal(s.tasks.length, 1);
});

test('accepting a career task creates one real task; completing from either side stays in sync', () => {
  const s = fresh();
  V.seedVacation(s, { today: TODAY });
  const id = s.careerTasks[0].id, hours = s.careerTasks[0].hours;
  const r = V.acceptCareerTask(s, id, OPTS);
  assert.equal(r.ok, true);
  const link = s.careerTasks.find((t) => t.id === id);
  const task = s.tasks.find((t) => t.id === link.taskId);
  assert.equal(s.tasks.length, 1);
  assert.equal(task.source, 'career');
  assert.equal(task.track, link.track);
  assert.equal(task.estimateHours, hours);
  assert.equal(V.acceptCareerTask(s, id, OPTS).ok, false);
  // done from Vacation completes the real task
  assert.equal(V.setCareerTaskDone(s, id, true, { today: '2027-01-12', deps: REAL }).ok, true);
  assert.equal(task.done, true);
  // undone from the Tasks side flows back
  T.completeTask(s, task.id, false);
  V.syncCareerTasks(s);
  assert.equal(link.done, false);
  assert.equal(V.careerTaskList(s).filter((x) => x.kind === 'task').length, 1);
  // done from the Tasks side flows back too
  T.completeTask(s, task.id, true, { now: '2027-01-12T12:00:00.000Z' });
  V.syncCareerTasks(s);
  assert.equal(link.done, true);
  // adding your own is a real task immediately
  const mine = V.addCareerTask(s, { track: 'linkedin', title: 'LinkedIn refactor', hours: 2 }, OPTS);
  assert.ok(mine.realTask);
  assert.equal(s.tasks.filter((t) => t.title === 'LinkedIn refactor').length, 1);
});

test('migrateVacation moves accepted items once, keeps proposals, and is idempotent', () => {
  const s = fresh();
  V.addObjective(s, { area: 'fitness', title: 'Run', target: 4, unit: 'sessions per week', hours: 4 }); // legacy: no deps
  V.addObjective(s, { area: 'career', title: 'Pipeline', target: 5, unit: 'applications tracked' });
  V.seedVacation(s, { today: TODAY });
  V.acceptCareerTask(s, 't1'); V.setCareerTaskDone(s, 't1', true, { today: '2027-01-12' });
  V.addCareerTask(s, { track: 'github', title: 'mine' });
  assert.equal((s.subjects || []).length, 0);
  assert.equal(s.tasks, undefined);
  const first = V.migrateVacation(s, REAL, { today: TODAY });
  assert.equal(first.objectives, 2);
  assert.equal(first.tasks, 2);
  assert.equal(s.subjects.filter((x) => x.projectKind === 'habit').length, 1);
  assert.equal(s.plans.filter((p) => p.objectiveId).length, 4);
  assert.equal(s.tasks.length, 3, 'Pipeline task + two career tasks');
  assert.ok(s.tasks.find((t) => t.track === 'github' && t.title === 'mine'));
  assert.equal(s.tasks.find((t) => t.title.startsWith('GitHub profile audit')).done, true);
  assert.equal(s.careerTasks.filter((t) => t.status === 'proposed').length, s.careerTasks.length - 2, 'proposals stay proposals');
  const snap = JSON.stringify(s);
  const second = V.migrateVacation(s, REAL, { today: TODAY });
  assert.deepEqual([second.objectives, second.tasks], [0, 0]);
  assert.equal(JSON.stringify(s), snap);
});

test('weekly review counts each thing once (objective sessions, career tasks, no double count)', () => {
  const s = fresh();
  V.addObjective(s, { area: 'fitness', title: 'Gym', timesPerWeek: 3, hoursPerSession: 1 }, OPTS);
  V.seedVacation(s, { today: TODAY });
  V.acceptCareerTask(s, 't1', OPTS);
  V.addCareerTask(s, { track: 'linkedin', title: 'LinkedIn refactor' }, OPTS);
  V.setCareerTaskDone(s, 't1', true, { today: '2027-01-12', deps: REAL });
  const occs = O.occurrences(s, '2027-01-11', '2027-01-17');
  assert.ok(occs.length >= 1, 'sessions start on the start date');
  assert.equal(O.logSession(s, occs[0].planId, occs[0].date, 'done', { today: occs[0].date }).ok, true);
  const wk = V.weeklyReview(s, '2027-01-11', { deps: REAL });
  assert.equal(wk.careerTasksDone, 1);
  assert.equal(wk.objectives.length, 1);
  assert.equal(wk.objectives[0].progress, 33);
  assert.equal(wk.objectives[0].shared, true);
  assert.equal(V.monthlySummary(s, '2027-01-01', { deps: REAL }).careerTasksDone, 1);
  // weekly load: the Gym objective is counted once (3 h), the open LinkedIn task once, the done task never
  const load = V.weeklyLoad(s, {});
  assert.equal(load.byArea.fitness, 3);
  assert.equal(load.totalHours, 3 + 0, 'LinkedIn refactor has no hours');
  // completing the other task from the Tasks side is picked up without double counting
  const li = s.tasks.find((t) => t.title === 'LinkedIn refactor');
  T.completeTask(s, li.id, true, { now: '2027-01-13T15:00:00.000Z' });
  assert.equal(V.weeklyReview(s, '2027-01-11', { deps: REAL }).careerTasksDone, 2);
});

// ---- beta-test regressions ----
test('fitnessStats counts finished fitness-objective sessions and uses the objectives weekly target', () => {
  const s = fresh();
  s.subjects = [{ id: 'gym', name: 'Gym', archived: false, timesPerWeek: 5, objective: { area: 'fitness', days: [0, 1, 2, 3, 4], active: true } }];
  const day = (d) => new Date(`${d}T18:00:00`).toISOString();
  s.sessions = [
    { id: 'a', subjectId: 'gym', status: 'finished', startedAt: day('2027-01-11'), endedAt: day('2027-01-11') },
    { id: 'b', subjectId: 'gym', status: 'finished', startedAt: day('2027-01-12'), endedAt: day('2027-01-12') },
    { id: 'c', subjectId: 'gym', status: 'running', startedAt: day('2027-01-13') },
  ];
  const st = V.fitnessStats(s, TODAY, {});
  assert.equal(st.weeklyTarget, 5);
  assert.equal(st.weeks[st.weeks.length - 1].sessions, 2);
  assert.equal(st.totalSessions, 2);
  // a workout on the same day is the same training, not a second session
  s.workouts.push({ id: 'w1', date: '2027-01-11', type: 'gym', minutes: 60 });
  assert.equal(V.fitnessStats(s, TODAY, {}).weeks[3].sessions, 2);
  // no fitness objective: the old default of 3 is unchanged
  assert.equal(V.fitnessStats(fresh(), TODAY, {}).weeklyTarget, 3);
});

test('migrateVacation links a frequency-less goal to an existing scheduled objective of the same name (no duplicate task)', () => {
  const s = fresh();
  const gym = O.createObjective(s, { name: 'Gym', area: 'fitness', timesPerWeek: 5, hoursPerSession: 2, startDate: TODAY }, { today: TODAY, uid: (() => { let i = 0; return () => `g${++i}`; })() });
  assert.equal(gym.ok, true);
  s.objectives.push({ id: 'o1', area: 'fitness', title: 'Gym', status: 'active', hours: 12, source: 'you' });
  V.migrateVacation(s, REAL, { today: TODAY });
  assert.equal(s.objectives[0].linkedSubjectId, gym.objective.id);
  assert.equal((s.tasks || []).filter((t) => t.title === 'Gym').length, 0);
});
