// Tasks page: every task in one place, grouped by when it is due, with a one-line quick add. Home and Your Week read
// the same state.tasks, so every change here calls persist() + renderPage(). All rules live in taskops.js (unit-tested).
(function () {
  'use strict';
  const A = window.SFApp, T = window.SFTaskOps;
  if (!A || !T) return;
  const { safe, heading, openModal, closeModal, toast, audit, persist, modalShell } = A;
  const S = () => A.state(), today = () => A.today();
  const $ = (id) => document.getElementById(id);
  let showDone = false;

  const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const kindName = (k) => (k === 'other' ? 'Task' : k.charAt(0).toUpperCase() + k.slice(1));
  const subjects = () => (S().subjects || []).filter((x) => !x.archived);
  const subjectName = (id) => ((S().subjects || []).find((x) => x.id === id) || {}).name || '';
  const subjectOptions = (sel) => `<option value="">No subject</option>${subjects().map((x) => `<option value="${safe(x.id)}" ${x.id === sel ? 'selected' : ''}>${safe(x.name)}</option>`).join('')}`;

  // Undo: snapshot the tasks, change, persist, and offer Undo in the toast (same idea as the app's own undo).
  function change(title, detail, fn) {
    const before = structuredClone(S().tasks || []);
    const r = fn();
    if (r && r.ok === false) { toast('Could not save', r.error); return r; }
    audit(title, detail); persist(); A.renderPage();
    toast(title, detail, { action: { label: 'Undo', run: () => { S().tasks = before; audit('Undone', title); persist(); A.renderPage(); toast('Undone', title); } } });
    return r;
  }

  function groups() {
    const s = S(), t0 = today(), weekEnd = T.addDays(t0, 6 - ((new Date(`${t0}T12:00:00`).getDay() + 6) % 7));
    const open = T.openTasks(s), byDue = (a, b) => (a.due || '').localeCompare(b.due || '') || (a.time || '99').localeCompare(b.time || '99') || (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1);
    return [
      ['Overdue', open.filter((t) => t.due && t.due < t0).sort(byDue), 'overdue'],
      ['Today', open.filter((t) => t.due === t0).sort(byDue), ''],
      ['This week', open.filter((t) => t.due > t0 && t.due <= weekEnd).sort(byDue), ''],
      ['Later', open.filter((t) => t.due > weekEnd).sort(byDue), ''],
      ['No date yet', open.filter((t) => !t.due), ''],
    ];
  }

  function row(t) {
    const badges = [];
    if (t.objectiveId) badges.push(`<span class="sv-badge" title="Linked to ${safe(subjectName(t.objectiveId) || 'an objective')}">objective</span>`);
    if (t.track) badges.push(`<span class="sv-badge" title="Track: ${safe(t.track)}">${t.track === 'career' ? 'career' : safe(t.track)}</span>`);
    const meta = [t.due ? `${t.kind && t.kind !== 'other' ? kindName(t.kind) + ' · ' : ''}${fmt(t.due)}${t.time ? ' ' + safe(t.time) : ''}` : 'no date', t.estimateHours ? `about ${t.estimateHours} h` : '', subjectName(t.subjectId) ? safe(subjectName(t.subjectId)) : ''].filter(Boolean).join(' · ');
    return `<div class="list-row tk-row"><button class="wk-check" data-tk-done="${safe(t.id)}" aria-label="Complete ${safe(t.title)}">○</button><div class="list-main"><strong>${t.priority === 'high' ? '<span class="hi-dot" title="Important" aria-label="Important">!</span> ' : t.priority === 'low' ? '<span title="Low priority" aria-label="Low priority" style="opacity:.5">↓</span> ' : ''}${safe(t.title)} ${badges.join(' ')}</strong><span>${meta}</span></div><button class="text-button" data-tk-edit="${safe(t.id)}" aria-label="Edit ${safe(t.title)}">Edit</button><button class="text-button" data-tk-del="${safe(t.id)}" aria-label="Delete ${safe(t.title)}">Delete</button></div>`;
  }

  function render() {
    const s = S(), g = groups(), open = T.openTasks(s), done = (s.tasks || []).filter((t) => t.done && !t.cancelled).sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')));
    const quick = `<div class="panel-card tk-quick"><form data-tk-form class="tk-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end"><div class="field" style="flex:2 1 220px"><label for="tkTitle">New task</label><input id="tkTitle" maxlength="140" placeholder="e.g. LinkedIn refactor" autocomplete="off"></div><div class="field"><label for="tkDue">Date (optional)</label><input id="tkDue" type="date"></div><div class="field"><label for="tkPrio">Priority</label><select id="tkPrio"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></div><div class="field" style="width:90px"><label for="tkEst">Hours</label><input id="tkEst" type="number" min="0.25" max="80" step="0.25" placeholder="est."></div><button class="primary-button" type="submit">Add</button><button class="secondary-button" type="button" data-tk-details>Add details…</button></form></div>`;
    const sections = g.filter(([, items]) => items.length).map(([name, items, cls]) => `<div class="panel-card"><div class="card-title"><div><h2 class="card-h"${cls ? ' style="color:var(--danger,#e06c75)"' : ''}>${name}</h2><div class="card-note">${items.length} ${items.length === 1 ? 'task' : 'tasks'}</div></div></div>${items.map(row).join('')}</div>`).join('');
    const empty = `<div class="panel-card"><div class="empty-state"><strong>No open tasks.</strong>Type what you need to do above, for example "LinkedIn refactor" with a date, and it shows up on Home and in Your Week right away.</div></div>`;
    const doneCard = `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Completed</h2><div class="card-note">${done.length} done</div></div><button class="text-button" data-tk-toggle-done>${showDone ? 'Hide' : 'Show'}</button></div>${showDone ? (done.slice(0, 50).map((t) => `<div class="list-row"><div class="list-main"><strong style="text-decoration:line-through;opacity:.7">${safe(t.title)}</strong><span>${t.completedAt ? 'done ' + safe(String(t.completedAt).slice(0, 10)) : 'done'}</span></div><button class="text-button" data-tk-undone="${safe(t.id)}">Undo</button></div>`).join('') || '<div class="empty-state">Nothing completed yet.</div>') : ''}</div>`;
    return `${heading('Tasks', 'Everything you have to do. What you add here also appears on Home and in Your Week.')}<div class="page-grid">${quick}${open.length ? sections : empty}${doneCard}</div>`;
  }

  function modal(t) {
    const e = t || {};
    openModal(modalShell(e.id ? 'Edit task' : 'Add a task', 'Only the name is required.', `<div class="form-grid"><div class="field full"><label for="tkmTitle">Task</label><input id="tkmTitle" maxlength="140" value="${safe(e.title || '')}" placeholder="What needs doing?"></div><div class="field"><label for="tkmDue">Due date (optional)</label><input id="tkmDue" type="date" value="${safe(e.due || '')}"></div><div class="field"><label for="tkmPrio">Priority</label><select id="tkmPrio">${['normal', 'high', 'low'].map((p) => `<option value="${p}" ${(e.priority || 'normal') === p ? 'selected' : ''}>${p.charAt(0).toUpperCase() + p.slice(1)}</option>`).join('')}</select></div><div class="field"><label for="tkmKind">Kind</label><select id="tkmKind">${T.TASK_KINDS.map((k) => `<option value="${k}" ${(e.kind || 'other') === k ? 'selected' : ''}>${kindName(k)}</option>`).join('')}</select></div><div class="field"><label for="tkmSubject">Subject</label><select id="tkmSubject">${subjectOptions(e.subjectId || '')}</select></div><div class="field"><label for="tkmTime">Starts (optional)</label><input id="tkmTime" type="time" value="${safe(e.time || '')}"></div><div class="field"><label for="tkmEnd">Ends (optional)</label><input id="tkmEnd" type="time" value="${safe(e.endTime || '')}"></div><div class="field"><label for="tkmEst">Estimated hours</label><input id="tkmEst" type="number" min="0.25" max="80" step="0.25" value="${safe(e.estimateHours ?? '')}"></div><div class="field full"><label for="tkmDetails">Details (topics, room, what to bring)</label><input id="tkmDetails" value="${safe(e.details || '')}"></div></div>`, `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-tk-save="${safe(e.id || '')}">${e.id ? 'Save task' : 'Add task'}</button>`));
    setTimeout(() => $('tkmTitle')?.focus(), 30);
  }

  const val = (id) => ($(id) ? $(id).value : '');
  // A rejected task: the message sits under the field it is about (aria-invalid + described by it), not only in a toast.
  const FIELD_OF = [[/name/i, 'Title'], [/date/i, 'Due'], [/time/i, 'Time'], [/estimate/i, 'Est'], [/subject/i, 'Subject'], [/priority/i, 'Prio'], [/kind/i, 'Kind']];
  function reject(prefix, error) {
    const f = (FIELD_OF.find(([re]) => re.test(error)) || [0, 'Title'])[1];
    const id = `${prefix}${f}`;
    if (document.getElementById(id)) return A.fieldError(id, error);
    return toast('Could not add', error);
  }
  function quickAdd(extra) {
    const spec = { title: val('tkTitle'), due: val('tkDue'), priority: val('tkPrio') || 'normal', estimateHours: val('tkEst'), ...extra };
    const r = T.createTask(S(), spec, { today: today(), uid: A.uid });
    return r;
  }
  function doQuickAdd() {
    const before = structuredClone(S().tasks || []);
    const r = quickAdd();
    if (!r.ok) { reject('tk', r.error); return; }
    audit('Task added', r.task.title); persist(); A.renderPage();
    toast('Task added', `${r.task.title}${r.task.due ? ' · ' + fmt(r.task.due) : ''}`, { action: { label: 'Undo', run: () => { S().tasks = before; persist(); A.renderPage(); } } });
    setTimeout(() => $('tkTitle')?.focus(), 30);
  }

  document.addEventListener('submit', (e) => { if (e.target.closest('[data-tk-form]')) { e.preventDefault(); doQuickAdd(); } });
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-tk-done],[data-tk-undone],[data-tk-edit],[data-tk-del],[data-tk-details],[data-tk-save],[data-tk-toggle-done]');
    if (!el) return;
    const s = S(), find = (id) => (s.tasks || []).find((x) => x.id === id), d = el.dataset;
    if (d.tkDone) { const t = find(d.tkDone); if (t) change('Task completed', t.title, () => T.completeTask(s, t.id, true)); return; }
    if (d.tkUndone !== undefined && el.hasAttribute('data-tk-undone')) { const t = find(d.tkUndone); if (t) { T.completeTask(s, t.id, false); audit('Task reopened', t.title); persist(); A.renderPage(); toast('Task reopened', t.title); } return; }
    if (el.hasAttribute('data-tk-toggle-done')) { showDone = !showDone; A.renderPage(); return; }
    if (d.tkEdit) { const t = find(d.tkEdit); if (t) modal(t); return; }
    if (d.tkDel) { const t = find(d.tkDel); if (t) change('Task deleted', t.title, () => T.deleteTask(s, t.id)); return; }
    if (el.hasAttribute('data-tk-details')) { modal({ title: val('tkTitle'), due: val('tkDue'), priority: val('tkPrio') || 'normal', estimateHours: val('tkEst') }); return; }
    if (el.hasAttribute('data-tk-save')) {
      const spec = { title: val('tkmTitle'), due: val('tkmDue'), priority: val('tkmPrio'), kind: val('tkmKind'), subjectId: val('tkmSubject'), time: val('tkmTime'), endTime: val('tkmEnd'), estimateHours: val('tkmEst'), details: val('tkmDetails') };
      const id = d.tkSave;
      if (id) {
        const before = structuredClone(s.tasks || []), r = T.updateTask(s, id, spec);
        if (!r.ok) { s.tasks = before; reject('tkm', r.error); return; }
        audit('Task edited', r.task.title, id); persist(); closeModal(); A.renderPage();
        toast('Task saved', r.task.title, { action: { label: 'Undo', run: () => { s.tasks = before; persist(); A.renderPage(); } } });
      } else {
        const r = T.createTask(s, spec, { today: today(), uid: A.uid });
        if (!r.ok) { reject('tkm', r.error); return; }
        audit('Task added', r.task.title); persist(); closeModal(); A.renderPage(); toast('Task added', r.task.title);
      }
    }
  });
  A.registerViews({ Tasks: render });
})();
