// Prioritizer (src/renderer/priority.js): explainable, deterministic, made-up fixtures only.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../src/renderer/priority.js');

const TODAY = '2026-12-21';
const ctx = (extra = {}) => ({ today: TODAY, mode: 'academic', freeHoursPerDay: 3, ...extra });
const plus = (n) => { const d = new Date('2026-12-21T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test('a 1-hour optional reading is LOW, a recovery exam in 5 days is CRITICAL (not all academic is critical)', () => {
  const reading = { id: 'r', title: 'Optional reading ch. 3', subjectId: 'web', kind: 'other', due: plus(10), estimateHours: 1 };
  const rec = { id: 'e', title: 'Recovery exam', subjectId: 'os', kind: 'exam', due: plus(5) };
  const c = ctx({ carryOver: [{ subjectId: 'os', resolved: false }] });
  assert.equal(P.scoreTask(reading, c).risk, 'LOW');
  const s = P.scoreTask(rec, c);
  assert.equal(s.risk, 'CRITICAL');
  assert.ok(s.flags.recovery);
  assert.ok(s.reasons.some((r) => /retake or recovery/.test(r)));
});

test('a gym habit with no deadline can be MEDIUM when it matches an active objective, LOW otherwise', () => {
  const gym = { id: 'g', title: 'Gym session', track: 'fitness', recurrence: 'weekly' };
  const withObj = P.scoreTask(gym, ctx({ objectives: [{ title: 'Go to the gym 3 times a week', track: 'fitness' }] }));
  const without = P.scoreTask(gym, ctx());
  assert.equal(withObj.risk, 'MEDIUM');
  assert.equal(without.risk, 'LOW');
  assert.ok(withObj.reasons.some((r) => /active objective/.test(r)));
});

test('ranking order follows risk, ties are stable, done/cancelled are excluded', () => {
  const tasks = [
    { id: 'a', title: 'Read', kind: 'other', due: plus(12), estimateHours: 1 },
    { id: 'b', title: 'Final exam', kind: 'exam', subjectId: 's', due: plus(3) },
    { id: 'c', title: 'Lab report', kind: 'lab', subjectId: 's', due: plus(6) },
    { id: 'd', title: 'Old', kind: 'exam', due: plus(1), done: true },
    { id: 'e', title: 'Gone', kind: 'exam', due: plus(1), cancelled: true }
  ];
  const r = P.rankTasks(tasks, ctx());
  assert.deepEqual(r.map((x) => x.id), ['b', 'c', 'a']);
  assert.deepEqual(r.map((x) => x.rank), [1, 2, 3]);
});

test('every item has plain-language reasons and estimates are flagged', () => {
  const r = P.rankTasks([{ id: 'x', title: 'Homework', kind: 'assignment', due: plus(4) }], ctx())[0];
  assert.ok(r.reasons.length >= 3 && r.reasons.every((s) => typeof s === 'string' && s.length > 10));
  assert.equal(r.flags.estimated, true);
  assert.ok(r.reasons.some((s) => /default estimate/.test(s)));
  const own = P.scoreTask({ id: 'y', title: 'H', kind: 'assignment', due: plus(4), estimateHours: 3 }, ctx());
  assert.ok(!own.flags.estimated);
});

test('manual priority and risk overrides always win and say so', () => {
  const low = { id: 'l', title: 'Optional reading', kind: 'other', due: plus(20), priorityOverride: 99 };
  const exam = { id: 'x', title: 'Exam', kind: 'exam', due: plus(2) };
  const r = P.rankTasks([exam, low], ctx());
  assert.equal(r[0].id, 'l');
  assert.equal(r[0].score, 99);
  assert.ok(/yourself/.test(r[0].reasons[0]) && r[0].flags.manualPriority);
  const ro = P.scoreTask({ id: 'm', title: 'Read', kind: 'other', due: plus(20), riskOverride: 'critical' }, ctx());
  assert.equal(ro.risk, 'CRITICAL');
  assert.ok(ro.score >= 80 && ro.flags.manualRisk);
  assert.equal(P.scoreTask({ id: 'n', title: 'Exam', kind: 'exam', due: plus(1), riskOverride: 'LOW' }, ctx()).risk, 'LOW');
});

test('dependency chains: dependents are blocked, prerequisites rise', () => {
  const tasks = [
    { id: 'setup', title: 'Set up dataset', kind: 'other', due: plus(14), estimateHours: 1 },
    { id: 'train', title: 'Train model', kind: 'assignment', due: plus(8), dependsOn: ['setup'] },
    { id: 'demo', title: 'Project demo', kind: 'presentation', due: plus(4), dependsOn: ['train'] }
  ];
  const alone = P.scoreTask({ id: 'setup', title: 'Set up dataset', kind: 'other', due: plus(14), estimateHours: 1 }, ctx());
  const c = ctx({ tasks });
  const setup = P.scoreTask(tasks[0], c), train = P.scoreTask(tasks[1], c);
  assert.ok(setup.score > alone.score);
  assert.equal(setup.flags.blocksOthers, 1);
  assert.ok(setup.flags.prerequisite);
  assert.ok(train.flags.blocked && train.blockedBy[0] === 'setup');
  assert.ok(train.reasons.some((r) => /cannot start yet/.test(r)));
  const ranked = P.rankTasks(tasks, c);
  const setupRank = ranked.find((x) => x.id === 'setup').rank, trainRank = ranked.find((x) => x.id === 'train').rank;
  assert.ok(setupRank < trainRank, 'the prerequisite outranks the task it blocks');
  // finishing the prerequisite unblocks the next one
  const done = P.scoreTask(tasks[1], ctx({ tasks: [{ ...tasks[0], done: true }, tasks[1], tasks[2]] }));
  assert.ok(!done.flags.blocked);
});

test('dependency cycles do not hang and are flagged', () => {
  const t = [{ id: 'a', title: 'A', dependsOn: ['b'], due: plus(3) }, { id: 'b', title: 'B', dependsOn: ['a'], due: plus(3) }];
  const r = P.rankTasks(t, ctx());
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.flags.cycle));
});

test('urgency and importance are distinct; difficulty is not criticality', () => {
  const urgent = P.scoreTask({ id: 'u', title: 'Read', kind: 'other', due: plus(0), estimateHours: 0.5 }, ctx());
  const big = P.scoreTask({ id: 'b', title: 'Exam', kind: 'exam', due: plus(30) }, ctx());
  assert.ok(urgent.urgency > big.urgency && big.importance > urgent.importance);
  const hard = P.scoreTask({ id: 'h', title: 'Read', kind: 'other', due: plus(10), difficulty: 1 }, ctx());
  const easy = P.scoreTask({ id: 'h', title: 'Read', kind: 'other', due: plus(10), difficulty: 0 }, ctx());
  assert.equal(hard.importance, easy.importance);
  assert.ok(hard.urgency >= easy.urgency);
});

test('overdue tasks are urgent but a low-stakes one never reaches CRITICAL', () => {
  const o = P.scoreTask({ id: 'o', title: 'Tidy notes', kind: 'other', due: plus(-3) }, ctx());
  assert.equal(o.urgency, 1);
  assert.ok(o.flags.overdue && o.risk !== 'CRITICAL');
  assert.ok(o.reasons[0].includes('Overdue by 3 days'));
  assert.equal(P.scoreTask({ id: 'o2', title: 'Exam', kind: 'exam', due: plus(-1) }, ctx()).risk, 'CRITICAL');
});

test('mode changes the weights: vacation discounts ordinary class work, not carry-over or career/fitness', () => {
  const hw = { id: 'h', title: 'Homework', kind: 'assignment', subjectId: 'web', due: plus(9) };
  const cv = { id: 'cv', title: 'Update CV and apply to internship', kind: 'other', due: plus(9) };
  const gym = { id: 'g', title: 'Gym', track: 'fitness', recurrence: 'daily' };
  const carryHw = { id: 'c', title: 'Homework', kind: 'assignment', subjectId: 'os', due: plus(9) };
  const acad = ctx({ carryOver: [{ subjectId: 'os' }] }), vac = ctx({ mode: 'vacation', carryOver: [{ subjectId: 'os' }] });
  assert.ok(P.scoreTask(hw, vac).importance < P.scoreTask(hw, acad).importance);
  assert.ok(P.scoreTask(cv, vac).importance > P.scoreTask(cv, acad).importance);
  assert.ok(P.scoreTask(gym, vac).importance > P.scoreTask(gym, acad).importance);
  assert.equal(P.scoreTask(carryHw, vac).importance, P.scoreTask(carryHw, acad).importance);
  const rec = { id: 'r', title: 'Recovery exam', subjectId: 'os', kind: 'exam', due: plus(5) };
  assert.equal(P.scoreTask(rec, vac).risk, 'CRITICAL');
});

test('workload warns when the hours before a deadline are not enough', () => {
  const tasks = [
    { id: 'p', title: 'Big project', kind: 'project', due: plus(1) },
    { id: 'e', title: 'Exam', kind: 'exam', due: plus(1) },
    { id: 'l', title: 'Lab', kind: 'lab', due: plus(30) }
  ];
  const w = P.workload(tasks, ctx());
  const bad = w.feasibility.filter((f) => !f.ok);
  assert.ok(bad.length >= 1);
  assert.ok(w.warnings.some((s) => /^Not enough time before .+: needs ~\d+(\.\d)? h, you have ~\d+(\.\d)? h/.test(s)));
  assert.equal(w.perDay.length, 7);
  assert.ok(w.perDay[0].overloaded);
  const ok = P.workload([{ id: 'z', title: 'Quiz', kind: 'quiz', due: plus(10) }], ctx());
  assert.equal(ok.warnings.length, 0);
  assert.ok(ok.feasibility[0].ok);
});

test('daily plan never exceeds the caps, includes breaks and keeps blocks sane', () => {
  const tasks = [
    { id: 'a', title: 'Exam prep', kind: 'exam', due: plus(1), estimateHours: 8 },
    { id: 'b', title: 'Project', kind: 'project', due: plus(2), estimateHours: 10 },
    { id: 'c', title: 'Lab', kind: 'lab', due: plus(2), estimateHours: 3 }
  ];
  const plan = P.dailyPlan(P.rankTasks(tasks, ctx()), { today: TODAY, availableHours: 6, dailyMaxFocusHours: 4, breaksEvery: 1.5, sleepHours: 8 });
  const work = plan.blocks.filter((b) => b.type === 'work'), brk = plan.blocks.filter((b) => b.type === 'break');
  const focus = work.reduce((s, b) => s + b.hours, 0), total = plan.blocks.reduce((s, b) => s + b.hours, 0);
  assert.ok(focus <= 4 + 1e-9);
  assert.ok(total <= 6 + 1e-9);
  assert.ok(brk.length >= 1);
  assert.notEqual(plan.blocks[plan.blocks.length - 1].type, 'break');
  assert.ok(work.every((b) => b.why && b.hours > 0));
  const small = P.dailyPlan(P.rankTasks(tasks, ctx()), { today: TODAY, availableHours: 2, sleepHours: 8, existingBlocks: [{ hours: 14.5 }] });
  assert.ok(small.blocks.reduce((s, b) => s + b.hours, 0) <= 1.5 + 1e-9);
});

test('impossible plans are prevented: non-critical gets a suggested date, critical never does', () => {
  const tasks = [
    { id: 'imp', title: 'Huge assignment', kind: 'assignment', due: plus(1), estimateHours: 20 },
    { id: 'crit', title: 'Final exam', kind: 'exam', due: plus(1), estimateHours: 20 },
    { id: 'fill', title: 'Quiz', kind: 'quiz', due: plus(1), estimateHours: 1.5 }
  ];
  const ranked = P.rankTasks(tasks, ctx());
  const plan = P.dailyPlan(ranked, { today: TODAY, availableHours: 10, dailyMaxFocusHours: 4 });
  const focus = plan.blocks.filter((b) => b.type === 'work').reduce((s, b) => s + b.hours, 0);
  assert.ok(focus <= 4 + 1e-9);
  const imp = plan.deferred.find((d) => d.taskId === 'imp');
  assert.ok(imp && /cannot fit/.test(imp.why) && /^\d{4}-\d{2}-\d{2}$/.test(imp.suggestedDate));
  assert.ok(plan.warnings.some((w) => /critical/.test(w)));
  plan.deferred.filter((d) => ranked.find((r) => r.id === d.taskId).risk === 'CRITICAL').forEach((d) => assert.equal(d.suggestedDate, null));
  const none = P.dailyPlan(ranked, { today: TODAY, availableHours: 0 });
  assert.equal(none.blocks.length, 0);
  assert.ok(none.warnings.length);
});

test('tasks with lots of slack are deferred, blocked tasks wait', () => {
  const tasks = [
    { id: 'far', title: 'Quiz', kind: 'quiz', due: plus(25), estimateHours: 1 },
    { id: 'pre', title: 'Prep', kind: 'assignment', due: plus(2) },
    { id: 'nxt', title: 'Next', kind: 'assignment', due: plus(3), dependsOn: ['pre'] }
  ];
  const plan = P.dailyPlan(P.rankTasks(tasks, ctx({ tasks })), { today: TODAY, availableHours: 6 });
  assert.ok(plan.deferred.find((d) => d.taskId === 'far').suggestedDate > TODAY);
  assert.ok(/Waiting on pre/.test(plan.deferred.find((d) => d.taskId === 'nxt').why));
  assert.ok(plan.blocks.some((b) => b.taskId === 'pre'));
});

test('weekly breakdown spreads work without overloading any day', () => {
  const tasks = [
    { id: 'p', title: 'Project', kind: 'project', due: plus(6), estimateHours: 12 },
    { id: 'a', title: 'Assignment', kind: 'assignment', due: plus(3), estimateHours: 4 },
    { id: 'g', title: 'Gym', track: 'fitness', recurrence: '3x week', estimateHours: 1 }
  ];
  const w = P.weeklyBreakdown(P.rankTasks(tasks, ctx()), { weekStart: TODAY, today: TODAY, freeHoursPerDay: 3, dailyMaxFocusHours: 4 });
  assert.equal(w.days.length, 7);
  w.days.forEach((d) => assert.ok(d.hours <= 3 + 1e-9, `${d.date} has ${d.hours}`));
  assert.ok(w.days.filter((d) => d.items.some((i) => i.taskId === 'g')).length >= 2);
  const heavy = P.weeklyBreakdown(P.rankTasks([{ id: 'x', title: 'Huge', kind: 'project', due: plus(1), estimateHours: 30 }], ctx()), { weekStart: TODAY, today: TODAY });
  assert.ok(heavy.unplaced.length === 1 && heavy.warnings.length === 1);
  heavy.days.forEach((d) => assert.ok(d.hours <= 3 + 1e-9));
});

test('deterministic and non-mutating', () => {
  const tasks = [
    { id: 'a', title: 'Exam', kind: 'exam', subjectId: 'os', due: plus(5), dependsOn: ['b'] },
    { id: 'b', title: 'Study', kind: 'assignment', due: plus(7) },
    { title: 'No id gym', track: 'fitness', recurrence: 'daily' }
  ];
  const c = ctx({ tasks, carryOver: [{ subjectId: 'os' }], objectives: ['gym'] });
  const snap = JSON.stringify([tasks, c]);
  const r1_ = P.rankTasks(tasks, c), r2_ = P.rankTasks(tasks, c);
  assert.deepEqual(r1_, r2_);
  assert.deepEqual(P.workload(tasks, c), P.workload(tasks, c));
  const o = { today: TODAY, availableHours: 5 };
  assert.deepEqual(P.dailyPlan(r1_, o), P.dailyPlan(r1_, o));
  assert.deepEqual(P.weeklyBreakdown(r1_, { weekStart: TODAY }), P.weeklyBreakdown(r1_, { weekStart: TODAY }));
  const rsnap = JSON.stringify(r1_);
  P.dailyPlan(r1_, o); P.weeklyBreakdown(r1_, { weekStart: TODAY });
  assert.equal(JSON.stringify(r1_), rsnap);
  assert.equal(JSON.stringify([tasks, c]), snap);
});

test('low confidence and completion are honoured', () => {
  const lo = P.scoreTask({ id: 'a', title: 'Maybe quiz', kind: 'quiz', due: plus(3), confidence: 0.3, source: 'calendar PDF' }, ctx());
  assert.ok(lo.flags.lowConfidence && lo.reasons.some((r) => /low confidence/.test(r)));
  const half = P.rankTasks([{ id: 'p', title: 'Project', kind: 'project', due: plus(5), completion: 50 }], ctx())[0];
  assert.equal(half.effortHours, 3);
});

test('workloadSummary never says "about 0 h" when undated tasks carry hours', () => {
  const both = P.workloadSummary({ totalHours: 3.5, unscheduledHours: 2 });
  assert.match(both, /about 3\.5 h of work in the next 7 days/); assert.match(both, /about 2 h more with no date/);
  const undatedOnly = P.workloadSummary({ totalHours: 0, unscheduledHours: 4 });
  assert.doesNotMatch(undatedOnly, /about 0 h/); assert.match(undatedOnly, /about 4 h/); assert.match(undatedOnly, /no date/);
  assert.match(P.workloadSummary({ totalHours: 0, unscheduledHours: 0 }), /no time estimates/i);
  assert.match(P.workloadSummary({ totalHours: 5, unscheduledHours: 0 }), /^about 5 h of work in the next 7 days \(estimate\)\.?$/);
});
