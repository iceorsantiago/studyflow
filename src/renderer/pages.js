// Pages for the semester lifecycle: Semester (results, closure, carry-over, next semester, modes) and Calendar (the
// university's academic calendar shown as published). Loaded after app.js, which hands over its helpers through
// window.SFApp. All logic lives in lifecycle.js / calendar.js (unit-tested); this file only draws and wires clicks.
(function () {
  'use strict';
  const A = window.SFApp, L = window.SFLifecycle, K = window.SFCalendar;
  if (!A || !L || !K) return;
  const { safe, heading, openModal, closeModal, toast, audit, persist, modalShell } = A;
  const S = () => A.state();
  const today = () => A.today();
  const n = (count, word) => `${count} ${count === 1 ? word : word + 's'}`;
  const OUTCOME_LABEL = { passed: 'Passed', failed: 'Failed', pending: 'Pending', retake: 'Retake' };
  const STATUS_LABEL = { planned: 'Planned', active: 'Active', exams_pending: 'Exams pending', grades_pending: 'Grades pending', closed: 'Closed' };
  const MODE_LABEL = { academic: 'Academic', transition: 'Transition', vacation: 'Vacation' };
  const MODE_HELP = { academic: 'Classes, grades and deadlines come first.', transition: 'Closing the semester, recording results, getting the next one ready.', vacation: 'Fitness, career and technical growth come first; pending academic matters stay visible.' };
  const fmt = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'not set');
  const badge = (text, kind = '') => `<span class="sv-badge ${kind}">${safe(text)}</span>`;

  // ---------- Semester page ----------
  function modeCard() {
    const s = S(), cur = L.currentSemester(s);
    return `<div class="panel-card sv-mode"><div class="card-title"><div><h2 class="card-h">How the app is working right now</h2><div class="card-note">${safe(MODE_HELP[s.mode] || '')}</div></div></div>
      <div class="sv-mode-row">${L.MODES.map((m) => `<button class="${m === s.mode ? 'primary-button' : 'secondary-button'}" data-sv-mode="${m}" ${m === s.mode ? 'aria-pressed="true"' : ''}>${MODE_LABEL[m]}</button>`).join('')}</div>
      <p class="sv-small">${cur ? `Current semester: <strong>${safe(cur.name)}</strong> (${STATUS_LABEL[cur.status]}).` : 'No semester is running.'} ${s.modeSince ? `In this mode since ${fmt(s.modeSince)}.` : ''} Switching never deletes anything; you can switch back at any time.</p></div>`;
  }

  function resultsTable(sem, editable) {
    const rv = L.closureReview(S(), sem.id, today());
    const rows = rv.rows.map((r) => editable
      ? `<tr><td><strong>${safe(r.name)}</strong></td><td><select data-sv-outcome="${safe(r.id)}" aria-label="Result for ${safe(r.name)}">${L.OUTCOMES.map((o) => `<option value="${o}" ${o === r.outcome ? 'selected' : ''}>${OUTCOME_LABEL[o]}</option>`).join('')}</select></td><td><input data-sv-grade="${safe(r.id)}" value="${r.finalGrade ?? ''}" placeholder="optional" inputmode="decimal" aria-label="Final grade for ${safe(r.name)}" style="width:90px"></td><td><input data-sv-note="${safe(r.id)}" value="${safe(r.note)}" placeholder="note" aria-label="Note for ${safe(r.name)}"></td></tr>`
      : `<tr><td><strong>${safe(r.name)}</strong></td><td>${badge(OUTCOME_LABEL[r.outcome], r.outcome)}</td><td>${r.finalGrade ?? '—'}</td><td>${safe(r.note)}</td></tr>`).join('');
    return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Subject</th><th>Result</th><th>Final grade</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function semesterCard(sem) {
    const s = S(), sug = L.suggestStatus(sem, today()), rv = L.closureReview(s, sem.id, today());
    const open = ['active', 'exams_pending', 'grades_pending'].includes(sem.status);
    const dates = `${fmt(sem.start)} – ${fmt(sem.end)}${sem.classesStart ? ` · classes ${fmt(sem.classesStart)} – ${fmt(sem.classesEnd)}` : ''}`;
    let body = '';
    if (open) {
      body = `<p class="sv-small">${safe(sug.reason)} Nothing closes by itself: record each result, then close the semester when you are ready.</p>${resultsTable(sem, true)}
        <div class="sv-row"><button class="secondary-button" data-sv-save-results="${sem.id}">Save results</button><button class="primary-button" data-sv-close="${sem.id}">Review and close semester…</button></div>
        ${rv.actions.length ? `<div class="sv-todo"><strong>Still to decide</strong>${rv.actions.map((a) => `<div>${safe(a)}</div>`).join('')}</div>` : ''}`;
    } else if (sem.status === 'closed') {
      const retro = L.retrospective(s, sem.id);
      body = `${resultsTable(sem, false)}<p class="sv-small">Closed ${fmt(sem.closedOn)}: ${rv.counts.passed} passed, ${rv.counts.failed} failed${rv.counts.retake ? `, ${rv.counts.retake} to retake` : ''}. Everything stays in your history${sem.summary ? ` (${sem.summary.doneTasks} tasks done, ${sem.summary.openTasks} still open when it closed)` : ''}.</p>
        ${retro && retro.totalHours ? `<p class="sv-small">Recorded study time: ${retro.totalHours} h (${retro.rows.filter((r) => r.hours).map((r) => `${safe(r.name)} ${r.hours} h`).join(', ')}). ${safe(retro.note)}</p>` : ''}
        ${openTasksOf(sem).length ? `<p class="sv-small">${n(openTasksOf(sem).length, 'task')} from this semester are still open. <button class="text-button" data-sv-cancel-tasks="${sem.id}">Cancel them (kept in history)</button></p>` : ''}
        <button class="text-button" data-sv-reopen="${sem.id}">Reopen to fix a result</button>`;
    } else if (sem.status === 'planned') body = plannedBody(sem);
    return `<div class="panel-card sv-sem"><div class="card-title"><div><h2 class="card-h">${safe(sem.name)} ${badge(STATUS_LABEL[sem.status], sem.status)}</h2><div class="card-note">${dates}</div></div></div>${body}</div>`;
  }

  function plannedBody(sem) {
    const s = S(), subs = s.subjects.filter((x) => x.semesterId === sem.id);
    const cal = L.calendarFor(s, sem), loose = L.unassignedSubjects(s);
    const list = subs.map((x) => {
      const cls = s.plans.filter((p) => p.subjectId === x.id), ass = (s.assessments || []).filter((a) => a.subjectId === x.id);
      return `<div class="list-row"><div class="list-main"><strong>${safe(x.name)}${x.code ? ` · ${safe(x.code)}` : ''}</strong><span>${[x.credits ? `${safe(x.credits)} credits` : '', x.instructor ? safe(x.instructor) : '', `${cls.length} weekly class${cls.length === 1 ? '' : 'es'}`, ass.length ? `${ass.length} graded parts` : ''].filter(Boolean).join(' · ')}</span></div></div>`;
    }).join('');
    return `${cal ? `<p class="sv-small">Calendar: <a href="#" data-nav="Calendar">${safe(cal.id)}</a>. Classes ${fmt(sem.classesStart)} to ${fmt(sem.classesEnd)}; the semester starts for the app when you activate it.</p>` : '<p class="sv-small">No calendar saved for this semester yet. Add it on the Calendar page.</p>'}
      ${subs.length ? `<div class="list-rows">${list}</div>` : '<div class="empty-state"><strong>No subjects yet.</strong>Add them when you know them: each one keeps its code, credits, instructor, weekly classes and grading parts.</div>'}
      <div class="sv-row"><button class="primary-button" data-sv-add-subject="${sem.id}">+ Add subject</button><button class="secondary-button" data-sv-schedule="${sem.id}">Fetch or import the class schedule…</button>${!subs.length && loose.length ? `<button class="secondary-button" data-sv-adopt="${sem.id}">Use my ${loose.length} current ${loose.length === 1 ? 'subject' : 'subjects'} here</button>` : ''}<button class="secondary-button" data-sv-activate="${sem.id}" ${subs.length ? '' : 'disabled aria-describedby="svActivateWhy"'}>Activate this semester…</button></div>
      ${subs.length ? '' : `<p class="sv-small" id="svActivateWhy">Activate is off because this semester has no subjects yet.${loose.length ? ' Your current subjects were set up without a semester: use the button above to move them in.' : ' Add a subject or import the class schedule first.'}</p>`}`;
  }

  function carryOverCard() {
    const list = (S().carryOver || []).filter((c) => !c.resolved);
    if (!list.length) return '';
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Carried over from earlier semesters</h2><div class="card-note">Subjects you did not pass. They stay visible in every mode until you decide what to do.</div></div></div>
      <div class="list-rows">${list.map((c) => `<div class="list-row"><div class="list-main"><strong>${safe(c.name)}</strong><span>${OUTCOME_LABEL[c.reason] || c.reason} · from ${safe((L.semesterName(c.semesterId)))}</span></div><input data-sv-carry-action="${safe(c.id)}" value="${safe(c.action || '')}" placeholder="Plan: retake, recovery exam…" aria-label="Plan for ${safe(c.name)}"><button class="text-button" data-sv-carry-done="${safe(c.id)}">Resolved</button></div>`).join('')}</div></div>`;
  }

  function newSemesterCard() {
    return `<div class="panel-card"><div class="card-title"><div><h2 class="card-h">Register another semester</h2><div class="card-note">Creates a planned semester; nothing in your current lists changes until you activate it.</div></div></div><button class="secondary-button" data-sv-new-semester>+ New semester…</button></div>`;
  }

  function renderSemester() {
    const s = S();
    const sems = [...(s.semesters || [])].sort((a, b) => b.start.localeCompare(a.start));
    return `${heading('Semester', 'Semesters, results, carry-over and the app mode. Dates alone never close a semester.')}
      <div class="page-grid sv-grid">${modeCard()}${carryOverCard()}${sems.map(semesterCard).join('')}${newSemesterCard()}</div>`;
  }

  // ---------- Calendar page ----------
  function renderCalendar() {
    const s = S(), cals = s.academicCalendars || [];
    const sel = cals.find((c) => c.id === s.selectedCalendarId) || cals[0];
    const head = heading('Academic Calendar', 'Shown exactly as the university published it. Nothing here creates tasks or reminders.', `<button class="secondary-button" data-sv-import-calendar>Import a calendar…</button>`);
    if (!sel) return `${head}<div class="empty-state"><strong>No calendar yet.</strong>Import the university's calendar (CSV, pasted table or .ics). A PDF is shown for checking, but its text cannot be paired reliably, so confirm the rows.</div>`;
    const lay = K.layout(sel), st = K.status(s, today()), u = sel.understood || K.understand(sel);
    const legend = K.TYPES.map((t) => `<span class="sv-key"><i style="background:${K.TYPE_COLOR[t]}"></i>${safe(K.TYPE_LABEL[t])}</span>`).join('');
    const months = lay.months.map((m) => `<div class="sv-month"><div class="sv-month-title">${safe(m.title)}</div><div class="sv-grid7">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<b>${d}</b>`).join('')}${m.cells.map((c) => (c ? `<span class="sv-day${c.type ? ' has' : ''}" ${c.type ? `style="background:${K.TYPE_COLOR[c.type]}"` : ''} title="${safe(c.date)}">${c.day}</span>` : '<span></span>')).join('')}</div></div>`).join('');
    const rows = lay.rows.map((r) => `<tr><td class="sv-date" style="background:${K.TYPE_COLOR[r.type]}">${safe(r.dates.replace(/ /, '\u00a0'))}</td><td>${safe(r.label)}${r.completed ? ' <span class="sv-done">completed</span>' : ''}</td></tr>`).join('');
    const facts = [['Period', `${fmt(u.periodStart)} – ${fmt(u.periodEnd)}`], ['Classes', `${fmt(u.classesStart)} – ${fmt(u.classesEnd)}`], u.midtermWindow && ['First partial', `${fmt(u.midtermWindow.start)}`], u.finalExams && ['Final exams', `${fmt(u.finalExams.start)} – ${fmt(u.finalExams.end)}`], u.recoveryExams && ['Recovery exams', `${fmt(u.recoveryExams.start)} – ${fmt(u.recoveryExams.end)}`]].filter(Boolean);
    return `${head}
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">${safe(sel.id)}</h2><div class="card-note">Source: ${safe(sel.source || 'unknown')} · saved ${fmt(sel.importedOn)}${st && st.id === sel.id && st.daysToClasses > 0 ? ` · classes start in ${st.daysToClasses} days` : ''}</div></div>${cals.length > 1 ? `<select data-sv-pick-calendar aria-label="Calendar">${cals.map((c) => `<option value="${safe(c.id)}" ${c.id === sel.id ? 'selected' : ''}>${safe(c.id)}</option>`).join('')}</select>` : ''}</div>
        <div class="sv-keys">${legend}</div>
        <div class="sv-cal"><div class="sv-months">${months}</div><div class="table-wrap"><table class="sv-table"><tbody>${rows}</tbody></table></div></div>
        <p class="sv-small"><strong>What the app understands from it:</strong> ${facts.map(([k, v]) => `${safe(k)}: ${safe(v)}`).join(' · ')}. Holidays on class days are recorded so no class is expected on them.</p></div>`;
  }

  // ---------- modals ----------
  const WEEKDAY = { lun: 0, mon: 0, lunes: 0, monday: 0, mar: 1, tue: 1, martes: 1, tuesday: 1, mie: 2, mié: 2, miercoles: 2, miércoles: 2, wed: 2, wednesday: 2, jue: 3, thu: 3, jueves: 3, thursday: 3, vie: 4, fri: 4, viernes: 4, friday: 4, sab: 5, sáb: 5, sat: 5, sabado: 5, sábado: 5, saturday: 5, dom: 6, sun: 6, domingo: 6, sunday: 6 };
  /** "Mon 09:00 2h Lab E1-FIS" per line -> classes for core.setupRecords. */
  function parseClasses(text, subject) {
    const out = [], problems = [];
    String(text || '').split(/\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const m = /^([A-Za-zÁÉÍÓÚáéíóúñ]+)\s+(\d{1,2}:\d{2})\s*(?:[-–]\s*(\d{1,2}:\d{2})|(\d+(?:[.,]\d+)?)\s*h?)?\s*(.*)$/.exec(line);
      const wd = m ? WEEKDAY[m[1].toLowerCase()] : undefined;
      if (!m || wd === undefined) { problems.push(`Class line ${i + 1} ("${line}") should look like "Mon 09:00 2h Lab room E1".`); return; }
      const toMin = (t) => { const [h, mm] = t.split(':').map(Number); return h * 60 + mm; };
      const hours = m[3] ? (toMin(m[3]) - toMin(m[2])) / 60 : m[4] ? Number(m[4].replace(',', '.')) : 1;
      const rest = (m[5] || '').trim(), kind = /^(lab|laboratorio)/i.test(rest) ? 'Lab' : /^(tutor|taller|workshop)/i.test(rest) ? 'Workshop' : 'Lecture';
      out.push({ subject, weekday: wd, time: m[2].padStart(5, '0'), hours, kind, location: rest.replace(/^(lab|laboratorio|lecture|clase)\s*/i, '') });
    });
    return { classes: out, problems };
  }
  /** "Midterm 30 2027-04-05" per line -> graded parts. */
  function parseParts(text) {
    const parts = [], problems = [];
    String(text || '').split(/\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const m = /^(.*?)\s+(\d{1,3}(?:[.,]\d+)?)\s*%?\s*(\d{4}-\d{2}-\d{2})?$/.exec(line);
      if (!m || Number(m[2].replace(',', '.')) > 100) { problems.push(`Grading line ${i + 1} ("${line}") should look like "Midterm 30 2027-04-05" (name, weight, optional date).`); return; }
      parts.push({ title: m[1].trim(), weight: Number(m[2].replace(',', '.')), due: m[3] || null });
    });
    const total = parts.reduce((n, p) => n + p.weight, 0);
    if (parts.length && Math.abs(total - 100) > 0.01) problems.push(`The weights add up to ${total}%, not 100%. They are saved as unconfirmed so no projection uses them until they are right.`);
    return { parts, problems, total };
  }

  function addSubjectModal(semId) {
    const sem = (S().semesters || []).find((x) => x.id === semId); if (!sem) return;
    openModal(modalShell('Add a subject', `${safe(sem.name)}. Only the name is required; everything else can be filled in later.`,
      `<div class="form-grid">
        <div class="field full"><label for="svName">Name</label><input id="svName" maxlength="80"></div>
        <div class="field"><label for="svCode">Course code</label><input id="svCode" maxlength="30" placeholder="e.g. CS201"></div>
        <div class="field"><label for="svCredits">Credits</label><input id="svCredits" inputmode="decimal" maxlength="5"></div>
        <div class="field"><label for="svInstructor">Instructor</label><input id="svInstructor" maxlength="120"></div>
        <div class="field"><label for="svSection">Group / section</label><input id="svSection" maxlength="30"></div>
        <div class="field"><label for="svPriority">Priority</label><select id="svPriority"><option>Critical</option><option>High</option><option selected>Steady</option><option>Maintain</option></select></div>
        <div class="field"><label for="svTarget">Weekly study target (hours)</label><input id="svTarget" inputmode="decimal" value="3"></div>
        <div class="field"><label for="svPass">Pass mark (blank = your scale's)</label><input id="svPass" inputmode="decimal"></div>
        <div class="field"><label for="svAliases">Other names (comma separated)</label><input id="svAliases" placeholder="so the journal recognizes it"></div>
        <div class="field full"><label for="svClasses">Weekly classes, one per line</label><textarea id="svClasses" rows="3" placeholder="Mon 09:00 2h Lecture room A1&#10;Wed 11:00-13:00 Lab E1"></textarea></div>
        <div class="field full"><label for="svParts">Grading parts, one per line (name, weight %, optional date)</label><textarea id="svParts" rows="3" placeholder="Midterm 30 2027-04-05&#10;Final 40 2027-06-08&#10;Labs 30"></textarea></div>
      </div><div class="field-error" id="svError" role="alert"></div>`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-sv-save-subject="${safe(semId)}">Add subject</button>`));
    setTimeout(() => document.getElementById('svName')?.focus(), 30);
  }
  function saveSubject(semId) {
    const val = (id) => (document.getElementById(id)?.value || '').trim(), err = (m) => { document.getElementById('svError').textContent = m; };
    const name = val('svName'); if (!name) return err('Add a subject name.');
    const sem = S().semesters.find((x) => x.id === semId);
    const target = Number(val('svTarget').replace(',', '.') || 0); if (!(target >= 0 && target <= 80)) return err('The weekly target must be between 0 and 80 hours.');
    const credits = val('svCredits') ? Number(val('svCredits').replace(',', '.')) : null; if (credits !== null && !(credits >= 0 && credits <= 40)) return err('Credits must be a number between 0 and 40.');
    const pass = val('svPass') ? A.core.parseGrade(val('svPass')) : null; if (Number.isNaN(pass)) return err('The pass mark is not valid on your grade scale.');
    const cls = parseClasses(document.getElementById('svClasses').value, name), parts = parseParts(document.getElementById('svParts').value);
    const hard = [...cls.problems, ...parts.problems.filter((p) => !/add up/.test(p))]; if (hard.length) return err(hard[0]);
    const tmp = { studyflowSetup: 1, term: { start: sem.classesStart || sem.start, end: sem.classesEnd || sem.end }, subjects: [{ name, code: val('svCode'), credits, instructor: val('svInstructor'), section: val('svSection'), priority: val('svPriority'), target, ...(pass != null ? { pass } : {}), gradeMode: parts.parts.length ? 'weighted' : 'direct', earned: null, aliases: val('svAliases').split(',').map((x) => x.trim()).filter(Boolean) }], classes: cls.classes };
    const rec = (window.SFCore || A.core).setupRecords(tmp, S(), { today: today() });
    if (rec.problems.length) return err(rec.problems[0]);
    const confirmed = Math.abs(parts.total - 100) < 0.01;
    const ass = parts.parts.map((p) => ({ id: A.uid(), subjectId: rec.subjects[0]?.id, title: p.title, kind: /exam|midterm|final|parcial/i.test(p.title) ? 'exam' : 'assessment', weight: p.weight, weightConfirmed: confirmed, due: p.due, points: null }));
    const res = L.addToPlanned(S(), semId, rec, ass);
    if (!res.ok) return err(res.error);
    if (res.skipped.length) return err(`"${res.skipped[0]}" is already in this semester.`);
    audit('Subject added', `${name} (${sem.name})`, semId); persist(); closeModal(); A.renderPage();
    toast('Subject added', parts.problems.find((p) => /add up/.test(p)) || `${name} is part of ${sem.name}. It appears in your lists when you activate the semester.`);
  }

  function closeModalFor(semId) {
    const rv = L.closureReview(S(), semId, today());
    const will = rv.canClose
      ? `Every subject has a result, so ${safe(rv.semester.name)} becomes <strong>Closed</strong>. Its subjects are archived (reversible) and kept with their history; ${rv.counts.failed ? `${rv.counts.failed} failed subjects stay on your carry-over list.` : ''}`
      : `${n(rv.counts.pending, 'subject')} without a result, so ${safe(rv.semester.name)} stays <strong>Grades pending</strong> and nothing is archived yet.`;
    openModal(modalShell('Close this semester?', 'Review what will happen. Nothing is deleted either way.',
      `<div class="sv-review"><p>${rv.counts.passed} passed · ${rv.counts.failed} failed · ${rv.counts.pending} pending${rv.counts.retake ? ` · ${rv.counts.retake} retake` : ''}. Open tasks: ${rv.openTasks.length}; done: ${rv.doneTasks}; all stay in your history.</p><p>${will}</p></div>`,
      `<button class="secondary-button" data-action="close-modal">Not yet</button><button class="primary-button" data-sv-confirm-close="${safe(semId)}">Confirm</button>`));
  }

  function newSemesterModal() {
    const s = S(), cal = (s.academicCalendars || []).find((c) => !(s.semesters || []).some((x) => x.id === c.id));
    const u = cal?.understood || {};
    openModal(modalShell('New semester', 'Any short label works: "Fall 2027", "2027-1" or "2027SEM01".',
      `<div class="form-grid"><div class="field"><label for="svCode2">Code</label><input id="svCode2" maxlength="24" value="${safe(cal?.id || '')}" placeholder="Fall 2027"></div>
        <div class="field"><label for="svStart">Period starts</label><input type="date" id="svStart" value="${safe(u.periodStart || '')}"></div>
        <div class="field"><label for="svEnd">Period ends</label><input type="date" id="svEnd" value="${safe(u.periodEnd || '')}"></div></div><div class="field-error" id="svError" role="alert"></div>`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-sv-create-semester>Create</button>`));
  }

  function importCalendarModal() {
    openModal(modalShell('Import a calendar', `CSV (start,end,label,type), a pasted table ("14-23 DEC | Label"), or an .ics file. ${K.TYPE_HINT} You see a preview before anything is saved.`,
      `<div class="form-grid"><div class="field"><label for="svCalCode">Code</label><input id="svCalCode" maxlength="24" placeholder="Fall 2027"></div><div class="field"><label for="svCalYear">Year of the first date</label><input id="svCalYear" inputmode="numeric" value="${new Date().getFullYear()}"></div><div class="field"><label for="svCalMonth">Month of the first date (1-12)</label><input id="svCalMonth" inputmode="numeric" value="${new Date().getMonth() + 1}"></div>
        <div class="field full"><label for="svCalFile">File</label><input type="file" id="svCalFile" accept=".csv,.ics,.txt,.pdf"></div>
        <div class="field full"><label for="svCalText">…or paste the table</label><textarea id="svCalText" rows="5"></textarea></div>
        <div class="field full"><label for="svCalDone">Already done, shown as completed (words from the label, comma separated)</label><input id="svCalDone" placeholder="e.g. registration, enrollment"></div>
        <label class="inline-check full"><input type="checkbox" id="svCalHolidays" checked> Record holidays that fall on class days (no class is expected those days)</label></div>
        <div id="svCalPreview" class="sv-preview" role="status" aria-live="polite" aria-atomic="true"></div><div class="field-error" id="svError" role="alert"></div>`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="secondary-button" data-sv-calendar-preview>Preview</button><button class="primary-button" data-sv-calendar-save disabled>Save calendar</button>`));
  }
  let pendingCal = null;
  // Messages land in the live region (role=status); the field they are about is marked invalid and described by it.
  function markInvalid(id) { const el = document.getElementById(id); if (el) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', 'svCalPreview'); } }
  async function calendarPreview() {
    const v = (id) => (document.getElementById(id)?.value || '').trim(), out = document.getElementById('svCalPreview'), save = document.querySelector('[data-sv-calendar-save]');
    save.disabled = true; pendingCal = null;
    ['svCalText', 'svCalFile'].forEach((id) => { const el = document.getElementById(id); el?.removeAttribute('aria-invalid'); el?.removeAttribute('aria-describedby'); });
    const file = document.getElementById('svCalFile').files[0];
    let text = v('svCalText'), source = 'pasted text', events = [], problems = [];
    const opts = { year: Number(v('svCalYear')) || new Date().getFullYear(), month: Number(v('svCalMonth')) || 1 };
    if (file) { source = file.name; if (/\.pdf$/i.test(file.name)) { out.innerHTML = '<p class="sv-warn">A PDF cannot be read reliably here: its text does not keep each date next to its label. Open it, then paste the table or save it as CSV (start,end,label,type). The app never guesses the pairing.</p>'; markInvalid('svCalFile'); return; } text = await file.text(); }
    if (!text) { out.innerHTML = '<p class="sv-warn">Choose a file or paste the table first.</p>'; markInvalid('svCalText'); return; }
    let r;
    if (/\.ics$/i.test(source) || /BEGIN:VCALENDAR/.test(text)) { const evs = A.core.parseIcs ? A.core.parseIcs(text) : []; r = K.fromIcsEvents((evs.events || evs || []).map((e) => ({ date: (e.date || e.start || '').slice(0, 10), endDate: (e.endDate || e.end || e.date || '').slice(0, 10), title: e.title || e.summary })), { source }); }
    else if (/^\s*start\s*,/i.test(text) || /,.*label/i.test(text.split('\n')[0])) r = K.fromCsv(text, { source });
    else r = K.fromText(text, { ...opts, source });
    events = r.events; problems = r.problems;
    const p = K.preview(S(), { code: v('svCalCode'), events, source });
    const list = (arr, cls) => (arr.length ? `<ul class="${cls}">${arr.map((x) => `<li>${safe(x)}</li>`).join('')}</ul>` : '');
    out.innerHTML = `<p><strong>${events.length}</strong> ${events.length === 1 ? 'row' : 'rows'} read${problems.length ? `, ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}` : ''}.</p>${list(problems, 'sv-warn')}${list(p.duplicates, 'sv-warn')}${list(p.conflicts, 'sv-warn')}${list(p.notes, 'sv-note')}
      ${p.understood ? `<p class="sv-small">Understood: period ${safe(fmt(p.understood.periodStart))} to ${safe(fmt(p.understood.periodEnd))}; classes ${safe(fmt(p.understood.classesStart))} to ${safe(fmt(p.understood.classesEnd))}; ${p.holidayCancellations.length} ${p.holidayCancellations.length === 1 ? 'holiday' : 'holidays'} on class days.</p>` : ''}
      <div class="table-wrap" style="max-height:180px;overflow:auto"><table class="sv-table"><tbody>${events.map((e) => `<tr><td class="sv-date" style="background:${K.TYPE_COLOR[e.type]}">${safe(e.start)}${e.end !== e.start ? ` – ${safe(e.end)}` : ''}</td><td>${safe(e.label)}</td></tr>`).join('')}</tbody></table></div>`;
    if (problems.length || !events.length) markInvalid(file ? 'svCalFile' : 'svCalText');
    window.SFA11y?.keepClear?.(out);
    if (p.ok && events.length) { pendingCal = { code: v('svCalCode'), events, source, done: v('svCalDone').split(',').map((x) => x.trim()).filter(Boolean), addHolidays: document.getElementById('svCalHolidays').checked }; save.disabled = false; }
  }

  // ---------- clicks ----------
  document.addEventListener('click', (event) => {
    const t = event.target.closest('[data-sv-mode],[data-sv-save-results],[data-sv-close],[data-sv-confirm-close],[data-sv-reopen],[data-sv-add-subject],[data-sv-save-subject],[data-sv-activate],[data-sv-new-semester],[data-sv-create-semester],[data-sv-import-calendar],[data-sv-calendar-preview],[data-sv-calendar-save],[data-sv-carry-done],[data-sv-schedule],[data-sv-cancel-tasks],[data-sv-adopt]');
    if (!t) return;
    const d = t.dataset, s = S();
    if (d.svMode) { const r = L.setMode(s, d.svMode, today()); if (!r.ok) return toast('Cannot switch', r.error); audit('Mode changed', MODE_LABEL[d.svMode]); persist(); A.renderPage(); return; }
    if (d.svSaveResults || d.svClose) {
      const id = d.svSaveResults || d.svClose; let bad = '';
      document.querySelectorAll('[data-sv-outcome]').forEach((sel) => { const sid = sel.dataset.svOutcome, g = document.querySelector(`[data-sv-grade="${sid}"]`)?.value.trim().replace(',', '.'), n = document.querySelector(`[data-sv-note="${sid}"]`)?.value; const e = L.recordResult(s, id, sid, { outcome: sel.value, finalGrade: g === '' ? null : g, note: n }, today()); if (e) bad = e; });
      if (bad) return toast('Result not saved', bad);
      persist();
      if (d.svClose) return closeModalFor(id);
      audit('Results saved', id); A.renderPage(); toast('Results saved', 'Nothing was closed.'); return;
    }
    if (d.svConfirmClose) { const r = L.closeSemester(s, d.svConfirmClose, today()); closeModal(); if (!r.ok) return toast('Not closed', r.error); audit('Semester closed', `${d.svConfirmClose}: ${r.status}`, d.svConfirmClose); persist(); A.renderPage(); toast(r.status === 'closed' ? 'Semester closed' : 'Grades pending', r.status === 'closed' ? 'It is kept in your history.' : 'Some results are still missing, so it stays open.'); return; }
    if (d.svReopen) { const sem = s.semesters.find((x) => x.id === d.svReopen); sem.status = 'grades_pending'; for (const x of s.subjects.filter((x) => x.semesterId === sem.id && x.archivedBy === 'semester-close')) { x.archived = false; delete x.archivedBy; } audit('Semester reopened', sem.name, sem.id); persist(); A.renderPage(); return; }
    if (d.svAddSubject) return addSubjectModal(d.svAddSubject);
    if (d.svSaveSubject !== undefined) return saveSubject(d.svSaveSubject);
    if (d.svActivate) { const sem = s.semesters.find((x) => x.id === d.svActivate); openModal(modalShell('Activate this semester?', 'This returns the app to academic mode.', `<p>${safe(sem.name)} becomes active: its subjects and classes appear on Home, Your Week and the journal. ${L.currentSemester(s) ? `<strong>${safe(L.currentSemester(s).name)}</strong> is still open and must be closed first.` : ''}</p>`, `<button class="secondary-button" data-action="close-modal">Not yet</button><button class="primary-button" data-sv-activate-go="${safe(sem.id)}">Activate</button>`)); return; }
    if (d.svNewSemester !== undefined) return newSemesterModal();
    if (d.svCreateSemester !== undefined) { const v = (id) => document.getElementById(id).value.trim(); const r = L.registerSemester(s, { code: v('svCode2'), start: v('svStart'), end: v('svEnd') }, { subjects: [], plans: [] }); if (!r.ok) { document.getElementById('svError').textContent = r.error; return; } const cal = (s.academicCalendars || []).find((c) => c.id === r.semester.id); if (cal) Object.assign(r.semester, { classesStart: cal.understood?.classesStart, classesEnd: cal.understood?.classesEnd, calendarId: cal.id }); audit('Semester registered', r.semester.name, r.semester.id); persist(); closeModal(); A.renderPage(); return; }
    if (d.svImportCalendar !== undefined) return importCalendarModal();
    if (d.svCalendarPreview !== undefined) { calendarPreview(); return; }
    if (d.svCalendarSave !== undefined) { if (!pendingCal) return; const r = K.apply(s, { ...pendingCal, today: today() }); if (!r.ok) { document.getElementById('svError').textContent = r.error; return; } s.selectedCalendarId = r.calendar.id; audit('Calendar saved', `${r.calendar.id}: ${r.calendar.events.length} rows`, r.calendar.id); persist(); closeModal(); A.renderPage(); toast('Calendar saved', `${r.calendar.events.length} rows. No tasks or reminders were created${r.holidaysAdded ? `; ${n(r.holidaysAdded, 'holiday')} on class days recorded` : ''}.`); return; }
    if (d.svCarryDone) { const c = s.carryOver.find((x) => x.id === d.svCarryDone); if (c) { c.resolved = true; c.resolvedOn = today(); audit('Carry-over resolved', c.name); persist(); A.renderPage(); } return; }
    if (d.svCancelTasks) { const sem = s.semesters.find((y) => y.id === d.svCancelTasks); const list = openTasksOf(sem); for (const t of list) { t.cancelled = true; t.cancelledReason = 'semester closed'; } audit('Tasks cancelled', `${list.length} open task(s) from ${sem.name}`, sem.id); persist(); A.renderPage(); toast('Tasks cancelled', `${n(list.length, 'task')} were cancelled. They stay in your history.`); return; }
    if (d.svAdopt) { const r = L.adoptUnassigned(s, d.svAdopt); if (!r.ok) return toast('Nothing moved', r.error); audit('Subjects moved into a semester', `${n(r.count, 'subject')} to ${d.svAdopt}`, d.svAdopt); persist(); A.renderPage(); toast('Subjects moved', `${n(r.count, 'subject')} now belong to this semester. You can activate it.`); return; }
    if (d.svSchedule) { document.dispatchEvent(new CustomEvent('studyflow:schedule-import', { detail: { semesterId: d.svSchedule } })); return; }
  });
  document.addEventListener('click', (event) => {
    const t = event.target.closest('[data-sv-activate-go]'); if (!t) return;
    const r = L.activateSemester(S(), t.dataset.svActivateGo, today()); closeModal();
    if (!r.ok) return toast('Not activated', r.error);
    audit('Semester activated', t.dataset.svActivateGo); persist(); A.renderPage(); toast('Semester active', 'Back in academic mode.');
  });
  document.addEventListener('change', (event) => {
    const c = event.target.closest('[data-sv-pick-calendar]'); if (c) { S().selectedCalendarId = c.value; A.renderPage(); }
  });
  document.addEventListener('input', (event) => {
    const c = event.target.closest('[data-sv-carry-action]'); if (!c) return;
    const item = (S().carryOver || []).find((x) => x.id === c.dataset.svCarryAction); if (item) { item.action = c.value.slice(0, 200); persist(); }
  });


  // ---------- Home while no semester is running ----------
  /** Cards that replace the class schedule on Home in transition and vacation mode (null in academic mode). */
  function homeVacation() {
    const s = S(), now = today(), st = K.status(s, now), cur = L.currentSemester(s);
    const next = (s.semesters || []).filter((x) => x.status === 'planned' || (x.status === 'active' && x.start > now)).sort((a, b) => a.start.localeCompare(b.start))[0] || null;
    const classesStart = (next && next.classesStart) || (st && st.classesStart) || (next && next.start) || null;
    const days = (d) => Math.round((new Date(`${d}T12:00:00`) - new Date(`${now}T12:00:00`)) / 86400000);
    const last = (s.semesters || []).filter((x) => x.status === 'closed').sort((a, b) => b.end.localeCompare(a.end))[0] || null;
    const from = (last && (last.closedOn || last.end)) || s.modeSince || now;
    const total = classesStart ? Math.max(1, days(classesStart) + Math.max(0, Math.round((new Date(`${now}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000))) : 0;
    const passed = classesStart ? Math.min(100, Math.max(0, (1 - days(classesStart) / total) * 100)) : 0;
    const dates = ((st && st.next) || []).filter((e) => e.label).slice(0, 4);
    const carry = (s.carryOver || []).filter((c) => !c.resolved);
    const where = s.mode === 'vacation' ? 'You are on vacation' : cur ? `${cur.name} is still open` : 'The semester is over';
    const big = classesStart ? (days(classesStart) > 0 ? `<div class="sv-eyebrow">Next semester</div><div class="sv-count"><strong class="sv-digits" role="img" aria-label="${days(classesStart)} days">${String(days(classesStart)).split('').map((d, i) => `<i style="--i:${i}" aria-hidden="true">${d}</i>`).join('')}</strong><span>${days(classesStart) === 1 ? 'day' : 'days'} until classes start<br><small>${fmt(classesStart)}${next ? ` · ${safe(next.name)}` : ''}</small></span></div><div class="subject-progress" aria-hidden="true"><span style="width:${passed.toFixed(0)}%"></span></div>` : `<p class="sv-small">${next ? `${safe(next.name)} has started: activate it on the Semester page.` : 'Classes have started.'}</p>`) : `<p class="sv-small">No next semester registered yet. Add it on the Semester page.</p>`;
    const main = `<section class="panel-card home-today sv-home"><div class="card-title"><div><h2 class="card-h">${safe(where)}</h2><div class="card-note">${fmt(now)}${last ? ` · ${safe(last.name)} closed` : ''}</div></div></div>${big}
      ${s.mode !== 'vacation' ? `<p class="sv-small">Ready to rest and work on yourself? <button class="primary-button small-button" data-sv-mode="vacation">Start vacation mode</button></p>` : ''}
      ${dates.length ? `<h3 style="margin:16px 0 6px">Next dates</h3><div class="list-rows">${dates.map((e) => `<div class="list-row"><div class="list-main"><strong>${safe(e.label)}</strong><span>${fmt(e.start)}${e.end !== e.start ? ` – ${fmt(e.end)}` : ''}${e.inDays > 0 ? ` · in ${e.inDays} days` : ' · now'}</span></div></div>`).join('')}</div><button class="text-button" data-nav="Calendar">Full calendar →</button>` : ''}
      ${carry.length ? `<p class="sv-small"><strong>Still open from last semester:</strong> ${carry.map((c) => safe(c.name)).join(', ')}. <button class="text-button" data-nav="Semester">Decide the plan →</button></p>` : ''}${window.SFHome?.todayList ? window.SFHome.todayList() : ''}</section>`;
    let stat = '';
    if (window.SFVacation) {
      const V = window.SFVacation; V.ensureVacation(s);
      const f = V.fitnessStats(s, now, {}), wk = f.weeks[f.weeks.length - 1], obj = V.commitments(s).length;
      stat = `<section class="panel-card stat-card"><span class="stat-label">Training this week</span><strong>${wk ? wk.sessions : 0} <small>/ ${f.weeklyTarget} sessions</small></strong><div class="subject-progress"><span style="width:${Math.min(100, ((wk ? wk.sessions : 0) / f.weeklyTarget) * 100).toFixed(0)}%"></span></div><button class="text-button" data-nav="Vacation">${obj} objective${obj === 1 ? '' : 's'} · Vacation →</button></section>`;
    }
    return { main, stat };
  }


  // ---------- Vacation-aware notes for the older pages ----------
  const lastClosed = () => (S().semesters || []).filter((x) => x.status === 'closed').sort((a, b) => b.end.localeCompare(a.end))[0] || null;
  const nextPlanned = () => (S().semesters || []).filter((x) => x.status === 'planned').sort((a, b) => a.start.localeCompare(b.start))[0] || null;
  /** Shown on Your Subjects when no course is active (between semesters). */
  function subjectsNote() {
    const s = S();
    if (s.mode === 'academic' || s.subjects.some((x) => !x.archived && x.kind !== 'project')) return '';
    const last = lastClosed(), next = nextPlanned(), carry = (s.carryOver || []).filter((c) => !c.resolved);
    const nSub = next ? s.subjects.filter((x) => x.semesterId === next.id).length : 0;
    return `<div class="panel-card sv-home" style="margin-bottom:16px"><h2 class="card-h">No classes right now</h2><p class="sv-small">${last ? `${safe(last.name)} is closed: ${last.summary ? `${last.summary.counts.passed} passed, ${last.summary.counts.failed} not passed` : 'results recorded'}. Its subjects are in Archived below.` : 'No semester is running.'}${carry.length ? ` To redo: <strong>${carry.map((c) => safe(c.name)).join(', ')}</strong>.` : ''}${next ? ` ${safe(next.name)} starts ${fmt(next.classesStart || next.start)}${nSub ? ` with ${nSub} subject${nSub === 1 ? '' : 's'} planned` : ' and has no subjects yet'}.` : ''} <button class="text-button" data-nav="Semester">Semester →</button></p></div>`;
  }
  /** The Planner's class list between semesters: a note first, the old timetable folded away. */
  function plannerNote(renderClasses) {
    const next = nextPlanned();
    return `<p class="sv-small">No semester is running, so there are no classes to attend. ${next ? `${safe(next.name)} classes start ${fmt(next.classesStart || next.start)}; its timetable appears here when you activate it.` : ''}</p><details><summary class="sv-small" style="cursor:pointer;color:#ca5975">Show the last timetable (ended)</summary>${renderClasses()}</details>`;
  }
  /** Goals that only make sense during a semester are shown for what they were, not as 0%. */
  function goalOverride(g) {
    const s = S(); if (s.mode === 'academic') return null;
    const kind = g.metric && g.metric.kind;
    if (kind === 'subjects-passing') {
      const last = lastClosed(); if (!last || !last.summary) return { pct: 0, detail: 'Waiting for the next semester' };
      const c = last.summary.counts, total = c.passed + c.failed + c.pending + c.retake;
      return { pct: total ? Math.round((c.passed / total) * 100) : 0, detail: `${last.name}: ${c.passed} of ${total} passed${c.failed ? `; ${c.failed} to redo` : ''}` };
    }
    if (kind === 'study-week') return { pct: 0, detail: 'Paused: no semester is running' };
    return null;
  }
  function openTasksOf(sem) { return (S().tasks || []).filter((t) => t.semesterId === sem.id && !t.done && !t.cancelled); }

  A.registerViews({ Semester: renderSemester, Calendar: renderCalendar });
  window.SFPages = { subjectsNote, plannerNote, goalOverride, homeVacation, renderSemester, renderCalendar, parseClasses, parseParts };
})();
