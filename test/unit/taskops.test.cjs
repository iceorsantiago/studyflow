// Task operations (src/renderer/taskops.js): made-up fixtures only.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../src/renderer/taskops.js');

const TODAY = '2026-12-21';
const mk = () => ({ subjects: [{ id: 's1', name: 'Web' }], tasks: [] });
let n = 0; const uid = () => `t${++n}`;
const add = (s, spec) => T.createTask(s, spec, { today: TODAY, uid });

test('createTask validates and stores a normal task', () => {
  const s = mk();
  const r = add(s, { title: '  LinkedIn   refactor ', due: '2026-12-23', priority: 'high', estimateHours: 2, subjectId: 's1', track: 'career' });
  assert.equal(r.ok, true);
  assert.equal(r.task.title, 'LinkedIn refactor');
  assert.equal(r.task.done, false);
  assert.equal(r.task.estimateHours, 2);
  assert.equal(r.task.track, 'career');
  assert.equal(s.tasks.length, 1);
});
test('createTask rejects bad input', () => {
  const s = mk();
  for (const spec of [{ title: '' }, { title: 'x'.repeat(141) }, { title: 'a', due: '2026-13-40' }, { title: 'a', priority: 'urgent' }, { title: 'a', kind: 'zzz' }, { title: 'a', estimateHours: 0.1 }, { title: 'a', estimateHours: 81 }, { title: 'a', subjectId: 'nope' }, { title: 'a', time: '25:00' }, { title: 'a', endTime: '10:00' }, { title: 'a', time: '10:00', endTime: '09:00' }])
    assert.equal(add(s, spec).ok, false, JSON.stringify(spec));
  assert.equal(s.tasks.length, 0);
});
test('exact duplicates (title + due, open) are refused; done ones and other dates are fine', () => {
  const s = mk();
  assert.equal(add(s, { title: 'Pay rent', due: '2026-12-30' }).ok, true);
  const d = add(s, { title: 'pay  RENT', due: '2026-12-30' });
  assert.equal(d.ok, false); assert.match(d.error, /already/);
  assert.equal(add(s, { title: 'Pay rent', due: '2026-12-31' }).ok, true);
  T.completeTask(s, s.tasks[1].id, true);
  assert.equal(add(s, { title: 'Pay rent', due: '2026-12-30' }).ok, true);
});
test('updateTask keeps untouched fields and resets alerts when the date moves', () => {
  const s = mk();
  const { task } = add(s, { title: 'Essay', due: '2026-12-24' });
  task.alerts = { d3: true }; task.journalId = 'j1'; task.aiSuggested = true;
  assert.equal(T.updateTask(s, task.id, { priority: 'high' }).ok, true);
  assert.equal(task.journalId, 'j1'); assert.deepEqual(task.alerts, { d3: true });
  T.updateTask(s, task.id, { due: '2026-12-26' });
  assert.deepEqual(task.alerts, {}); assert.equal(task.aiSuggested, true);
  assert.equal(T.updateTask(s, task.id, { title: '' }).ok, false);
  assert.equal(T.updateTask(s, 'missing', {}).ok, false);
  T.updateTask(s, task.id, { estimateHours: 3 }); T.updateTask(s, task.id, { estimateHours: '' });
  assert.equal('estimateHours' in task && task.estimateHours !== undefined, false);
});
test('completeTask sets and clears completedAt; deleteTask removes', () => {
  const s = mk(); const { task } = add(s, { title: 'A' });
  T.completeTask(s, task.id, true, { now: '2026-12-21T10:00:00.000Z' });
  assert.equal(task.done, true); assert.equal(task.completedAt, '2026-12-21T10:00:00.000Z');
  T.completeTask(s, task.id, false);
  assert.equal(task.done, false); assert.equal(task.completedAt, null);
  assert.equal(T.deleteTask(s, task.id).ok, true);
  assert.equal(s.tasks.length, 0);
  assert.equal(T.deleteTask(s, task.id).ok, false);
});
test('rescheduleTask and the queries', () => {
  const s = mk();
  const a = add(s, { title: 'Old', due: '2026-12-10' }).task, b = add(s, { title: 'Today', due: TODAY }).task, c = add(s, { title: 'Nodate' }).task, d = add(s, { title: 'Done', due: TODAY }).task, e = add(s, { title: 'Gone', due: TODAY }).task;
  T.completeTask(s, d.id, true); e.cancelled = true;
  assert.deepEqual(T.openTasks(s).map((t) => t.id).sort(), [a.id, b.id, c.id].sort());
  assert.deepEqual(T.tasksForDay(s, TODAY).map((t) => t.id), [b.id]);
  assert.deepEqual(T.undatedTasks(s).map((t) => t.id), [c.id]);
  assert.deepEqual(T.overdueTasks(s, TODAY).map((t) => t.id), [a.id]);
  assert.equal(T.rescheduleTask(s, a.id, TODAY, '09:00').ok, true);
  assert.equal(a.time, '09:00'); assert.equal(T.overdueTasks(s, TODAY).length, 0);
  T.rescheduleTask(s, b.id, '');
  assert.equal(T.undatedTasks(s).length, 2);
});
