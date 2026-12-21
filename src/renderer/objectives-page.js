// The Objectives page and the create/edit objective modal. Pure logic lives in objectives.js (SFObjectives);
// this file only draws and wires clicks. The modal works from any page (Home, Vacation) through
// window.SFObjectivesPage.openNew(prefill) / openEdit(id), the `studyflow:new-objective` event, or any element with
// data-open-objective.
(function () {
  'use strict';
  const A = window.SFApp, O = window.SFObjectives;
  if (!A || !O) return;
  const { safe, heading, openModal, closeModal, toast, audit, persist, modalShell } = A;
  const S = () => A.state(), today = () => A.today();
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const AREAS = { fitness: 'Fitness', career: 'Career', technical: 'Technical', personal: 'Personal', finance: 'Finance' };
  const STATUS = { planned: 'Planned', done: 'Done', skipped: 'Skipped', moved: 'Moved' };
  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return iso(x); };
  const mondayOf = (d) => { const x = new Date(`${d}T12:00:00`); return addDays(d, -((x.getDay() + 6) % 7)); };
  const dayIdx = (d) => (new Date(`${d}T12:00:00`).getDay() + 6) % 7;
  const fmtDate = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '');
  const hrs = (h) => { const n = Math.round(Number(h || 0) * 10) / 10; return `${n} h`; };
  const addTime = (t, h) => { const [a, b] = String(t || '18:00').split(':').map(Number); const m = Math.round((a * 60 + (b || 0) + h * 60)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const fail = (r) => { if (r && r.ok === false) { toast('Not saved', r.error || (r.errors || []).join(' ')); return true; } return false; };
  let editId = null;

  // ----- data helpers -----
  function habits() {
    const s = S();
    return (s.subjects || []).filter((x) => x.projectKind === 'habit' && !x.archived && !x.deletedAt);
  }
  const isPaused = (h) => h.objective && h.objective.active === false;
  const weekOccs = (id) => { const mon = mondayOf(today()); try { return (O.occurrences(S(), mon, addDays(mon, 6)) || []).filter((o) => o.objectiveId === id); } catch { return []; } };
  const prog = (id) => { try { return O.progress(S(), id, today()) || null; } catch { return null; } };
  const nextOcc = (id) => { try { return (O.occurrences(S(), today(), addDays(today(), 21)) || []).find((o) => o.objectiveId === id && o.status === 'planned' && o.date >= today()); } catch { return null; } };
  const categories = () => { try { return A.core.categories(); } catch { return ['Gym', 'Personal task', 'Other']; } };

  // ----- page -----
  function card(h) {
    const ob = h.objective, p = prog(h.id), w = p && p.week;
    const paused = isPaused(h);
    const head = `<div class="ob-head"><div><h2>${safe(h.name)}</h2><span class="ob-sub">${ob ? safe(AREAS[ob.area] || ob.area) : 'Habit'}${paused ? ' · <b class="ob-paused">Paused</b>' : ''}</span></div>
      <div class="ob-actions">${ob ? `<button class="text-button" data-ob-edit="${safe(h.id)}">Edit</button><button class="text-button" data-ob-pause="${safe(h.id)}">${paused ? 'Resume' : 'Pause'}</button>` : ''}<button class="text-button" data-ob-delete="${safe(h.id)}">Delete</button></div></div>`;
    if (!ob) {
      return `<div class="panel-card ob-card">${head}<p class="sv-small">${h.timesPerWeek ? `${safe(h.timesPerWeek)} times a week` : 'No weekly target'} · not on your schedule yet.</p><button class="primary-button" data-ob-schedule="${safe(h.id)}">Schedule it</button></div>`;
    }
    const days = (ob.days || []).slice().sort((a, b) => a - b).map((d) => DAYS[d]).join(', ');
    const n = (ob.days || []).length;
    const pct = w ? Math.round(w.pct) : 0;
    const occs = weekOccs(h.id);
    const chips = occs.length ? occs.map((o) => {
      const act = o.status === 'done' || o.status === 'skipped'
        ? `<button class="text-button" data-ob-undo="${safe(o.planId)}" data-date="${safe(o.date)}">Undo</button>`
        : o.status === 'moved' ? '' : `<button class="text-button" data-ob-log="done" data-plan="${safe(o.planId)}" data-date="${safe(o.date)}">Done</button><button class="text-button" data-ob-log="skipped" data-plan="${safe(o.planId)}" data-date="${safe(o.date)}">Skip</button>`;
      return `<div class="ob-chip is-${safe(o.status)}"><b>${DAYS[dayIdx(o.date)]} ${safe(o.date.slice(8))}</b><span>${safe(o.time || '')} · ${safe(STATUS[o.status] || o.status)}</span><div>${act}</div></div>`;
    }).join('') : `<p class="sv-small">${paused ? 'Paused: no sessions are planned.' : 'No sessions planned this week.'}</p>`;
    const nx = !paused && nextOcc(h.id);
    return `<div class="panel-card ob-card ${paused ? 'is-paused' : ''}">${head}
      <p class="ob-line"><strong>${n} day${n === 1 ? '' : 's'} a week · ${hrs(ob.hoursPerSession)}</strong> · ${safe(days)} at ${safe(ob.time || '18:00')}${ob.endDate ? ` · until ${safe(fmtDate(ob.endDate))}` : ''}</p>
      ${w ? `<div class="ob-progress"><div class="ob-bar"><i style="width:${Math.min(100, pct)}%"></i></div><span>This week: <b>${w.done}/${w.target}</b> sessions · ${hrs(w.hoursDone)} of ${hrs(w.hoursTarget)}${w.skipped ? ` · ${w.skipped} skipped` : ''}</span></div>` : ''}
      <div class="ob-chips">${chips}</div>
      <p class="sv-small">${p && p.streakWeeks ? `Streak: <b>${p.streakWeeks}</b> week${p.streakWeeks === 1 ? '' : 's'} on target` : 'No streak yet'}${nx ? ` · Next: <b>${safe(fmtDate(nx.date))} ${safe(nx.time || '')}</b>` : ''}</p></div>`;
  }

  function render() {
    const list = habits();
    const body = list.length ? `<div class="ob-grid">${list.map(card).join('')}</div>`
      : `<div class="empty-state"><strong>No objectives yet.</strong>An objective is something you do on a regular basis, like <b>Gym · 5 days a week · 2 hours</b>. It fills your week with sessions, shows up on Home and tracks your progress.<div style="margin-top:12px"><button class="primary-button" data-open-objective>New objective</button></div></div>`;
    return `${heading('Objectives', 'Recurring goals with a target. Each one puts its sessions in Your Week and on Home.')}
      <div class="sv-row"><button class="primary-button" data-open-objective>+ New objective</button></div>${body}`;
  }

  // ----- modal -----
  function formHtml(v) {
    const days = new Set(v.days);
    return `<div class="form-grid">
      <div class="field full"><label for="obName">Name</label><input id="obName" maxlength="80" placeholder="e.g. Gym" value="${safe(v.name)}"></div>
      <div class="field"><label for="obArea">Area</label><select id="obArea">${Object.entries(AREAS).filter(([k]) => k === v.area || !window.SFModules || window.SFModules.areaVisible(A.state().settings, k)).map(([k, l]) => `<option value="${k}" ${k === v.area ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="obCat">Category</label><select id="obCat">${[...new Set([...categories(), v.category].filter(Boolean))].map((c) => `<option ${c === v.category ? 'selected' : ''}>${safe(c)}</option>`).join('')}</select></div>
      <div class="field"><label for="obN">Days per week</label><input id="obN" type="number" min="1" max="7" value="${v.n}"></div>
      <div class="field"><label for="obHours">Hours per session</label><input id="obHours" type="number" min="0.25" max="12" step="0.25" value="${v.hours}"></div>
      <div class="field full"><label>Which days</label><div class="ob-days">${DAYS.map((d, i) => `<label class="ob-day"><input type="checkbox" data-ob-day="${i}" ${days.has(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
      <div class="field"><label for="obTime">Start time</label><input id="obTime" type="time" value="${safe(v.time)}"></div>
      <div class="field"><label for="obStart">Start date</label><input id="obStart" type="date" value="${safe(v.start)}"></div>
      <div class="field"><label for="obEnd">End date (optional)</label><input id="obEnd" type="date" value="${safe(v.end)}"></div>
      <div class="field full"><div id="obPreview" class="insight-box"></div><div id="obError" class="ob-error" role="alert"></div></div></div>`;
  }

  function readForm() {
    const g = (id) => document.getElementById(id);
    const days = [...document.querySelectorAll('[data-ob-day]')].filter((c) => c.checked).map((c) => Number(c.dataset.obDay));
    return { name: (g('obName')?.value || '').trim(), area: g('obArea')?.value, category: g('obCat')?.value, days, hoursPerSession: Number(g('obHours')?.value), time: g('obTime')?.value || '18:00', startDate: g('obStart')?.value || today(), endDate: g('obEnd')?.value || null };
  }

  function validate(f) {
    if (!f.name) return 'Give the objective a name.';
    if (!f.days.length) return 'Pick at least one day.';
    if (!(f.hoursPerSession > 0) || f.hoursPerSession > 12) return 'Hours per session must be between 0.25 and 12.';
    if (!/^\d{2}:\d{2}$/.test(f.time)) return 'Choose a start time.';
    if (f.endDate && f.endDate < f.startDate) return 'The end date is before the start date.';
    return '';
  }

  function preview() {
    const f = readForm(), el = document.getElementById('obPreview'); if (!el) return;
    const n = f.days.length, days = f.days.slice().sort((a, b) => a - b).map((d) => DAYS[d]).join(', ');
    el.innerHTML = n && f.hoursPerSession > 0 ? `Creates ${n} session${n === 1 ? '' : 's'} a week: ${safe(days)} ${safe(f.time)}-${safe(addTime(f.time, f.hoursPerSession))}, from ${safe(fmtDate(f.startDate))}${f.endDate ? ` to ${safe(fmtDate(f.endDate))}` : ''}. You will see them in Your Week and on Home.` : 'Pick the days and hours to see what this creates.';
  }

  function open(prefill, id) {
    const s = S(), p = prefill || {};
    let v;
    if (id) {
      const h = (s.subjects || []).find((x) => x.id === id), ob = (h && h.objective) || {};
      if (!h) return;
      v = { name: h.name, area: ob.area || 'fitness', category: ob.category || O.defaultCategory(s, { name: h.name, area: ob.area || 'fitness' }), days: ob.days || suggest(h.timesPerWeek || 3), n: (ob.days || []).length || h.timesPerWeek || 3, hours: ob.hoursPerSession || 1, time: ob.time || '18:00', start: ob.startDate || today(), end: ob.endDate || '' };
    } else {
      const area = p.area || 'fitness', n = p.days ? p.days.length : (p.daysPerWeek || 3);
      const cat = p.category || O.defaultCategory(s, { name: p.name || '', area });
      v = { name: p.name || '', area, category: cat, days: p.days || suggest(n), n, hours: p.hoursPerSession || 1, time: p.time || '18:00', start: p.startDate || today(), end: p.endDate || '' };
    }
    editId = id || null;
    openModal(modalShell(id ? 'Edit objective' : 'New objective', 'Pick how often and for how long. The sessions are added to your schedule for you.', formHtml(v),
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-ob-save>${id ? 'Save changes' : 'Create objective'}</button>`));
    preview();
  }
  function suggest(n) { try { return O.suggestDays(n); } catch { return [0, 2, 4].slice(0, n); } }

  function save() {
    const f = readForm(), err = validate(f), errEl = document.getElementById('obError');
    if (err) { if (errEl) errEl.textContent = err; return; }
    const s = S(); let r;
    try {
      r = editId
        ? O.updateObjective(s, editId, { name: f.name, area: f.area, category: f.category, days: f.days, hoursPerSession: f.hoursPerSession, time: f.time, startDate: f.startDate, endDate: f.endDate }, { today: today() })
        : O.createObjective(s, { name: f.name, area: f.area, category: f.category, days: f.days, hoursPerSession: f.hoursPerSession, time: f.time, startDate: f.startDate, endDate: f.endDate, source: 'you' }, { today: today(), uid: A.uid });
    } catch (e) { r = { ok: false, error: e.message }; }
    if (r && r.ok === false) { if (errEl) errEl.textContent = r.error || (r.errors || []).join(' ') || 'Could not save.'; return; }
    persist(); A.renderPage(); audit(editId ? 'Objective edited' : 'Objective created', f.name);
    const n = f.days.length;
    if (editId) { closeModal(); toast('Objective updated', 'Your schedule was updated too.'); A.renderPage(); return; }
    openModal(modalShell('Objective created', `${safe(f.name)} is on your schedule.`,
      `<p class="sv-small">${n} session${n === 1 ? '' : 's'} a week were added. You can see them here:</p>`,
      `<button class="secondary-button" data-ob-go="Objectives">Objectives</button><button class="secondary-button" data-ob-go="Your Week">Your Week</button><button class="primary-button" data-ob-go="Home">Home</button>`));
    toast('Objective created', `${n} session${n === 1 ? '' : 's'} a week added to Your Week and Home.`);
  }

  function confirmDelete(id) {
    const h = (S().subjects || []).find((x) => x.id === id); if (!h) return;
    editId = id;
    openModal(modalShell(`Delete "${safe(h.name)}"?`, 'Its planned sessions are removed from your schedule.',
      `<p class="sv-small">The objective is archived: sessions you already logged stay in your history and reports. You can add it again any time.</p>`,
      `<button class="secondary-button" data-action="close-modal">Keep it</button><button class="primary-button" data-ob-confirm-delete="${safe(id)}">Delete</button>`));
  }

  function go(page) { closeModal(); const b = document.querySelector(`[data-page="${page}"]`); if (b) b.click(); A.renderPage(); }

  document.addEventListener('click', (event) => {
    const t = event.target.closest('[data-open-objective],[data-ob-edit],[data-ob-pause],[data-ob-delete],[data-ob-schedule],[data-ob-log],[data-ob-undo],[data-ob-save],[data-ob-confirm-delete],[data-ob-go]');
    if (!t) return; const d = t.dataset, s = S();
    if (t.hasAttribute('data-open-objective')) { event.preventDefault(); open(null); return; }
    if (d.obEdit || d.obSchedule) { open(null, d.obEdit || d.obSchedule); return; }
    if (d.obSave !== undefined) { save(); return; }
    if (d.obGo) { go(d.obGo); return; }
    if (d.obDelete) { confirmDelete(d.obDelete); return; }
    if (d.obConfirmDelete) { const r = O.removeObjective(s, d.obConfirmDelete, { hard: false }); if (fail(r)) return; closeModal(); persist(); audit('Objective archived', d.obConfirmDelete); toast('Objective deleted', 'History was kept.'); A.renderPage(); return; }
    if (d.obPause) { const h = (s.subjects || []).find((x) => x.id === d.obPause); if (!h || !h.objective) return; const r = O.updateObjective(s, h.id, { active: h.objective.active === false }, { today: today() }); if (fail(r)) return; persist(); A.renderPage(); return; }
    if (d.obLog) { const r = O.logSession(s, d.plan, d.date, d.obLog, { today: today(), now: new Date(), uid: A.uid }); if (fail(r)) return; persist(); toast(d.obLog === 'done' ? 'Session done' : 'Session skipped', 'Progress updated everywhere.'); A.renderPage(); return; }
    if (d.obUndo) { const r = O.undoLog(s, d.obUndo, d.date); if (fail(r)) return; persist(); A.renderPage(); }
  });

  document.addEventListener('input', (event) => {
    const el = event.target; if (!el.closest || !el.closest('#obName,#obN,#obHours,#obTime,#obStart,#obEnd,#obArea,[data-ob-day]')) return;
    if (el.id === 'obN') {
      const n = Math.max(1, Math.min(7, Number(el.value) || 1)), picks = suggest(n);
      document.querySelectorAll('[data-ob-day]').forEach((c) => { c.checked = picks.includes(Number(c.dataset.obDay)); });
    } else if (el.dataset && el.dataset.obDay !== undefined) {
      const n = document.querySelectorAll('[data-ob-day]:checked').length, ne = document.getElementById('obN'); if (ne && n) ne.value = n;
    } else if (el.id === 'obArea') {
      const c = document.getElementById('obCat'), want = O.defaultCategory(S(), { name: (document.getElementById('obName') || {}).value || '', area: el.value });
      if (c && want && [...c.options].some((o) => o.value === want)) c.value = want;
    }
    preview();
  });

  document.addEventListener('studyflow:new-objective', (e) => open((e && e.detail) || null));
  window.SFObjectivesPage = { openNew: (prefill) => open(prefill || null), openEdit: (id) => open(null, id) };
  A.registerViews({ Objectives: render });
})();
