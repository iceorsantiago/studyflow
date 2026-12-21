// Academic lifecycle: semesters, their results, closure, carry-over and the app's mode (academic / transition /
// vacation). Pure logic over the saved state: no DOM, no network, no AI. In the page it is window.SFLifecycle;
// in Node, require('./lifecycle.js').
//
// Rules kept here (and tested):
//  - A date passing never closes a semester. suggestStatus() only advises; closing is an explicit call.
//  - A semester with any subject still "pending" can never become "closed": it stays "grades_pending".
//  - Nothing is deleted. Closing records a snapshot, tags records with the semester and, only once every subject
//    has a result, archives the subjects (archiving is reversible and keeps history).
//  - A planned semester's subjects are stored archived (so no existing list changes) and are restored on activation.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFLifecycle = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STATUSES = ['planned', 'active', 'exams_pending', 'grades_pending', 'closed'];
  const OUTCOMES = ['passed', 'failed', 'pending', 'retake'];
  const MODES = ['academic', 'transition', 'vacation'];
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const isoDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const isCourse = (s) => s && s.kind !== 'project';
  const semById = (state, id) => (state.semesters || []).find((s) => s.id === id) || null;
  const slug = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  /** A semester label: any short text, kept as typed (spaces collapsed); the old 2027SEM01 form still reads as "2027 Semester 01". */
  const normalizeCode = (c) => { const t = String(c || '').trim().replace(/\s+/g, ' '); return /^\d{4}\s*SEM\s*\d{1,2}$/i.test(t) ? t.toUpperCase().replace(/\s+/g, '') : t.toUpperCase(); };
  const CODE_OK = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,23}$/u;
  /** "2027SEM01" -> "2027 Semester 01". */
  const plainDate = (d) => { try { return new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return String(d); } };
  const semesterName = (code) => { const m = /^(\d{4})\s*SEM\s*(\d{1,2})$/i.exec(code || ''); return m ? `${m[1]} Semester ${m[2].padStart(2, '0')}` : String(code || ''); };

  /**
   * Makes sure the state has semesters, a mode and a carry-over list, without changing what is already there.
   * On the first run it wraps the existing courses into one semester (the current one) so nothing is orphaned.
   * @returns {boolean} true when it changed something
   */
  function ensureLifecycle(state, { today = isoDay(), current = null } = {}) {
    let changed = false;
    if (!Array.isArray(state.semesters)) { state.semesters = []; changed = true; }
    if (!Array.isArray(state.carryOver)) { state.carryOver = []; changed = true; }
    if (!Array.isArray(state.modeLog)) { state.modeLog = []; changed = true; }
    if (!MODES.includes(state.mode)) { state.mode = 'academic'; changed = true; }
    if (!state.semesters.length) {
      const courses = (state.subjects || []).filter((s) => isCourse(s) && !s.archived);
      if (courses.length) {
        const term = { ...(state.settings?.term || {}), ...(current || {}) };
        const dates = (state.plans || []).filter((p) => p.category === 'Class' && ISO.test(p.date || '')).map((p) => p.date).sort();
        const ends = (state.plans || []).map((p) => p.repeatUntil).filter((d) => ISO.test(d || '')).sort();
        const start = ISO.test(term.start || '') ? term.start : dates[0] || today;
        const end = ISO.test(term.end || '') ? term.end : ends[ends.length - 1] || today;
        const code = current?.code || '';
        state.semesters.push({ id: code || `sem-${start}`, code, name: current?.name || (code ? semesterName(code) : `Semester starting ${plainDate(start)}`), start, end, status: 'active', subjectIds: courses.map((s) => s.id), results: {}, createdAt: new Date().toISOString(), source: 'migrated from existing data' });
        for (const s of courses) if (!s.semesterId) s.semesterId = state.semesters[0].id;
        changed = true;
      }
    }
    return changed;
  }

  /** The semester the person is in now: the active (or closing) one, else null. */
  const currentSemester = (state) => (state.semesters || []).find((s) => ['active', 'exams_pending', 'grades_pending'].includes(s.status)) || null;

  /**
   * Advice from the calendar only. It never changes anything.
   * @returns {{ suggested: string, reason: string }}
   */
  function suggestStatus(sem, today = isoDay()) {
    if (!sem) return { suggested: 'active', reason: 'No semester yet.' };
    if (sem.status === 'closed') return { suggested: 'closed', reason: 'Closed by you.' };
    if (sem.status === 'planned') return today >= sem.start ? { suggested: 'active', reason: `Its start date (${sem.start}) has come. Activate it when classes begin for you.` } : { suggested: 'planned', reason: `Starts ${sem.start}.` };
    if (today > sem.end) return { suggested: 'grades_pending', reason: `The end date (${sem.end}) has passed. Record each subject's result to close it; the date alone does not close it.` };
    if (today >= addDays(sem.end, -14)) return { suggested: 'exams_pending', reason: `The semester ends ${sem.end}; exams are likely coming up.` };
    return { suggested: 'active', reason: `Runs until ${sem.end}.` };
  }
  function addDays(date, n) { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return isoDay(d); }

  /** Sets a status by hand (the person's decision). Returns an error text or ''. */
  function setStatus(state, semId, status, today = isoDay()) {
    const sem = semById(state, semId);
    if (!sem) return 'That semester does not exist.';
    if (!STATUSES.includes(status)) return 'Unknown semester status.';
    if (status === 'closed' && unresolved(state, sem).length) return 'Some subjects still have no result, so the semester cannot be closed yet.';
    sem.status = status; sem.statusSetOn = today;
    return '';
  }

  const subjectsOf = (state, sem) => (state.subjects || []).filter((s) => isCourse(s) && (sem.subjectIds || []).includes(s.id));
  const unresolved = (state, sem) => subjectsOf(state, sem).filter((s) => !['passed', 'failed'].includes((sem.results?.[s.id] || {}).outcome));

  /**
   * Records what the person tells us about a subject. A result is the person's word, never inferred from grades.
   * @returns {string} an error text, or '' when saved
   */
  function recordResult(state, semId, subjectId, { outcome, finalGrade = null, note = '' } = {}, today = isoDay()) {
    const sem = semById(state, semId);
    if (!sem) return 'That semester does not exist.';
    if (!(sem.subjectIds || []).includes(subjectId)) return 'That subject is not part of this semester.';
    if (!OUTCOMES.includes(outcome)) return 'Result must be passed, failed, pending or retake.';
    let grade = null;
    if (finalGrade !== null && finalGrade !== '' && finalGrade !== undefined) { grade = Number(finalGrade); if (!Number.isFinite(grade) || grade < 0 || grade > 1000) return 'The final grade is not a valid number.'; }
    sem.results = sem.results || {};
    sem.results[subjectId] = { outcome, finalGrade: grade, note: String(note || '').slice(0, 300), recordedOn: today, source: 'you' };
    return '';
  }

  /** What to show in the closure review: one row per subject, counts, and what is still open. */
  function closureReview(state, semId, today = isoDay()) {
    const sem = semById(state, semId);
    if (!sem) return null;
    const rows = subjectsOf(state, sem).map((s) => {
      const r = sem.results?.[s.id] || null;
      return { id: s.id, name: s.name, pointsSoFar: s.earned ?? null, pass: s.pass ?? null, outcome: r ? r.outcome : 'pending', finalGrade: r ? r.finalGrade : null, note: r ? r.note : '', recorded: !!r };
    });
    const count = (o) => rows.filter((r) => r.outcome === o).length;
    const tasks = (state.tasks || []).filter((t) => !t.semesterId || t.semesterId === sem.id);
    const openTasks = tasks.filter((t) => !t.done && !t.cancelled);
    return {
      semester: sem, rows, counts: { passed: count('passed'), failed: count('failed'), pending: count('pending'), retake: count('retake') },
      openTasks, doneTasks: tasks.filter((t) => t.done).length, suggestion: suggestStatus(sem, today),
      canClose: rows.length > 0 && rows.every((r) => r.outcome === 'passed' || r.outcome === 'failed'),
      actions: rows.filter((r) => r.outcome === 'failed' || r.outcome === 'retake').map((r) => `${r.name}: decide whether to retake it, sit a recovery exam, or both (ask your university).`)
        .concat(rows.filter((r) => r.outcome === 'pending').map((r) => `${r.name}: no result yet. Record it when your grade is published.`))
    };
  }

  /**
   * Applies the closure the person confirmed. Never deletes. With any pending subject the semester becomes
   * "grades_pending"; with every subject resolved it becomes "closed" and the subjects are archived.
   * @returns {{ ok: boolean, status: string, error?: string }}
   */
  function closeSemester(state, semId, today = isoDay()) {
    const sem = semById(state, semId);
    if (!sem) return { ok: false, error: 'That semester does not exist.' };
    if (sem.status === 'closed') return { ok: false, error: 'That semester is already closed.' };
    const review = closureReview(state, semId, today);
    sem.summary = { at: new Date().toISOString(), counts: review.counts, openTasks: review.openTasks.length, doneTasks: review.doneTasks, results: review.rows.map((r) => ({ subjectId: r.id, name: r.name, outcome: r.outcome, finalGrade: r.finalGrade, pointsSoFar: r.pointsSoFar })) };
    for (const t of state.tasks || []) if (!t.semesterId) t.semesterId = sem.id;
    // Failed and retake subjects become carry-over items until the person resolves them.
    for (const r of review.rows) {
      if ((r.outcome === 'failed' || r.outcome === 'retake') && !state.carryOver.some((c) => c.subjectId === r.id && c.semesterId === sem.id && !c.resolved)) {
        state.carryOver.push({ id: `carry-${sem.id}-${r.id}`, semesterId: sem.id, subjectId: r.id, name: r.name, reason: r.outcome, action: '', resolved: false, createdOn: today });
      }
    }
    if (review.canClose) {
      sem.status = 'closed'; sem.closedOn = today;
      for (const s of subjectsOf(state, sem)) { s.result = sem.results[s.id].outcome; s.archived = true; s.archivedBy = 'semester-close'; }
    } else { sem.status = 'grades_pending'; sem.statusSetOn = today; }
    return { ok: true, status: sem.status };
  }

  /**
   * Registers a new semester (planned) with its subjects and classes already built by core.setupRecords.
   * Subjects are stored archived with `plannedFor`, so every existing list stays unchanged until activation.
   * @returns {{ ok: boolean, error?: string, semester?: any }}
   */
  function registerSemester(state, { code, start, end }, records) {
    code = normalizeCode(code);
    if (!CODE_OK.test(code)) return { ok: false, error: 'Use a short label of letters, numbers, spaces or dashes (up to 24 characters), such as "Fall 2027" or "2027-1".' };
    if (!ISO.test(start || '') || !ISO.test(end || '') || start > end) return { ok: false, error: 'Start and end must be dates (YYYY-MM-DD), start first.' };
    if (semById(state, code)) return { ok: false, error: `${semesterName(code)} already exists; it is never overwritten. Edit it instead.` };
    const sem = { id: code, code, name: semesterName(code), start, end, status: 'planned', subjectIds: [], results: {}, createdAt: new Date().toISOString(), source: 'registered by you' };
    for (const s of records.subjects || []) {
      state.subjects.push({ ...s, semesterId: code, plannedFor: code, archived: true, archivedBy: 'planned' });
      sem.subjectIds.push(s.id);
    }
    for (const p of records.plans || []) state.plans.push({ ...p, semesterId: code, repeatUntil: p.repeatUntil || end });
    state.semesters.push(sem);
    return { ok: true, semester: sem };
  }

  /**
   * Adds subjects (with their weekly classes and evaluation components) to a semester that already exists and is
   * planned or active. Existing subjects are never changed or duplicated (same name in that semester = skipped).
   * @returns {{ ok: boolean, error?: string, added: number, skipped: string[] }}
   */
  function addToPlanned(state, semId, records, assessments = []) {
    const sem = semById(state, semId);
    if (!sem) return { ok: false, error: 'That semester does not exist.', added: 0, skipped: [] };
    if (!['planned', 'active'].includes(sem.status)) return { ok: false, error: 'Subjects can only be added to a planned or active semester.', added: 0, skipped: [] };
    const plain = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    const have = new Set((state.subjects || []).filter((x) => x.semesterId === semId).map((x) => plain(x.name)));
    const skipped = [], keep = new Set();
    let added = 0;
    for (const sub of records.subjects || []) {
      if (have.has(plain(sub.name))) { skipped.push(sub.name); continue; }
      const planned = sem.status === 'planned';
      state.subjects.push({ ...sub, semesterId: semId, ...(planned ? { plannedFor: semId, archived: true, archivedBy: 'planned' } : {}) });
      sem.subjectIds = [...new Set([...(sem.subjectIds || []), sub.id])];
      keep.add(sub.id); have.add(plain(sub.name)); added++;
    }
    for (const p of records.plans || []) if (keep.has(p.subjectId)) state.plans.push({ ...p, semesterId: semId, repeatUntil: sem.classesEnd || sem.end });
    for (const a of assessments) if (keep.has(a.subjectId)) { state.assessments = state.assessments || []; state.assessments.push({ ...a, semesterId: semId }); }
    return { ok: true, added, skipped };
  }

  /** Starts a planned semester: its subjects appear in every list and the app returns to academic mode. */
  function activateSemester(state, semId, today = isoDay()) {
    const sem = semById(state, semId);
    if (!sem || sem.status !== 'planned') return { ok: false, error: 'Only a planned semester can be activated.' };
    const running = currentSemester(state);
    if (running && running.id !== sem.id) return { ok: false, error: `${running.name} is still ${running.status.replace('_', ' ')}. Finish or close it first (or record its results), then activate this one.` };
    sem.status = 'active'; sem.activatedOn = today;
    for (const s of state.subjects) if (s.plannedFor === sem.id) { s.archived = false; delete s.archivedBy; delete s.plannedFor; }
    return setMode(state, 'academic', today);
  }

  /** The academic calendar that belongs to a semester: the linked one, else one saved under the same code (any capitals). */
  function calendarFor(state, sem) {
    const cals = state.academicCalendars || [];
    if (sem.calendarId) { const linked = cals.find((c) => c.id === sem.calendarId); if (linked) return linked; }
    const code = String(sem.code || sem.id || '').trim().toUpperCase();
    return code ? cals.find((c) => String(c.id).toUpperCase() === code) : undefined;
  }
  /** Courses with no semester (the first-run setup creates these): active, not archived, not projects. */
  const unassignedSubjects = (state) => (state.subjects || []).filter((x) => !x.semesterId && !x.archived && x.kind !== 'project');
  /** Moves those courses (and their weekly classes and grading parts) into a planned semester so it can be activated. */
  function adoptUnassigned(state, semId) {
    const sem = semById(state, semId);
    if (!sem) return { ok: false, error: 'That semester does not exist.' };
    const subs = unassignedSubjects(state), ids = new Set(subs.map((x) => x.id));
    if (!subs.length) return { ok: false, error: 'There are no unassigned subjects to move.' };
    for (const x of subs) { x.semesterId = sem.id; if (!sem.subjectIds.includes(x.id)) sem.subjectIds.push(x.id); }
    for (const p of state.plans || []) if (ids.has(p.subjectId) && !p.semesterId) { p.semesterId = sem.id; if (!p.repeatUntil) p.repeatUntil = sem.classesEnd || sem.end; }
    for (const a of state.assessments || []) if (ids.has(a.subjectId) && !a.semesterId) a.semesterId = sem.id;
    return { ok: true, count: subs.length };
  }

  /** Changes the mode and keeps a log. Returning to academic needs an active semester. */
  function setMode(state, mode, today = isoDay()) {
    if (!MODES.includes(mode)) return { ok: false, error: 'Unknown mode.' };
    if (mode === 'academic' && !(state.semesters || []).some((s) => s.status === 'active' || s.status === 'exams_pending')) return { ok: false, error: 'Academic mode needs an active semester. Activate the next one first.' };
    if (state.mode === mode) return { ok: true, mode };
    state.modeLog.push({ from: state.mode, to: mode, on: today, at: new Date().toISOString() });
    state.mode = mode; state.modeSince = today;
    return { ok: true, mode };
  }

  /** Retrospective numbers for a semester, from recorded data only. */
  function retrospective(state, semId) {
    const sem = semById(state, semId);
    if (!sem) return null;
    const ids = new Set(sem.subjectIds || []);
    const day = (x) => String(x.startedAt || '').slice(0, 10);
    const sessions = (state.sessions || []).filter((x) => (ids.has(x.subjectId) || (x.subjectIds || []).some((i) => ids.has(i))) && day(x) >= sem.start && day(x) <= sem.end);
    const minutes = (x) => Math.max(0, (new Date(x.endedAt || x.startedAt) - new Date(x.startedAt)) / 60000) || 0;
    const bySubject = {};
    for (const x of sessions) { const id = ids.has(x.subjectId) ? x.subjectId : x.subjectIds.find((i) => ids.has(i)); bySubject[id] = (bySubject[id] || 0) + minutes(x); }
    const rows = [...ids].map((id) => ({ id, name: (state.subjects.find((s) => s.id === id) || {}).name || id, hours: +((bySubject[id] || 0) / 60).toFixed(1), outcome: sem.results?.[id]?.outcome || 'pending' }));
    return { rows, totalHours: +rows.reduce((a, r) => a + r.hours, 0).toFixed(1), note: 'Hours are only those you recorded with the timer or the journal.' };
  }

  return { normalizeCode, CODE_OK, STATUSES, OUTCOMES, MODES, semesterName, slug, ensureLifecycle, currentSemester, suggestStatus, setStatus, recordResult, closureReview, closeSemester, registerSemester, addToPlanned, calendarFor, unassignedSubjects, adoptUnassigned, activateSemester, setMode, retrospective, unresolved };
});
