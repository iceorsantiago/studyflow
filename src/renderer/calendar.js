// Official academic calendars: read rows (CSV, JSON, pasted lines or .ics events), keep every label exactly as
// written, work out what the dates mean, and report what an import would change before anything is saved.
// Pure logic: no DOM, no network, no AI. In the page it is window.SFCalendar; in Node, require('./calendar.js').
//
// Rules kept here (and tested):
//  - A calendar is DISPLAYED as its source wrote it. Labels are never translated, shortened or reworded.
//  - Reading a calendar never creates tasks, reminders or notifications. It only (a) is shown, (b) lets the app
//    know the semester's dates, exam windows and holidays, and (c) proposes holiday class cancellations that
//    the person confirms.
//  - An imported calendar is never overwritten by another with the same id; a second import is reported as a
//    duplicate or a difference.
//  - Every row carries where it came from and how sure the reading is. PDF text cannot pair dates with labels
//    reliably, so a PDF reading is "low" and must be corrected in the preview.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFCalendar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const TYPES = ['period', 'special', 'holiday', 'regular', 'classes-boundary'];
  const TYPE_LABEL = { period: 'Start / end of period', special: 'Special activities', holiday: 'Holiday', regular: 'Regular activities', 'classes-boundary': 'Start / end of classes' };
  const TYPE_HINT = 'type is one of: period (start or end of the term), classes-boundary (first or last day of classes), holiday (no classes), regular, special (exams and other events). If the column is left out, labels such as "Classes start" or "Holiday" are recognized (common Spanish labels work too).';
  const TYPE_COLOR = { period: '#62a8de', special: '#1f5f8b', holiday: '#e8920c', regular: '#8c8c8c', 'classes-boundary': '#5cb85c' };
  const MONTHS = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, JAN: 1, APR: 4, AUG: 8, DEC: 12 };
  const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const isoDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return isoDay(d); };
  const validDate = (s) => ISO.test(s || '') && !Number.isNaN(Date.parse(`${s}T12:00:00`)) && isoDay(new Date(`${s}T12:00:00`)) === s;

  /** What kind of row it is, from its label (used only when the source gives no type). */
  function kindOf(label) {
    const t = plain(label);
    if (/^feriado/.test(t) || /^(public |bank |school )?holiday\b|^no (classes|school)\b/.test(t)) return 'holiday';
    if (/(inicio|fin) del? periodo/.test(t) || /\b(period|term|semester) (start|begin|end)|(start|beginning|end) of (the )?(period|term|semester)/.test(t)) return 'period';
    if (/^inicio de actividades academicas|ultimo dia de clases/.test(t) || /^classes (start|begin|end|finish)|^(first|last) day of (classes|school)|(start|beginning|end) of (the )?classes/.test(t)) return 'classes-boundary';
    if (/^clases$/.test(t) || /^(regular )?classes$|^regular\b/.test(t)) return 'regular';
    return 'special';
  }

  function csvRows(text) {
    const rows = []; let row = [], cell = '', q = false; const s = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); if (row.some((x) => x.trim())) rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
    return rows;
  }

  /**
   * A date cell like "14-23 DIC", "28-12 ENE-FEB", "04 ENE" or "11 DIC", resolved to ISO dates. The year comes from
   * running forward in time from `from` ({ year, month }), so a calendar that crosses a New Year works.
   * "28-12 ENE-FEB" means 28 Jan to 12 Feb (day-month pairs read in order).
   * @returns {{ start: string, end: string } | null}
   */
  function parseSpan(cell, from) {
    const m = /^\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s+([A-Za-z]{3})(?:\s*-\s*([A-Za-z]{3}))?\s*$/.exec(String(cell || ''));
    if (!m) return null;
    const d1 = +m[1], d2 = m[2] ? +m[2] : null, m1 = MONTHS[m[3].toUpperCase()], m2 = m[4] ? MONTHS[m[4].toUpperCase()] : null;
    if (!m1 || (m[4] && !m2)) return null;
    let year = from.year, month = from.month;
    const at = (mo, day) => { while (mo < month) { year++; month = mo; } if (mo > month) month = mo; return `${year}-${pad2(mo)}-${pad2(day)}`; };
    // Start in or after the starting month.
    const start = at(m1, d1);
    const end = d2 == null ? start : at(m2 || m1, d2);
    if (!validDate(start) || !validDate(end) || end < start) return null;
    from.year = +start.slice(0, 4); from.month = +start.slice(5, 7);
    return { start, end };
  }

  /**
   * Rows as [{ dates: "14-23 DIC", label }] (the calendar's own table) into events, with the first date's year given.
   */
  function fromTableRows(rows, { year, month = 1, source = 'table', confidence = 'high' } = {}) {
    const from = { year, month }, problems = [], events = [];
    rows.forEach((r, i) => {
      const label = String(r.label || '').replace(/\s+/g, ' ').trim();
      const span = parseSpan(r.dates, from);
      if (!label) { problems.push(`Row ${i + 1}: no label.`); return; }
      if (!span) { problems.push(`Row ${i + 1} ("${label}"): the dates "${r.dates}" were not understood.`); return; }
      events.push({ ...span, label, type: kindOf(label), source, confidence });
    });
    return { events, problems };
  }

  /** CSV with the columns start,end,label[,type] (a header row is expected). Dates are ISO. */
  function fromCsv(text, { source = 'csv' } = {}) {
    const rows = csvRows(text), problems = [], events = [];
    if (!rows.length) return { events, problems: ['The file is empty.'] };
    const head = rows[0].map((h) => plain(h).trim());
    const col = (names) => head.findIndex((h) => names.includes(h));
    const iS = col(['start', 'inicio', 'desde', 'date', 'fecha']), iE = col(['end', 'fin', 'hasta']), iL = col(['label', 'event', 'evento', 'actividad', 'title', 'titulo', 'name']), iT = col(['type', 'tipo']);
    if (iS < 0 || iL < 0) return { events, problems: ['The CSV needs at least the columns "start" and "label" (and optionally "end" and "type").'] };
    rows.slice(1).forEach((r, n) => {
      const start = (r[iS] || '').trim(), end = ((iE >= 0 ? r[iE] : '') || start).trim(), label = (r[iL] || '').replace(/\s+/g, ' ').trim();
      const t = iT >= 0 ? (r[iT] || '').trim() : '';
      if (!label) { problems.push(`Line ${n + 2}: no label.`); return; }
      if (!validDate(start) || !validDate(end) || end < start) { problems.push(`Line ${n + 2} ("${label}"): dates must be YYYY-MM-DD with the end on or after the start.`); return; }
      events.push({ start, end, label, type: TYPES.includes(t) ? t : kindOf(label), source, confidence: 'high' });
    });
    return { events, problems };
  }

  /** Pasted lines such as "14-23 DIC<TAB>Completar ficha" or "14-23 DIC | Completar ficha". */
  function fromText(text, { year, month = 1, source = 'pasted text' } = {}) {
    const rows = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const m = /^\s*(\d{1,2}(?:\s*-\s*\d{1,2})?\s+[A-Za-z]{3}(?:\s*-\s*[A-Za-z]{3})?)\s*(?:\||\t|:|\s-\s|\s{2,})\s*(.+?)\s*$/.exec(line);
      if (m) rows.push({ dates: m[1], label: m[2] });
    }
    if (!rows.length) return { events: [], problems: ['No lines like "14-23 DEC | Label" were found.'] };
    return fromTableRows(rows, { year, month, source });
  }

  /** The events of an .ics file already parsed by core.parseIcs-like objects: { date, endDate?, title }. */
  function fromIcsEvents(list, { source = 'ics' } = {}) {
    const events = [], problems = [];
    for (const e of list || []) {
      const start = e.date || e.start, end = e.endDate || e.end || start, label = String(e.title || e.summary || '').trim();
      if (!label || !validDate(start) || !validDate(end || start)) { problems.push(`An event ("${label || 'no title'}") has no usable date.`); continue; }
      events.push({ start, end: end || start, label, type: kindOf(label), source, confidence: 'high' });
    }
    return { events, problems };
  }

  /**
   * PDF text cannot pair dates with labels reliably (the text layer comes out in drawing order), so this only
   * lists what it found and says so. Its events are low confidence and must be corrected before saving.
   */
  function fromPdfText(text, { year, month = 1 } = {}) {
    const dates = [], labels = [];
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const joined = `${lines[i]} ${lines[i + 1] || ''}`.trim();
      if (/^\d{1,2}(-\d{1,2})?$/.test(lines[i]) && MONTHS[(lines[i + 1] || '').slice(0, 3)] && /^[A-Z]{3}(-[A-Z]{3})?$/.test(lines[i + 1] || '')) { dates.push(joined); i++; }
      else if (/^[A-ZÁÉÍÓÚ][^\d]{6,}$/.test(lines[i]) && !/^(CALENDARIO|Estudiantes|Actividades|Inicio \/|Feriado$)/.test(lines[i]) && !/^[A-Z ]+ \d{4}$/.test(lines[i])) labels.push(lines[i]);
    }
    const rows = labels.length === dates.length ? dates.map((d, i) => ({ dates: d, label: labels[i] })) : [];
    const res = fromTableRows(rows, { year, month, source: 'pdf text', confidence: 'low' });
    res.problems.unshift(labels.length === dates.length ? `The PDF text was paired by order (${rows.length} rows); check every row against the page, the text order is not reliable.` : `Found ${dates.length} dates and ${labels.length} labels, which cannot be paired. Use a CSV or paste the table, or correct the rows by hand.`);
    res.needsReview = true;
    return res;
  }

  /** Events with stable ids, kept in the order the source listed them (the calendar is shown exactly as given). */
  function normalize(events, code) {
    return events.map((e, i) => ({ id: `${code}-${pad2(i + 1)}`, ...e }));
  }

  /**
   * What the calendar means, found only from its labels and dates. Missing things are null, never guessed.
   */
  function understand(cal) {
    const ev = cal.events || [], t = (e) => plain(e.label);
    const find = (re, type) => ev.find((e) => re.test(t(e)) && (!type || e.type === type)) || null;
    const periodEvents = ev.filter((e) => e.type === 'period').sort((a, b) => a.start.localeCompare(b.start));
    // Spanish labels first, then English labels, then the rows typed "classes-boundary" (first = classes start, last = classes end).
    const boundaries = ev.filter((e) => e.type === 'classes-boundary').sort((a, b) => a.start.localeCompare(b.start));
    const classesStart = find(/^inicio de actividades academicas/) || find(/^classes (start|begin)|^(first|1st) day of classes|start of classes|beginning of classes/) || boundaries[0] || null;
    const lastDay = find(/ultimo dia de clases/) || find(/^classes (end|finish)|^last day of classes|end of classes/) || (boundaries.length > 1 ? boundaries[boundaries.length - 1] : null);
    const finals = find(/^examenes finales/) || find(/^final exam/), recovery = find(/^examenes de recuperacion/) || find(/^(make-?up|resit|retake|recovery) exam/), midterm = find(/evaluacion parcial/) || find(/midterm/), english = find(/examen de ingles/) || find(/english exam/);
    const gradesFinal = find(/entrega de calificaciones finales/) || find(/^final grades/), gradesRecovery = find(/entrega de calificaciones de examenes de recuperacion/) || find(/^(make-?up|resit|retake|recovery) (exam )?grades/), gradesPartial = find(/entrega de calificaciones del primer parcial/) || find(/^midterm grades/);
    const endOfActivities = find(/^fin de actividades academicas/) || find(/^end of academic activities/);
    const pick = (e) => (e ? { start: e.start, end: e.end, label: e.label } : null);
    return {
      periodStart: periodEvents[0]?.start || null, periodEnd: periodEvents.length > 1 ? periodEvents[periodEvents.length - 1].end : null,
      classesStart: classesStart?.start || null, classesEnd: lastDay?.end || null,
      midtermWindow: pick(midterm), midtermGrades: pick(gradesPartial), finalExams: pick(finals), finalGrades: pick(gradesFinal), recoveryExams: pick(recovery), recoveryGrades: pick(gradesRecovery), englishExam: pick(english), endOfActivities: pick(endOfActivities),
      holidays: ev.filter((e) => e.type === 'holiday').map((e) => ({ start: e.start, end: e.end, label: e.label }))
    };
  }

  /** Days (ISO) a holiday row covers. */
  function daysOf(e) { const out = []; for (let d = e.start; d <= e.end && out.length < 400; d = addDays(d, 1)) out.push(d); return out; }

  /** The holiday dates that fall on classes (inside the class period when known), as school-day cancellations. */
  function holidayDates(cal, { onlyWeekdays = true } = {}) {
    const u = understand(cal), out = [];
    for (const h of u.holidays) for (const d of daysOf(h)) {
      if (u.classesStart && d < u.classesStart) continue;
      if (u.classesEnd && d > u.classesEnd) continue;
      const wd = new Date(`${d}T12:00:00`).getDay();
      if (onlyWeekdays && (wd === 0 || wd === 6)) continue;
      out.push({ date: d, name: h.label });
    }
    return out;
  }

  /**
   * A preview of saving this calendar. It changes nothing.
   * @returns {{ ok: boolean, id: string, duplicates: string[], conflicts: string[], notes: string[], holidayCancellations: any[], understood: any }}
   */
  function preview(state, { code, events, source = '' }) {
    const notes = [], conflicts = [], duplicates = [];
    const id = String(code || '').trim().toUpperCase();
    if (!id) return { ok: false, id, duplicates, conflicts, notes: ['Give the calendar a code such as 2027SEM01.'], holidayCancellations: [], understood: null };
    const have = (state.academicCalendars || []).find((c) => c.id === id);
    if (have) duplicates.push(`A calendar ${id} is already saved (${have.events.length} rows, from ${have.source || 'unknown source'}). It is never overwritten; remove it first if you want to replace it.`);
    const seen = new Set();
    for (const e of events) { const k = `${e.start}|${e.end}|${plain(e.label)}`; if (seen.has(k)) duplicates.push(`Repeated row: ${e.start} ${e.label}`); seen.add(k); }
    const cal = { id, events: normalize(events, id) };
    const understood = understand(cal);
    if (!understood.periodStart || !understood.periodEnd) notes.push('The period start and end were not found; the semester dates will have to be typed by hand.');
    if (!understood.classesStart || !understood.classesEnd) notes.push('The first and last day of classes were not found.');
    if (understood.finalExams == null) notes.push('No final-exam window was found.');
    const low = events.filter((e) => e.confidence === 'low').length;
    if (low) notes.push(`${low} rows are low confidence (read from PDF text). Check them against the page.`);
    // Conflicts with the person's own existing events.
    const holidays = holidayDates(cal);
    const existing = (state.scheduleChanges || []).filter((c) => c.kind === 'holiday').map((c) => c.date);
    const fresh = holidays.filter((h) => !existing.includes(h.date));
    for (const t of state.tasks || []) if (t.due && !t.done && holidays.some((h) => h.date === t.due)) conflicts.push(`"${t.title}" is due ${t.due}, a university holiday.`);
    for (const t of state.tasks || []) if (t.due && !t.done && understood.finalExams && t.due >= understood.finalExams.start && t.due <= understood.finalExams.end) conflicts.push(`"${t.title}" is due ${t.due}, during the final exams.`);
    const overlap = (state.academicCalendars || []).filter((c) => c.id !== id && c.periodStart && understood.periodStart && c.periodStart <= (understood.periodEnd || '9') && (c.periodEnd || '9') >= understood.periodStart);
    for (const c of overlap) conflicts.push(`Its period overlaps the saved calendar ${c.id} (${c.periodStart} to ${c.periodEnd}).`);
    return { ok: !duplicates.some((d) => d.startsWith('A calendar')), id, duplicates, conflicts, notes, holidayCancellations: fresh, understood, rows: cal.events.length };
  }

  /**
   * Saves the calendar. Never overwrites, never creates tasks or reminders. Optionally records the university
   * holidays as school-day cancellations (kind "holiday", the app's existing mechanism) when the person agreed.
   * `done` lists labels (matched without accents or case) the person says are already complete: they are shown
   * as done and nothing more is asked about them.
   */
  function apply(state, { code, events, source = '', done = [], addHolidays = false, today = isoDay() }) {
    const p = preview(state, { code, events, source });
    if (!p.ok) return { ok: false, error: p.duplicates[0] || p.notes[0] };
    if (!Array.isArray(state.academicCalendars)) state.academicCalendars = [];
    const doneKeys = done.map(plain);
    const cal = { id: p.id, source, importedOn: today, periodStart: p.understood.periodStart, periodEnd: p.understood.periodEnd, ...p.understood && { understood: p.understood }, events: normalize(events, p.id) };
    cal.events = cal.events.map((e) => (doneKeys.some((k) => plain(e.label).includes(k)) ? { ...e, completed: true } : e));
    state.academicCalendars.push(cal);
    let added = 0;
    if (addHolidays) {
      if (!Array.isArray(state.scheduleChanges)) state.scheduleChanges = [];
      for (const h of p.holidayCancellations) { state.scheduleChanges.push({ id: `cal-${p.id}-${h.date}`, kind: 'holiday', date: h.date, name: h.name, calendarId: p.id }); added++; }
    }
    return { ok: true, calendar: cal, holidaysAdded: added };
  }

  /** The calendar as month grids and a date/label table, exactly as the source gave it. */
  function layout(cal) {
    const months = [], ev = cal.events || [];
    if (!ev.length) return { months, rows: [] };
    const first = ev.reduce((m, e) => (e.start < m ? e.start : m), ev[0].start).slice(0, 7), last = ev.reduce((m, e) => (e.end > m ? e.end : m), ev[0].end).slice(0, 7);
    const strength = { regular: 1, special: 2, 'classes-boundary': 3, period: 3, holiday: 4 };
    for (let [y, m] = first.split('-').map(Number); `${y}-${pad2(m)}` <= last; m === 12 ? (y++, m = 1) : m++) {
      const days = new Date(y, m, 0).getDate(), lead = new Date(`${y}-${pad2(m)}-01T12:00:00`).getDay(), cells = Array(lead).fill(null);
      for (let d = 1; d <= days; d++) {
        const date = `${y}-${pad2(m)}-${pad2(d)}`;
        const here = ev.filter((e) => e.start <= date && date <= e.end);
        const top = here.sort((a, b) => (strength[b.type] || 0) - (strength[a.type] || 0))[0];
        cells.push({ day: d, date, type: top ? top.type : null });
      }
      months.push({ title: `${MONTH_NAMES[m].toUpperCase()} ${y}`, cells });
    }
    const MON = ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const rows = ev.map((e) => {
      const s = { d: e.start.slice(8), m: +e.start.slice(5, 7) }, f = { d: e.end.slice(8), m: +e.end.slice(5, 7) };
      const dates = e.start === e.end ? `${s.d} ${MON[s.m]}` : s.m === f.m ? `${s.d}-${f.d} ${MON[s.m]}` : `${s.d}-${f.d} ${MON[s.m]}-${MON[f.m]}`;
      return { dates, label: e.label, type: e.type, completed: !!e.completed, start: e.start, end: e.end };
    });
    return { months, rows };
  }

  /** What is happening now, for the AI context and Home: factual, from verified calendar rows only. */
  function status(state, today = isoDay()) {
    const cals = state.academicCalendars || [];
    const cal = cals.find((c) => c.periodStart && c.periodStart <= today && today <= (c.periodEnd || '9')) || cals.filter((c) => c.periodStart > today).sort((a, b) => a.periodStart.localeCompare(b.periodStart))[0] || null;
    if (!cal) return null;
    const u = cal.understood || understand(cal), days = (d) => Math.round((new Date(`${d}T12:00:00`) - new Date(`${today}T12:00:00`)) / 86400000);
    const next = (cal.events || []).filter((e) => e.type !== 'regular' && !e.completed && e.end >= today).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 4).map((e) => ({ label: e.label, start: e.start, end: e.end, inDays: Math.max(0, days(e.start)) }));
    const phase = today < (u.classesStart || cal.periodStart) ? 'before classes' : today <= (u.classesEnd || cal.periodEnd) ? 'classes' : u.recoveryExams && today <= u.recoveryExams.end ? 'exams' : 'after classes';
    return { id: cal.id, phase, classesStart: u.classesStart, classesEnd: u.classesEnd, daysToClasses: u.classesStart ? days(u.classesStart) : null, next };
  }

  return { TYPES, TYPE_HINT, TYPE_LABEL, TYPE_COLOR, kindOf, parseSpan, fromTableRows, fromCsv, fromText, fromIcsEvents, fromPdfText, normalize, understand, holidayDates, preview, apply, layout, status };
});
