// Objectives (src/renderer/objectives.js): recurring measurable activities that fill the schedule.
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../../src/renderer/objectives.js');

// 2026-12-21 is a Monday.
const MON = '2026-12-21';
let n = 0;
const uid = () => `id${++n}`;
const base = () => ({ subjects: [{ id: 'math', name: 'Math', kind: 'course' }], plans: [], scheduleChanges: [], sessions: [], tasks: [], settings: { categories: ['Study', 'Exercise', 'Work', 'Personal'] } });
const gym = (s, extra = {}) => O.createObjective(s, { name: 'Gym', area: 'fitness', timesPerWeek: 5, hoursPerSession: 2, time: '18:00', startDate: MON, ...extra }, { today: MON, uid });
const real = (r) => { assert.equal(r.ok, true, r.error); return r; };

test('suggestDays spreads sessions over the week', () => {
  assert.deepEqual(O.suggestDays(5), [0, 1, 2, 3, 4]);
  assert.deepEqual(O.suggestDays(3), [0, 2, 4]);
  assert.deepEqual(O.suggestDays(2), [1, 4]);
  assert.deepEqual(O.suggestDays(7), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(O.suggestDays(4), [0, 1, 3, 4]);
  assert.deepEqual(O.suggestDays(6), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(O.suggestDays(1), [2]);
  assert.deepEqual(O.suggestDays(0), []);
});

test('create: subject, mirrors and five stable plans', () => {
  const s = base();
  const r = real(gym(s));
  const sub = r.objective;
  assert.equal(sub.projectKind, 'habit'); assert.equal(sub.kind, 'project');
  assert.equal(sub.domain, 'fitness'); assert.equal(sub.timesPerWeek, 5); assert.equal(sub.target, 10);
  assert.deepEqual(sub.objective.days, [0, 1, 2, 3, 4]);
  assert.equal(sub.objective.category, 'Exercise'); assert.equal(sub.objective.active, true);
  assert.equal(s.plans.length, 5);
  assert.deepEqual(s.plans.map((p) => p.id), [0, 1, 2, 3, 4].map((d) => `obj-${sub.id}-${d}`));
  const p = s.plans[2];
  assert.deepEqual({ t: p.title, time: p.time, dur: p.duration, rec: p.recurrence, wd: p.weekday, src: p.source, oid: p.objectiveId, sid: p.subjectId, date: p.date }, { t: 'Gym', time: '18:00', dur: 2, rec: 'weekly', wd: 2, src: 'objective', oid: sub.id, sid: sub.id, date: '2026-12-23' });
  assert.deepEqual(O.checkConsistency(s), []);
});

test('first plan date is the first matching weekday on or after the start date', () => {
  const s = base();
  real(O.createObjective(s, { name: 'Run', area: 'fitness', days: [0, 6], startDate: '2026-12-23' }, { today: MON, uid }));
  assert.deepEqual(s.plans.map((p) => p.date).sort(), ['2026-12-27', '2026-12-28']);
});

test('domains by area', () => {
  const s = base();
  const d = (area, name) => real(O.createObjective(s, { name, area, timesPerWeek: 1 }, { today: MON, uid })).objective.domain;
  assert.equal(d('career', 'A'), 'work'); assert.equal(d('technical', 'B'), 'work'); assert.equal(d('personal', 'C'), 'personal'); assert.equal(d('finance', 'D'), 'personal'); assert.equal(d('fitness', 'E'), 'fitness');
});

test('five-days-a-week gym over three consecutive weeks: 15 occurrences, no duplicates', () => {
  const s = base(); real(gym(s));
  const occ = O.occurrences(s, MON, '2027-01-10');
  assert.equal(occ.length, 15);
  assert.equal(new Set(occ.map((o) => `${o.planId}@${o.date}`)).size, 15);
  assert.ok(occ.every((o) => o.status === 'planned' && o.hours === 2 && o.time === '18:00'));
  assert.deepEqual(occ.map((o) => o.date).slice(0, 6), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28']);
  // crosses the year boundary without losing or doubling Dec 31 / Jan 1
  assert.ok(occ.some((o) => o.date === '2026-12-31') && occ.some((o) => o.date === '2027-01-01'));
  assert.equal(O.occurrences(s, '2026-12-19', '2026-12-20').length, 0); // before start, weekend
});

test('log done: progress 1/5 and 2/10 hours; session shape; idempotent', () => {
  const s = base(); const sub = real(gym(s)).objective;
  const pid = `obj-${sub.id}-0`;
  const now = new Date(2026, 11, 21, 20, 30);
  const r = O.logSession(s, pid, MON, 'done', { today: MON, now, uid });
  assert.equal(r.ok, true); assert.equal(r.changed, true);
  const ses = s.sessions[0];
  assert.equal(ses.status, 'finished'); assert.equal(ses.source, 'objective'); assert.equal(ses.entryType, 'manual');
  assert.deepEqual([ses.subjectId, ses.subjectIds, ses.objectiveId, ses.planId, ses.planDate, ses.activity, ses.category], [sub.id, [sub.id], sub.id, pid, MON, 'Gym', 'Exercise']);
  assert.equal(new Date(ses.startedAt).getTime(), new Date(2026, 11, 21, 18, 0).getTime());
  assert.equal(new Date(ses.endedAt).getTime(), new Date(2026, 11, 21, 20, 0).getTime());
  assert.equal(ses.early, undefined);
  const p = O.progress(s, sub.id, MON);
  assert.deepEqual([p.week.done, p.week.target, p.week.hoursDone, p.week.hoursTarget, p.week.pct, p.week.planned], [1, 5, 2, 10, 20, 4]);
  const again = O.logSession(s, pid, MON, 'done', { today: MON, now, uid });
  assert.equal(again.ok, true); assert.equal(again.changed, false); assert.equal(s.sessions.length, 1);
  assert.equal(O.occurrences(s, MON, MON)[0].status, 'done'); assert.equal(O.occurrences(s, MON, MON)[0].sessionId, ses.id);
  assert.equal(O.undoLog(s, pid, MON).changed, true);
  assert.equal(s.sessions.length, 0); assert.equal(O.progress(s, sub.id, MON).week.done, 0);
  assert.equal(O.undoLog(s, pid, MON).changed, false);
});

test('skip: idempotent, shows skipped, done replaces skipped and back', () => {
  const s = base(); const sub = real(gym(s)).objective; const pid = `obj-${sub.id}-1`, d = '2026-12-22';
  assert.equal(O.logSession(s, pid, d, 'skipped', { today: MON, uid }).changed, true);
  assert.equal(O.logSession(s, pid, d, 'skipped', { today: MON, uid }).changed, false);
  assert.equal(s.scheduleChanges.length, 1);
  assert.deepEqual(s.scheduleChanges[0], { id: s.scheduleChanges[0].id, kind: 'cancel', planId: pid, date: d, reason: 'skipped', objectiveId: sub.id });
  assert.equal(O.occurrences(s, d, d)[0].status, 'skipped');
  assert.equal(O.progress(s, sub.id, MON).week.skipped, 1);
  // done replaces skipped
  assert.equal(O.logSession(s, pid, d, 'done', { today: d, now: new Date(2026, 11, 22, 20), uid }).ok, true);
  assert.equal(s.scheduleChanges.length, 0); assert.equal(s.sessions.length, 1);
  assert.deepEqual(O.checkConsistency(s), []);
  // skipped replaces done
  assert.equal(O.logSession(s, pid, d, 'skipped', { today: d, uid }).ok, true);
  assert.equal(s.sessions.length, 0); assert.equal(s.scheduleChanges.length, 1);
  assert.equal(O.undoLog(s, pid, d).changed, true); assert.equal(s.scheduleChanges.length, 0);
});

test('logging in the future is allowed but flagged early', () => {
  const s = base(); const sub = real(gym(s)).objective;
  const r = O.logSession(s, `obj-${sub.id}-4`, '2026-12-25', 'done', { today: MON, now: new Date(2026, 11, 21, 9), uid });
  assert.equal(r.ok, true); assert.equal(r.early, true); assert.equal(s.sessions[0].early, true);
});

test('invalid logging is rejected with an error', () => {
  const s = base(); const sub = real(gym(s)).objective;
  assert.match(O.logSession(s, 'nope', MON, 'done', { today: MON, uid }).error, /does not exist/);
  assert.match(O.logSession(s, `obj-${sub.id}-0`, '2026-12-22', 'done', { today: MON, uid }).error, /not planned/); // Tuesday
  assert.match(O.logSession(s, `obj-${sub.id}-0`, '2026-12-14', 'done', { today: MON, uid }).error, /not planned/); // before start
  assert.equal(O.logSession(s, `obj-${sub.id}-0`, MON, 'maybe', { today: MON, uid }).ok, false);
  assert.equal(O.logSession(s, `obj-${sub.id}-0`, 'x', 'done', { today: MON, uid }).ok, false);
  assert.equal(O.undoLog(s, 'nope', MON).ok, false);
  assert.equal(s.sessions.length, 0);
});

test('reschedule (move) keeps the count at five', () => {
  const C = require('../../src/renderer/core.js');
  const s = base(); const sub = real(gym(s)).objective; const pid = `obj-${sub.id}-1`;
  const r = C.changePlan({ plans: s.plans, scheduleChanges: s.scheduleChanges }, pid, { scope: 'occurrence', date: '2026-12-22', patch: { date: '2026-12-26' }, newId: () => 'copy1' });
  s.plans = r.plans; s.scheduleChanges = r.scheduleChanges;
  // the app's drag-move patches the copy onto the new day
  s.plans.find((p) => p.id === 'copy1').date = '2026-12-26';
  const occ = O.occurrences(s, MON, '2026-12-27');
  assert.equal(occ.filter((o) => o.status !== 'moved').length, 5);
  assert.equal(occ.filter((o) => o.status === 'moved').length, 1);
  const copy = occ.find((o) => o.planId === 'copy1');
  assert.equal(copy.date, '2026-12-26'); assert.equal(copy.status, 'planned'); assert.equal(copy.movedFrom, pid);
  assert.equal(O.progress(s, sub.id, MON).week.planned, 5);
  // the moved copy can be logged and is not duplicated
  assert.equal(O.logSession(s, 'copy1', '2026-12-26', 'done', { today: '2026-12-26', now: new Date(2026, 11, 26, 20), uid }).ok, true);
  assert.equal(O.occurrences(s, '2026-12-26', '2026-12-26')[0].status, 'done');
  assert.match(O.logSession(s, pid, '2026-12-22', 'done', { today: MON, uid }).error, /moved/);
  assert.equal(O.todayItems(s, '2026-12-22').filter((i) => i.type === 'objective').length, 0);
});

test('edit 5 -> 3 days keeps ids of kept weekdays and removes the rest with their future changes only', () => {
  const s = base(); const sub = real(gym(s)).objective;
  O.logSession(s, `obj-${sub.id}-3`, '2026-12-24', 'done', { today: '2026-12-24', now: new Date(2026, 11, 24, 20), uid });
  O.logSession(s, `obj-${sub.id}-3`, '2026-12-31', 'skipped', { today: '2026-12-24', uid });
  O.logSession(s, `obj-${sub.id}-1`, '2026-12-22', 'skipped', { today: '2026-12-24', uid });
  const r = O.updateObjective(s, sub.id, { days: [0, 2, 4] }, { today: '2026-12-24' });
  assert.equal(r.ok, true);
  assert.deepEqual(s.plans.map((p) => p.id).sort(), [0, 2, 4].map((d) => `obj-${sub.id}-${d}`));
  assert.equal(sub.timesPerWeek, 3); assert.equal(sub.target, 6);
  assert.equal(s.sessions.length, 1); // past session kept
  assert.deepEqual(s.scheduleChanges.map((c) => c.date), ['2026-12-22']); // past skip kept, future skip of removed plan gone
  assert.equal(O.updateObjective(s, sub.id, { days: [0, 2, 4] }, { today: '2026-12-24' }).ok, true); // idempotent
  assert.equal(s.plans.length, 3);
  // count-only patch re-spreads
  O.updateObjective(s, sub.id, { timesPerWeek: 2 }, { today: '2026-12-24' });
  assert.deepEqual(sub.objective.days, [1, 4]); assert.equal(s.plans.length, 2);
  // adding a weekday starts from today, not the past
  O.updateObjective(s, sub.id, { days: [1, 2, 4] }, { today: '2026-12-24' });
  assert.equal(s.plans.find((p) => p.weekday === 2).date, '2026-12-30');
  assert.equal(s.plans.find((p) => p.weekday === 1).id, `obj-${sub.id}-1`);
});

test('edit hours, time, name and end date; pausing stops future sessions only', () => {
  const s = base(); const sub = real(gym(s)).objective;
  O.updateObjective(s, sub.id, { hoursPerSession: 1.5, time: '07:30', name: 'Lift' }, { today: MON });
  assert.equal(sub.target, 7.5); assert.equal(s.plans[0].title, 'Lift'); assert.equal(s.plans[0].duration, 1.5); assert.equal(s.plans[0].time, '07:30');
  O.updateObjective(s, sub.id, { endDate: '2027-01-01' }, { today: MON });
  assert.equal(O.occurrences(s, MON, '2027-01-31').length, 10);
  O.updateObjective(s, sub.id, { endDate: null, active: false }, { today: '2026-12-23' });
  const occ = O.occurrences(s, MON, '2027-01-31');
  assert.deepEqual(occ.map((o) => o.date), ['2026-12-21', '2026-12-22', '2026-12-23']);
  assert.equal(sub.objective.active, false);
  O.updateObjective(s, sub.id, { active: true }, { today: '2026-12-23' });
  assert.ok(O.occurrences(s, '2026-12-28', '2026-12-28').length === 1);
});

test('update rejects bad input and name clashes', () => {
  const s = base(); const sub = real(gym(s)).objective; real(O.createObjective(s, { name: 'Read', timesPerWeek: 2 }, { today: MON, uid }));
  assert.equal(O.updateObjective(s, 'zzz', {}, { today: MON }).ok, false);
  assert.equal(O.updateObjective(s, sub.id, { hoursPerSession: 0 }, { today: MON }).ok, false);
  assert.match(O.updateObjective(s, sub.id, { name: ' read ' }, { today: MON }).error, /already/);
  assert.equal(sub.name, 'Gym'); assert.equal(sub.objective.hoursPerSession, 2);
});

test('adopting an existing habit instead of duplicating', () => {
  const s = base();
  s.subjects.push({ id: 'h1', name: 'Gym', kind: 'project', projectKind: 'habit', timesPerWeek: 3, color: '#123456', domain: 'fitness' });
  s.sessions.push({ id: 'old', subjectId: 'h1', startedAt: new Date(2026, 11, 15, 10).toISOString(), endedAt: new Date(2026, 11, 15, 11).toISOString(), status: 'finished' });
  const r = real(gym(s, { name: ' gym ' }));
  assert.equal(r.adopted, true); assert.equal(r.objective.id, 'h1');
  assert.equal(s.subjects.filter((x) => x.name === 'Gym').length, 1);
  assert.equal(s.subjects[1].color, '#123456'); assert.equal(s.subjects[1].timesPerWeek, 5); assert.equal(s.plans.length, 5);
  assert.equal(s.plans[0].color, '#123456'); assert.equal(s.sessions.length, 1);
  assert.equal(O.listObjectives(s).length, 1);
  // second create is now a duplicate
  assert.match(gym(s).error, /already/);
});

test('duplicates: accent/case-insensitive among active subjects; archived does not block', () => {
  const s = base(); s.subjects.push({ id: 'x', name: 'Música', kind: 'project', projectKind: 'project' });
  assert.equal(O.createObjective(s, { name: 'musica', timesPerWeek: 2 }, { today: MON, uid }).ok, false);
  s.subjects[1].archived = true;
  assert.equal(O.createObjective(s, { name: 'MUSICA', timesPerWeek: 2 }, { today: MON, uid }).ok, true);
  assert.equal(O.createObjective(s, { name: 'math', timesPerWeek: 2 }, { today: MON, uid }).ok, false);
});

test('invalid input is refused and changes nothing', () => {
  const s = base();
  const bad = [{}, { name: '  ' }, { name: 'A' }, { name: 'A', timesPerWeek: 0 }, { name: 'A', timesPerWeek: 8 }, { name: 'A', timesPerWeek: 2.5 }, { name: 'A', days: [] }, { name: 'A', days: [7] }, { name: 'A', days: [0, 1], timesPerWeek: 3 },
    { name: 'A', timesPerWeek: 1, hoursPerSession: 0.1 }, { name: 'A', timesPerWeek: 1, hoursPerSession: 13 }, { name: 'A', timesPerWeek: 1, hoursPerSession: 'abc' }, { name: 'A', timesPerWeek: 1, time: '25:00' }, { name: 'A', timesPerWeek: 1, time: 'noon' },
    { name: 'A', timesPerWeek: 1, startDate: '2026-02-30' }, { name: 'A', timesPerWeek: 1, endDate: 'soon' }, { name: 'A', timesPerWeek: 1, startDate: MON, endDate: '2026-12-01' }, { name: 'A', timesPerWeek: 1, area: 'academic' }, { name: 'x'.repeat(81), timesPerWeek: 1 }];
  for (const spec of bad) { const r = O.createObjective(s, spec, { today: MON, uid }); assert.equal(r.ok, false, JSON.stringify(spec)); assert.ok(r.error); }
  assert.equal(O.createObjective(s, null, { today: MON, uid }).ok, false);
  assert.equal(s.subjects.length, 1); assert.equal(s.plans.length, 0);
  assert.equal(O.createObjective(s, { name: 'Edge', days: ['0', 6], hoursPerSession: '0.25', time: '7:05' }, { today: MON, uid }).ok, true);
  assert.equal(s.plans[0].time, '07:05');
});

test('soft remove archives and ends plans, keeps history; hard remove leaves unrelated sessions', () => {
  const s = base(); const sub = real(gym(s)).objective;
  const other = real(O.createObjective(s, { name: 'Read', timesPerWeek: 1, startDate: MON }, { today: MON, uid })).objective;
  O.logSession(s, `obj-${sub.id}-0`, MON, 'done', { today: MON, now: new Date(2026, 11, 21, 20), uid });
  O.logSession(s, `obj-${other.id}-2`, '2026-12-23', 'done', { today: '2026-12-23', now: new Date(2026, 11, 23, 20), uid });
  O.logSession(s, `obj-${sub.id}-4`, '2026-12-25', 'skipped', { today: MON, uid });
  s.sessions.push({ id: 'timer', subjectId: sub.id, startedAt: new Date(2026, 11, 22, 7).toISOString(), endedAt: new Date(2026, 11, 22, 8).toISOString(), status: 'finished', source: 'timer' });
  s.sessions.push({ id: 'math1', subjectId: 'math', startedAt: new Date(2026, 11, 22, 7).toISOString(), endedAt: new Date(2026, 11, 22, 8).toISOString(), status: 'finished' });
  O.removeObjective(s, sub.id, { today: MON });
  assert.equal(sub.archived, true); assert.equal(sub.archivedBy, 'objective');
  assert.equal(O.occurrences(s, '2026-12-22', '2027-01-31', { objectiveId: sub.id }).length, 0);
  assert.equal(s.sessions.length, 4);
  assert.equal(s.scheduleChanges.length, 0);
  O.removeObjective(s, sub.id, { hard: true });
  assert.equal(s.subjects.some((x) => x.id === sub.id), false);
  assert.equal(s.plans.some((p) => p.objectiveId === sub.id), false);
  assert.deepEqual(s.sessions.map((x) => x.id).sort(), ['math1', 'timer', s.sessions.find((x) => x.objectiveId === other.id).id].sort());
  assert.equal(s.plans.filter((p) => p.objectiveId === other.id).length, 1);
  assert.equal(O.removeObjective(s, 'nope').ok, false);
});

test('progress mirrors the habitWeek counting rule (timer sessions count, week from Monday)', () => {
  const s = base(); const sub = real(gym(s)).objective;
  const mk = (id, d, h, extra = {}) => ({ id, subjectId: sub.id, startedAt: new Date(2026, 11, d, h).toISOString(), endedAt: new Date(2026, 11, d, h + 1).toISOString(), status: 'finished', ...extra });
  s.sessions.push(mk('a', 20, 22), mk('b', 21, 6), mk('c', 25, 9), mk('d', 27, 23), mk('e', 28, 0), { id: 'f', subjectId: 'math', subjectIds: [sub.id], startedAt: new Date(2026, 11, 23, 9).toISOString(), endedAt: new Date(2026, 11, 23, 10).toISOString() }, { id: 'running', subjectId: sub.id, startedAt: new Date(2026, 11, 24, 9).toISOString() });
  // habitWeek rule from app.js, re-implemented here
  const habit = (today) => { const d = new Date(`${today}T12:00:00`); const wd = (d.getDay() + 6) % 7; const ws = new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd), we = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 7);
    return s.sessions.filter((x) => x.startedAt && x.endedAt && (x.subjectId === sub.id || (x.subjectIds || []).includes(sub.id))).filter((x) => new Date(x.startedAt) >= ws && new Date(x.startedAt) < we).length; };
  for (const t of ['2026-12-20', '2026-12-21', '2026-12-24', '2026-12-27', '2026-12-28']) assert.equal(O.progress(s, sub.id, t).week.done, habit(t), t);
  assert.equal(O.progress(s, sub.id, '2026-12-27').week.done, 4); // Sunday belongs to the week that started Dec 21
  assert.equal(O.progress(s, sub.id, '2026-12-28').week.done, 1); // Monday starts a new week
  assert.equal(O.progress(s, 'missing', MON), null);
});

test('timer session on the day is progress but does not complete the planned occurrence', () => {
  const s = base(); const sub = real(gym(s)).objective;
  s.sessions.push({ id: 't', subjectId: sub.id, startedAt: new Date(2026, 11, 21, 7).toISOString(), endedAt: new Date(2026, 11, 21, 8, 30).toISOString(), status: 'finished', source: 'timer' });
  const p = O.progress(s, sub.id, MON);
  assert.equal(p.week.done, 1); assert.equal(p.week.hoursDone, 1.5); assert.equal(p.week.planned, 5);
  assert.equal(O.occurrences(s, MON, MON)[0].status, 'planned');
});

test('streak weeks: consecutive weeks meeting the target; current week counts only when met', () => {
  const s = base(); const sub = real(gym(s, { timesPerWeek: undefined, days: [0, 2], hoursPerSession: 1, startDate: '2026-11-30' })).objective;
  const log = (d) => O.logSession(s, `obj-${sub.id}-${(new Date(`${d}T12:00:00`).getDay() + 6) % 7}`, d, 'done', { today: '2027-01-31', now: new Date(2027, 0, 31, 9), uid });
  for (const d of ['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16']) log(d); // two full past weeks
  log('2026-12-21');
  let p = O.progress(s, sub.id, '2026-12-22');
  assert.equal(p.streakWeeks, 2); // current week 1/2 not counted
  log('2026-12-23');
  p = O.progress(s, sub.id, '2026-12-23');
  assert.equal(p.streakWeeks, 3);
  assert.deepEqual(p.last4.map((w) => [w.weekStart, w.done, w.target]), [['2026-11-30', 0, 2], ['2026-12-07', 2, 2], ['2026-12-14', 2, 2], ['2026-12-21', 2, 2]]);
  // the week of Nov 30 missed: the streak stops there
  assert.equal(p.streakWeeks, 3);
});

test('todayItems merges objective sessions, other plans, classes and tasks due today, sorted', () => {
  const s = base(); const sub = real(gym(s)).objective;
  s.plans.push({ id: 'c1', title: 'Math lecture', date: '2026-12-01', time: '08:00', duration: 2, category: 'Class', recurrence: 'weekly', weekday: 0, subjectId: 'math' });
  s.plans.push({ id: 'c2', title: 'Physics lab', date: '2026-12-01', time: '10:00', duration: 2, category: 'Class', recurrence: 'weekly', weekday: 0 });
  s.plans.push({ id: 'o1', title: 'Call mum', date: MON, time: '', duration: 0.5, category: 'Personal' });
  s.plans.push({ id: 'o2', title: 'Groceries', date: MON, time: '12:00', duration: 1, category: 'Personal' });
  s.tasks.push({ id: 't1', title: 'LinkedIn refactor', due: MON, time: '', done: false }, { id: 't2', title: 'Tomorrow', due: '2026-12-22' }, { id: 't3', title: 'Undated' }, { id: 't4', title: 'Cancelled', due: MON, cancelled: true }, { id: 't5', title: 'Done', due: MON, done: true, time: '09:00' });
  s.scheduleChanges.push({ id: 'x', kind: 'cancel', planId: 'c2', date: MON, reason: 'cancelled' });
  let items = O.todayItems(s, MON);
  assert.deepEqual(items.map((i) => i.title), ['Math lecture', 'Done', 'Groceries', 'Gym', 'Call mum', 'LinkedIn refactor']);
  assert.deepEqual(items.map((i) => i.type), ['plan', 'task', 'plan', 'objective', 'plan', 'task']);
  assert.equal(items.find((i) => i.title === 'Gym').status, 'planned'); assert.equal(items.find((i) => i.title === 'Done').status, 'done');
  assert.equal(items.find((i) => i.title === 'Gym').objectiveId, sub.id);
  O.logSession(s, `obj-${sub.id}-0`, MON, 'done', { today: MON, now: new Date(2026, 11, 21, 20), uid });
  assert.equal(O.todayItems(s, MON).find((i) => i.title === 'Gym').status, 'done');
  s.scheduleChanges.push({ id: 'h', kind: 'holiday', date: MON });
  items = O.todayItems(s, MON);
  assert.ok(!items.some((i) => i.title === 'Math lecture') && items.some((i) => i.title === 'Gym') && items.some((i) => i.title === 'Call mum'));
});

test('objectives are not hidden by a closed semester or mode', () => {
  const s = base(); real(gym(s)); s.mode = 'vacation';
  s.subjects.find((x) => x.id === 'math').archived = true;
  assert.equal(O.occurrences(s, MON, MON).length, 1);
  assert.equal(O.todayItems(s, MON).length, 1);
});

test('checkConsistency reports the inconsistencies', () => {
  const s = base(); const sub = real(gym(s)).objective;
  assert.deepEqual(O.checkConsistency(s), []);
  s.plans.push({ id: 'ghost', title: 'Ghost', date: MON, objectiveId: 'gone', subjectId: 'gone', source: 'objective' });
  s.sessions.push({ id: 'orph', source: 'objective', objectiveId: sub.id, planId: 'deleted', planDate: MON, status: 'finished', startedAt: 'x' });
  O.logSession(s, `obj-${sub.id}-0`, MON, 'done', { today: MON, now: new Date(2026, 11, 21, 20), uid });
  s.scheduleChanges.push({ id: 'k', kind: 'cancel', planId: `obj-${sub.id}-0`, date: MON, reason: 'skipped' });
  s.subjects.push({ id: 'dup', name: 'gym', kind: 'project', projectKind: 'habit', timesPerWeek: 2, objective: { days: [1, 2], hoursPerSession: 1 } });
  sub.timesPerWeek = 4;
  s.plans = s.plans.filter((p) => p.id !== `obj-${sub.id}-4`);
  const types = O.checkConsistency(s).map((i) => i.type).sort();
  for (const t of ['duplicate-name', 'plan-without-objective', 'plan-count', 'times-per-week', 'orphan-session', 'done-and-skipped']) assert.ok(types.includes(t), t);
});

test('ensureObjectives is idempotent and adds missing lists', () => {
  const s = {};
  assert.equal(O.ensureObjectives(s), true); assert.equal(O.ensureObjectives(s), false);
  assert.deepEqual([s.subjects, s.plans, s.scheduleChanges, s.sessions], [[], [], [], []]);
});

test('listObjectives includes unscheduled habits, flagged', () => {
  const s = base(); real(gym(s));
  s.subjects.push({ id: 'y', name: 'Yoga', kind: 'project', projectKind: 'habit', timesPerWeek: 3 }, { id: 'old', name: 'Old', kind: 'project', projectKind: 'habit', archived: true });
  const l = O.listObjectives(s);
  assert.deepEqual(l.map((x) => [x.name, x.scheduled, x.unscheduled]), [['Gym', true, false], ['Yoga', false, true]]);
});

test('weekday boundaries: Sunday-only and Monday-only plans, month rollover', () => {
  const s = base();
  real(O.createObjective(s, { name: 'Long run', days: [6], startDate: '2026-12-21' }, { today: MON, uid }));
  real(O.createObjective(s, { name: 'Plan', days: [0], startDate: '2026-12-21' }, { today: MON, uid }));
  const occ = O.occurrences(s, '2026-12-27', '2027-01-04');
  assert.deepEqual(occ.map((o) => `${o.title}@${o.date}`), ['Long run@2026-12-27', 'Plan@2026-12-28', 'Long run@2027-01-03', 'Plan@2027-01-04']);
  const f = O.createObjective(s, { name: 'Feb', days: [0, 1, 2, 3, 4, 5, 6], startDate: '2027-02-26' }, { today: MON, uid });
  assert.equal(O.occurrences(s, '2027-02-26', '2027-03-02', { objectiveId: f.objective.id }).length, 5); // Feb 26,27,28, Mar 1,2
});

// ---- beta-test regressions ----
test('checkConsistency: a weekly session moved to another weekday or changed in length is reported (plan drift)', () => {
  const s = base(); real(gym(s));
  assert.deepEqual(O.checkConsistency(s), []);
  const p = s.plans.find((x) => x.weekday === 0);
  p.weekday = 5; // what a generic plan edit used to do: Monday session now on Saturday, objective still says Monday
  assert.ok(O.checkConsistency(s).some((i) => i.type === 'plan-drift' && i.severity === 'error'));
  p.weekday = 0; p.duration = 3;
  assert.ok(O.checkConsistency(s).some((i) => i.type === 'plan-drift' && i.severity === 'warn'));
  p.duration = 2; p.time = '19:00';
  assert.ok(O.checkConsistency(s).some((i) => i.type === 'plan-drift'));
  p.time = '18:00';
  assert.deepEqual(O.checkConsistency(s), []);
});

test('updateObjective with a new time and length keeps plans and objective in step (what "every week" edits do)', () => {
  const s = base(); const sub = real(gym(s)).objective;
  real(O.updateObjective(s, sub.id, { time: '19:00', hoursPerSession: 1.5, name: 'Gym' }, { today: MON }));
  assert.deepEqual(O.checkConsistency(s), []);
  assert.ok(s.plans.every((p) => p.time === '19:00' && p.duration === 1.5));
  real(O.updateObjective(s, sub.id, { days: [0, 2, 4] }, { today: MON }));
  assert.equal(s.plans.length, 3); assert.deepEqual(O.checkConsistency(s), []);
});

test('a Gym objective never defaults to the Study category', () => {
  const s = base(); s.settings.categories = ['Study', 'Class', 'Work', 'Exercise'];
  assert.equal(O.defaultCategory(s, { name: 'Gym', area: 'fitness' }), 'Exercise');
  const sub = real(gym(s, { category: undefined })).objective;
  assert.equal(sub.objective.category, 'Exercise');
  assert.ok(s.plans.every((p) => p.category === 'Exercise'));
});

// ---- objective time is never study time
test('a Study category on a non-technical objective is replaced by the area category', () => {
  const s = base();
  const r = real(gym(s, { category: 'Study' }));
  assert.equal(r.objective.objective.category, 'Exercise');
  assert.ok(s.plans.every((p) => p.category === 'Exercise'));
  const t = real(O.createObjective(s, { name: 'Algorithms practice', area: 'technical', timesPerWeek: 2, category: 'Study', startDate: MON }, { today: MON, uid }));
  assert.equal(t.objective.objective.category, 'Study', 'technical learning may be study');
  const u = real(O.updateObjective(s, r.objective.id, { category: 'Study' }, { today: MON }));
  assert.equal(u.objective.objective.category, 'Exercise');
});

test('marking a session done logs it under the objective category, even for a plan left with Study', () => {
  const s = base();
  real(gym(s));
  s.plans[0].category = 'Study'; // data from an older version
  const done = real(O.logSession(s, s.plans[0].id, MON, 'done', { today: MON, uid }));
  assert.equal(done.session.category, 'Exercise');
});

test('repairCategories fixes old data in place, keeps the old label, deletes nothing and is idempotent', () => {
  const s = base();
  const r = real(gym(s));
  const id = r.objective.id;
  r.objective.objective.category = 'Study';
  s.plans.forEach((p) => { p.category = 'Study'; });
  s.sessions.push({ id: 'a', category: 'Study', source: 'objective', objectiveId: id, subjectId: id, planId: s.plans[0].id, planDate: MON, startedAt: '2026-12-21T18:00:00.000Z', endedAt: '2026-12-21T20:00:00.000Z', status: 'finished' });
  s.sessions.push({ id: 'b', category: 'Study', subjectId: id, startedAt: '2026-12-22T18:00:00.000Z', endedAt: '2026-12-22T19:00:00.000Z', status: 'finished' });
  s.sessions.push({ id: 'c', category: 'Study', subjectId: 'math', startedAt: '2026-12-22T10:00:00.000Z', endedAt: '2026-12-22T11:00:00.000Z', status: 'finished' });
  const before = { plans: s.plans.length, sessions: s.sessions.length };
  assert.equal(O.repairCategories(s), 1 + 5 + 2);
  assert.deepEqual({ plans: s.plans.length, sessions: s.sessions.length }, before);
  assert.equal(r.objective.objective.category, 'Exercise');
  assert.equal(s.sessions[0].category, 'Exercise'); assert.equal(s.sessions[0].categoryWas, 'Study');
  assert.equal(s.sessions[1].category, 'Exercise');
  assert.equal(s.sessions[2].category, 'Study', 'a real subject keeps its Study sessions');
  assert.equal(O.repairCategories(s), 0);
});

test('core.isStudy ignores objective time but keeps study time', () => {
  const s = base();
  const r = real(gym(s));
  const core = require('../../src/renderer/core.js').createCore({ getState: () => s });
  assert.equal(core.isStudy({ category: 'Study', source: 'objective', objectiveId: r.objective.id, subjectId: r.objective.id }), false);
  assert.equal(core.isStudy({ category: 'Study', subjectId: r.objective.id }), false);
  assert.equal(core.isStudy({ category: 'Study', subjectId: 'math' }), true);
  assert.equal(core.isStudy({ category: 'Exercise', subjectId: 'math' }), false);
});
