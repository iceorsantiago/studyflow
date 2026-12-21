// The Vacation page: fitness, career pipeline, skills and weekly review. Logic is in vacation.js (unit-tested);
// this file only draws and wires clicks. Everything here is tracking: the app never edits GitHub or LinkedIn and
// never applies to a job.
(function () {
  'use strict';
  const A = window.SFApp, V = window.SFVacation;
  if (!A || !V) return;
  const { safe, heading, toast, audit, persist } = A;
  const S = () => A.state(), today = () => A.today();
  const TABS = ['Today', 'Fitness', 'Career', 'Pipeline', 'Skills', 'Review'];
  let tab = 'Today';
  const mondayOf = (d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const OBJ = () => window.SFObjectives || null, TASKS = () => window.SFTaskOps || null;
  const objSubject = (o) => o?.subject || o || {};
  const realObjectives = () => { try { return (OBJ()?.listObjectives?.(S()) || []).map(objSubject).filter((x) => x.id && x.objective?.active !== false && !x.archived); } catch { return []; } };
  const weekOf = (id) => { try { return OBJ()?.progress?.(S(), id, today())?.week || null; } catch { return null; } };
  const occ = (from, to) => { try { return OBJ()?.occurrences?.(S(), from, to) || []; } catch { return []; } };
  const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const pctOf = (w) => Math.round(Math.min(100, (w.pct || 0) * (w.pct <= 1 ? 100 : 1)));
  const hrs = (n) => `${Math.round((Number(n) || 0) * 10) / 10}`;
  const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
  function sessionButtons(planId, date, status) {
    const key = safe(`${planId}|${date}`);
    if (status === 'done') return `<span class="obj-state is-done">Done</span><button class="text-button" data-obj-undo="${key}">Undo</button>`;
    if (status === 'skipped') return `<span class="obj-state is-skipped">Skipped</span><button class="text-button" data-obj-undo="${key}">Undo</button>`;
    return `<button class="small-button primary-button" data-obj-done="${key}">Done</button><button class="text-button" data-obj-skip="${key}">Skip</button>`;
  }
  const fail = (r) => { if (r && r.ok === false) { toast('Not saved', r.error); return true; } return false; };

  function realObjectivesCard() {
    const objs = realObjectives(), mon = mondayOf(today()), sun = addDays(mon, 6), sessions = occ(mon, sun).filter((o) => o.status !== 'moved');
    const rows = objs.map((o) => {
      const w = weekOf(o.id), mine = sessions.filter((x) => x.objectiveId === o.id).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
      const line = w ? `${w.done}/${w.target} sessions · ${hrs(w.hoursDone)}/${hrs(w.hoursTarget)} h this week` : 'Not scheduled yet';
      return `<div class="obj-row" style="--item-color:${safe(o.color || '#83a7d6')}"><div class="obj-head"><strong>${safe(o.name)}</strong><small>${safe(line)}</small></div>${w ? `<div class="subject-progress" role="progressbar" aria-label="${safe(o.name)} this week" aria-valuenow="${pctOf(w)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pctOf(w)}%"></span></div>` : '<button class="text-button" data-nav="Objectives">Schedule it →</button>'}${mine.map((x) => `<div class="obj-session"><span>${safe(dayName(x.date))} ${safe(x.date.slice(5))}${x.time ? ` ${safe(x.time)}` : ''} · ${hrs(x.hours)} h</span>${sessionButtons(x.planId, x.date, x.status)}</div>`).join('')}</div>`;
    }).join('');
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Your objectives</h2><div class="card-note">The same objectives you see on Home and in Your Week. Their sessions are scheduled automatically.</div></div></div>
      ${rows || '<div class="empty-state"><strong>No recurring objectives yet.</strong>Add one below, for example the gym 5 days a week for 2 hours. It will be scheduled for you.</div>'}
      <div class="sv-row"><button class="secondary-button" data-nav="Objectives">Open Objectives</button><button class="secondary-button" data-nav="Tasks">Open Tasks</button><button class="secondary-button" data-nav="Your Week">Your Week</button></div></div>`;
  }

  function today_() {
    const s = S(), prop = V.proposals(s), load = V.weeklyLoad(s, {});
    // Goals shared as a recurring objective are listed above; here only goals tracked as a task or stand-alone.
    const com = V.commitments(s).filter((o) => !o.linkedSubjectId || !s.subjects?.some((x) => x.id === o.linkedSubjectId));
    const carry = (s.carryOver || []).filter((c) => !c.resolved);
    const hasShared = !!OBJ();
    return realObjectivesCard() + `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Other goals</h2><div class="card-note">Goals with a target but no weekly schedule. Each one is also a task on Home and in Your Week.</div></div></div>
      ${com.length ? `<div class="list-rows">${com.map((o) => `<div class="list-row"><div class="list-main"><strong>${safe(o.title)}</strong><span>${safe(o.area)}${o.target ? ` · target ${safe(o.target)} ${safe(o.unit || '')}` : ''}${o.due ? ` · by ${safe(o.due)}` : ''}${o.taskId ? ' · shown in Tasks' : ''}</span></div><button class="text-button" data-vp-obj-done="${safe(o.id)}">Mark done</button></div>`).join('')}</div>` : '<div class="empty-state">Nothing here. Goals without a weekly frequency show up as tasks.</div>'}
      <div class="sv-form"><label>New objective<input id="vpObjTitle" maxlength="120" placeholder="e.g. Gym"></label><label>Area<select id="vpObjArea">${V.OBJ_AREAS.map((a) => `<option>${a}</option>`).join('')}</select></label><label>Days / week<input id="vpObjDays" inputmode="numeric" style="width:70px" placeholder="5"></label><label>Hours / session<input id="vpObjPer" inputmode="decimal" style="width:80px" placeholder="2"></label><label>Hours / week (no schedule)<input id="vpObjHours" inputmode="decimal" style="width:80px"></label><button class="secondary-button" data-vp-add-obj>Add</button></div>
      <p class="sv-small">${hasShared ? 'With days per week it is scheduled automatically. Everything you add is shown on Home and in Your Week.' : 'The objectives module is not loaded, so goals stay on this page only.'}</p></div>
      ${prop.length ? `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Suggestions</h2><div class="card-note">Templates, not facts about you. Accept what fits and it joins your objectives or tasks.</div></div></div><div class="list-rows">${prop.map((o) => `<div class="list-row"><div class="list-main"><strong>${safe(o.title)}</strong><span>${safe(o.area)} · suggested</span></div><button class="text-button" data-vp-obj-accept="${safe(o.id)}">Accept</button></div>`).join('')}</div></div>` : `<div class="panel-card"><button class="secondary-button" data-vp-seed>Suggest a starting set (editable)</button></div>`}
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">Is it realistic?</h2><div class="card-note">An estimate from the hours you gave your objectives and tasks.</div></div></div><p class="sv-small">${load.totalHours.toFixed(1)} h/week committed of about ${load.hoursAvailable} h available.${load.warnings.length ? '' : ' No overload found.'}</p>${load.warnings.map((w) => `<p class="sv-warn">${safe(w)}</p>`).join('')}</div>
      ${carry.length ? `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Academic matters still open</h2></div></div><div class="list-rows">${carry.map((c) => `<div class="list-row"><div class="list-main"><strong>${safe(c.name)}</strong><span>${safe(c.action || 'Decide: retake or recovery exam')}</span></div></div>`).join('')}</div></div>` : ''}`;
  }

  function fitness() {
    const s = S(), st = V.fitnessStats(s, today(), {}), recent = [...(s.workouts || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Log a workout</h2><div class="card-note">Only what you actually did is recorded.</div></div></div>
      <div class="sv-form"><label>Date<input type="date" id="vpWDate" value="${today()}"></label><label>Type<select id="vpWType">${V.WORKOUT_TYPES.map((t) => `<option>${t}</option>`).join('')}</select></label><label>Minutes<input id="vpWMin" inputmode="numeric" style="width:80px"></label><label>Effort 1-10<input id="vpWRpe" inputmode="numeric" style="width:70px"></label><label>Note<input id="vpWNote" maxlength="200"></label>${realObjectives().some((o) => o.objective?.area === 'fitness' || /gym|train|workout/i.test(o.name)) ? '<label class="sv-check"><input type="checkbox" id="vpWCount" checked> count toward my objective session</label>' : ''}<button class="primary-button" data-vp-add-workout>Save</button></div></div>
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">Consistency</h2><div class="card-note">Target: ${st.weeklyTarget} sessions a week. Consistency, not perfection.</div></div></div>
        <div class="sv-stat"><div><strong>${st.currentStreakWeeks}</strong><span>weeks in a row on target</span></div><div><strong>${st.bestStreakWeeks}</strong><span>best run</span></div><div><strong>${st.totalSessions}</strong><span>sessions recorded</span></div><div><strong>${st.restDays ?? '—'}</strong><span>rest days (last 7)</span></div></div>
        <div class="list-rows">${st.weeks.map((w) => `<div class="list-row"><div class="list-main"><strong>Week of ${safe(w.weekStart)}</strong><span>${w.sessions} session${w.sessions === 1 ? '' : 's'}${w.sessions >= st.weeklyTarget ? ' · target met' : ''}</span></div></div>`).join('')}</div></div>
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">Recent</h2></div></div>${recent.length ? `<div class="list-rows">${recent.map((w) => `<div class="list-row"><div class="list-main"><strong>${safe(w.type)} · ${w.minutes} min</strong><span>${safe(w.date)}${w.rpe ? ` · effort ${w.rpe}/10` : ''}${w.note ? ` · ${safe(w.note)}` : ''}</span></div><button class="text-button" data-vp-del-workout="${safe(w.id)}">Remove</button></div>`).join('')}</div>` : '<div class="empty-state">Nothing logged yet.</div>'}</div>
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">A safe week (estimate)</h2><div class="card-note">Never more than 3 training days in a row, always rest days, no loads prescribed.</div></div></div>
        <div class="sv-form"><label>Days per week<select id="vpPlanDays">${[2, 3, 4, 5].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></label><label>Experience<select id="vpPlanExp"><option value="new">New</option><option value="some" selected>Some</option><option value="regular">Regular</option></select></label><button class="secondary-button" data-vp-plan>Suggest</button></div><div id="vpPlanOut"></div></div>`;
  }

  function career() {
    const s = S(), tasks = V.careerTaskList(s);
    const tracks = [...new Set(tasks.map((t) => t.track))];
    const row = (t) => {
      const sub = t.kind === 'proposal' ? 'suggested' : t.done ? `done ${safe(t.doneOn || '')}` : `${t.due ? `due ${safe(t.due)}` : 'no date'}${t.hours ? ` · ${hrs(t.hours)} h` : ''}`;
      const act = t.kind === 'proposal' ? `<button class="text-button" data-vp-task-accept="${safe(t.id)}">Accept</button>`
        : t.kind === 'legacy' ? `<button class="text-button" data-vp-task-done="${safe(t.id)}" data-done="${t.done ? '' : '1'}">${t.done ? 'Undo' : 'Done'}</button>`
        : `<label class="sv-check"><input type="checkbox" data-vp-real-task="${safe(t.id)}" ${t.done ? 'checked' : ''}> done</label>`;
      return `<div class="list-row"><div class="list-main"><strong style="${t.done ? 'text-decoration:line-through;opacity:.6' : ''}">${safe(t.title)}</strong><span>${sub}</span></div>${act}</div>`;
    };
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">GitHub, LinkedIn and portfolio</h2><div class="card-note">Tracking only. The app never edits your accounts. Accepted tasks are real tasks: they appear on Home, in Your Week and in Tasks.</div></div><button class="secondary-button" data-nav="Tasks">Open Tasks</button></div>
      ${tasks.length ? tracks.map((tr) => `<h3 style="margin:14px 0 4px;text-transform:capitalize">${safe(tr)}</h3><div class="list-rows">${tasks.filter((t) => t.track === tr).map(row).join('')}</div>`).join('') : '<div class="empty-state"><strong>No career tasks yet.</strong>Load the suggested set; you can accept, edit or ignore each one.</div>'}
      <div class="sv-row"><button class="secondary-button" data-vp-seed>Load suggested tasks</button></div>
      <div class="sv-form"><label>Add your own<input id="vpTaskTitle" maxlength="140" style="width:320px" placeholder="e.g. LinkedIn refactor"></label><label>Track<select id="vpTaskTrack">${V.TASK_TRACKS.map((t) => `<option>${t}</option>`).join('')}</select></label><label>Hours<input id="vpTaskHours" inputmode="decimal" style="width:70px"></label><label>Due<input type="date" id="vpTaskDue"></label><button class="secondary-button" data-vp-add-task>Add</button></div></div>`;
  }

  function pipeline() {
    const s = S(), apps = s.applications || [], stalled = new Set(V.stalledApplications(s, today(), 14).map((a) => a.id)), sum = V.pipelineSummary(s);
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Job search pipeline</h2><div class="card-note">${sum.total} tracked · ${sum.open} open. Stalled = no update in 14 days.</div></div></div>
      <div class="sv-form"><label>Company<input id="vpAppCo" maxlength="80"></label><label>Role<input id="vpAppRole" maxlength="100"></label><label>Status<select id="vpAppStatus">${V.APP_STATUS.map((x) => `<option>${x}</option>`).join('')}</select></label><label>Next step by<input type="date" id="vpAppDue"></label><button class="primary-button" data-vp-add-app>Add</button></div>
      ${apps.length ? `<div class="list-rows">${apps.map((a) => `<div class="list-row"><div class="list-main"><strong>${safe(a.company)} · ${safe(a.role)} ${stalled.has(a.id) ? '<span class="sv-badge pending">stalled</span>' : ''}</strong><span>${safe(a.status)}${a.nextStep ? ` · next: ${safe(a.nextStep)}` : ''}${a.nextStepDue ? ` by ${safe(a.nextStepDue)}` : ''} · updated ${safe(a.updatedOn || '?')}</span></div><select data-vp-app-status="${safe(a.id)}" aria-label="Status">${V.APP_STATUS.map((x) => `<option ${x === a.status ? 'selected' : ''}>${x}</option>`).join('')}</select></div>`).join('')}</div>` : '<div class="empty-state">No applications tracked yet.</div>'}</div>`;
  }

  function skills() {
    const s = S(), g = V.skillGaps(s), all = s.skills || [];
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Skills</h2><div class="card-note">Rate yourself honestly 0-4 (0 none, 4 strong). Unrated skills are never assumed.</div></div></div>
      ${all.length ? `<div class="list-rows">${all.map((k) => `<div class="list-row"><div class="list-main"><strong>${safe(k.name)}</strong><span>${k.level == null ? 'not yet rated' : `level ${k.level}`} · target ${k.target ?? '?'}</span></div><select data-vp-skill="${safe(k.id)}" aria-label="Level of ${safe(k.name)}"><option value="">Not rated</option>${[0, 1, 2, 3, 4].map((n) => `<option value="${n}" ${k.level === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`).join('')}</div>` : '<div class="empty-state">No skills listed. Load the DevOps / software template.</div>'}
      <div class="sv-row"><button class="secondary-button" data-vp-seed>Load the skills template</button></div>
      ${g.gaps.length ? `<p class="sv-small"><strong>Biggest gaps:</strong> ${g.gaps.slice(0, 5).map((x) => safe(x.name)).join(', ')}.</p>` : ''}</div>`;
  }

  function review() {
    const s = S(), wk = V.weeklyReview(s, mondayOf(today())), mo = V.monthlySummary(s, `${today().slice(0, 7)}-01`);
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">This week</h2></div></div><p class="sv-small">${safe(wk.summary)}</p></div><div class="panel-card"><div class="card-title"><div><h2 class="card-h">This month</h2></div></div><p class="sv-small">${safe(mo.summary)}</p></div>`;
  }

  function render() {
    const s = S(); V.ensureVacation(s);
    try { const m = V.migrateVacation(s, undefined, { today: today() }); if (m.objectives || m.tasks) persist(); } catch { /* keep the page usable */ }
    try { if (V.syncCareerTasks(s)) persist(); } catch { /* ignore */ }
    const body = { Today: today_, Fitness: fitness, Career: career, Pipeline: pipeline, Skills: skills, Review: review }[tab]();
    return `${heading('Vacation', 'Personal development: fitness, career and technical growth. Missed days are information, not failure.')}
      ${s.mode !== 'vacation' ? `<div class="insight-box"><strong>You are in ${safe(s.mode)} mode.</strong><p>This page works in any mode. Switch to Vacation mode on the Semester page when you want the app to put these first.</p></div>` : ''}
      <div class="sv-tabs" role="tablist">${TABS.map((t) => `<button role="tab" class="${t === tab ? 'primary-button' : 'secondary-button'}" data-vp-tab="${t}" aria-selected="${t === tab}">${t}</button>`).join('')}</div><div class="page-grid sv-grid">${body}</div>`;
  }

  // Logging a workout can also complete the matching planned objective session (same date), so progress stays one number.
  function countTowardObjective(w) {
    const O = OBJ(); if (!O || !w) return;
    const cands = realObjectives().filter((o) => o.objective?.area === 'fitness' || /gym|train|workout/i.test(o.name));
    const gymFirst = [...cands].sort((a, b) => (w.type === 'gym' && /gym/i.test(b.name) ? 1 : 0) - (w.type === 'gym' && /gym/i.test(a.name) ? 1 : 0));
    for (const o of gymFirst) {
      const hit = occ(w.date, w.date).find((x) => x.objectiveId === o.id && x.status === 'planned');
      if (hit) { const r = O.logSession(S(), hit.planId, hit.date, 'done', { today: today(), now: new Date(), uid: A.uid }); if (r && r.ok === false) { toast('Not counted', r.error); return; } toast('Counted', `${o.name} session on ${w.date} marked done.`); return; }
    }
    toast('Workout saved', 'No planned objective session on that date to count it toward.');
  }
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  document.addEventListener('click', (event) => {
    const t = event.target.closest('[data-vp-tab],[data-vp-add-obj],[data-vp-obj-done],[data-vp-obj-accept],[data-vp-seed],[data-vp-add-workout],[data-vp-del-workout],[data-vp-plan],[data-vp-task-accept],[data-vp-task-done],[data-vp-add-task],[data-vp-add-app]');
    if (!t) return; const d = t.dataset, s = S(); V.ensureVacation(s);
    let changed = true;
    if (d.vpTab) { tab = d.vpTab; changed = false; }
    else if (d.vpAddObj !== undefined) {
      const days = Number(val('vpObjDays')) || 0, per = Number(val('vpObjPer')) || 0, title = val('vpObjTitle');
      if (days && !per && !Number(val('vpObjHours'))) { toast('Not saved', 'Add the hours per session too, for example 2.'); return; }
      const spec = { area: val('vpObjArea'), title, hours: days && per ? days * per : Number(val('vpObjHours')) || undefined, timesPerWeek: days || undefined, hoursPerSession: per || undefined, source: 'you' };
      if (days && title && window.SFObjectivesPage?.openNew) { window.SFObjectivesPage.openNew({ name: title, area: spec.area, timesPerWeek: days, hoursPerSession: per }); return; }
      const r = V.addObjective(s, spec, { today: today(), uid: A.uid }); if (fail(r)) return; audit('Objective added', title);
      toast('Added', r.shared ? 'Shown on Home and in Your Week.' : 'Saved on this page only.');
    }
    else if (d.vpObjDone) { fail(V.updateObjective(s, d.vpObjDone, { status: 'done' }, { today: today() })); }
    else if (d.vpObjAccept) { const r = V.acceptObjective(s, d.vpObjAccept, { today: today(), uid: A.uid }); if (!fail(r) && r.shared) toast('Accepted', 'Shown on Home and in Your Week.'); }
    else if (d.vpSeed !== undefined) { const r = V.seedVacation(s, { today: today() }); toast('Suggestions loaded', 'They are proposals; nothing counts until you accept it.'); if (fail(r)) return; }
    else if (d.vpAddWorkout !== undefined) {
      const r = V.addWorkout(s, { date: val('vpWDate'), type: val('vpWType'), minutes: Number(val('vpWMin')), rpe: val('vpWRpe') ? Number(val('vpWRpe')) : undefined, note: val('vpWNote') }); if (fail(r)) return; audit('Workout logged', `${val('vpWType')} ${val('vpWMin')} min`);
      if (document.getElementById('vpWCount')?.checked) countTowardObjective(r.workout);
    }
    else if (d.vpDelWorkout) { V.removeWorkout(s, d.vpDelWorkout); }
    else if (d.vpPlan !== undefined) { const p = V.suggestTrainingWeek({ daysPerWeek: Number(val('vpPlanDays')), experience: val('vpPlanExp') }); document.getElementById('vpPlanOut').innerHTML = `<p class="sv-small">Estimate only, not a prescription.</p><div class="list-rows">${p.days.map((x) => `<div class="list-row"><div class="list-main"><strong>${safe(x.weekday)} · ${safe(x.focus)}</strong><span>about ${x.minutes} min</span></div></div>`).join('')}</div>${p.notes.map((n) => `<p class="sv-small">${safe(n)}</p>`).join('')}`; changed = false; }
    else if (d.vpTaskAccept) { const r = V.acceptCareerTask(s, d.vpTaskAccept, { today: today(), uid: A.uid }); if (!fail(r) && r.realTask) toast('Accepted', 'Shown on Home and in Your Week.'); }
    else if (d.vpTaskDone) { fail(V.setCareerTaskDone(s, d.vpTaskDone, !!d.done, { today: today() })); }
    else if (d.vpAddTask !== undefined) {
      const r = V.addCareerTask(s, { track: val('vpTaskTrack'), title: val('vpTaskTitle'), hours: val('vpTaskHours') || undefined, due: val('vpTaskDue') || undefined }, { today: today(), uid: A.uid }); if (fail(r)) return;
      toast('Task added', r.realTask ? 'Shown on Home and in Your Week.' : 'Saved on this page only.');
    }
    else if (d.vpAddApp !== undefined) { const r = V.addApplication(s, { company: val('vpAppCo'), role: val('vpAppRole'), status: val('vpAppStatus'), nextStepDue: val('vpAppDue') || undefined }, { today: today() }); if (fail(r)) return; audit('Application tracked', `${val('vpAppCo')} · ${val('vpAppRole')}`); }
    if (changed) persist(); A.renderPage();
  });
  document.addEventListener('change', (event) => {
    const a = event.target.closest('[data-vp-app-status]'), k = event.target.closest('[data-vp-skill]'), rt = event.target.closest('[data-vp-real-task]');
    if (rt) { const T = TASKS(), r = T?.completeTask ? T.completeTask(S(), rt.dataset.vpRealTask, rt.checked, { now: new Date().toISOString() }) : null; if (r && r.ok === false) toast('Not saved', r.error); V.syncCareerTasks(S()); persist(); A.renderPage(); }
    if (a) { fail(V.updateApplication(S(), a.dataset.vpAppStatus, { status: a.value }, { today: today() })); persist(); A.renderPage(); }
    if (k) { fail(V.setSkill(S(), k.dataset.vpSkill, { level: k.value === '' ? null : Number(k.value) })); persist(); A.renderPage(); }
  });
  A.registerViews({ Vacation: render });
})();
