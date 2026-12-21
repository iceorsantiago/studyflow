// The "Fetch or import the class schedule" flow: link or file -> preview with confidence -> you confirm -> the planned
// semester is filled in (subjects, weekly classes, holidays). All parsing and registering is in schedule.js (tested);
// this file only draws the steps. Nothing is saved until the last button.
(function () {
  'use strict';
  const A = window.SFApp, SC = window.SFSchedule;
  if (!A || !SC) return;
  const { safe, openModal, closeModal, toast, audit, persist, modalShell } = A;
  const S = () => A.state();
  let preview = null, semCode = '';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const val = (x) => (x && typeof x === 'object' && 'value' in x ? x.value : x);

  function start(id) {
    preview = null;
    const sem = (S().semesters || []).find((x) => x.id === id); semCode = sem ? sem.code || sem.id : id;
    openModal(modalShell('Class schedule', `${safe(sem ? sem.name : id)}. Choose where the schedule comes from; you review it before anything is saved.`,
      `<div class="sv-form"><label style="flex:1">Link to the schedule<input id="scUrl" placeholder="https://…" style="width:100%"></label><button class="secondary-button" data-sc-fetch>Fetch</button></div>
        <p class="sv-small">Or <button class="text-button" data-sc-file>choose a downloaded file</button> (CSV, Excel, .ics or PDF with text). Sites with a broken certificate cannot be fetched: the app never turns the check off, so download the file in your browser instead.</p>
        <div id="scBody" aria-live="polite"></div><div class="field-error" id="svError" role="alert"></div>`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-sc-save disabled>Add to ${safe(semCode)}</button>`));
  }
  const body = () => document.getElementById('scBody');
  const msg = (t, cls = 'sv-warn') => { body().innerHTML = `<p class="${cls}">${safe(t)}</p>`; };

  async function useDocument(doc) {
    if (!doc || !doc.ok) return msg((doc && doc.error) || 'That could not be read.');
    preview = SC.parseSchedule(doc);
    render();
  }
  function render() {
    const p = preview, save = document.querySelector('[data-sc-save]');
    if (!p || !p.ok) { msg((p && p.problems && p.problems.length && SC.describeProblem(p.problems.find((x) => x.severity === 'error') || p.problems[0])) || 'No classes were found in that document.'); save.disabled = true; return; }
    const rows = p.classes.map((c) => {
      const review = c.needsReview || (c.flags && c.flags.length);
      return `<tr><td><input type="checkbox" data-sc-accept="${safe(c.id)}" ${review ? '' : 'checked'} aria-label="Include"></td><td><strong>${safe(val(c.name))}</strong>${val(c.code) ? `<br><small>${safe(val(c.code))}</small>` : ''}</td><td>${DAYS[val(c.weekday)] || '?'} ${safe(val(c.start) || '?')}–${safe(val(c.end) || '?')}</td><td>${safe(val(c.room) || '')}${val(c.instructor) ? `<br><small>${safe(val(c.instructor))}</small>` : ''}</td><td>${review ? `<span class="sv-badge pending">check</span>` : '<span class="sv-badge passed">ok</span>'}${(c.flags || []).map((f) => `<br><small class="sv-warn">${safe(f)}</small>`).join('')}</td></tr>`;
    }).join('');
    body().innerHTML = `<p><strong>${SC.plural(p.classes.length, 'weekly class')}</strong>, <strong>${SC.plural(p.subjects.length, 'subject')}</strong> (read from ${safe(p.source || 'the document')}).</p>
      ${p.problems.map((x) => `<p class="sv-warn">${safe(SC.describeProblem(x))}</p>`).join('')}${p.conflicts.map((x) => `<p class="sv-warn">${safe(typeof x === 'string' ? x : x.text || JSON.stringify(x))}</p>`).join('')}
      ${p.needsReview ? '<p class="sv-note">Rows marked "check" are not included until you tick them. Fix anything wrong afterwards on the subject page.</p>' : ''}
      <div class="table-wrap" style="max-height:260px;overflow:auto"><table class="data-table"><thead><tr><th></th><th>Subject</th><th>When</th><th>Where</th><th>Reading</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    save.disabled = !p.classes.length;
  }

  document.addEventListener('studyflow:schedule-import', (e) => start(e.detail.semesterId));
  document.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-sc-fetch],[data-sc-file],[data-sc-save]'); if (!t) return;
    if (t.dataset.scFile !== undefined) { if (!window.studyflow?.readScheduleFile) return msg('Choosing a file works in the desktop app.'); msg('Reading…', 'sv-note'); return useDocument(await window.studyflow.readScheduleFile()); }
    if (t.dataset.scFetch !== undefined) {
      const url = document.getElementById('scUrl').value.trim(); if (!url) return msg('Paste the link first.');
      if (!window.studyflow?.describeScheduleUrl) return msg('Fetching works in the desktop app.');
      const d = await window.studyflow.describeScheduleUrl(url); if (!d.ok) return msg(d.error || 'That link cannot be used.');
      body().innerHTML = `<p>The app will contact <strong>${safe(d.host)}</strong>${d.insecure ? ' (unencrypted http)' : ''} and send nothing but the request. <button class="primary-button" data-sc-go="${safe(d.host)}">Fetch from ${safe(d.host)}</button></p>`; return;
    }
    if (t.dataset.scSave !== undefined) {
      if (!preview) return;
      const accepted = [...document.querySelectorAll('[data-sc-accept]:checked')].map((x) => x.dataset.scAccept);
      const r = SC.buildSemesterFromSchedule(S(), { code: semCode, preview, accepted, today: A.today() });
      if (!r.ok) { document.getElementById('svError').textContent = r.error; return; }
      for (const k of ['subjects', 'plans', 'assessments', 'semesters', 'scheduleChanges']) if (r.state[k]) S()[k] = r.state[k];
      const rep = r.report; audit('Schedule imported', `${semCode}: ${rep.subjectsAdded} subjects, ${rep.classesAdded} classes`, semCode); persist(); closeModal(); A.renderPage();
      toast('Schedule added', `${SC.plural(rep.subjectsAdded, 'subject')}, ${SC.plural(rep.classesAdded, 'weekly class')}, ${SC.plural(rep.holidaysAdded, 'holiday')}.${rep.skipped.length ? ` ${rep.skipped.length} skipped.` : ''}`);
    }
  });
  document.addEventListener('click', async (event) => {
    const g = event.target.closest('[data-sc-go]'); if (!g) return;
    msg('Fetching…', 'sv-note'); const r = await window.studyflow.fetchSchedule(document.getElementById('scUrl').value.trim(), g.dataset.scGo);
    if (!r.ok && r.fallback === 'choose-file') return msg(`${r.error}`);
    useDocument(r);
  });
  window.SFSchedulePage = { start, useDocument };
})();
