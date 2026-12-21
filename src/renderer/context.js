// Structured context for the AI: the saved state sorted into tiers of trust, every line tagged with its tier and
// source, plus what is missing and what contradicts itself. Pure logic: no DOM, no network, no AI, no cache (it is
// recomputed from the state on every call, so it follows every verified change). In the page it is
// window.SFContext; in Node, require('./context.js').
//
// Tiers, highest first:
//   verified     what the person recorded themselves (results, mode, semester status, facts about them)
//   calendar     verified academic records: the saved academic calendars, read with SFCalendar
//   confirmed    objectives, tasks and preferences the person accepted
//   analytics    arithmetic the app did over the above (points, days left, counts)
//   ai           interpretations and suggestions from the AI (source 'ai', aiSuggested, status 'proposed')
//   assumptions  anything unverified that is being used anyway
// When two tiers disagree, the higher one wins and the disagreement is listed in `contradictions`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lifecycle.js'), require('./calendar.js'));
  else root.SFContext = factory(root.SFLifecycle, root.SFCalendar);
})(typeof self !== 'undefined' ? self : this, function (Lifecycle, Calendar) {
  'use strict';

  const TIERS = ['verified', 'calendar', 'confirmed', 'analytics', 'ai', 'assumptions'];
  const PURPOSES = ['planning', 'closure', 'career', 'fitness', 'general'];
  const DEFAULT_MAX = 6000;
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const isoDay = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const clip = (s, n = 160) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
  const semName = (id) => (Lifecycle && Lifecycle.semesterName ? Lifecycle.semesterName(id) : String(id || ''));
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const fmt = (n) => String(+Number(n).toFixed(2));

  const RULES = [
    'Rules for using this context:',
    '- Never invent grades, deadlines, events, dates or achievements. Use only what the context lists.',
    '- Never state an inference as fact. Anything tagged [ai ...] or [assumed ...] is a suggestion or a guess: say so.',
    '- Higher tiers win: verified > calendar > confirmed > analytics > ai > assumed. If two lines disagree, follow the higher tier and mention the conflict.',
    '- Say what is missing (see "Missing") instead of filling the gap yourself.',
    '- Ask the person a question only when the ambiguity would change a decision; otherwise state your assumption.',
    '- Cite the source tag, for example [verified · you, 2026-12-18], for each important conclusion.'
  ].join('\n');

  /** Which tier an item belongs to and who said it. `fallback` is the tier when the item says nothing. */
  function sourceOf(item, fallback = 'confirmed') {
    const it = item || {};
    const src = String(it.source || '').toLowerCase();
    const status = String(it.status || '').toLowerCase();
    let tier = fallback, source = 'you';
    if (src === 'ai' || it.aiSuggested === true || status === 'proposed') { tier = 'ai'; source = 'ai'; }
    else if (src === 'assumed' || src === 'assumption' || status === 'assumed') { tier = 'assumptions'; source = 'assumed'; }
    else if (src === 'calendar') { tier = 'calendar'; source = 'calendar'; }
    else if (src === 'app' || src === 'computed') { tier = 'analytics'; source = 'app'; }
    else if (src && src !== 'you' && src !== 'user') source = src;
    const date = it.recordedOn || it.recordedAt || it.createdOn || it.addedOn || it.date || '';
    return { tier, source, date: ISO.test(String(date).slice(0, 10)) ? String(date).slice(0, 10) : '' };
  }

  const tag = (tier, source, date) => `[${tier === 'assumptions' ? 'assumed' : tier} · ${source}${date ? `, ${date}` : ''}]`;
  const tagOf = (s) => tag(s.tier, s.source, s.date);

  /** The "why" for the UI: a conclusion and the tagged sources it rests on (items or plain strings). */
  function explain(conclusion, sources) {
    const because = arr(sources).map((s) => (typeof s === 'string' ? s : tagOf({ ...sourceOf(s, (s && s.tier) || 'confirmed') }) + (s && s.label ? ` ${s.label}` : '')));
    return { conclusion: String(conclusion || ''), because, text: `${conclusion}${because.length ? ` (because: ${because.join('; ')})` : ' (no source: treat as a guess)'}` };
  }

  const isOpenTask = (t) => t && !t.done && !t.cancelled;
  const isDoneGoal = (g) => /^(done|completed|complete)$/i.test(String(g.status || '')) || g.done === true;
  const isRated = (s) => { const r = num(s.rating ?? s.level); return r !== null && r > 0; };

  function classify(state, today) {
    const sems = arr(state.semesters);
    const cur = Lifecycle ? Lifecycle.currentSemester(state) : null;
    const kind = (s) => (s.status === 'closed' ? 'historical' : s.status === 'planned' ? 'planned' : 'current');
    return { sems, cur, kind };
  }

  function buildContext(state, { today = isoDay(), purpose = 'general', maxChars = DEFAULT_MAX } = {}) {
    state = state || {};
    if (!PURPOSES.includes(purpose)) purpose = 'general';
    const lines = TIERS.reduce((o, t) => { o[t] = []; return o; }, {});
    const missing = [], contradictions = [];
    const add = (tier, source, date, text) => lines[tier].push({ tier, source, date: date || '', text });
    const addItem = (item, fallback, text) => { const s = sourceOf(item, fallback); lines[s.tier].push({ ...s, text }); };
    const { sems, cur, kind } = classify(state, today);
    const subjects = arr(state.subjects);
    const subj = (id) => subjects.find((s) => s.id === id);
    const carry = arr(state.carryOver).filter((c) => !c.resolved);

    // ---- verified: mode, semesters, results, facts
    const mode = ['academic', 'transition', 'vacation'].includes(state.mode) ? state.mode : null;
    if (mode) add('verified', 'you', '', `Current mode: ${mode}.`);
    else add('assumptions', 'assumed', '', 'The mode is not set; treating it as academic.');
    add('verified', 'app', today, `Today is ${today}.`);

    for (const sem of [...sems].sort((a, b) => String(a.start).localeCompare(String(b.start)) || String(a.id).localeCompare(String(b.id)))) {
      const k = kind(sem);
      add('verified', 'you', sem.statusSetOn || sem.closedOn || '', `${semName(sem.code || sem.id)} (${k}, status ${sem.status}): ${sem.start} to ${sem.end}.`);
      const ids = arr(sem.subjectIds);
      if (k === 'planned' && !ids.length) missing.push(`${semName(sem.code || sem.id)} is planned but has no subjects yet.`);
      for (const id of [...ids].sort()) {
        const s = subj(id) || { id, name: id };
        const r = (sem.results || {})[id] || null;
        const carried = carry.some((c) => c.subjectId === id && c.semesterId === sem.id);
        if (k === 'planned') { add('verified', 'you', '', `${s.name}: planned for ${semName(sem.code || sem.id)} (not started).`); continue; }
        if (r) {
          const grade = r.finalGrade !== null && r.finalGrade !== undefined ? `, final grade ${r.finalGrade}` : '';
          const label = r.outcome === 'retake' ? 'retake (to be taken again)' : r.outcome;
          add('verified', r.source || 'you', r.recordedOn, `${s.name}: ${label}${carried ? ' (carried over)' : ''}${grade}${r.note ? ` - "${clip(r.note, 100)}"` : ''}${k === 'historical' ? ` [${semName(sem.code || sem.id)}]` : ''}.`);
          const pass = num(s.pass), earned = num(s.earned);
          if (r.outcome === 'passed' && pass !== null && earned !== null && earned < pass && (r.finalGrade === null || r.finalGrade === undefined)) {
            contradictions.push(`${s.name}: unverified: your recorded points (${fmt(earned)}) are below the pass mark (${fmt(pass)}) and no final grade is recorded; I am using the result you gave (passed).`);
          }
        } else {
          add('verified', 'you', '', `${s.name}: pending (no result recorded yet) in ${semName(sem.code || sem.id)}.`);
          if (k === 'current' && (sem.status === 'grades_pending' || today > sem.end)) missing.push(`${s.name}: result is pending; record passed, failed or retake once the grade is published.`);
        }
      }
      if (sem.status === 'closed') {
        const open = arr(state.tasks).filter((t) => isOpenTask(t) && t.semesterId === sem.id);
        if (open.length) contradictions.push(`${semName(sem.code || sem.id)} is closed but ${open.length} task(s) are still open: ${open.slice(0, 3).map((t) => clip(t.title, 40)).join('; ')}.`);
      }
    }
    for (const c of carry.sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
      add('verified', 'you', c.createdOn, `Carry-over: ${c.name || c.subjectId} (${c.reason})${c.action ? ` - plan: ${clip(c.action, 80)}` : ' - no plan chosen yet'}.`);
      if (!c.action) missing.push(`${c.name || c.subjectId}: no decision yet on how to retake it.`);
    }
    for (const f of arr((state.profile || {}).facts).slice(0, 30)) {
      const s = sourceOf(f, 'verified');
      lines[s.tier === 'confirmed' ? 'verified' : s.tier].push({ ...s, tier: s.tier === 'confirmed' ? 'verified' : s.tier, text: `About the person: ${clip(f.text, 200)}` });
    }

    // ---- calendar: saved academic calendars
    const cals = arr(state.academicCalendars);
    const calStatus = Calendar && Calendar.status ? Calendar.status(state, today) : null;
    if (calStatus) {
      const next = calStatus.next.map((e) => `${e.label} ${e.start}${e.end !== e.start ? ` to ${e.end}` : ''} (in ${e.inDays} d)`).join('; ');
      add('calendar', 'academic calendar', '', `Calendar ${calStatus.id}: ${calStatus.phase}${calStatus.classesStart ? `; classes ${calStatus.classesStart} to ${calStatus.classesEnd || '?'}` : ''}${next ? `. Next: ${next}` : ''}.`);
    }
    for (const cal of [...cals].sort((a, b) => String(a.periodStart).localeCompare(String(b.periodStart)))) {
      const u = cal.understood || (Calendar && Calendar.understand ? Calendar.understand(cal) : {});
      const bits = [];
      if (u.finalExams) bits.push(`final exams ${u.finalExams.start} to ${u.finalExams.end}`);
      if (u.finalGrades) bits.push(`final grades ${u.finalGrades.start}`);
      if (u.recoveryExams) bits.push(`recovery exams ${u.recoveryExams.start} to ${u.recoveryExams.end}`);
      if (bits.length) add('calendar', 'academic calendar', '', `Calendar ${cal.id || cal.code}: ${bits.join('; ')}.`);
    }
    const hasCal = (sem) => cals.some((c) => [c.id, c.code].includes(sem.code) || [c.id, c.code].includes(sem.id));
    const planned = sems.filter((s) => s.status === 'planned');
    for (const sem of planned) if (!hasCal(sem)) missing.push(`No academic calendar for ${semName(sem.code || sem.id)}; deadlines and exam dates are unknown.`);
    if (!planned.length && (!cur || today > cur.end || mode === 'transition' || mode === 'vacation')) {
      const upcoming = cals.filter((c) => c.periodStart > today);
      if (!upcoming.length) missing.push('No calendar and no registered semester for the next period.');
      else missing.push(`The next semester (calendar ${upcoming[0].id || upcoming[0].code}) is not registered yet.`);
    }

    // ---- confirmed: goals, tasks, preferences
    const goals = arr(state.goals);
    const gsorted = [...goals].sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')) || String(a.title).localeCompare(String(b.title)));
    for (const g of gsorted) {
      const state_ = sourceOf(g, 'confirmed').tier === 'ai' ? 'proposed' : isDoneGoal(g) ? 'completed' : 'active';
      addItem(g, 'confirmed', `Goal (${state_}): ${clip(g.title, 120)}${g.due ? `, by ${g.due}` : ''}${g.progress != null && state_ === 'active' ? `, progress ${g.progress}` : ''}${g.area ? ` [${clip(g.area, 30)}]` : ''}.`);
    }
    const tasks = arr(state.tasks);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const open = tasks.filter(isOpenTask).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')) || String(a.id).localeCompare(String(b.id)));
    for (const t of open.slice(0, 40)) {
      const deps = arr(t.dependsOn).map((d) => byId.get(d)).filter(Boolean);
      const blocked = deps.filter((d) => !d.done);
      const sem = sems.find((s) => s.id === t.semesterId) || cur;
      const dep = deps.length ? `; depends on ${deps.map((d) => `"${clip(d.title, 30)}"${d.done ? ' (done)' : ' (open)'}`).join(', ')}${blocked.length ? ' - blocked' : ''}` : '';
      addItem(t, 'confirmed', `Open task: ${clip(t.title, 100)}${t.due ? `, due ${t.due}` : ', no deadline'}${dep}.`);
      if (t.due && sem && ISO.test(sem.end || '') && t.due > sem.end && sem.status !== 'planned') contradictions.push(`Task "${clip(t.title, 50)}" is due ${t.due}, after ${semName(sem.code || sem.id)} ends (${sem.end}).`);
    }
    if (open.length > 40) add('confirmed', 'you', '', `${open.length - 40} more open tasks not listed.`);
    const prefs = [...arr((state.profile || {}).preferences), ...arr(state.preferences)];
    for (const p of prefs.slice(0, 15)) { const text = typeof p === 'string' ? p : p.text; addItem(typeof p === 'string' ? {} : p, 'confirmed', `Preference: ${clip(text, 140)}.`); }

    // ---- analytics: arithmetic done by the app
    if (cur) {
      const left = daysBetween(today, cur.end);
      add('analytics', 'app', today, `${semName(cur.code || cur.id)}: ${left >= 0 ? `${left} days left` : `ended ${-left} days ago`}; ${open.filter((t) => !t.semesterId || t.semesterId === cur.id).length} open tasks.`);
      if (Lifecycle && Lifecycle.suggestStatus) { const sg = Lifecycle.suggestStatus(cur, today); if (sg.suggested !== cur.status) add('analytics', 'app', today, `Calendar suggests status "${sg.suggested}" (you have it as "${cur.status}"): ${clip(sg.reason, 140)}`); }
      for (const id of arr(cur.subjectIds).slice().sort()) {
        const s = subj(id); if (!s) continue;
        if (num(s.earned) !== null) add('analytics', 'app', today, `${s.name}: ${fmt(s.earned)} points earned${num(s.pass) !== null ? ` of pass mark ${fmt(s.pass)}` : ' (pass mark not recorded)'}.`);
      }
    }
    const overdue = open.filter((t) => t.due && t.due < today);
    if (overdue.length) add('analytics', 'app', today, `${overdue.length} open task(s) are past their due date.`);
    const counts = { passed: 0, failed: 0, pending: 0, retake: 0 };
    for (const sem of sems.filter((s) => s.status === 'closed')) for (const r of Object.values(sem.results || {})) if (counts[r.outcome] !== undefined) counts[r.outcome]++;
    if (sems.some((s) => s.status === 'closed')) add('analytics', 'app', today, `Closed semesters so far: ${counts.passed} passed, ${counts.failed} failed, ${counts.retake} retake.`);

    // ---- ai interpretations (anything else carrying an AI source)
    for (const n of arr(state.aiNotes).slice(0, 10)) addItem({ ...n, source: 'ai' }, 'ai', `AI note: ${clip(n.text, 160)}`);

    // ---- assumptions and skills
    const skills = arr(state.skills);
    const unrated = skills.filter((s) => !isRated(s));
    if (unrated.length && (purpose === 'career' || purpose === 'general' || purpose === 'planning')) missing.push(`Unrated skills: ${unrated.slice(0, 6).map((s) => s.name).join(', ')}.`);
    for (const s of skills.filter(isRated).sort((a, b) => String(a.name).localeCompare(String(b.name)))) addItem(s, 'confirmed', `Skill: ${clip(s.name, 40)} rated ${s.rating ?? s.level}.`);
    if (purpose === 'fitness' && !goals.some((g) => /fit|gym|run|sport|health/i.test(`${g.title} ${g.area}`))) missing.push('No fitness goal recorded.');
    for (const a of arr(state.assumptions)) addItem({ ...a, source: 'assumed' }, 'assumptions', `Assumption: ${clip(typeof a === 'string' ? a : a.text, 160)}`);

    // ---- assemble, deterministic, bounded
    const header = [`Context for ${purpose} (today ${today}). Tiers, highest first: ${TIERS.map((t) => (t === 'assumptions' ? 'assumed' : t)).join(' > ')}.`];
    const tail = [];
    const render = (l) => `${tagOf(l)} ${l.text}`;
    const sections = (kept) => {
      const out = [...header];
      for (const t of TIERS) for (const l of kept[t]) out.push(render(l));
      return out;
    };
    const kept = TIERS.reduce((o, t) => { o[t] = lines[t].slice(); return o; }, {});
    const miss = missing.length ? ['Missing:', ...missing.map((m) => `- ${m}`)] : [];
    const contra = contradictions.length ? ['Contradictions:', ...contradictions.map((m) => `- ${m}`)] : [];
    const compose = (note) => [...sections(kept), ...miss, ...contra, ...(note ? [note] : [])].join('\n');
    let dropped = 0;
    let text = compose('');
    for (let ti = TIERS.length - 1; ti >= 0 && text.length > maxChars; ti--) {
      const t = TIERS[ti];
      while (kept[t].length && text.length > maxChars) { kept[t].pop(); dropped++; text = compose(`(${dropped} lower-priority line(s) omitted to fit)`); }
    }
    void tail;
    if (text.length > maxChars) text = text.slice(0, Math.max(0, maxChars));
    return { tiers: lines, missing, contradictions, text, rules: RULES, dropped };
  }

  return { TIERS, PURPOSES, RULES, buildContext, sourceOf, explain, tagOf };
});
