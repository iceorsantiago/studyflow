// Objectives: recurring, measurable activities (a "Gym 5 days a week, 2 h each" goal) that fill the schedule.
// An objective is a habit subject with an `objective` schedule; its sessions are weekly plans with stable ids
// `obj-<objectiveId>-<weekday>`. Pure logic over the saved state: no DOM, no network, no AI; `today`, `now` and
// `uid` are injected. In the page it is window.SFObjectives; in Node, require('./objectives.js').
//
// Rules kept here (and tested):
//  - Idempotent: ensureObjectives / logSession / undoLog / updateObjective twice change nothing the second time.
//  - Past sessions are never rewritten or deleted (except by removeObjective {hard:true}).
//  - Progress counts the same way as app.js habitWeek(): finished sessions of the subject (objective sessions and
//    timer sessions alike) that started this week (Monday to Sunday, local time).
//  - A timer session on a day counts as extra progress but never completes a specific planned occurrence; only a
//    session with the same planId and planDate does.
//  - Errors are returned, not thrown: { ok:false, error:'...' }.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFObjectives = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const AREAS = ['fitness', 'career', 'technical', 'personal', 'finance'];
  const PALETTE = ['#d7a06b', '#c74868', '#83a7d6', '#b58ad1', '#78b7a4', '#d2c278', '#e07a5f', '#81b29a'];
  const DOMAIN_OF_AREA = { fitness: 'fitness', career: 'work', technical: 'work', personal: 'personal', finance: 'personal' };
  const CATEGORY_OF_AREA = { fitness: 'Exercise', career: 'Work', technical: 'Work', personal: 'Personal', finance: 'Personal' };
  const SUGGESTED = { 1: [2], 2: [1, 4], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };

  const isoDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const noon = (date) => new Date(`${date}T12:00:00`);
  const addDays = (date, n) => { const d = noon(date); d.setDate(d.getDate() + n); return isoDay(d); };
  const weekdayOf = (date) => (noon(date).getDay() + 6) % 7;
  const mondayOf = (date) => addDays(date, -weekdayOf(date));
  const firstOnOrAfter = (date, wd) => addDays(date, (Number(wd) - weekdayOf(date) + 7) % 7);
  const validDate = (v) => typeof v === 'string' && ISO.test(v) && isoDay(noon(v)) === v;
  const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const defaultUid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const planIdOf = (objectiveId, wd) => `obj-${objectiveId}-${wd}`;
  const num = (v) => (typeof v === 'string' && v.trim() === '' ? NaN : Number(v));
  const fail = (error) => ({ ok: false, error });
  const isTime = (t) => typeof t === 'string' && /^\d{1,2}:\d{2}$/.test(t) && Number(t.split(':')[0]) <= 23 && Number(t.split(':')[1]) <= 59;
  const padTime = (t) => t.padStart(5, '0');
  /** Local date + "HH:MM" -> Date in local time. */
  const at = (date, time, plusMin = 0) => { const [y, m, d] = date.split('-').map(Number), [h, mi] = padTime(time).split(':').map(Number); return new Date(y, m - 1, d, h, mi + plusMin, 0, 0); };
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  /** Spread weekdays for n sessions a week (0 = Monday). 5 -> Mon-Fri, 3 -> Mon/Wed/Fri, 2 -> Tue/Fri. */
  function suggestDays(n) {
    const k = Math.floor(Number(n));
    if (!(k >= 1)) return [];
    return [...SUGGESTED[Math.min(7, k)]];
  }

  const isObjectiveSubject = (s) => !!(s && s.objective && typeof s.objective === 'object');
  const objectiveSubjects = (state) => (state.subjects || []).filter(isObjectiveSubject);
  const planIsObjective = (p) => !!(p && (p.objectiveId || p.source === 'objective'));
  const planObjectiveId = (p) => p.objectiveId || p.subjectId || '';

  // Does a plan happen on this date? Same rules as core.js occursOn (kept in step by tests): one-off plans on
  // their date; weekly (and daily) ones from their first date until repeatUntil; exdates are skipped.
  function occursOn(p, date) {
    const day = weekdayOf(date);
    if (Array.isArray(p.exdates) && p.exdates.includes(date)) return false;
    if (p.recurrence && p.repeatUntil && date > p.repeatUntil) return false; // core.js still shows a series' first day even when it ends before it
    if (p.date === date && !(p.recurrence === 'weekly' && p.weekday != null && Number(p.weekday) !== day)) return true;
    if (!p.recurrence || !p.date || p.date > date || (p.repeatUntil && date > p.repeatUntil)) return false;
    const every = Math.max(1, Math.floor(Number(p.interval) || 1));
    const delta = Math.round((noon(date) - noon(p.date)) / 86400000);
    let index;
    if (p.recurrence === 'daily') { if (delta % every) return false; index = delta / every; }
    else if (p.recurrence === 'weekly') {
      if (p.weekday != null && Number(p.weekday) !== day) return false;
      const offset = p.weekday != null ? (Number(p.weekday) - weekdayOf(p.date) + 7) % 7 : 0, d = delta - offset;
      if (d < 0 || d % 7 || (d / 7) % every) return false;
      index = d / 7 / every;
    } else return false;
    return !(p.repeatCount && index + 1 > p.repeatCount);
  }

  const cancelsFor = (state, planId, date) => (state.scheduleChanges || []).filter((c) => c.kind === 'cancel' && c.planId === planId && c.date === date);
  const isHoliday = (state, date) => (state.scheduleChanges || []).some((c) => c.kind === 'holiday' && c.date === date);
  const doneSession = (state, planId, date) => (state.sessions || []).find((s) => s.planId === planId && s.planDate === date && s.status === 'finished') || null;

  // ---------------------------------------------------------------------------------------------------------
  // Validation and plan building
  // ---------------------------------------------------------------------------------------------------------
  /** Validates a spec (create) or a merged objective (update). Returns { ok, value } or { ok:false, error }. */
  function normalise(spec, { today }) {
    const name = String(spec.name == null ? '' : spec.name).trim().replace(/\s+/g, ' ');
    if (!name) return fail('Give the objective a name.');
    if (name.length > 80) return fail('The name can be at most 80 characters.');
    const area = spec.area == null || spec.area === '' ? 'personal' : String(spec.area);
    if (!AREAS.includes(area)) return fail(`Area must be one of: ${AREAS.join(', ')}.`);
    let days = null;
    if (spec.days != null) {
      if (!Array.isArray(spec.days)) return fail('Days must be a list of weekdays (0 = Monday ... 6 = Sunday).');
      const ds = spec.days.map(num);
      if (ds.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return fail('Days must be whole weekdays from 0 (Monday) to 6 (Sunday).');
      days = [...new Set(ds)].sort((a, b) => a - b);
      if (!days.length) return fail('Pick at least one weekday.');
    }
    let times = spec.timesPerWeek == null || spec.timesPerWeek === '' ? null : num(spec.timesPerWeek);
    if (times != null && (!Number.isInteger(times) || times < 1 || times > 7)) return fail('Times per week must be a whole number from 1 to 7.');
    if (days && times != null && days.length !== times) return fail(`You chose ${days.length} weekday${days.length === 1 ? '' : 's'} but ${times} times a week.`);
    if (!days && times == null) return fail('Say how many times a week (1 to 7) or which weekdays.');
    if (!days) days = suggestDays(times);
    times = days.length;
    const hours = spec.hoursPerSession == null || spec.hoursPerSession === '' ? 1 : num(spec.hoursPerSession);
    if (!Number.isFinite(hours) || hours < 0.25 || hours > 12) return fail('Hours per session must be between 0.25 and 12.');
    const time = spec.time == null || spec.time === '' ? '18:00' : spec.time;
    if (!isTime(time)) return fail('Time must look like 18:00.');
    const startDate = spec.startDate == null || spec.startDate === '' ? today : spec.startDate;
    if (!validDate(startDate)) return fail('Start date must be a real date like 2026-12-21.');
    const endDate = spec.endDate == null || spec.endDate === '' ? null : spec.endDate;
    if (endDate != null && !validDate(endDate)) return fail('End date must be a real date like 2027-03-01.');
    if (endDate && endDate < startDate) return fail('The end date is before the start date.');
    return { ok: true, value: { name, area, days, timesPerWeek: times, hoursPerSession: hours, time: padTime(time), startDate, endDate, category: spec.category ? String(spec.category).slice(0, 40) : '' } };
  }

  function defaultCategory(state, v) {
    const cats = state.settings?.categories;
    if (Array.isArray(cats)) {
      const byName = cats.find((c) => plain(c) === plain(v.name));
      if (byName) return byName;
      const byArea = cats.find((c) => plain(c) === plain(CATEGORY_OF_AREA[v.area]));
      if (byArea) return byArea;
    }
    return CATEGORY_OF_AREA[v.area];
  }

  const isStudyCategory = (c) => plain(c) === 'study';
  /**
   * The category an objective may carry. "Study" is only right for the Technical area (courses, practice); for every other
   * area it is a leftover default and would count gym, career or personal time as study time, so the area's own category
   * (or one named like the objective) is used instead.
   */
  function categoryFor(state, area, name, category) {
    const wanted = category ? String(category) : '';
    if (wanted && !(isStudyCategory(wanted) && area !== 'technical')) return wanted;
    const d = defaultCategory(state, { name, area });
    return isStudyCategory(d) && area !== 'technical' ? (CATEGORY_OF_AREA[area] || 'Personal') : d;
  }
  const DOMAIN_CATEGORY = { fitness: 'Exercise', work: 'Work', personal: 'Personal', social: 'Social', health: 'Personal', organizations: 'Meeting' };

  /**
   * Repairs data saved with objective or habit time filed under "Study" (the objective's category, its plans, and the
   * sessions logged for it). Only the category label changes; the old value is kept as categoryWas and nothing is deleted.
   * Idempotent. @returns {number} how many records changed
   */
  function repairCategories(state) {
    ensureObjectives(state);
    let n = 0;
    const byId = new Map((state.subjects || []).map((s) => [s.id, s]));
    for (const s of state.subjects || []) {
      const o = s.objective;
      if (!o || typeof o !== 'object' || !isStudyCategory(o.category) || o.area === 'technical') continue;
      o.categoryWas = o.category; o.category = categoryFor(state, o.area, s.name, ''); n++;
    }
    const catOf = (sub) => {
      if (!sub || sub.projectKind !== 'habit') return null;
      if (sub.objective) return sub.objective.area === 'technical' ? null : (isStudyCategory(sub.objective.category) ? null : sub.objective.category);
      return DOMAIN_CATEGORY[sub.domain] || null;
    };
    for (const p of state.plans || []) {
      if (!planIsObjective(p) || !isStudyCategory(p.category)) continue;
      const to = catOf(byId.get(planObjectiveId(p)));
      if (to && !isStudyCategory(to)) { p.categoryWas = p.category; p.category = to; n++; }
    }
    for (const x of state.sessions || []) {
      if (!isStudyCategory(x.category)) continue;
      const sub = byId.get(x.objectiveId || x.subjectId);
      const to = catOf(sub);
      if (to && !isStudyCategory(to)) { x.categoryWas = x.category; x.category = to; n++; }
    }
    return n;
  }

  function buildPlan(subject, wd, firstDate, extra = {}) {
    const o = subject.objective;
    return { id: planIdOf(subject.id, wd), title: subject.name, date: firstOnOrAfter(firstDate, wd), time: o.time, duration: o.hoursPerSession, category: o.category, subjectId: subject.id, objectiveId: subject.id, sub: 'Objective', color: subject.color, recurrence: 'weekly', weekday: wd, repeatUntil: effectiveEnd(o, extra.today), source: 'objective' };
  }
  /** Last day sessions are generated: the end date, or today (the earlier of the two) when the objective is paused. */
  function effectiveEnd(o, today) {
    if (o.active === false) return o.endDate && today && o.endDate < today ? o.endDate : (today || o.endDate || null);
    return o.endDate || null;
  }

  /** Makes sure the state has the lists objectives need. @returns {boolean} true when it changed something */
  function ensureObjectives(state) {
    let changed = false;
    for (const k of ['subjects', 'plans', 'scheduleChanges', 'sessions']) if (!Array.isArray(state[k])) { state[k] = []; changed = true; }
    return changed;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Create / update / remove
  // ---------------------------------------------------------------------------------------------------------
  /**
   * @param spec { name, area?, timesPerWeek? | days?, hoursPerSession?, time?, startDate?, endDate?, category?, source? }
   * @returns {{ok:true, objective:object, subject:object, plans:object[], adopted:boolean}|{ok:false,error:string}}
   *   `objective` is the subject (the same object stored in state.subjects).
   */
  function createObjective(state, spec, { today = isoDay(), uid = defaultUid } = {}) {
    if (!spec || typeof spec !== 'object') return fail('Nothing to create.');
    ensureObjectives(state);
    const r = normalise(spec, { today });
    if (!r.ok) return r;
    const v = r.value;
    const clash = state.subjects.filter((s) => !s.archived && plain(s.name) === plain(v.name));
    const adoptable = clash.find((s) => s.projectKind === 'habit' && !isObjectiveSubject(s));
    if (clash.length && !adoptable) return fail(`You already have "${clash[0].name}". Edit it instead of creating a duplicate.`);
    const category = categoryFor(state, v.area, v.name, v.category);
    const objective = { area: v.area, hoursPerSession: v.hoursPerSession, days: v.days, time: v.time, startDate: v.startDate, endDate: v.endDate, category, active: true, createdOn: today, source: spec.source === 'template' ? 'template' : 'you' };
    let subject = adoptable;
    if (subject) {
      subject.objective = objective;
      subject.timesPerWeek = v.timesPerWeek;
      subject.target = v.timesPerWeek * v.hoursPerSession;
      if (!subject.domain) subject.domain = DOMAIN_OF_AREA[v.area];
    } else {
      let id = uid();
      while (state.subjects.some((s) => s.id === id)) id = uid();
      subject = { id, name: v.name, short: v.name, aliases: [], kind: 'project', projectKind: 'habit', domain: DOMAIN_OF_AREA[v.area], role: '', color: PALETTE[state.subjects.length % PALETTE.length], symbol: v.name[0].toUpperCase(), priority: 'Steady', timesPerWeek: v.timesPerWeek, target: v.timesPerWeek * v.hoursPerSession, gradeMode: 'none', earned: null, pass: null, objective };
      state.subjects.push(subject);
    }
    const plans = [];
    for (const wd of v.days) {
      const id = planIdOf(subject.id, wd);
      state.plans = state.plans.filter((p) => p.id !== id);
      const plan = buildPlan(subject, wd, v.startDate, { today });
      state.plans.push(plan); plans.push(plan);
    }
    return { ok: true, objective: subject, subject, plans, adopted: !!adoptable };
  }

  /** Re-creates/updates the plans of one objective so they match subject.objective. Idempotent. */
  function syncPlans(state, subject, { today, previousDays = null }) {
    const o = subject.objective;
    const want = new Set(o.days);
    const ownPlan = (p) => planIsObjective(p) && planObjectiveId(p) === subject.id;
    const existing = state.plans.filter((p) => ownPlan(p) && p.recurrence === 'weekly');
    // Removed weekdays: plan gone, future cancels and future moved copies gone, past records untouched.
    const removedIds = new Set(existing.filter((p) => !want.has(Number(p.weekday))).map((p) => p.id));
    if (removedIds.size) {
      state.plans = state.plans.filter((p) => !removedIds.has(p.id) && !(p.movedFrom && removedIds.has(p.movedFrom) && p.date >= today));
      state.scheduleChanges = state.scheduleChanges.filter((c) => !(removedIds.has(c.planId) && c.date >= today));
    }
    for (const wd of o.days) {
      const id = planIdOf(subject.id, wd);
      const have = state.plans.find((p) => p.id === id);
      if (have) {
        Object.assign(have, { title: subject.name, time: o.time, duration: o.hoursPerSession, category: o.category, color: subject.color, subjectId: subject.id, objectiveId: subject.id, sub: 'Objective', source: 'objective', repeatUntil: effectiveEnd(o, today) });
        if (o.startDate > have.date) have.date = firstOnOrAfter(o.startDate, wd);
      } else state.plans.push(buildPlan(subject, wd, o.startDate > today ? o.startDate : today, { today }));
    }
    for (const p of state.plans) if (p.movedFrom && p.objectiveId === subject.id) Object.assign(p, { title: subject.name, subjectId: subject.id, category: o.category, color: subject.color });
  }

  /** patch: any of name, area, timesPerWeek, days, hoursPerSession, time, startDate, endDate, category, active. */
  function updateObjective(state, id, patch, { today = isoDay() } = {}) {
    ensureObjectives(state);
    const subject = state.subjects.find((s) => s.id === id && isObjectiveSubject(s));
    if (!subject) return fail('That objective does not exist.');
    const patchObj = { ...(patch || {}) };
    const o = subject.objective;
    // Changing the count alone re-spreads the days; changing days alone sets the count.
    if (patchObj.timesPerWeek != null && patchObj.days == null && Number(patchObj.timesPerWeek) !== o.days.length) patchObj.days = suggestDays(Number(patchObj.timesPerWeek));
    if (patchObj.days != null && patchObj.timesPerWeek != null && Array.isArray(patchObj.days) && patchObj.days.length !== Number(patchObj.timesPerWeek)) delete patchObj.timesPerWeek;
    const merged = { name: subject.name, area: o.area, days: o.days, hoursPerSession: o.hoursPerSession, time: o.time, startDate: o.startDate, endDate: o.endDate, category: o.category, ...patchObj };
    delete merged.timesPerWeek; if (patchObj.timesPerWeek != null && patchObj.days === undefined) merged.timesPerWeek = patchObj.timesPerWeek;
    const r = normalise(merged, { today });
    if (!r.ok) return r;
    const v = r.value;
    if (plain(v.name) !== plain(subject.name) && state.subjects.some((s) => s.id !== id && !s.archived && plain(s.name) === plain(v.name))) return fail(`You already have "${v.name}".`);
    subject.name = v.name; subject.short = v.name;
    Object.assign(o, { area: v.area, days: v.days, hoursPerSession: v.hoursPerSession, time: v.time, startDate: v.startDate, endDate: v.endDate, category: categoryFor(state, v.area, v.name, v.category || o.category) });
    if (patchObj.active != null) o.active = !!patchObj.active;
    subject.timesPerWeek = v.days.length;
    subject.target = v.days.length * v.hoursPerSession;
    syncPlans(state, subject, { today });
    return { ok: true, objective: subject, subject, plans: state.plans.filter((p) => planIsObjective(p) && planObjectiveId(p) === id) };
  }

  /** Default: archive the subject (archivedBy 'objective') and end its plans today; {hard:true} deletes everything of it. */
  function removeObjective(state, id, { hard = false, today = isoDay() } = {}) {
    ensureObjectives(state);
    const subject = state.subjects.find((s) => s.id === id && isObjectiveSubject(s));
    if (!subject) return fail('That objective does not exist.');
    const own = (p) => planIsObjective(p) && planObjectiveId(p) === id;
    if (hard) {
      const planIds = new Set(state.plans.filter(own).map((p) => p.id));
      state.plans = state.plans.filter((p) => !own(p));
      state.scheduleChanges = state.scheduleChanges.filter((c) => !planIds.has(c.planId) && c.objectiveId !== id);
      state.sessions = state.sessions.filter((s) => !(s.source === 'objective' && s.objectiveId === id));
      state.subjects = state.subjects.filter((s) => s.id !== id);
      return { ok: true, hard: true };
    }
    subject.archived = true; subject.archivedBy = 'objective'; subject.objective.active = false;
    for (const p of state.plans.filter(own)) {
      if (p.recurrence === 'weekly') { if (p.date > today) { state.plans = state.plans.filter((x) => x.id !== p.id); } else p.repeatUntil = today; }
      else if (p.date > today) state.plans = state.plans.filter((x) => x.id !== p.id);
    }
    state.scheduleChanges = state.scheduleChanges.filter((c) => !(c.date > today && (c.objectiveId === id || String(c.planId).startsWith(`obj-${id}-`))));
    return { ok: true, hard: false };
  }

  /** Objectives (active or paused, not archived) and unscheduled habits, each with a flag. */
  function listObjectives(state, { includeArchived = false } = {}) {
    return (state.subjects || []).filter((s) => (includeArchived || !s.archived) && (isObjectiveSubject(s) || s.projectKind === 'habit'))
      .map((s) => ({ id: s.id, name: s.name, subject: s, objective: s.objective || null, scheduled: isObjectiveSubject(s), unscheduled: !isObjectiveSubject(s), active: isObjectiveSubject(s) ? s.objective.active !== false : false, archived: !!s.archived }));
  }

  // ---------------------------------------------------------------------------------------------------------
  // Occurrences
  // ---------------------------------------------------------------------------------------------------------
  function* eachDay(from, to) { for (let d = from; d <= to; d = addDays(d, 1)) yield d; }

  /**
   * Every session of every objective between two dates (inclusive), sorted by date then time. Each:
   * { objectiveId, planId, date, time, hours, title, status:'planned'|'done'|'skipped'|'moved', sessionId?, movedFrom? }.
   * A rescheduled session appears twice on purpose: the original day as 'moved' and the new day as 'planned'
   * (the copy has movedFrom). Count `status !== 'moved'` to get the sessions that still count.
   * Plans cancelled with another reason than moved count as skipped; reason 'removed' hides the occurrence.
   */
  function occurrences(state, fromDate, toDate, { objectiveId = null } = {}) {
    if (!validDate(fromDate) || !validDate(toDate) || toDate < fromDate) return [];
    const subjects = new Map((state.subjects || []).map((s) => [s.id, s]));
    const plans = (state.plans || []).filter((p) => planIsObjective(p) && (!objectiveId || planObjectiveId(p) === objectiveId));
    const out = [];
    for (const date of eachDay(fromDate, toDate)) {
      for (const p of plans) {
        if (!occursOn(p, date)) continue;
        const oid = planObjectiveId(p);
        const sub = subjects.get(oid);
        const cancels = cancelsFor(state, p.id, date);
        if (cancels.some((c) => c.reason === 'removed')) continue;
        const done = doneSession(state, p.id, date);
        let status = 'planned';
        if (done) status = 'done';
        else if (cancels.some((c) => c.reason === 'moved')) status = 'moved';
        else if (cancels.length) status = 'skipped';
        const row = { objectiveId: oid, planId: p.id, date, time: p.time || '', hours: Number(p.duration) || 0, title: p.title || sub?.name || '', status };
        if (done) row.sessionId = done.id;
        if (p.movedFrom) row.movedFrom = p.movedFrom;
        out.push(row);
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ? padTime(a.time) : '99:99').localeCompare(b.time ? padTime(b.time) : '99:99') || a.planId.localeCompare(b.planId));
  }

  // ---------------------------------------------------------------------------------------------------------
  // Logging
  // ---------------------------------------------------------------------------------------------------------
  function findOccurrence(state, planId, date) {
    const plan = (state.plans || []).find((p) => p.id === planId);
    if (!plan || !planIsObjective(plan)) return fail('That session does not exist.');
    if (!validDate(date)) return fail('Date must be a real date like 2026-12-21.');
    if (!occursOn(plan, date)) return fail('That session is not planned on that day.');
    const cancels = cancelsFor(state, planId, date);
    if (cancels.some((c) => c.reason === 'removed')) return fail('That session was removed from that day.');
    if (cancels.some((c) => c.reason === 'moved')) return fail('That session was moved to another day. Log it there.');
    return { ok: true, plan, cancels };
  }

  /**
   * Marks one occurrence done or skipped. `done` replaces a skipped record and `skipped` replaces a done session.
   * @returns {{ok:true, status:'done'|'skipped', changed:boolean, session?:object, early?:boolean}|{ok:false,error:string}}
   */
  function logSession(state, planId, date, status, { today = isoDay(), now = new Date(), uid = defaultUid } = {}) {
    ensureObjectives(state);
    if (status !== 'done' && status !== 'skipped') return fail("Status must be 'done' or 'skipped'.");
    const f = findOccurrence(state, planId, date);
    if (!f.ok) return f;
    const { plan } = f;
    const oid = planObjectiveId(plan);
    const existing = doneSession(state, planId, date);
    const skips = f.cancels.filter((c) => c.reason === 'skipped');
    if (status === 'skipped') {
      let changed = false;
      if (existing) { state.sessions = state.sessions.filter((s) => s !== existing); changed = true; }
      if (!skips.length) { state.scheduleChanges.push({ id: uid(), kind: 'cancel', planId, date, reason: 'skipped', objectiveId: oid }); changed = true; }
      return { ok: true, status: 'skipped', changed };
    }
    if (existing && !skips.length) return { ok: true, status: 'done', changed: false, session: existing };
    if (skips.length) state.scheduleChanges = state.scheduleChanges.filter((c) => !(c.kind === 'cancel' && c.planId === planId && c.date === date && c.reason === 'skipped'));
    if (existing) return { ok: true, status: 'done', changed: true, session: existing };
    const minutes = Math.round((Number(plan.duration) || 1) * 60);
    const time = isTime(plan.time) ? plan.time : hhmm(now);
    const start = at(date, time), end = at(date, time, minutes);
    const sub = (state.subjects || []).find((x) => x.id === oid);
    const category = sub && sub.objective ? categoryFor(state, sub.objective.area, sub.name, plan.category) : plan.category;
    const session = { id: uid(), activity: plan.title, category, subjectId: oid, subjectIds: [oid], startedAt: start.toISOString(), endedAt: end.toISOString(), status: 'finished', entryType: 'manual', source: 'objective', objectiveId: oid, planId, planDate: date, pauses: [], note: '', createdAt: now.toISOString() };
    if (date > today) session.early = true;
    state.sessions.push(session);
    return { ok: true, status: 'done', changed: true, session, ...(session.early ? { early: true } : {}) };
  }

  /** Removes the done session and/or the skipped record of one occurrence. @returns {{ok:true, changed:boolean}} */
  function undoLog(state, planId, date) {
    ensureObjectives(state);
    const plan = (state.plans || []).find((p) => p.id === planId);
    if (!plan || !planIsObjective(plan)) return fail('That session does not exist.');
    const beforeS = state.sessions.length, beforeC = state.scheduleChanges.length;
    state.sessions = state.sessions.filter((s) => !(s.planId === planId && s.planDate === date && s.source === 'objective'));
    state.scheduleChanges = state.scheduleChanges.filter((c) => !(c.kind === 'cancel' && c.planId === planId && c.date === date && c.reason === 'skipped'));
    return { ok: true, changed: state.sessions.length !== beforeS || state.scheduleChanges.length !== beforeC };
  }

  // ---------------------------------------------------------------------------------------------------------
  // Progress
  // ---------------------------------------------------------------------------------------------------------
  const sessionBelongs = (s, id) => s.startedAt && s.endedAt && (s.subjectId === id || (s.subjectIds || []).includes(id));
  function sessionHours(s) {
    let ms = new Date(s.endedAt) - new Date(s.startedAt);
    for (const p of s.pauses || []) if (p.startedAt && p.endedAt) ms -= Math.max(0, new Date(p.endedAt) - new Date(p.startedAt));
    return Math.max(0, ms) / 3600000;
  }
  /** Sessions of a subject that started in [weekStart, weekStart+7 days), by local time (the habitWeek rule). */
  function weekSessions(state, id, weekStart) {
    const a = at(weekStart, '00:00'), b = at(addDays(weekStart, 7), '00:00');
    return (state.sessions || []).filter((s) => sessionBelongs(s, id) && new Date(s.startedAt) >= a && new Date(s.startedAt) < b);
  }

  /**
   * Single source of truth for every progress indicator.
   * @returns {{week:{weekStart, done, skipped, planned, target, hoursDone, hoursTarget, pct}, streakWeeks:number, last4:{weekStart, done, target}[]}|null}
   *   week.done counts finished sessions of the subject that week (objective + timer sessions), as habitWeek();
   *   planned = occurrences still to do this week (status planned); pct is 0-100.
   */
  function progress(state, id, today = isoDay()) {
    const subject = (state.subjects || []).find((s) => s.id === id);
    if (!subject) return null;
    const o = subject.objective;
    const target = Number(subject.timesPerWeek) || (o ? o.days.length : 0);
    const hoursPerSession = o ? Number(o.hoursPerSession) || 0 : 0;
    const hoursTarget = o ? target * hoursPerSession : Number(subject.target) || 0;
    const ws = mondayOf(today);
    const sess = weekSessions(state, id, ws);
    const occ = occurrences(state, ws, addDays(ws, 6), { objectiveId: id });
    const done = sess.length;
    const hoursDone = Math.round(sess.reduce((n, s) => n + sessionHours(s), 0) * 100) / 100;
    const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;
    const week = { weekStart: ws, done, skipped: occ.filter((x) => x.status === 'skipped').length, planned: occ.filter((x) => x.status === 'planned').length, target, hoursDone, hoursTarget, pct };
    const countFor = (start) => weekSessions(state, id, start).length;
    const last4 = [];
    for (let i = 3; i >= 0; i--) { const w = addDays(ws, -7 * i); last4.push({ weekStart: w, done: countFor(w), target }); }
    let streakWeeks = 0;
    if (target > 0) {
      if (done >= target) streakWeeks = 1;
      const first = firstActivity(state, subject);
      for (let i = 1; i < 520; i++) {
        const w = addDays(ws, -7 * i);
        if (first && addDays(w, 6) < first) break;
        if (countFor(w) >= target) streakWeeks++; else break;
      }
    }
    return { week, streakWeeks, last4 };
  }
  function firstActivity(state, subject) {
    const dates = [subject.objective?.startDate, ...(state.sessions || []).filter((s) => sessionBelongs(s, subject.id)).map((s) => isoDay(new Date(s.startedAt)))].filter(Boolean).sort();
    return dates[0] || null;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Today
  // ---------------------------------------------------------------------------------------------------------
  /**
   * What Home shows for one day, sorted by time (untimed last):
   * [{ type:'objective'|'plan'|'task', id, title, time, hours, status, date, objectiveId?, planId? }]
   * Objective sessions (planned/done/skipped), other non-Class plans, Class plans that are not cancelled or on a
   * holiday, and open tasks due exactly today (status 'open'; 'done' ones are listed as done).
   */
  function todayItems(state, today = isoDay()) {
    const items = [];
    const objectiveIds = new Set();
    for (const o of occurrences(state, today, today)) {
      if (o.status === 'moved') continue;
      objectiveIds.add(o.planId);
      items.push({ type: 'objective', id: `${o.planId}@${o.date}`, title: o.title, time: o.time, hours: o.hours, status: o.status, date: today, objectiveId: o.objectiveId, planId: o.planId });
    }
    const off = new Set((state.scheduleChanges || []).filter((c) => c.kind === 'cancel' && c.date === today).map((c) => c.planId));
    const holiday = isHoliday(state, today);
    for (const p of state.plans || []) {
      if (planIsObjective(p) || off.has(p.id) || !occursOn(p, today)) continue;
      if (holiday && p.category === 'Class') continue;
      items.push({ type: 'plan', id: p.id, title: p.title, time: p.time || '', hours: Number(p.duration) || 0, status: 'planned', date: today, planId: p.id });
    }
    for (const t of state.tasks || []) {
      if (t.due !== today || t.cancelled) continue;
      items.push({ type: 'task', id: t.id, title: t.title, time: t.time || '', hours: Number(t.estimateHours) || 0, status: t.done ? 'done' : 'open', date: today, ...(t.objectiveId ? { objectiveId: t.objectiveId } : {}) });
    }
    const key = (i) => (isTime(i.time) ? padTime(i.time) : '99:99');
    return items.sort((a, b) => key(a).localeCompare(key(b)) || a.title.localeCompare(b.title));
  }

  // ---------------------------------------------------------------------------------------------------------
  // Consistency
  // ---------------------------------------------------------------------------------------------------------
  /** @returns {{type:string, objectiveId?:string, planId?:string, message:string, severity:'error'|'warn'|'info'}[]} */
  function checkConsistency(state) {
    const issues = [];
    const subjects = state.subjects || [], plans = state.plans || [], sessions = state.sessions || [];
    const objs = objectiveSubjects(state).filter((s) => !s.archived);
    const byName = new Map();
    for (const s of objs) { const k = plain(s.name); byName.set(k, [...(byName.get(k) || []), s]); }
    for (const list of byName.values()) if (list.length > 1) issues.push({ type: 'duplicate-name', objectiveId: list[0].id, message: `${list.length} objectives are called "${list[0].name}".`, severity: 'error' });
    const ids = new Set(subjects.map((s) => s.id));
    for (const p of plans) {
      if (!planIsObjective(p)) continue;
      const oid = planObjectiveId(p), sub = subjects.find((s) => s.id === oid);
      if (!ids.has(p.subjectId || oid) || !sub) issues.push({ type: 'plan-without-objective', planId: p.id, message: `Session "${p.title}" points to an objective that no longer exists.`, severity: 'error' });
      else if (!isObjectiveSubject(sub)) issues.push({ type: 'plan-without-objective', objectiveId: oid, planId: p.id, message: `Session "${p.title}" belongs to "${sub.name}", which has no objective schedule.`, severity: 'error' });
    }
    for (const s of objs) {
      const mine = plans.filter((p) => planIsObjective(p) && planObjectiveId(p) === s.id && p.recurrence === 'weekly');
      if (mine.length !== s.objective.days.length) issues.push({ type: 'plan-count', objectiveId: s.id, message: `"${s.name}" has ${mine.length} weekly session plans but ${s.objective.days.length} chosen days.`, severity: 'error' });
      for (const p of mine) {
        const wd = Number(p.weekday), o = s.objective;
        if (!o.days.includes(wd) || p.id !== planIdOf(s.id, wd)) issues.push({ type: 'plan-drift', objectiveId: s.id, planId: p.id, message: `A weekly session of "${s.name}" is on a weekday that is not one of its chosen days.`, severity: 'error' });
        else if (Number(p.duration) !== Number(o.hoursPerSession) || String(p.time || '').padStart(5, '0') !== padTime(o.time)) issues.push({ type: 'plan-drift', objectiveId: s.id, planId: p.id, message: `A weekly session of "${s.name}" has a different time or length than the objective.`, severity: 'warn' });
      }
      if (Number(s.timesPerWeek) !== s.objective.days.length) issues.push({ type: 'times-per-week', objectiveId: s.id, message: `"${s.name}" says ${s.timesPerWeek} times a week but schedules ${s.objective.days.length}.`, severity: 'warn' });
    }
    const planIds = new Set(plans.map((p) => p.id));
    for (const s of sessions) {
      if (s.source === 'objective' && s.planId && !planIds.has(s.planId)) issues.push({ type: 'orphan-session', objectiveId: s.objectiveId, planId: s.planId, message: `A logged session on ${s.planDate} belongs to a session plan that no longer exists.`, severity: 'info' });
    }
    const seen = new Set();
    for (const s of sessions) {
      if (s.source !== 'objective' || s.status !== 'finished' || !s.planId) continue;
      const key = `${s.planId}@${s.planDate}`;
      if (cancelsFor(state, s.planId, s.planDate).some((c) => c.reason === 'skipped') && !seen.has(key)) { seen.add(key); issues.push({ type: 'done-and-skipped', objectiveId: s.objectiveId, planId: s.planId, message: `A session on ${s.planDate} is both done and skipped.`, severity: 'error' }); }
    }
    const dup = new Map();
    for (const s of sessions) if (s.source === 'objective' && s.status === 'finished' && s.planId) { const k = `${s.planId}@${s.planDate}`; dup.set(k, (dup.get(k) || 0) + 1); }
    for (const [k, n] of dup) if (n > 1) issues.push({ type: 'duplicate-session', planId: k.split('@')[0], message: `Session ${k} is logged ${n} times.`, severity: 'error' });
    return issues;
  }

  return { ensureObjectives, createObjective, updateObjective, removeObjective, listObjectives, occurrences, logSession, undoLog, progress, todayItems, checkConsistency, suggestDays, AREAS, defaultCategory, categoryFor, repairCategories };
});
