// Vacation / off-semester plan: workouts, objectives, skills, job pipeline, career tracking tasks, safe training
// weeks, weekly/monthly reviews, time load and optional finance. Pure logic over the saved `state`: no DOM, no
// network, no AI, no clock (every date-dependent function takes `today`). In the page it is window.SFVacation;
// in Node, require('./vacation.js').
//
// Rules: only what the person recorded counts as fact. Template/AI items are 'proposed' until accepted. Skill levels
// start unrated (null). The app never edits GitHub/LinkedIn or applies to jobs: career tasks are tracking only.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFVacation = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isoDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return isoDay(d); };
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00`)) && isoDay(new Date(`${s}T12:00:00`)) === s;
  const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);
  const dow = (date) => new Date(`${date}T12:00:00`).getDay(); // 0 = Sunday
  const mondayOf = (date) => addDays(date, -((dow(date) + 6) % 7));
  const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
  const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
  const ok = (extra) => Object.assign({ ok: true }, extra || {});
  const fail = (error) => ({ ok: false, error });

  const WORKOUT_TYPES = ['gym', 'run', 'walk', 'cardio', 'other'];
  const OBJ_AREAS = ['fitness', 'career', 'technical', 'personal', 'finance'];
  const OBJ_STATUS = ['active', 'done', 'proposed', 'dropped'];
  const APP_STATUS = ['target', 'applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'];
  const APP_CLOSED = ['offer', 'rejected', 'withdrawn'];
  const TASK_TRACKS = ['github', 'linkedin', 'portfolio', 'interview', 'devops', 'learning'];

  // ---- templates (generic: no personal details) ----
  const SKILL_TEMPLATE = ['Linux', 'Git', 'Docker', 'CI/CD', 'Python', 'Bash', 'Cloud basics', 'Monitoring', 'Infrastructure as code', 'Networking', 'SQL', 'Testing'];
  const CAREER_TASK_TEMPLATE = [
    { track: 'github', title: 'GitHub profile audit: open each repository and note what is actually there before changing anything', hours: 2 },
    { track: 'github', title: 'Improve README and setup instructions on the repositories you want to show', hours: 3 },
    { track: 'portfolio', title: 'Pick projects that show Linux, Python, Docker, CI/CD, cloud and monitoring', hours: 1 },
    { track: 'linkedin', title: 'Review LinkedIn headline, About, skills and projects, using only experience you can verify', hours: 2 },
    { track: 'interview', title: 'Interview preparation: one mock or question-review session a week', hours: 1.5 },
    { track: 'learning', title: 'Algorithm practice: a few short problems, three times a week', hours: 1.5 }
  ];
  const OBJECTIVE_TEMPLATE = [
    { area: 'fitness', title: 'Train regularly for the vacation', target: 3, unit: 'sessions per week', hours: 4 },
    { area: 'career', title: 'Keep a small job pipeline moving', target: 5, unit: 'applications tracked', hours: 3 },
    { area: 'technical', title: 'Finish one project that shows DevOps skills', target: 1, unit: 'project', hours: 6 }
  ];

  // ---- state ----
  function ensureVacation(state) {
    if (!state || typeof state !== 'object') return false;
    let changed = false;
    for (const k of ['workouts', 'objectives', 'skills', 'applications', 'careerTasks', 'expenses']) {
      if (!Array.isArray(state[k])) { state[k] = []; changed = true; }
    }
    if (!state.careerTarget || typeof state.careerTarget !== 'object') { state.careerTarget = { roles: [], notes: '' }; changed = true; }
    if (!Array.isArray(state.careerTarget.roles)) { state.careerTarget.roles = []; changed = true; }
    if (typeof state.careerTarget.notes !== 'string') { state.careerTarget.notes = ''; changed = true; }
    if (typeof state.financeEnabled !== 'boolean') { state.financeEnabled = false; changed = true; }
    return changed;
  }
  function nextId(list, prefix) {
    let n = 0;
    for (const x of list) { const m = new RegExp(`^${prefix}(\\d+)$`).exec(String(x && x.id)); if (m) n = Math.max(n, Number(m[1])); }
    return `${prefix}${n + 1}`;
  }
  const find = (list, id) => (list || []).find((x) => x.id === id);

  // ---- bridge to the shared model (SFObjectives / SFTaskOps) ----
  // Vacation is a lens over the same data Home and Your Week read: frequent objectives become real objectives
  // (with scheduled sessions), everything else becomes a real task. The two modules are injected through an
  // optional `deps` ({ objectives, taskops }) so tests can stub them; by default they are resolved from
  // require() in Node and from window.SFObjectives / window.SFTaskOps in the page. A missing module means the
  // old stand-alone behaviour (nothing is lost, nothing is linked).
  const globalRoot = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : {});
  let configuredDeps;
  function setDeps(d) { configuredDeps = d; }
  function resolveDeps(d) {
    const pick = (k, g, file) => {
      if (d && Object.prototype.hasOwnProperty.call(d, k)) return d[k] || null;
      if (configuredDeps && Object.prototype.hasOwnProperty.call(configuredDeps, k)) return configuredDeps[k] || null;
      if (typeof module === 'object' && module.exports) { try { return require(file); } catch { return null; } }
      return globalRoot[g] || null;
    };
    return { O: pick('objectives', 'SFObjectives', './objectives.js'), T: pick('taskops', 'SFTaskOps', './taskops.js') };
  }
  let uidCounter = 0;
  const defaultUid = () => `v${Date.now().toString(36)}${(uidCounter++).toString(36)}`;
  const unwrap = (r, keys) => {
    if (!r || typeof r !== 'object' || r.ok === false) return null;
    for (const k of keys) if (r[k] && typeof r[k] === 'object') return r[k];
    return r.id ? r : null;
  };
  const errorOf = (r, fallback) => (r && r.error) || fallback;
  const ctxOf = (opts) => {
    const o = opts || {};
    const { O, T } = resolveDeps(o.deps);
    return { O, T, today: o.today || isoDay(), uid: o.uid || defaultUid };
  };
  const taskById = (state, id) => (state.tasks || []).find((t) => t.id === id);
  const subjectById = (state, id) => (state.subjects || []).find((s) => s.id === id);
  const isCareerTask = (t) => !!t && (t.source === 'career' || !!t.track);
  const taskDoneOn = (t) => t.doneOn || String(t.doneAt || t.completedAt || '').slice(0, 10);

  // "N per week" objectives (explicit timesPerWeek, or a target with a 'per week' unit) are schedulable.
  function frequencyOf(o) {
    if (!o) return null;
    const hrs = num(o.hours);
    const explicit = num(o.timesPerWeek);
    let times = null;
    if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 7) times = explicit;
    else if (/per\s*week/i.test(String(o.unit || '')) && Number.isInteger(num(o.target)) && num(o.target) >= 1 && num(o.target) <= 7) times = num(o.target);
    if (!times) return null;
    const per = num(o.hoursPerSession);
    const hoursPerSession = per > 0 ? per : (hrs > 0 ? Math.max(0.25, Math.round((hrs / times) * 4) / 4) : 1);
    return { times, hoursPerSession };
  }

  function createTaskFor(state, ctx, spec, extra) {
    if (!ctx.T || typeof ctx.T.createTask !== 'function') return fail('Tasks are not available.');
    const r = ctx.T.createTask(state, spec, { today: ctx.today, uid: ctx.uid });
    if (r && r.ok === false) return fail(errorOf(r, 'Could not create the task.'));
    let task = unwrap(r, ['task']);
    if (task && task.id && !taskById(state, task.id)) task = null;
    if (!task) task = taskById(state, r && r.id) || null;
    if (!task) return fail('Could not create the task.');
    Object.assign(task, extra || {});
    return ok({ task });
  }
  function completeTaskFor(state, ctx, id, done, today) {
    const t = taskById(state, id);
    if (!t) return false;
    const now = `${today || ctx.today}T12:00:00`;
    if (ctx.T && typeof ctx.T.completeTask === 'function') {
      const r = ctx.T.completeTask(state, id, !!done, { now: new Date(now).toISOString(), today: today || ctx.today });
      if (r && r.ok === false) return false;
    } else t.done = !!done;
    t.done = !!done;
    t.doneOn = t.done ? (today || ctx.today) : '';
    return true;
  }

  // Put one vacation objective into the shared model. Idempotent: an already linked record is left alone.
  function shareObjective(state, o, ctx) {
    if (o.linkedSubjectId && subjectById(state, o.linkedSubjectId)) return ok({ linked: 'objective', id: o.linkedSubjectId, existing: true });
    if (o.taskId && taskById(state, o.taskId)) return ok({ linked: 'task', id: o.taskId, existing: true });
    // An already scheduled objective with the same name is linked, not duplicated: with a frequency or without one
    // (an older "Gym 12 h a week" goal next to a new "Gym 5 days a week" objective must not also become a "Gym" task).
    const same = (state.subjects || []).find((s) => !s.archived && s.objective && typeof s.objective === 'object' && String(s.name).toLowerCase() === String(o.title).toLowerCase());
    if (same) { o.linkedSubjectId = same.id; return ok({ linked: 'objective', id: same.id, existing: true }); }
    const freq = frequencyOf(o);
    if (freq) {
      if (!ctx.O || typeof ctx.O.createObjective !== 'function') return fail('Objectives are not available.');
      const days = typeof ctx.O.suggestDays === 'function' ? ctx.O.suggestDays(freq.times) : undefined;
      const spec = { name: o.title, title: o.title, area: o.area, timesPerWeek: freq.times, hoursPerSession: freq.hoursPerSession, endDate: o.due || null, source: 'you' };
      if (days) spec.days = days;
      const r = ctx.O.createObjective(state, spec, { today: ctx.today, uid: ctx.uid });
      if (r && r.ok === false) return fail(errorOf(r, 'Could not create the objective.'));
      const subj = unwrap(r, ['objective', 'subject']);
      if (!subj || !subj.id) return fail('Could not create the objective.');
      o.linkedSubjectId = subj.id;
      return ok({ linked: 'objective', id: subj.id });
    }
    // No frequency: it becomes a real task so it shows on Home and in Your Week.
    const dup = (state.tasks || []).find((t) => t.vacationObjectiveId === o.id);
    if (dup) { o.taskId = dup.id; return ok({ linked: 'task', id: dup.id, existing: true }); }
    const spec = { title: o.title, due: o.due || '', priority: 'normal', source: 'you', area: o.area, estimateHours: num(o.hours) > 0 ? num(o.hours) : undefined };
    const r = createTaskFor(state, ctx, spec, { area: o.area, vacationObjectiveId: o.id });
    if (!r.ok) return r;
    o.taskId = r.task.id;
    return ok({ linked: 'task', id: r.task.id });
  }

  // ---- workouts ----
  function validateWorkout(w) {
    if (!w || typeof w !== 'object') return 'Workout is missing.';
    if (!isDate(w.date)) return 'Date must be YYYY-MM-DD.';
    if (!WORKOUT_TYPES.includes(w.type)) return 'Type must be one of: ' + WORKOUT_TYPES.join(', ') + '.';
    const m = num(w.minutes);
    if (!Number.isFinite(m) || m < 1 || m > 480) return 'Minutes must be between 1 and 480.';
    if (w.distanceKm != null && w.distanceKm !== '') { const d = num(w.distanceKm); if (!Number.isFinite(d) || d <= 0 || d > 300) return 'Distance must be between 0 and 300 km.'; }
    if (w.rpe != null && w.rpe !== '') { const r = num(w.rpe); if (!Number.isInteger(r) || r < 1 || r > 10) return 'Effort (RPE) must be a whole number from 1 to 10.'; }
    if (w.exercises != null) {
      if (!Array.isArray(w.exercises)) return 'Exercises must be a list.';
      for (const ex of w.exercises) {
        if (!ex || !str(ex.name)) return 'Every exercise needs a name.';
        if (!Array.isArray(ex.sets)) return 'Every exercise needs a list of sets.';
        for (const s of ex.sets) {
          const reps = num(s && s.reps), wt = num(s && s.weight == null ? 0 : s.weight);
          if (!Number.isInteger(reps) || reps < 1 || reps > 1000) return 'Reps must be a whole number from 1 to 1000.';
          if (!Number.isFinite(wt) || wt < 0 || wt > 1000) return 'Weight must be between 0 and 1000.';
        }
      }
    }
    return '';
  }
  function addWorkout(state, w) {
    ensureVacation(state);
    const err = validateWorkout(w);
    if (err) return fail(err);
    const rec = { id: nextId(state.workouts, 'w'), date: w.date, type: w.type, minutes: Math.round(num(w.minutes)), note: str(w.note), source: 'recorded' };
    if (w.distanceKm != null && w.distanceKm !== '') rec.distanceKm = num(w.distanceKm);
    if (w.rpe != null && w.rpe !== '') rec.rpe = num(w.rpe);
    if (Array.isArray(w.exercises) && w.exercises.length) rec.exercises = w.exercises.map((e) => ({ name: str(e.name, 80), sets: e.sets.map((s) => ({ reps: num(s.reps), weight: s.weight == null ? 0 : num(s.weight) })) }));
    state.workouts.push(rec);
    return ok({ workout: rec });
  }
  function removeWorkout(state, id) {
    ensureVacation(state);
    const i = state.workouts.findIndex((x) => x.id === id);
    if (i < 0) return fail('Workout not found.');
    state.workouts.splice(i, 1);
    return ok();
  }

  // ---- fitness stats (recorded facts only) ----
  // Finished sessions of fitness objectives (the Gym 5 days a week objective), as local dates. A logged workout on the same
  // day is the same training, so those days are not counted twice. Together with the workouts this is "training done".
  const localDay = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fitnessObjectives = (state) => (state.subjects || []).filter((x) => !x.archived && x.objective && typeof x.objective === 'object' && x.objective.area === 'fitness' && x.objective.active !== false);
  function objectiveTrainingDates(state) {
    const ids = new Set(fitnessObjectives(state).map((x) => x.id)), worked = new Set((state.workouts || []).map((w) => w.date));
    return (state.sessions || []).filter((x) => x.status === 'finished' && x.startedAt && (ids.has(x.subjectId) || (x.subjectIds || []).some((i) => ids.has(i)))).map((x) => localDay(x.startedAt)).filter((d) => d && !worked.has(d));
  }
  const trainingDates = (state) => [...new Set([...(state.workouts || []).map((w) => w.date), ...objectiveTrainingDates(state)])].sort();
  function fitnessStats(state, today, opts = {}) {
    // The weekly target is the sum of the fitness objectives' sessions a week when there are any (same number as the
    // Objectives page), else the given/default 3.
    const objTarget = fitnessObjectives(state).reduce((n, x) => n + (Number(x.timesPerWeek) || (x.objective.days || []).length || 0), 0);
    const target = Math.max(1, Math.min(7, Number(opts.weeklyTarget) || objTarget || 3));
    const dates = trainingDates(state || {});
    const set = new Set(dates);
    const thisMon = mondayOf(today);
    const extra = objectiveTrainingDates(state);
    const inWeek = (start) => (state.workouts || []).filter((w) => w.date >= start && w.date <= addDays(start, 6)).length + extra.filter((d) => d >= start && d <= addDays(start, 6)).length;
    const weeks = [];
    for (let i = 3; i >= 0; i--) {
      const start = addDays(thisMon, -7 * i);
      weeks.push({ weekStart: start, sessions: inWeek(start) });
    }
    // Streak of weeks meeting the target; the current (unfinished) week does not break it.
    const weekCount = inWeek;
    const first = dates[0] ? mondayOf(dates[0]) : null;
    let best = 0, run = 0, current = 0;
    if (first) {
      for (let s = first; s <= thisMon; s = addDays(s, 7)) {
        if (weekCount(s) >= target) run++;
        else if (s === thisMon) { /* week still in progress */ }
        else run = 0;
        best = Math.max(best, run);
      }
      current = run;
    }
    // Consecutive training days ending today (or yesterday), and rest days since.
    let consecutive = 0;
    let cursor = set.has(today) ? today : addDays(today, -1);
    while (set.has(cursor)) { consecutive++; cursor = addDays(cursor, -1); }
    const past = dates.filter((d) => d <= today);
    const last = past[past.length - 1] || null;
    const restDays = last ? Math.max(0, daysBetween(last, today) - (last === today ? 0 : 0)) : null;
    return { weeklyTarget: target, weeks, currentStreakWeeks: current, bestStreakWeeks: best, consecutiveTrainingDays: consecutive, restDays, lastWorkout: last, totalSessions: (state.workouts || []).length + extra.length };
  }

  // ---- training week suggestion: deterministic, safe, an estimate, never loads ----
  function suggestTrainingWeek(opts = {}) {
    const daysPerWeek = Math.max(2, Math.min(5, Math.round(Number(opts.daysPerWeek) || 3)));
    const experience = ['new', 'some', 'regular'].includes(opts.experience) ? opts.experience : 'new';
    let avail = Array.isArray(opts.available) && opts.available.length ? opts.available : [1, 2, 3, 4, 5, 6, 0];
    avail = [...new Set(avail.map(Number).filter((d) => d >= 0 && d <= 6))];
    // Week order Monday..Sunday.
    const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => avail.includes(d));
    const cap = experience === 'new' ? 3 : 5;
    let want = Math.min(daysPerWeek, cap, 5, order.length);
    // Choose the most spread-out days from the available ones, never more than 3 in a row (spread keeps it far under).
    const pick = [];
    if (want > 0) for (let i = 0; i < want; i++) pick.push(order[Math.floor((i * order.length) / want)]);
    let chosen = [...new Set(pick)];
    // Safety pass: no run of more than 3 consecutive days (circular), dropping the last day of any run.
    const consecutive = (d, set) => set.has((d + 1) % 7);
    const longRun = (set) => { for (const d of set) { let n = 1, c = d; while (set.has((c + 1) % 7) && n < 8) { n++; c = (c + 1) % 7; } if (n > 3 && !set.has((d + 6) % 7)) return d; } return -1; };
    const set = new Set(chosen);
    for (let g = 0; g < 7; g++) { const s = longRun(set); if (s < 0) break; set.delete((s + 3) % 7); }
    chosen = order.filter((d) => set.has(d));
    void consecutive;
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const kinds = experience === 'new' ? ['full-body easy', 'easy cardio or walk', 'full-body easy'] : experience === 'some' ? ['upper body or easy cardio', 'lower body or run', 'full-body', 'steady cardio', 'mobility and easy movement'] : ['push or upper', 'pull or lower', 'legs or run', 'conditioning', 'long easy session'];
    const days = chosen.map((d, i) => ({ weekday: names[d], dow: d, focus: kinds[i % kinds.length], minutes: experience === 'new' ? 30 : experience === 'some' ? 45 : 60 }));
    const restDays = 7 - days.length;
    return {
      estimate: true,
      daysPerWeek: days.length,
      days,
      restDays,
      notes: [
        'This is an estimate to start from, not a prescription. Adjust it to how you feel.',
        'Ramp up slowly: start easier than you think and add a little each week, or stay where it feels right.',
        'Keep at least two rest days each week. Rest is part of training.',
        'Choose the weights and effort yourself; the app does not suggest loads.'
      ]
    };
  }

  // ---- objectives ----
  function validateObjective(o) {
    if (!o || typeof o !== 'object') return 'Objective is missing.';
    if (!OBJ_AREAS.includes(o.area)) return 'Area must be one of: ' + OBJ_AREAS.join(', ') + '.';
    if (!str(o.title)) return 'Objective needs a title.';
    if (o.target != null && o.target !== '' && !Number.isFinite(num(o.target))) return 'Target must be a number.';
    if (o.current != null && o.current !== '' && !Number.isFinite(num(o.current))) return 'Current must be a number.';
    if (o.due && !isDate(o.due)) return 'Due date must be YYYY-MM-DD.';
    if (o.status && !OBJ_STATUS.includes(o.status)) return 'Unknown status.';
    if (o.hours != null && o.hours !== '' && !(num(o.hours) >= 0 && num(o.hours) <= 100)) return 'Hours per week must be between 0 and 100.';
    if (o.timesPerWeek != null && o.timesPerWeek !== '') { const n = num(o.timesPerWeek); if (!Number.isInteger(n) || n < 1 || n > 7) return 'Days per week must be a whole number from 1 to 7.'; }
    if (o.hoursPerSession != null && o.hoursPerSession !== '' && !(num(o.hoursPerSession) > 0 && num(o.hoursPerSession) <= 12)) return 'Hours per session must be between 0 and 12.';
    return '';
  }
  function addObjective(state, o, opts) {
    ensureVacation(state);
    const err = validateObjective(o);
    if (err) return fail(err);
    const source = ['you', 'template', 'ai'].includes(o.source) ? o.source : 'you';
    // Anything that is not the person's own starts as a proposal, whatever status was passed.
    const status = source === 'you' ? (o.status || 'active') : 'proposed';
    const rec = { id: nextId(state.objectives, 'o'), area: o.area, title: str(o.title, 160), target: o.target === '' || o.target == null ? null : num(o.target), unit: str(o.unit, 40), current: o.current === '' || o.current == null ? 0 : num(o.current), due: o.due || '', status, source, note: str(o.note) };
    if (o.hours != null && o.hours !== '') rec.hours = num(o.hours);
    if (o.timesPerWeek != null && o.timesPerWeek !== '') rec.timesPerWeek = num(o.timesPerWeek);
    if (o.hoursPerSession != null && o.hoursPerSession !== '') rec.hoursPerSession = num(o.hoursPerSession);
    state.objectives.push(rec);
    // The person's own objective goes straight into the shared model; proposals wait until accepted.
    let shared = null;
    if (status === 'active') {
      const ctx = ctxOf(opts);
      if (ctx.O || ctx.T) { shared = shareObjective(state, rec, ctx); if (!shared.ok) shared = null; }
    }
    return ok({ objective: rec, shared });
  }
  function updateObjective(state, id, patch = {}, opts) {
    ensureVacation(state);
    const o = find(state.objectives, id);
    if (!o) return fail('Objective not found.');
    const merged = Object.assign({}, o, patch);
    if (patch.source && patch.source !== o.source) merged.source = o.source; // origin is not editable
    if (o.status === 'proposed' && patch.status && patch.status !== 'proposed' && patch.status !== 'dropped') return fail('Accept the proposal first.');
    const err = validateObjective(merged);
    if (err) return fail(err);
    for (const k of ['title', 'unit', 'note']) if (patch[k] != null) o[k] = str(patch[k], k === 'title' ? 160 : 500);
    if (patch.area) o.area = patch.area;
    if (patch.target !== undefined) o.target = patch.target === '' || patch.target === null ? null : num(patch.target);
    if (patch.current !== undefined) o.current = patch.current === '' || patch.current === null ? 0 : num(patch.current);
    if (patch.due !== undefined) o.due = patch.due || '';
    if (patch.status) o.status = patch.status;
    if (patch.hours !== undefined) o.hours = patch.hours === '' || patch.hours === null ? undefined : num(patch.hours);
    if (patch.status === 'done' || patch.status === 'dropped') {
      // Keep the shared copy in step: finishing a goal completes its task or retires its scheduled sessions.
      const ctx = ctxOf(opts);
      if (o.taskId && taskById(state, o.taskId)) completeTaskFor(state, ctx, o.taskId, patch.status === 'done', ctx.today);
      if (o.linkedSubjectId && ctx.O && typeof ctx.O.removeObjective === 'function') { try { ctx.O.removeObjective(state, o.linkedSubjectId, { hard: false }); } catch { /* keep the record */ } }
    }
    return ok({ objective: o });
  }
  function acceptObjective(state, id, opts) {
    ensureVacation(state);
    const o = find(state.objectives, id);
    if (!o) return fail('Objective not found.');
    if (o.status !== 'proposed') return fail('Only a proposed objective can be accepted.');
    const ctx = ctxOf(opts);
    let shared = null;
    if (ctx.O || ctx.T) {
      shared = shareObjective(state, o, ctx);
      if (!shared.ok) return shared; // nothing changed: still a proposal
    }
    o.status = 'active';
    return ok({ objective: o, shared });
  }
  const commitments = (state) => (state.objectives || []).filter((o) => o.status === 'active');
  const proposals = (state) => (state.objectives || []).filter((o) => o.status === 'proposed');
  const objectiveProgress = (o) => (o.target > 0 ? Math.max(0, Math.min(1, (Number(o.current) || 0) / o.target)) : o.status === 'done' ? 1 : 0);

  // ---- skills ----
  function seedSkills(state) {
    ensureVacation(state);
    if (state.skills.length) return 0;
    for (const name of SKILL_TEMPLATE) state.skills.push({ id: nextId(state.skills, 's'), name, level: null, target: 2, evidence: '' });
    return SKILL_TEMPLATE.length;
  }
  function setSkill(state, id, patch = {}) {
    ensureVacation(state);
    const s = find(state.skills, id);
    if (!s) return fail('Skill not found.');
    if (patch.level !== undefined && patch.level !== null && patch.level !== '') { const l = num(patch.level); if (!Number.isInteger(l) || l < 0 || l > 4) return fail('Level must be 0 to 4.'); s.level = l; }
    else if (patch.level === null || patch.level === '') s.level = null;
    if (patch.target !== undefined) { const t = num(patch.target); if (!Number.isInteger(t) || t < 0 || t > 4) return fail('Target must be 0 to 4.'); s.target = t; }
    if (patch.evidence != null) s.evidence = str(patch.evidence);
    return ok({ skill: s });
  }
  function addSkill(state, name) {
    ensureVacation(state);
    if (!str(name)) return fail('Skill needs a name.');
    if (state.skills.some((s) => s.name.toLowerCase() === str(name).toLowerCase())) return fail('That skill already exists.');
    const rec = { id: nextId(state.skills, 's'), name: str(name, 60), level: null, target: 2, evidence: '' };
    state.skills.push(rec);
    return ok({ skill: rec });
  }
  function setCareerTarget(state, { roles, notes } = {}) {
    ensureVacation(state);
    if (roles != null) {
      if (!Array.isArray(roles)) return fail('Roles must be a list.');
      state.careerTarget.roles = roles.map((r) => str(r, 80)).filter(Boolean).slice(0, 10);
    }
    if (notes != null) state.careerTarget.notes = str(notes, 1000);
    return ok({ careerTarget: state.careerTarget });
  }
  function skillGaps(state) {
    const skills = (state && state.skills) || [];
    const rated = skills.filter((s) => Number.isInteger(s.level)).map((s) => ({ id: s.id, name: s.name, level: s.level, target: s.target, gap: s.target - s.level })).filter((g) => g.gap > 0).sort((a, b) => b.gap - a.gap || a.name.localeCompare(b.name));
    const notRated = skills.filter((s) => !Number.isInteger(s.level)).map((s) => ({ id: s.id, name: s.name, target: s.target }));
    return { gaps: rated, notYetRated: notRated };
  }

  // ---- applications ----
  function addApplication(state, a, { today } = {}) {
    ensureVacation(state);
    if (!a || !str(a.company)) return fail('Company is required.');
    if (!str(a.role)) return fail('Role is required.');
    const status = a.status || 'target';
    if (!APP_STATUS.includes(status)) return fail('Unknown status.');
    for (const k of ['appliedOn', 'nextStepDue']) if (a[k] && !isDate(a[k])) return fail(`${k} must be YYYY-MM-DD.`);
    const on = a.appliedOn || today || '';
    const rec = { id: nextId(state.applications, 'a'), company: str(a.company, 80), role: str(a.role, 80), status, appliedOn: a.appliedOn || '', nextStep: str(a.nextStep, 160), nextStepDue: a.nextStepDue || '', updatedOn: today || a.updatedOn || a.appliedOn || '', link: str(a.link, 300), resumeVersion: str(a.resumeVersion, 60), notes: str(a.notes, 1000), history: [{ on: on || today || '', status }] };
    state.applications.push(rec);
    return ok({ application: rec });
  }
  function updateApplication(state, id, patch = {}, { today } = {}) {
    ensureVacation(state);
    const a = find(state.applications, id);
    if (!a) return fail('Application not found.');
    if (patch.status && !APP_STATUS.includes(patch.status)) return fail('Unknown status.');
    for (const k of ['appliedOn', 'nextStepDue']) if (patch[k] && !isDate(patch[k])) return fail(`${k} must be YYYY-MM-DD.`);
    if (patch.company !== undefined && !str(patch.company)) return fail('Company is required.');
    if (patch.role !== undefined && !str(patch.role)) return fail('Role is required.');
    for (const k of ['company', 'role', 'nextStep', 'link', 'resumeVersion', 'notes']) if (patch[k] !== undefined) a[k] = str(patch[k], k === 'notes' ? 1000 : 300);
    for (const k of ['appliedOn', 'nextStepDue']) if (patch[k] !== undefined) a[k] = patch[k] || '';
    if (patch.status && patch.status !== a.status) { a.status = patch.status; a.history.push({ on: today || '', status: patch.status }); if (patch.status === 'applied' && !a.appliedOn && today) a.appliedOn = today; }
    if (today) a.updatedOn = today;
    return ok({ application: a });
  }
  function stalledApplications(state, today, days = 14) {
    return ((state && state.applications) || []).filter((a) => !APP_CLOSED.includes(a.status) && a.status !== 'target' && isDate(a.updatedOn || '') && daysBetween(a.updatedOn, today) >= days)
      .map((a) => ({ id: a.id, company: a.company, role: a.role, status: a.status, daysSinceUpdate: daysBetween(a.updatedOn, today) }));
  }
  function pipelineSummary(state) {
    const by = {}; for (const s of APP_STATUS) by[s] = 0;
    for (const a of (state && state.applications) || []) if (by[a.status] != null) by[a.status]++;
    const total = APP_STATUS.reduce((n, s) => n + by[s], 0);
    return { total, byStatus: by, open: total - APP_CLOSED.reduce((n, s) => n + by[s], 0) };
  }

  // ---- career tasks (tracking only) ----
  // Accepted career tasks are REAL entries of state.tasks (source 'career', track, estimateHours) so Home, Your Week
  // and the Tasks page show them. `state.careerTasks` keeps proposals plus a thin link record (taskId) for each
  // accepted one; its `done` mirrors the real task (see syncCareerTasks).
  function realizeCareerTask(state, t, ctx) {
    if (t.taskId && taskById(state, t.taskId)) return ok({ task: taskById(state, t.taskId), existing: true });
    // Adopt an identical task that already exists instead of duplicating it.
    const same = (state.tasks || []).find((x) => x.track === t.track && String(x.title).toLowerCase() === t.title.toLowerCase() && !x.cancelled);
    if (same) { t.taskId = same.id; return ok({ task: same, existing: true }); }
    const spec = { title: t.title, due: t.due || '', priority: 'normal', source: 'career', track: t.track, estimateHours: t.hours > 0 ? t.hours : undefined };
    const r = createTaskFor(state, ctx, spec, { source: 'career', track: t.track, estimateHours: t.hours > 0 ? t.hours : undefined, repo: t.repo });
    if (!r.ok) return r;
    t.taskId = r.task.id;
    if (t.done) completeTaskFor(state, ctx, r.task.id, true, t.doneOn || ctx.today);
    return r;
  }
  function addCareerTask(state, t, opts) {
    ensureVacation(state);
    if (!t || !str(t.title)) return fail('Task needs a title.');
    if (!TASK_TRACKS.includes(t.track)) return fail('Track must be one of: ' + TASK_TRACKS.join(', ') + '.');
    if (t.due && !isDate(t.due)) return fail('Due date must be YYYY-MM-DD.');
    const source = t.source === 'template' ? 'template' : 'you';
    const rec = { id: nextId(state.careerTasks, 't'), track: t.track, title: str(t.title, 200), done: false, source, status: source === 'you' ? 'accepted' : 'proposed' };
    if (t.repo) rec.repo = str(t.repo, 120);
    if (t.due) rec.due = t.due;
    if (t.hours != null && t.hours !== '' && num(t.hours) >= 0) rec.hours = num(t.hours);
    state.careerTasks.push(rec);
    let task = null;
    if (rec.status === 'accepted') {
      const ctx = ctxOf(opts);
      if (ctx.T) { const r = realizeCareerTask(state, rec, ctx); if (r.ok) task = r.task; }
    }
    return ok({ task: rec, realTask: task });
  }
  function acceptCareerTask(state, id, opts) {
    ensureVacation(state);
    const t = find(state.careerTasks, id);
    if (!t) return fail('Task not found.');
    if (t.status !== 'proposed') return fail('Only a proposed task can be accepted.');
    const ctx = ctxOf(opts);
    let task = null;
    if (ctx.T) { const r = realizeCareerTask(state, t, ctx); if (!r.ok) return r; task = r.task; }
    t.status = 'accepted';
    return ok({ task: t, realTask: task });
  }
  function setCareerTaskDone(state, id, done = true, { today, deps } = {}) {
    ensureVacation(state);
    const t = find(state.careerTasks, id);
    if (!t) return fail('Task not found.');
    if (t.status === 'proposed') return fail('Accept the task first.');
    const ctx = ctxOf({ deps, today });
    if (t.taskId && taskById(state, t.taskId)) completeTaskFor(state, ctx, t.taskId, !!done, today || ctx.today);
    t.done = !!done;
    t.doneOn = t.done ? (today || '') : '';
    return ok({ task: t });
  }
  // Mirror the real tasks' completion into the thin careerTasks records (completing from the Tasks page counts too).
  function syncCareerTasks(state) {
    let changed = 0;
    for (const t of (state && state.careerTasks) || []) {
      const real = t.taskId && taskById(state, t.taskId);
      if (!real) continue;
      const done = !!real.done;
      if (t.done !== done) { t.done = done; changed++; }
      const on = done ? (taskDoneOn(real) || t.doneOn || '') : '';
      if ((t.doneOn || '') !== on) { t.doneOn = on; changed++; }
    }
    return changed;
  }
  // What the Career tab lists: proposals (still only in careerTasks) plus every real career task.
  function careerTaskList(state) {
    const linked = new Set(((state && state.careerTasks) || []).map((t) => t.taskId).filter(Boolean));
    const proposals = ((state && state.careerTasks) || []).filter((t) => t.status === 'proposed').map((t) => ({ kind: 'proposal', id: t.id, track: t.track, title: t.title, hours: t.hours, due: t.due || '', done: false }));
    const real = ((state && state.tasks) || []).filter((t) => isCareerTask(t) && !t.cancelled).map((t) => ({ kind: 'task', id: t.id, track: t.track || 'learning', title: t.title, hours: t.estimateHours, due: t.due || '', done: !!t.done, doneOn: taskDoneOn(t) }));
    // Legacy accepted entries that could not be linked (no task module) stay visible.
    const legacy = ((state && state.careerTasks) || []).filter((t) => t.status === 'accepted' && !(t.taskId && taskById(state, t.taskId)) && !linked.has(t.id)).map((t) => ({ kind: 'legacy', id: t.id, track: t.track, title: t.title, hours: t.hours, due: t.due || '', done: !!t.done, doneOn: t.doneOn || '' }));
    return [...proposals, ...real, ...legacy];
  }

  // One-time, idempotent move of already accepted objectives and career tasks into the shared model.
  // Proposals stay proposals. Returns how many records were linked.
  function migrateVacation(state, deps, opts) {
    ensureVacation(state);
    const ctx = ctxOf(Object.assign({}, opts, { deps: deps || (opts && opts.deps) }));
    const out = { objectives: 0, tasks: 0, errors: [] };
    if (!ctx.O && !ctx.T) return Object.assign(out, { skipped: true });
    for (const o of state.objectives) {
      if (o.status !== 'active') continue;
      if ((o.linkedSubjectId && subjectById(state, o.linkedSubjectId)) || (o.taskId && taskById(state, o.taskId))) continue;
      const r = shareObjective(state, o, ctx);
      if (r.ok) out.objectives++; else out.errors.push(r.error);
    }
    for (const t of state.careerTasks) {
      if (t.status !== 'accepted') continue;
      if (t.taskId && taskById(state, t.taskId)) continue;
      if (!ctx.T) continue;
      const r = realizeCareerTask(state, t, ctx);
      if (r.ok) out.tasks++; else out.errors.push(r.error);
    }
    syncCareerTasks(state);
    return out;
  }

  // ---- seeding ----
  function seedVacation(state, { today, vacationEnds } = {}) {
    ensureVacation(state);
    const added = { objectives: 0, careerTasks: 0, skills: 0 };
    if (vacationEnds && !isDate(vacationEnds)) return Object.assign(fail('vacationEnds must be YYYY-MM-DD.'), { added });
    if (!state.objectives.length) {
      for (const o of OBJECTIVE_TEMPLATE) { if (addObjective(state, Object.assign({}, o, { source: 'template', due: vacationEnds || '' })).ok) added.objectives++; }
    }
    if (!state.careerTasks.length) {
      for (const t of CAREER_TASK_TEMPLATE) { if (addCareerTask(state, Object.assign({}, t, { source: 'template', due: vacationEnds || undefined })).ok) added.careerTasks++; }
    }
    added.skills = seedSkills(state);
    void today;
    return ok({ added });
  }

  // Progress of a vacation objective 0..1: shared objectives read SFObjectives.progress (single source of truth),
  // linked tasks read the real task, stand-alone ones keep the old current/target.
  function linkedProgress(state, o, day, deps) {
    if (o.linkedSubjectId && subjectById(state, o.linkedSubjectId)) {
      const { O } = resolveDeps(deps);
      if (O && typeof O.progress === 'function') {
        try { const w = (O.progress(state, o.linkedSubjectId, day) || {}).week || {}; if (w.target > 0) return Math.max(0, Math.min(1, (Number(w.done) || 0) / w.target)); } catch { /* fall through */ }
      }
    }
    if (o.taskId && taskById(state, o.taskId)) return taskById(state, o.taskId).done ? 1 : 0;
    return objectiveProgress(o);
  }

  // ---- reviews: consistency, not perfection ----
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function periodStats(state, start, end, deps) {
    const inR = (d) => typeof d === 'string' && d >= start && d <= end;
    const workouts = (state.workouts || []).filter((w) => inR(w.date));
    const daysTrained = new Set(workouts.map((w) => w.date)).size;
    // Career tasks live in state.tasks; careerTasks entries without a real task (legacy) are counted once as well.
    const realDone = (state.tasks || []).filter((t) => isCareerTask(t) && t.done && inR(taskDoneOn(t))).length;
    const legacyDone = (state.careerTasks || []).filter((t) => t.done && inR(t.doneOn) && !(t.taskId && taskById(state, t.taskId))).length;
    const tasksDone = realDone + legacyDone;
    const moved = (state.applications || []).filter((a) => (a.history || []).some((h, i) => i > 0 && inR(h.on))).length;
    const added = (state.applications || []).filter((a) => (a.history || [])[0] && inR(a.history[0].on)).length;
    const objs = commitments(state).map((o) => ({ id: o.id, title: o.title, progress: Math.round(linkedProgress(state, o, start, deps) * 100), shared: !!(o.linkedSubjectId || o.taskId) }));
    return { workouts: workouts.length, minutes: workouts.reduce((n, w) => n + w.minutes, 0), daysTrained, careerTasksDone: tasksDone, applicationsMoved: moved, applicationsAdded: added, objectives: objs };
  }
  function reviewText(label, s) {
    const parts = [];
    parts.push(s.workouts ? `You logged ${plural(s.workouts, 'workout', 'workouts')} ${label}.` : `No workouts logged ${label}, and that is fine; the next one can start the pattern again.`);
    if (s.careerTasksDone) parts.push(`${plural(s.careerTasksDone, 'career task', 'career tasks')} done.`);
    if (s.applicationsMoved || s.applicationsAdded) parts.push(`Job pipeline: ${s.applicationsAdded} added, ${s.applicationsMoved} moved along.`);
    if (s.objectives.length) parts.push('Objectives: ' + s.objectives.map((o) => `${o.title} ${o.progress}%`).join('; ') + '.');
    parts.push('Showing up most weeks matters more than a perfect week.');
    return parts.join(' ');
  }
  function weeklyReview(state, weekStart, opts) {
    const start = weekStart, end = addDays(start, 6);
    const s = periodStats(state || {}, start, end, opts && opts.deps);
    return Object.assign({ weekStart: start, weekEnd: end }, s, { summary: reviewText('this week', s) });
  }
  function monthlySummary(state, monthStart, opts) {
    const d = new Date(`${monthStart}T12:00:00`);
    const end = isoDay(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
    const s = periodStats(state || {}, monthStart, end, opts && opts.deps);
    return Object.assign({ monthStart, monthEnd: end }, s, { summary: reviewText('this month', s) });
  }

  // ---- time load ----
  function weeklyLoad(state, { hoursAvailable = 30, gymHours, packedShare = 0.75 } = {}) {
    const cap = Math.max(1, Number(hoursAvailable) || 30);
    const byArea = {};
    let total = 0;
    for (const o of commitments(state || {})) {
      // A shared objective's weekly hours come from the objective itself (timesPerWeek x hours per session).
      const subj = o.linkedSubjectId && subjectById(state, o.linkedSubjectId);
      const h = subj ? (Number(subj.target) || Number(o.hours) || 0) : (Number(o.hours) || 0);
      byArea[o.area] = (byArea[o.area] || 0) + h; total += h;
    }
    let taskHours = 0;
    // Career tasks are real tasks; legacy careerTasks entries with no real task still count, once.
    for (const t of (state && state.tasks) || []) if (isCareerTask(t) && !t.done && !t.cancelled) taskHours += Number(t.estimateHours) || 0;
    for (const t of (state && state.careerTasks) || []) if (t.status === 'accepted' && !t.done && !(t.taskId && taskById(state, t.taskId))) taskHours += Number(t.hours) || 0;
    if (taskHours) { byArea.career = (byArea.career || 0) + taskHours; total += taskHours; }
    if (gymHours != null && !(byArea.fitness > 0)) { byArea.fitness = Number(gymHours) || 0; total += byArea.fitness; }
    const warnings = [];
    if (total > cap) warnings.push(`Your commitments add up to about ${Math.round(total * 10) / 10} h a week and you have about ${cap} h free. Consider pausing or postponing one.`);
    if ((byArea.career || 0) > 0 && (byArea.fitness || 0) > 0 && (byArea.technical || 0) > 0 && total >= cap * packedShare) warnings.push('Career, training and projects are all busy at once. Keep one of them light this week.');
    return { estimate: true, hoursAvailable: cap, totalHours: Math.round(total * 10) / 10, byArea, warnings, overloaded: warnings.length > 0 };
  }

  // ---- finance (optional, off by default) ----
  function addExpense(state, e) {
    ensureVacation(state);
    if (state.financeEnabled !== true) return fail('Finance tracking is off.');
    if (!e || !isDate(e.date)) return fail('Date must be YYYY-MM-DD.');
    const amount = num(e.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return fail('Amount must be a positive number.');
    const rec = { id: nextId(state.expenses, 'e'), date: e.date, amount: Math.round(amount * 100) / 100, category: str(e.category, 40) || 'other', note: str(e.note) };
    state.expenses.push(rec);
    return ok({ expense: rec });
  }
  function financeSummary(state, monthStart) {
    if (!state || state.financeEnabled !== true) return null;
    const end = isoDay(new Date(new Date(`${monthStart}T12:00:00`).getFullYear(), new Date(`${monthStart}T12:00:00`).getMonth() + 1, 0, 12));
    const list = (state.expenses || []).filter((e) => e.date >= monthStart && e.date <= end);
    const byCategory = {};
    for (const e of list) byCategory[e.category] = Math.round(((byCategory[e.category] || 0) + e.amount) * 100) / 100;
    return { monthStart, count: list.length, total: Math.round(list.reduce((n, e) => n + e.amount, 0) * 100) / 100, byCategory };
  }

  return {
    ensureVacation, seedVacation, validateWorkout, addWorkout, removeWorkout, fitnessStats, suggestTrainingWeek,
    validateObjective, addObjective, updateObjective, acceptObjective, commitments, proposals, objectiveProgress,
    seedSkills, addSkill, setSkill, setCareerTarget, skillGaps,
    addApplication, updateApplication, stalledApplications, pipelineSummary,
    addCareerTask, acceptCareerTask, setCareerTaskDone, syncCareerTasks, careerTaskList, migrateVacation, linkedProgress, frequencyOf, setDeps,
    weeklyReview, monthlySummary, weeklyLoad, addExpense, financeSummary,
    SKILL_TEMPLATE, CAREER_TASK_TEMPLATE, OBJECTIVE_TEMPLATE, WORKOUT_TYPES, OBJ_AREAS, APP_STATUS, TASK_TRACKS
  };
});
