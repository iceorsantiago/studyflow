// Demo mode: a wholly synthetic sample profile, so the app can be shown (README screenshots, first look) without any
// real data. Pure logic over the saved `state`: no DOM, no network, no AI, no clock (`today` is injected), no
// Math.random (a seeded generator). In the page it is window.SFDemo; in Node, require('./demo.js').
// See DEMO_MODE.md for how app.js wires it into Settings.
//
// Rules kept here (and tested):
//  - Every generated record carries `demo: true` (unknown keys survive core.validateState, repair and the store).
//  - Demo data never mixes with real data without consent: mergeDemo refuses a state that holds any record that is not
//    demo-tagged unless { allowMixed: true } is given.
//  - stripDemo removes only demo-tagged records; every other record is returned untouched (same objects).
//  - Nothing here mutates its input; every function returns a new state.
//  - Same `today` + `seed` gives the same data. Ids are `demo-...`, text is generic (no people, institutions or places).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFDemo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA = 1;
  const VERSION = 1;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  // Collections of records a person creates. Any non-demo record in one of these means "this profile has real data".
  const DATA_COLLECTIONS = ['subjects', 'sessions', 'tasks', 'plans', 'assessments', 'goals', 'meetings', 'journals', 'wellbeing', 'reflections', 'scheduleChanges', 'semesters', 'documents', 'workouts', 'objectives', 'skills', 'applications', 'careerTasks', 'expenses'];
  const MODULES_ON = { academic: true, fitness: true, career: true, technical: true, personal: true, tasks: true };

  const validDate = (v) => typeof v === 'string' && ISO.test(v) && addDays(v, 0) === v;
  const utcNoon = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
  const addDays = (date, n) => { const d = utcNoon(date); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekdayOf = (date) => (utcNoon(date).getUTCDay() + 6) % 7; // 0 = Monday
  const mondayOf = (date) => addDays(date, -weekdayOf(date));
  const firstOnOrAfter = (date, wd) => addDays(date, (wd - weekdayOf(date) + 7) % 7);
  const pad = (n) => String(n).padStart(2, '0');
  const minToTime = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const timeToMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  /** Local date + "HH:MM" (+ minutes) -> ISO instant; local time, like the rest of the app. */
  const at = (date, time, plusMin = 0) => { const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h, mi + plusMin, 0, 0).toISOString(); };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isDemoRecord = (r) => isObj(r) && r.demo === true;
  const isDemoId = (id) => typeof id === 'string' && id.startsWith('demo-');

  /** Small seeded generator (mulberry32). */
  function rng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
  }

  /**
   * A complete synthetic state, relative to `today`.
   * @param {{ today: string, seed?: number }} opts today: 'YYYY-MM-DD' (required, injected; never read from a clock)
   * @returns {any} a state with schema 1 that passes core.validateState; every record has demo: true
   */
  function generateDemo({ today, seed = 1 } = {}) {
    if (!validDate(today)) throw new Error('generateDemo needs today as a valid YYYY-MM-DD date.');
    const R = rng(seed);
    const tag = (o) => ({ ...o, demo: true });
    const made = (date, time = '09:00') => at(date, time);
    const semStart = addDays(mondayOf(today), -35), semEnd = addDays(mondayOf(today), 70), semId = 'demo-sem';

    const course = (id, name, code, color, symbol, priority, target, credits, earned) => tag({ id, name, short: name, aliases: [code], color, symbol, priority, target, credits, code, status: 'In progress', gradeMode: 'direct', earned, pass: 60, semesterId: semId });
    const subjects = [
      course('demo-course-a', 'Sample Course A', 'SCA', '#83a7d6', 'A', 'High', 4, 4, 78),
      course('demo-course-b', 'Sample Course B', 'SCB', '#b58ad1', 'B', 'Steady', 3, 3, 84),
      course('demo-course-c', 'Sample Course C', 'SCC', '#78b7a4', 'C', 'Steady', 2, 2, 91)
    ];
    const objectiveDefs = [
      { id: 'demo-obj-fitness', name: 'Sample Workout Routine', area: 'fitness', days: [0, 2, 4], time: '07:00', hours: 1, category: 'Exercise', domain: 'fitness', color: '#d7a06b' },
      { id: 'demo-obj-career', name: 'Sample Career Prep', area: 'career', days: [1, 3], time: '17:00', hours: 1, category: 'Work', domain: 'work', color: '#c74868' },
      { id: 'demo-obj-learning', name: 'Sample Learning Project', area: 'technical', days: [0, 2, 5], time: '19:30', hours: 1.5, category: 'Work', domain: 'work', color: '#81b29a' }
    ];
    const objectiveSubjects = objectiveDefs.map((o) => tag({
      id: o.id, name: o.name, short: o.name, aliases: [], kind: 'project', projectKind: 'habit', domain: o.domain, role: '', color: o.color, symbol: 'S', priority: 'Steady',
      timesPerWeek: o.days.length, target: o.days.length * o.hours, gradeMode: 'none', earned: null, pass: null,
      objective: { area: o.area, hoursPerSession: o.hours, days: [...o.days], time: o.time, startDate: semStart, endDate: null, category: o.category, active: true, createdOn: semStart, source: 'template' }
    }));

    const plans = [];
    const classDefs = [['demo-course-a', 0, '09:00', 2, 'Room 101'], ['demo-course-a', 2, '09:00', 2, 'Room 101'], ['demo-course-b', 1, '11:00', 1.5, 'Room 204'], ['demo-course-b', 3, '11:00', 1.5, 'Room 204'], ['demo-course-c', 4, '10:00', 2, 'Room 310']];
    for (const [sid, wd, time, hours, room] of classDefs) {
      const sub = subjects.find((s) => s.id === sid);
      plans.push(tag({ id: `demo-class-${sid.slice(-1)}-${wd}`, title: sub.name, date: firstOnOrAfter(semStart, wd), time, duration: hours, category: 'Class', subjectId: sid, sub: `Class - ${room}`, location: room, color: sub.color, notes: '', recurrence: 'weekly', weekday: wd, repeatUntil: semEnd, semesterId: semId, source: 'setup' }));
    }
    for (const o of objectiveDefs) for (const wd of o.days) {
      plans.push(tag({ id: `obj-${o.id}-${wd}`, title: o.name, date: firstOnOrAfter(semStart, wd), time: o.time, duration: o.hours, category: o.category, subjectId: o.id, objectiveId: o.id, sub: 'Objective', color: o.color, recurrence: 'weekly', weekday: wd, repeatUntil: null, source: 'objective' }));
    }
    const events = [['demo-event-1', 'Sample study group', 2, '16:00', 1.5, 'Study'], ['demo-event-2', 'Sample project check-in', 5, '14:00', 1, 'Work'], ['demo-event-3', 'Sample dinner with friends', 6, '19:00', 2, 'Personal'], ['demo-event-4', 'Sample library hour', 9, '15:00', 1, 'Study']];
    for (const [id, title, off, time, hours, category] of events) plans.push(tag({ id, title, date: addDays(today, off), time, duration: hours, category, subjectId: '', sub: 'Event', color: '#d2c278', notes: '', source: 'manual' }));

    // Finished sessions over the last 14 days: every objective occurrence and a few study blocks.
    const sessions = [];
    for (let back = 14; back >= 1; back--) {
      const date = addDays(today, -back), wd = weekdayOf(date);
      for (const o of objectiveDefs) if (o.days.includes(wd) && R.next() > 0.15) {
        const planId = `obj-${o.id}-${wd}`;
        sessions.push(tag({ id: `demo-ses-${sessions.length + 1}`, activity: o.name, category: o.category, subjectId: o.id, subjectIds: [o.id], startedAt: at(date, o.time), endedAt: at(date, o.time, Math.round(o.hours * 60)), status: 'finished', entryType: 'manual', source: 'objective', objectiveId: o.id, planId, planDate: date, pauses: [], note: '', createdAt: at(date, o.time, Math.round(o.hours * 60)) }));
      }
      if (wd < 5 && R.next() > 0.35) {
        const sub = R.pick(subjects), start = minToTime(timeToMin('14:00') + R.int(0, 4) * 30), minutes = R.int(3, 6) * 15;
        sessions.push(tag({ id: `demo-ses-${sessions.length + 1}`, activity: `Study ${sub.name}`, category: 'Study', subjectId: sub.id, subjectIds: [sub.id], startedAt: at(date, start), endedAt: at(date, start, minutes), status: 'finished', entryType: 'manual', source: 'manual', pauses: [], note: '', createdAt: at(date, start, minutes) }));
      }
    }

    const task = (n, title, sid, off, kind, priority, details, done = false, time = '') => tag({ id: `demo-task-${n}`, title, subjectId: sid, due: addDays(today, off), time, kind, priority, details, done, status: done ? 'done' : 'open', createdAt: made(addDays(today, Math.min(off, 0) - 7)) });
    const tasks = [
      task(1, 'Sample problem set 4', 'demo-course-a', 2, 'assignment', 'normal', 'Chapters 3 and 4'),
      task(2, 'Sample midterm exam', 'demo-course-a', 9, 'exam', 'high', 'Topics 1 to 5', false, '10:00'),
      task(3, 'Sample quiz 3', 'demo-course-b', 4, 'quiz', 'high', 'Short quiz on sampling', false, '11:00'),
      task(4, 'Sample lab report', 'demo-course-b', 6, 'lab', 'normal', 'Write up the second experiment'),
      task(5, 'Sample essay draft', 'demo-course-c', 5, 'assignment', 'normal', 'Draft of about 800 words'),
      task(6, 'Sample group presentation', 'demo-course-c', 12, 'presentation', 'high', 'Slides and a short rehearsal'),
      task(7, 'Sample reading notes', 'demo-course-a', -3, 'assignment', 'low', 'Done last week', true),
      task(8, 'Sample practice quiz', 'demo-course-b', -6, 'quiz', 'normal', 'Done', true),
      task(9, 'Update the sample portfolio page', 'demo-obj-career', 3, 'other', 'normal', 'Add one finished project'),
      task(10, 'Sample meal prep', '', 1, 'commitment', 'low', 'Prepare lunches for the week')
    ];

    const assessments = [
      tag({ id: 'demo-asm-1', subjectId: 'demo-course-a', title: 'Sample midterm', name: 'Sample midterm', kind: 'exam', weight: 30, weightConfirmed: true, points: null, max: 100, date: addDays(today, 9) }),
      tag({ id: 'demo-asm-2', subjectId: 'demo-course-a', title: 'Sample problem sets', name: 'Sample problem sets', kind: 'assignment', weight: 20, weightConfirmed: true, points: 16, max: 20, date: addDays(today, -10) }),
      tag({ id: 'demo-asm-3', subjectId: 'demo-course-b', title: 'Sample quizzes', name: 'Sample quizzes', kind: 'quiz', weight: 25, weightConfirmed: true, points: 21, max: 25, date: addDays(today, -6) })
    ];

    const goals = [
      tag({ id: 'demo-goal-1', title: 'Finish Sample Course A with a solid grade', subjectId: 'demo-course-a', area: 'Sample Course A', target: '', metric: { kind: 'manual' }, due: semEnd, progress: 40, status: 'Active', createdAt: made(semStart) }),
      tag({ id: 'demo-goal-2', title: 'Work out three times a week', subjectId: 'demo-obj-fitness', area: 'Sample Workout Routine', target: '', metric: { kind: 'manual' }, due: null, progress: 60, status: 'Active', createdAt: made(semStart) }),
      tag({ id: 'demo-goal-3', title: 'Publish one small project this month', subjectId: 'demo-obj-learning', area: 'Sample Learning Project', target: '', metric: { kind: 'manual' }, due: addDays(today, 24), progress: 25, status: 'Active', createdAt: made(semStart) })
    ];

    const journalTexts = [
      ['Good focus in the morning. Finished the reading and started the problem set.', 'Reading finished; problem set started.'],
      ['Skipped the evening session but made up for it with a longer workout.', 'Workout done; evening session skipped.'],
      ['Group meeting went well. We agreed on who covers which slides.', 'Presentation tasks divided.']
    ];
    const journals = journalTexts.map(([text, summary], i) => { const date = addDays(today, -(i * 2 + 1)); return tag({ id: `demo-journal-${i + 1}`, date, text, summary, sessionIds: [], taskIds: [], scheduleChangeIds: [], planIds: [], changes: [], followUps: [], provider: 'manual', createdAt: made(date, '21:00') }); });
    const wellbeing = [1, 2, 3, 4].map((back) => { const date = addDays(today, -back); return tag({ date, mood: R.int(3, 5), stress: R.int(1, 3), energy: R.int(3, 5), note: '', emotions: [] }); });

    const semester = tag({ id: semId, code: 'Sample Term', name: 'Sample Term', start: semStart, end: semEnd, classesStart: semStart, classesEnd: semEnd, status: 'active', subjectIds: subjects.map((s) => s.id), results: {}, createdAt: made(semStart), source: 'sample data' });
    const scheduleChanges = [tag({ id: 'demo-holiday-1', kind: 'holiday', date: addDays(today, 15), name: 'Sample Holiday' })];

    return {
      schema: SCHEMA,
      settings: { modules: { ...MODULES_ON }, modulesChosen: true, onboarded: true },
      subjects: [...subjects, ...objectiveSubjects], sessions, tasks, plans, assessments, goals, documents: [], ignoredSources: [], aiQueue: [], meetings: [], journals, wellbeing, reflections: [],
      scheduleChanges, semesters: [semester], carryOver: [], modeLog: [], mode: 'academic', audit: [], pendingQuestions: [], weeklyReviews: [],
      demo: { version: VERSION, seed, loadedOn: today }
    };
  }

  /** True when the record list has at least one record that is not demo-tagged. */
  const hasUserRecords = (state) => isObj(state) && (DATA_COLLECTIONS.some((name) => Array.isArray(state[name]) && state[name].some((r) => !isDemoRecord(r))) || (Array.isArray(state.profile?.facts) && state.profile.facts.length > 0));
  /** True when the state holds at least one demo-tagged record (the "Sample data" banner shows then). */
  const hasDemo = (state) => isObj(state) && DATA_COLLECTIONS.some((name) => Array.isArray(state[name]) && state[name].some(isDemoRecord));
  const countDemo = (state) => DATA_COLLECTIONS.reduce((n, name) => n + (isObj(state) && Array.isArray(state[name]) ? state[name].filter(isDemoRecord).length : 0), 0);
  /** Banner state for the UI: { active, mixed (sample data alongside real data), count }. */
  const status = (state) => ({ active: hasDemo(state), mixed: hasDemo(state) && hasUserRecords(state), count: countDemo(state) });

  /**
   * Removes every demo-tagged record. User records are the very same objects, untouched. The root `demo` marker goes
   * too, and the settings the demo changed (modules) return to what they were before it was loaded.
   * @returns {{ state: any, removed: number }}
   */
  function stripDemo(state) {
    if (!isObj(state)) return { state, removed: 0 };
    const out = { ...state };
    let removed = 0;
    for (const name of DATA_COLLECTIONS) {
      if (!Array.isArray(state[name])) continue;
      const kept = state[name].filter((r) => !isDemoRecord(r));
      if (kept.length !== state[name].length) { removed += state[name].length - kept.length; out[name] = kept; }
    }
    if (isObj(out.demo)) {
      if (isObj(out.demo.prevSettings)) {
        const prev = out.demo.prevSettings, settings = { ...(isObj(out.settings) ? out.settings : {}) };
        for (const key of Object.keys(prev)) { if (prev[key] === undefined) delete settings[key]; else settings[key] = prev[key]; }
        out.settings = settings;
      }
      delete out.demo;
    }
    return { state: out, removed };
  }

  /**
   * Adds the demo to a state without changing the input.
   * Refuses (ok:false, reason 'has-user-data') when the state holds any real record, unless { allowMixed: true }.
   * Any demo records already there are replaced, so loading twice never duplicates.
   * On a state without real data the modules the demo needs are switched on (and restored by stripDemo).
   * @returns {{ ok: true, state: any } | { ok: false, reason: string, error: string }}
   */
  function mergeDemo(state, demo, { allowMixed = false } = {}) {
    if (!isObj(state) || !isObj(demo) || demo.demo === undefined) return { ok: false, reason: 'bad-input', error: 'Nothing to load: the sample data is missing.' };
    const { state: base } = stripDemo(state);
    const real = hasUserRecords(base);
    if (real && !allowMixed) return { ok: false, reason: 'has-user-data', error: 'This profile already has your own data. Sample data is not added to it unless you choose to mix them.' };
    const out = { ...base };
    const taken = new Set();
    for (const name of DATA_COLLECTIONS) for (const r of Array.isArray(base[name]) ? base[name] : []) if (r && typeof r.id === 'string') taken.add(r.id);
    for (const name of DATA_COLLECTIONS) {
      const add = (Array.isArray(demo[name]) ? demo[name] : []).filter(isDemoRecord);
      if (!add.length) continue;
      if (add.some((r) => typeof r.id === 'string' && taken.has(r.id))) return { ok: false, reason: 'id-clash', error: 'A record in this profile already uses an id reserved for sample data.' };
      out[name] = [...(Array.isArray(base[name]) ? base[name] : []), ...add];
    }
    for (const key of ['carryOver', 'modeLog']) if (!Array.isArray(out[key]) && Array.isArray(demo[key])) out[key] = [];
    const marker = { ...demo.demo };
    if (!real) {
      const settings = isObj(base.settings) ? base.settings : {}, want = demo.settings || {}, prev = {};
      for (const key of Object.keys(want)) prev[key] = settings[key] === undefined ? undefined : structuredClone(settings[key]);
      out.settings = { ...settings, ...structuredClone(want) };
      marker.prevSettings = prev;
    }
    out.demo = marker;
    return { ok: true, state: out };
  }

  /**
   * Replaces the sample data with a fresh copy (same `today` and `seed` give the same result, so it is idempotent).
   * Same refusal rule as mergeDemo for real data.
   */
  function resetDemo(state, { today, seed = 1, allowMixed = false } = {}) {
    // stripDemo (inside mergeDemo) first restores the settings the earlier load changed, so the new marker records the original ones.
    return mergeDemo(state, generateDemo({ today, seed }), { allowMixed });
  }

  return { generateDemo, isDemoRecord, isDemoId, stripDemo, mergeDemo, resetDemo, hasDemo, hasUserRecords, countDemo, status, DATA_COLLECTIONS, VERSION };
});
