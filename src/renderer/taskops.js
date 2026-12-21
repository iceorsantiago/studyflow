// Task operations: pure functions over state.tasks (no DOM, no network). In the page it is window.SFTaskOps; in
// Node, require('./taskops.js'). Every function mutates the given state and returns { ok, ... } or { ok:false, error }.
// Existing task fields (alerts, journalId, aiSuggested, notes...) are never touched unless a patch names them.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFTaskOps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TASK_KINDS = ['exam', 'quiz', 'project', 'presentation', 'assignment', 'lab', 'commitment', 'other'];
  const PRIORITIES = ['high', 'normal', 'low'];
  const ISO = /^\d{4}-\d{2}-\d{2}$/, HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const validDate = (d) => { if (!ISO.test(d)) return false; const x = new Date(`${d}T12:00:00Z`); return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d; };
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const defaultUid = () => `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const list = (state) => (state.tasks = Array.isArray(state.tasks) ? state.tasks : []);
  const fail = (error) => ({ ok: false, error });
  const isOpen = (t) => !t.done && !t.cancelled;

  // Validates the fields present in `spec`; returns { error } or { fields } (only the keys that were given).
  function check(state, spec) {
    const f = {};
    if ('title' in spec) {
      const title = String(spec.title == null ? '' : spec.title).trim().replace(/\s+/g, ' ');
      if (!title) return { error: 'Give the task a name.' };
      if (title.length > 140) return { error: 'The task name is too long (140 characters at most).' };
      f.title = title;
    }
    if ('due' in spec) {
      const due = spec.due == null ? '' : String(spec.due).trim();
      if (due && !validDate(due)) return { error: 'The date is not valid (use YYYY-MM-DD).' };
      f.due = due;
    }
    for (const [key, label] of [['time', 'start time'], ['endTime', 'end time']]) {
      if (key in spec) {
        const v = spec[key] == null ? '' : String(spec[key]).trim();
        if (v && !HHMM.test(v)) return { error: `The ${label} is not valid (use HH:MM).` };
        f[key] = v;
      }
    }
    if ('priority' in spec) {
      const p = spec.priority == null || spec.priority === '' ? 'normal' : String(spec.priority);
      if (!PRIORITIES.includes(p)) return { error: 'Priority must be high, normal or low.' };
      f.priority = p;
    }
    if ('kind' in spec) {
      const k = spec.kind == null || spec.kind === '' ? 'other' : String(spec.kind);
      if (!TASK_KINDS.includes(k)) return { error: `Unknown kind "${k}".` };
      f.kind = k;
    }
    if ('estimateHours' in spec) {
      if (spec.estimateHours == null || spec.estimateHours === '') f.estimateHours = undefined;
      else {
        const n = Number(spec.estimateHours);
        if (!Number.isFinite(n) || n < 0.25 || n > 80) return { error: 'The estimate must be between 0.25 and 80 hours.' };
        f.estimateHours = Math.round(n * 100) / 100;
      }
    }
    if ('subjectId' in spec) {
      const id = spec.subjectId == null ? '' : String(spec.subjectId);
      if (id && !(state.subjects || []).some((s) => s.id === id)) return { error: 'That subject does not exist.' };
      f.subjectId = id;
    }
    for (const k of ['track', 'source', 'objectiveId', 'details', 'notes']) if (k in spec && spec[k] != null && spec[k] !== '') f[k] = String(spec[k]);
    return { fields: f };
  }
  const finalTimes = (t) => (t.endTime && !t.time ? 'Add the start time before the end time.' : t.endTime && t.time && t.endTime <= t.time ? 'The end must be after the start.' : '');
  const duplicate = (state, title, due, exceptId) => list(state).find((t) => t.id !== exceptId && isOpen(t) && norm(t.title) === norm(title) && (t.due || '') === (due || ''));

  function createTask(state, spec = {}, { today, uid } = {}) {
    const c = check(state, { title: spec.title, due: spec.due, time: spec.time, endTime: spec.endTime, priority: spec.priority, kind: spec.kind, estimateHours: spec.estimateHours, subjectId: spec.subjectId, track: spec.track, source: spec.source, objectiveId: spec.objectiveId, details: spec.details, notes: spec.notes });
    if (c.error) return fail(c.error);
    const f = c.fields, tErr = finalTimes(f);
    if (tErr) return fail(tErr);
    if (duplicate(state, f.title, f.due)) return fail(`"${f.title}" is already on your list${f.due ? ` for ${f.due}` : ' with no date'}.`);
    const task = { id: (uid || defaultUid)(), title: f.title, subjectId: f.subjectId || '', due: f.due || '', kind: f.kind || 'other', time: f.time || '', endTime: f.endTime || '', priority: f.priority || 'normal', details: f.details || '', notes: f.notes || '', done: false, createdAt: new Date().toISOString(), aiSuggested: false, source: f.source || 'you' };
    if (f.estimateHours !== undefined) task.estimateHours = f.estimateHours;
    for (const k of ['track', 'objectiveId']) if (f[k]) task[k] = f[k];
    list(state).unshift(task);
    return { ok: true, task };
  }

  function updateTask(state, id, patch = {}) {
    const t = list(state).find((x) => x.id === id);
    if (!t) return fail('That task no longer exists.');
    const keys = ['title', 'due', 'time', 'endTime', 'priority', 'kind', 'estimateHours', 'subjectId', 'track', 'source', 'objectiveId', 'details', 'notes'].filter((k) => k in patch);
    const c = check(state, Object.fromEntries(keys.map((k) => [k, patch[k]])));
    if (c.error) return fail(c.error);
    const next = { ...t, ...c.fields };
    const tErr = finalTimes(next);
    if (tErr) return fail(tErr);
    if (isOpen(next) && duplicate(state, next.title, next.due, id)) return fail(`"${next.title}" is already on your list${next.due ? ` for ${next.due}` : ' with no date'}.`);
    const dueMoved = 'due' in c.fields && c.fields.due !== (t.due || ''), timeMoved = 'time' in c.fields && c.fields.time !== (t.time || '');
    for (const [k, v] of Object.entries(c.fields)) { if (v === undefined) delete t[k]; else t[k] = v; }
    if (dueMoved || timeMoved) { t.alerts = {}; t.alertedAt = null; }
    return { ok: true, task: t };
  }

  function completeTask(state, id, done = true, { now } = {}) {
    const t = list(state).find((x) => x.id === id);
    if (!t) return fail('That task no longer exists.');
    if (done) { t.done = true; t.completedAt = t.completedAt || (now instanceof Date ? now.toISOString() : now || new Date().toISOString()); }
    else { t.done = false; t.completedAt = null; }
    return { ok: true, task: t };
  }

  function deleteTask(state, id) {
    const i = list(state).findIndex((x) => x.id === id);
    if (i < 0) return fail('That task no longer exists.');
    const [task] = state.tasks.splice(i, 1);
    return { ok: true, task };
  }

  function rescheduleTask(state, id, due, time) {
    const patch = { due: due || '' };
    if (time !== undefined) patch.time = time || '';
    return updateTask(state, id, patch);
  }

  const openTasks = (state) => list(state).filter(isOpen);
  const tasksForDay = (state, date) => openTasks(state).filter((t) => t.due === date).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1));
  const undatedTasks = (state) => openTasks(state).filter((t) => !t.due);
  const overdueTasks = (state, today) => openTasks(state).filter((t) => t.due && t.due < today).sort((a, b) => a.due.localeCompare(b.due));

  return { createTask, updateTask, completeTask, deleteTask, rescheduleTask, openTasks, tasksForDay, undatedTasks, overdueTasks, addDays, TASK_KINDS, PRIORITIES };
});
