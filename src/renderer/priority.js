// Risk-based prioritizer: scores, ranks and plans tasks with plain, explainable rules. Pure logic: no DOM, no
// network, no AI. `today` (and `now`) are injected through the context, so the same input always gives the same
// output. The AI may only suggest estimates elsewhere; every number here comes from these rules. In the page it is
// window.SFPriority; in Node, require('./priority.js').
//
// Every estimate (effort, slack, free hours) is labelled as an estimate in the reasons, and a default the person
// never set is flagged `estimated: true`. Nothing here claims to know the future.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFPriority = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad2 = (n) => String(n).padStart(2, '0');
  const isoDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const dayNum = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };
  const addDays = (date, n) => { const x = dayNum(date) + n; const d = new Date(x * 86400000); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
  const diffDays = (a, b) => dayNum(a) - dayNum(b);
  const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const r1 = (x) => Math.round(x * 10) / 10;
  const r2 = (x) => Math.round(x * 100) / 100;
  const ceilQ = (x) => Math.ceil(x * 4 - 1e-9) / 4;
  const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));

  // Hours an unestimated task is assumed to need, by kind.
  const DEFAULT_HOURS = { exam: 4, project: 6, assignment: 2, lab: 2, quiz: 1.5, presentation: 3, habit: 1, other: 1 };
  // What it costs to miss or fail it (0-1). Not the same thing as how hard it is.
  const CONSEQUENCE = { exam: 0.95, project: 0.9, presentation: 0.75, quiz: 0.6, assignment: 0.5, lab: 0.45, commitment: 0.45, habit: 0.3, other: 0.2 };
  const TRACK_BASE = { academic: 0, career: 0.45, fitness: 0.3, personal: 0.25 };
  const ACADEMIC_KINDS = ['exam', 'quiz', 'project', 'presentation', 'assignment', 'lab'];
  // How much a track counts in each mode.
  const MODE_WEIGHT = {
    academic: { academic: 1, career: 0.8, fitness: 0.8, personal: 0.7 },
    transition: { academic: 0.85, career: 1, fitness: 0.9, personal: 0.8 },
    vacation: { academic: 0.55, career: 1.1, fitness: 1.1, personal: 0.9 }
  };
  const BANDS = [['CRITICAL', 80], ['HIGH', 60], ['MEDIUM', 35], ['LOW', 0]];
  const RISKS = BANDS.map((b) => b[0]);
  const bandOf = (score) => BANDS.find((b) => score >= b[1])[0];
  const bandMin = (risk) => BANDS.find((b) => b[0] === risk)[1];
  const DEFAULT_FREE_HOURS = 3;

  const KIND_WORDS = [['exam', /\b(exam|examen|final|midterm|parcial|supletorio|retake|recovery)\b/], ['quiz', /\b(quiz|test|prueba|lecci[oó]n)\b/], ['presentation', /\b(presentation|presentacion|expo|exposicion|pitch|defense)\b/],
    ['project', /\b(project|proyecto)\b/], ['lab', /\b(lab|laboratorio|practica)\b/], ['assignment', /\b(assignment|homework|tarea|deber|essay|ensayo|report|informe)\b/]];
  const FITNESS_WORDS = /\b(gym|run|running|workout|football|futbol|soccer|swim|swimming|exercise|ejercicio|entreno|entrenamiento|sport|yoga|cardio|lift|lifting)\b/;
  const CAREER_WORDS = /\b(cv|resume|interview|entrevista|internship|pasantia|job|linkedin|portfolio|networking|career|application|apply)\b/;
  const RECOVERY_WORDS = /\b(recovery|retake|supletorio|recuperacion|remedial|make-?up|second chance|resit|re-?sit)\b/;
  const STOP = new Set(['the', 'and', 'for', 'with', 'week', 'times', 'per', 'each', 'every', 'day', 'daily', 'una', 'los', 'las', 'por', 'que', 'del']);
  const words = (s) => plain(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));

  const isClosed = (t) => !!(t && (t.done || t.cancelled));
  const idOf = (t, i) => (t && t.id !== undefined && t.id !== null && t.id !== '' ? String(t.id) : `task-${i}`);

  function normCtx(ctx) {
    const c = ctx || {};
    const free = num(c.freeHoursPerDay);
    return {
      today: dayNum(c.today) !== null ? String(c.today).slice(0, 10) : isoDay(), now: c.now,
      mode: MODE_WEIGHT[c.mode] ? c.mode : 'academic',
      subjects: Array.isArray(c.subjects) ? c.subjects : [], carryOver: Array.isArray(c.carryOver) ? c.carryOver : [],
      objectives: Array.isArray(c.objectives) ? c.objectives : [],
      free: Number.isFinite(free) && free > 0 ? free : DEFAULT_FREE_HOURS, freeGiven: Number.isFinite(free) && free > 0
    };
  }

  function objectiveMatch(text, track, objectives) {
    const tw = new Set(words(text));
    for (const o of objectives) {
      const obj = typeof o === 'string' ? { title: o } : (o || {});
      if (obj.active === false || obj.done) continue;
      if (obj.track && track && plain(obj.track) !== track) continue;
      const ow = [...words(obj.title || obj.name || ''), ...(obj.keywords || []).flatMap(words)];
      if (ow.some((w) => tw.has(w))) return obj.title || obj.name || 'an active objective';
    }
    return null;
  }

  // Facts about one task that do not depend on the others.
  function describe(t, i, c) {
    const flags = {}, text = `${t.title || ''} ${t.description || t.details || ''}`;
    let kind = plain(t.kind || t.category || '');
    if (!CONSEQUENCE[kind] && kind !== 'other') kind = '';
    if (!kind || kind === 'other') {
      const hit = KIND_WORDS.find(([, re]) => re.test(plain(t.title)));
      if (hit) { kind = hit[0]; flags.inferredKind = true; } else kind = kind || 'other';
    }
    const subjectId = t.subjectId || t.subject || null;
    const subj = subjectId && c.subjects.find((s) => s && (s.id === subjectId || s.name === subjectId));
    let track = plain(t.track || t.domain || '');
    if (!Object.prototype.hasOwnProperty.call(TRACK_BASE, track)) {
      track = ACADEMIC_KINDS.includes(kind) || subjectId ? 'academic' : FITNESS_WORDS.test(plain(text)) ? 'fitness' : CAREER_WORDS.test(plain(text)) ? 'career' : 'personal';
    }
    const carry = !!(subjectId && c.carryOver.some((x) => x && !x.resolved && x.subjectId === subjectId));
    const recovery = !!(t.isRecovery || (carry && (kind === 'exam' || RECOVERY_WORDS.test(plain(text)))) || (track === 'academic' && RECOVERY_WORDS.test(plain(text)) && (kind === 'exam')));
    // effort
    let effort = num(t.estimateHours), estimated = false;
    if (!(effort > 0)) { effort = DEFAULT_HOURS[kind] || 1; estimated = true; }
    const dnum = num(t.difficulty);
    let diff = null;
    if (Number.isFinite(dnum) && dnum >= 0) diff = dnum > 1 ? clamp(dnum / 5) : dnum;
    const diffMult = diff === null ? 1 : 0.8 + 0.4 * diff;
    const comp = clamp((Number.isFinite(num(t.completion)) ? num(t.completion) : 0) / 100);
    const remaining = r2(effort * diffMult * (1 - comp));
    if (estimated) flags.estimated = true;
    const due = dayNum(t.due) !== null ? String(t.due).slice(0, 10) : null;
    let daysLeft = due === null ? null : diffDays(due, c.today);
    if (due && daysLeft === 0 && t.time && c.now && /^\d{1,2}:\d{2}/.test(String(c.now)) && String(t.time).padStart(5, '0') < String(c.now).padStart(5, '0')) daysLeft = -1;
    const free = c.free;
    const slack = daysLeft === null ? null : daysLeft - remaining / free;
    const objective = objectiveMatch(text, track, c.objectives);
    const deps = (Array.isArray(t.dependsOn) ? t.dependsOn : t.dependsOn ? [t.dependsOn] : []).map(String);
    return { i, id: idOf(t, i), t, title: String(t.title || 'Untitled'), kind, track, subjectId, subjectName: subj ? subj.name : null, carry, recovery, effort, remaining, estimated, diff, due, daysLeft, slack, deps, objective, flags, recurrence: t.recurrence || null };
  }

  function computeAll(list, ctx) {
    const c = normCtx(ctx);
    const info = list.map((t, i) => describe(t || {}, i, c));
    const byId = new Map(); info.forEach((d) => { if (!byId.has(d.id)) byId.set(d.id, d); });
    const open = (d) => !isClosed(d.t);
    // dependencies
    info.forEach((d) => {
      d.blockedBy = d.deps.filter((x) => byId.has(x) && open(byId.get(x)) && x !== d.id);
      d.dependents = [];
    });
    info.forEach((d) => { if (open(d)) d.blockedBy.forEach((x) => byId.get(x).dependents.push(d)); });
    info.forEach((d) => { // cycle: a task that (transitively) depends on itself
      const seen = new Set(), stack = [...d.blockedBy];
      while (stack.length) { const x = stack.pop(); if (x === d.id) { d.flags.cycle = true; break; } if (seen.has(x)) continue; seen.add(x); stack.push(...(byId.get(x)?.blockedBy || [])); }
    });
    // base urgency
    info.forEach((d) => {
      const u = num(d.t.urgency);
      if (Number.isFinite(u)) { d.urgency = clamp(u); d.urgencyWhy = 'You set the urgency yourself.'; d.urgencyManual = true; return; }
      if (d.daysLeft === null) { d.urgency = d.recurrence ? 0.35 : 0.1; d.urgencyWhy = d.recurrence ? 'It repeats and has no single deadline, so it carries steady, moderate urgency.' : 'No deadline is set, so nothing forces it to be done soon.'; d.flags.noDeadline = true; return; }
      if (d.daysLeft < 0) { d.urgency = 1; d.flags.overdue = true; d.urgencyWhy = `Overdue by ${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'} (due ${d.due}).`; return; }
      const slackU = d.slack <= 0 ? 1 : Math.exp(-d.slack / 4), proxU = Math.exp(-d.daysLeft / 5);
      d.urgency = d.slack <= 0 ? 1 : clamp(0.6 * slackU + 0.4 * proxU);
      const when = d.daysLeft === 0 ? 'today' : d.daysLeft === 1 ? 'tomorrow' : `in ${d.daysLeft} days`;
      d.urgencyWhy = d.slack <= 0
        ? `Due ${when} (${d.due}) and the estimated work (~${r1(d.remaining)} h, at ~${r1(c.free)} free h/day) leaves no spare time.`
        : `Due ${when} (${d.due}); after the estimated work (~${r1(d.remaining)} h at ~${r1(c.free)} free h/day) about ${r1(d.slack)} days of slack remain.`;
      if (d.slack <= 0) d.flags.tight = true;
    });
    // a prerequisite inherits most of the urgency of what waits on it (bounded passes; the decay makes cycles settle)
    for (let pass = 0; pass < info.length + 1; pass++) {
      let moved = false;
      info.forEach((d) => {
        if (!open(d) || d.urgencyManual) return;
        d.dependents.forEach((q) => {
          const v = 0.85 * q.urgency;
          if (v > d.urgency + 1e-9) { d.urgency = v; d.inheritedFrom = q; moved = true; }
        });
      });
      if (!moved) break;
    }
    // importance (a prerequisite takes on most of the importance of what waits on it)
    const impMemo = new Map();
    const impOf = (d, stack) => {
      if (impMemo.has(d)) return impMemo.get(d);
      const flags = {}, T = d.t;
      let importance, impNote;
      const io = num(T.importance);
      if (Number.isFinite(io)) { importance = clamp(io); impNote = 'You set the importance yourself.'; }
      else {
        let base = Math.max(CONSEQUENCE[d.kind] ?? 0.2, TRACK_BASE[d.track] || 0);
        const parts = [];
        if (ACADEMIC_KINDS.includes(d.kind)) parts.push(`${/^[aeiou]/.test(d.kind) ? 'An' : 'A'} ${d.kind} has ${base >= 0.9 ? 'the heaviest' : base >= 0.7 ? 'a heavy' : base >= 0.5 ? 'a moderate' : 'a modest'} consequence if it goes badly${d.flags.inferredKind ? ' (kind guessed from the title)' : ''}.`);
        else if (d.track === 'fitness') parts.push('Fitness habits matter but rarely carry a hard consequence on their own.');
        else if (d.track === 'career') parts.push('Career items matter, mostly for the longer term.');
        else parts.push(base <= 0.25 ? 'Nothing suggests a big consequence if it slips (an assumption: tell me if it matters more).' : 'Modest consequence if it slips.');
        if (d.objective) { base += 0.3; parts.push(`It matches your active objective "${d.objective}", which raises its importance.`); flags.matchesObjective = true; }
        if (d.recovery) { base += 0.15; flags.recovery = true; parts.push('It is a retake or recovery for a subject you did not pass, so passing it matters more.'); }
        const blocks = d.dependents.length;
        if (blocks) { base += Math.min(0.2, 0.08 * blocks); flags.blocksOthers = blocks; parts.push(`${blocks} other task${blocks > 1 ? 's' : ''} wait${blocks > 1 ? '' : 's'} on it, so finishing it unblocks them.`); }
        let factor = MODE_WEIGHT[c.mode][d.track] ?? 1;
        if (d.track === 'academic' && (d.carry || d.recovery) && factor < 1) { factor = 1; parts.push('It belongs to a subject you carry over, so it is not discounted in this mode.'); }
        else if (c.mode !== 'academic' && factor !== 1) parts.push(`In ${c.mode} mode ${d.track} work counts ${factor < 1 ? 'for less' : 'for more'} (x${factor}).`);
        else if (c.mode === 'academic' && factor !== 1) parts.push(`In academic mode ${d.track} items count a little less than class work (x${factor}).`);
        importance = clamp(base * factor); impNote = parts.join(' ');
        const st = (stack || new Set()).add(d);
        d.dependents.forEach((q) => {
          if (st.has(q)) return;
          const v = 0.85 * impOf(q, new Set(st)).importance;
          if (v > importance) { importance = v; impNote += ` It is a prerequisite for "${q.title}", so it takes on most of that task's importance.`; }
        });
      }
      const out = { importance, impNote, flags };
      impMemo.set(d, out);
      return out;
    };
    const results = info.map((d) => {
      const reasons = [], T = d.t;
      const im = impOf(d), importance = im.importance, impNote = im.impNote, flags = Object.assign({}, d.flags, im.flags);
      if (d.carry && !flags.recovery) flags.carryOverSubject = true;
      // reasons: urgency first, then importance
      reasons.push(d.urgencyWhy);
      if (d.inheritedFrom) { reasons.push(`Prerequisite for "${d.inheritedFrom.title}", so it takes on most of that task's urgency.`); flags.prerequisite = true; }
      reasons.push(impNote);
      reasons.push(d.estimated ? `Effort is a default estimate (~${r1(d.effort)} h for a ${d.kind}), not something you entered.` : `Effort is your estimate (~${r1(d.effort)} h).`);
      if (d.diff !== null) reasons.push(`Difficulty (${r2(d.diff)}) only adds to the estimated time; it does not change how critical the task is.`);
      if (d.blockedBy.length) { flags.blocked = true; reasons.push(`Waiting on ${d.blockedBy.map((x) => `"${byId.get(x).title}"`).join(', ')}, so it cannot start yet; its score is lowered until then.`); }
      if (flags.cycle) reasons.push('Its dependencies loop back to itself; check them.');
      const conf = num(T.confidence);
      if (Number.isFinite(conf) && conf < 0.5) { flags.lowConfidence = true; reasons.push(`This item came from ${T.source || 'an automatic source'} with low confidence, so its details may be off.`); }
      // score
      let score = 100 * (0.45 * importance + 0.55 * d.urgency);
      if (flags.blocked) score *= 0.6;
      score = Math.min(score, 30 + 70 * importance); // low-stakes items never outrank what really matters, even when overdue
      if (importance >= 0.85 && !flags.blocked && d.daysLeft !== null && (d.daysLeft <= 7 || d.slack <= 2) && score < 80) { score = 80; flags.escalated = true; reasons.push('High stakes and the deadline is close, so it is raised to critical.'); }
      score = r1(clamp(score, 0, 100) * 1);
      let risk = bandOf(score);
      const pov = num(T.priorityOverride);
      if (Number.isFinite(pov)) { score = r1(clamp(pov, 0, 100)); risk = bandOf(score); flags.manualPriority = true; reasons.unshift(`You set the priority to ${score} yourself, so that wins over the calculation.`); }
      const ro = String(T.riskOverride || '').toUpperCase();
      if (RISKS.includes(ro)) {
        flags.manualRisk = true; risk = ro;
        if (!flags.manualPriority) score = ro === 'LOW' ? Math.min(score, 34.9) : Math.max(score, bandMin(ro)), score = r1(score);
        reasons.unshift(`You set the risk to ${ro} yourself, so that wins over the calculation.`);
      }
      return { id: d.id, title: d.title, score, risk, urgency: r2(d.urgency), importance: r2(importance), reasons, flags, effortHours: d.remaining, due: d.due, daysLeft: d.daysLeft, slackDays: d.slack === null ? null : r1(d.slack), blockedBy: d.blockedBy.slice(), track: d.track, kind: d.kind, recurrence: d.recurrence, subjectId: d.subjectId, closed: isClosed(d.t) };
    });
    return { results, info, c };
  }

  /** Scores one task. ctx.tasks lets it see what depends on it. */
  function scoreTask(task, ctx) {
    const all = (ctx && Array.isArray(ctx.tasks) ? ctx.tasks : []).slice();
    let idx = all.findIndex((t) => t === task || (task && task.id !== undefined && t && t.id === task.id));
    if (idx < 0) { all.push(task); idx = all.length - 1; }
    const r = computeAll(all, ctx).results[idx];
    const out = { ...r }; delete out.closed;
    return out;
  }

  /** Ranked list of open tasks (done/cancelled excluded), each with its explanation. */
  function rankTasks(tasks, ctx) {
    const list = Array.isArray(tasks) ? tasks : [];
    const { results } = computeAll(list, ctx);
    return results.filter((r) => !r.closed).map(({ closed, ...r }) => r).sort((a, b) =>
      b.score - a.score || (a.due === b.due ? 0 : a.due === null ? 1 : b.due === null ? -1 : a.due < b.due ? -1 : 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    ).map((r, i) => Object.assign({ rank: i + 1 }, r));
  }

  const capFor = (c, ctx, date) => {
    const m = ctx && ctx.freeHoursByDate && ctx.freeHoursByDate[date];
    return Number.isFinite(num(m)) ? Math.max(0, num(m)) : c.free;
  };

  /** Hours needed over the next 7 days and whether each deadline can be met. All figures are estimates. */
  function workload(tasks, ctx) {
    const c = normCtx(ctx), ranked = rankTasks(tasks, ctx);
    const days = Array.from({ length: 7 }, (_, k) => ({ date: addDays(c.today, k), hours: 0, capacity: r1(capFor(c, ctx, addDays(c.today, k))), overloaded: false }));
    let unscheduled = 0;
    ranked.forEach((r) => {
      if (r.effortHours <= 0) return;
      if (r.daysLeft === null) { unscheduled += r.effortHours; return; }
      const span = Math.min(Math.max(r.daysLeft, 0), 6) + 1, share = r.effortHours / (Math.max(r.daysLeft, 0) + 1);
      if (r.daysLeft > 6) { for (let k = 0; k < 7; k++) days[k].hours += share; } // only this week's share of a longer job
      else for (let k = 0; k < span; k++) days[k].hours += share;
    });
    days.forEach((d) => { d.hours = r1(d.hours); d.overloaded = d.hours > d.capacity + 1e-9; });
    const withDue = ranked.filter((r) => r.due && r.effortHours > 0).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id < b.id ? -1 : 1));
    const warnings = [], feasibility = [];
    withDue.forEach((r) => {
      const needed = withDue.filter((x) => x.due <= r.due).reduce((s, x) => s + x.effortHours, 0);
      let avail = 0;
      if (r.daysLeft >= 0) for (let k = 0; k <= r.daysLeft; k++) avail += capFor(c, ctx, addDays(c.today, k));
      const ok = needed <= avail + 1e-9;
      feasibility.push({ taskId: r.id, title: r.title, due: r.due, neededHours: r1(needed), availableHours: r1(avail), ok, shortfallHours: ok ? 0 : r1(needed - avail), estimate: true });
      if (!ok) warnings.push(r.daysLeft < 0
        ? `"${r.title}" is already overdue: it needs ~${r1(needed)} h (estimate) of work and there is no time left before its date.`
        : `Not enough time before ${r.title}: needs ~${r1(needed)} h, you have ~${r1(avail)} h (estimates, counting every task due by then).`);
    });
    const over = days.filter((d) => d.overloaded);
    if (over.length) warnings.push(`${over.length} of the next 7 days look overloaded by the estimates (e.g. ${over[0].date}: ~${over[0].hours} h planned vs ~${over[0].capacity} h free).`);
    return { perDay: days, totalHours: r1(days.reduce((s, d) => s + d.hours, 0)), unscheduledHours: r1(unscheduled), feasibility, warnings, estimate: true };
  }

  /** One honest sentence for the workload: undated tasks count too, so a list of estimated tasks never reads "about 0 h". */
  function workloadSummary(wl) {
    const a = Number(wl && wl.totalHours) || 0, u = Number(wl && wl.unscheduledHours) || 0;
    if (a > 0 && u > 0) return `about ${a} h of work in the next 7 days, and about ${u} h more with no date (estimate).`;
    if (a > 0) return `about ${a} h of work in the next 7 days (estimate).`;
    if (u > 0) return `about ${u} h of work, all with no date yet (estimate).`;
    return 'no time estimates yet, so no workload to show.';
  }

  function blockHours(b) {
    if (!b) return 0;
    if (Number.isFinite(num(b.hours))) return Math.max(0, num(b.hours));
    const f = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? +m[1] + +m[2] / 60 : NaN; };
    const h = f(b.end) - f(b.start);
    return Number.isFinite(h) && h > 0 ? h : 0;
  }

  /** One realistic day. Never exceeds the focus cap or the free window; never plans what cannot fit. */
  function dailyPlan(ranked, opts) {
    const o = opts || {}, today = dayNum(o.today) !== null ? String(o.today).slice(0, 10) : isoDay();
    const maxFocus = Number.isFinite(num(o.dailyMaxFocusHours)) ? Math.max(0, num(o.dailyMaxFocusHours)) : 4;
    const every = Number.isFinite(num(o.breaksEvery)) && num(o.breaksEvery) > 0 ? num(o.breaksEvery) : 1.5;
    const breakH = Number.isFinite(num(o.breakHours)) ? Math.max(0, num(o.breakHours)) : r2(10 / 60);
    const sleep = Number.isFinite(num(o.sleepHours)) ? clamp(num(o.sleepHours), 0, 24, 24) : 8;
    const existing = (o.existingBlocks || []).reduce((s, b) => s + blockHours(b), 0);
    const awakeFree = Math.max(0, 24 - sleep - existing);
    const window = Math.max(0, Math.min(Number.isFinite(num(o.availableHours)) ? num(o.availableHours) : awakeFree, awakeFree));
    const F = Math.min(maxFocus, window);
    const warnings = [], blocks = [], deferred = [];
    if (F <= 0) warnings.push('No focus time is available today (after sleep, existing commitments and your limits), so nothing is planned.');
    let focus = 0, used = 0, since = 0, breaks = 0;
    const Q = 0.25;
    const tryAdd = (id, why) => {
      if (focus + Q > F + 1e-9 || used + Q > window + 1e-9) return false;
      if (since >= every - 1e-9) {
        if (used + breakH + Q > window + 1e-9) return false;
        blocks.push({ type: 'break', taskId: null, hours: r2(breakH), why: `Short break after ~${r1(since)} h of focus.` });
        used += breakH; breaks += breakH; since = 0;
      }
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'work' && last.taskId === id) last.hours = r2(last.hours + Q);
      else blocks.push({ type: 'work', taskId: id, hours: Q, why });
      focus += Q; used += Q; since += Q;
      return true;
    };
    const list = Array.isArray(ranked) ? ranked : [];
    list.forEach((r) => {
      const eff = r.effortHours;
      if (!(eff > 0)) return;
      const critical = r.risk === 'CRITICAL';
      if (r.blockedBy && r.blockedBy.length) { deferred.push({ taskId: r.id, why: `Waiting on ${r.blockedBy.join(', ')}; it cannot start before that is done.`, suggestedDate: null }); return; }
      const perDay = Math.max(F, 0.25);
      const days = r.daysLeft === null ? null : Math.max(r.daysLeft, 0) + 1;
      if (days !== null && eff > days * perDay + 1e-9) {
        if (!critical) { deferred.push({ taskId: r.id, why: `About ${r1(eff)} h of work cannot fit before ${r.due} even at full focus capacity (estimate). Consider asking for more time or cutting scope.`, suggestedDate: addDays(today, Math.ceil(eff / perDay) - 1) }); return; }
        warnings.push(`"${r.title}" is critical but needs ~${r1(eff)} h (estimate) and only ~${r1(days * perDay)} h of focus remain before ${r.due}. Planned what fits today; talk to the teacher or cut scope.`);
      }
      const dueToday = critical || r.risk === 'HIGH' || r.flags.overdue || (r.slackDays !== null && r.slackDays <= 2) || (r.daysLeft === null && (r.risk === 'MEDIUM' || r.recurrence)) || r.flags.manualPriority;
      if (!dueToday) {
        const when = r.slackDays !== null ? Math.max(1, Math.floor(r.slackDays - 2)) : 1;
        deferred.push({ taskId: r.id, why: 'Plenty of time left by the estimates, so it is not needed today.', suggestedDate: r.due ? (addDays(today, when) <= r.due ? addDays(today, when) : r.due) : addDays(today, 1) });
        return;
      }
      let target = days === null ? Math.min(eff, 1) : ceilQ(Math.max(0.5, eff / days));
      if (r.daysLeft !== null && r.daysLeft <= 0) target = ceilQ(eff);
      target = Math.min(target, ceilQ(eff));
      const why = (r.reasons && r.reasons[0] ? r.reasons[0] : 'Ranked high.') + ' (hours are estimates)';
      let got = 0;
      while (got + 1e-9 < target && tryAdd(r.id, why)) got += Q;
      if (got + 1e-9 < target) {
        if (got === 0 || !critical) {
          if (critical) warnings.push(`Critical task "${r.title}" did not fit in today's limits; free up time or ask for an extension.`);
          deferred.push({ taskId: r.id, why: got > 0 ? `Only ${r1(got)} h of the ~${r1(target)} h planned fit today's limits.` : `It did not fit in today's ${r1(F)} h focus limit.`, suggestedDate: critical ? null : addDays(today, 1) });
        } else warnings.push(`Only ${r1(got)} of ~${r1(target)} h fit today for critical "${r.title}".`);
      }
    });
    return { date: today, blocks, deferred, warnings, focusHours: r2(focus), breakHours: r2(breaks), capacity: { focusHours: r2(F), windowHours: r2(window) }, estimate: true };
  }

  /** Objectives per day for one week, spread so no day goes over its cap. */
  function weeklyBreakdown(ranked, opts) {
    const o = opts || {}, today = dayNum(o.today) !== null ? String(o.today).slice(0, 10) : null;
    const start = dayNum(o.weekStart) !== null ? String(o.weekStart).slice(0, 10) : (today || isoDay());
    const maxFocus = Number.isFinite(num(o.dailyMaxFocusHours)) ? num(o.dailyMaxFocusHours) : 4;
    const free = Number.isFinite(num(o.freeHoursPerDay)) && num(o.freeHoursPerDay) > 0 ? num(o.freeHoursPerDay) : DEFAULT_FREE_HOURS;
    const cap = Math.min(maxFocus, free);
    const days = Array.from({ length: 7 }, (_, k) => ({ date: addDays(start, k), items: [], hours: 0, capacity: r1(cap) }));
    const unplaced = [], warnings = [], CH = 0.5;
    (Array.isArray(ranked) ? ranked : []).forEach((r) => {
      if (!(r.effortHours > 0)) return;
      const first = today && today > start ? Math.min(6, diffDays(today, start)) : 0;
      let last = 6;
      if (r.due) last = Math.min(6, Math.max(first, diffDays(r.due, start)));
      const window = []; for (let k = first; k <= last; k++) window.push(k);
      if (!window.length) return;
      let toPlace = r.effortHours;
      if (r.daysLeft === null) {
        const m = /(\d+)\s*x/.exec(String(r.recurrence || ''));
        const sessions = /daily|diari/.test(plain(r.recurrence)) ? 5 : m ? Math.min(7, +m[1]) : 1;
        toPlace = Math.min(r.effortHours, Math.max(0.5, cap)) * sessions;
      } else if (r.due > addDays(start, 6)) {
        const total = Math.max(1, diffDays(r.due, addDays(start, first)) + 1);
        toPlace = Math.min(r.effortHours, Math.ceil((r.effortHours * Math.min(1, window.length / total)) / CH) * CH);
      }
      let left = toPlace;
      const spread = r.daysLeft === null && r.recurrence; // habits: spaced out, one session a day at most
      const used = new Set();
      while (left > 1e-9) {
        const chunk = Math.min(CH, left);
        const cands = window.filter((k) => days[k].hours + chunk <= cap + 1e-9 && !(spread && used.has(k) && window.some((j) => !used.has(j) && days[j].hours + chunk <= cap + 1e-9)));
        if (!cands.length) break;
        cands.sort((a, b) => days[a].hours - days[b].hours || a - b);
        const k = cands[0];
        days[k].hours += chunk; used.add(k);
        const it = days[k].items.find((x) => x.taskId === r.id);
        if (it) it.hours = r2(it.hours + chunk); else days[k].items.push({ taskId: r.id, title: r.title, hours: r2(chunk), why: (r.reasons && r.reasons[0]) || 'Ranked high.' });
        left -= chunk;
      }
      if (left > 1e-9) {
        unplaced.push({ taskId: r.id, hours: r1(left), why: `~${r1(left)} h (estimate) of "${r.title}" does not fit this week without overloading a day.` });
        if (r.due && r.due <= addDays(start, 6)) warnings.push(`"${r.title}" is due ${r.due} but ~${r1(left)} h (estimate) cannot be placed without going over ${r1(cap)} h a day.`);
      }
    });
    days.forEach((d) => { d.hours = r2(d.hours); });
    return { weekStart: start, days, unplaced, warnings, estimate: true };
  }

  return { scoreTask, rankTasks, workload, workloadSummary, dailyPlan, weeklyBreakdown, DEFAULT_HOURS, CONSEQUENCE, MODE_WEIGHT, RISKS };
});
