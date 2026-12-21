// Class schedule reading and semester building (src/renderer/schedule.js) with made-up Spanish timetables.
process.env.TZ = 'Etc/GMT+5'; // these fixtures are written in this zone; the parser uses the system zone
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../../src/renderer/schedule.js');
const K = require('../../src/renderer/calendar.js');
const C = require('../../src/renderer/core.js');
const L = require('../../src/renderer/lifecycle.js');
const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures', n), 'utf8');
const calendarCsv = fs.readFileSync(path.join(__dirname, '../../calendars/sample-academic-calendar.csv'), 'utf8');
const csv = () => S.parseSchedule({ kind: 'csv', text: fx('timetable-sample.csv'), source: 'timetable.csv' });

test('weekdays: Spanish names, lists, ranges, abbreviations and letters', () => {
  assert.deepEqual(S.parseWeekdays('Lunes y Miércoles').map((d) => d.weekday), [0, 2]);
  assert.deepEqual(S.parseWeekdays('SÁBADO').map((d) => d.weekday), [5]);
  assert.deepEqual(S.parseWeekdays('Lun/Mié/Vie').map((d) => d.weekday), [0, 2, 4]);
  assert.deepEqual(S.parseWeekdays('lunes a viernes').map((d) => d.weekday), [0, 1, 2, 3, 4]);
  assert.equal(S.parseWeekdays('lunes a viernes')[0].confidence, 'medium');
  assert.deepEqual(S.parseWeekdays('L-X-V').map((d) => d.weekday), [0, 2, 4]);
  assert.deepEqual(S.parseWeekdays('banana'), []);
});

test('times: 24 h, 8h30, am/pm, ranges with a shared meridiem', () => {
  assert.equal(S.parseTime('08:00').time, '08:00'); assert.equal(S.parseTime('8h30').time, '08:30');
  assert.equal(S.parseTime('2:15 pm').time, '14:15'); assert.equal(S.parseTime('12 am').time, '00:00'); assert.equal(S.parseTime('12:30 PM').time, '12:30');
  assert.equal(S.parseTime('25:00'), null); assert.equal(S.parseTime('10:75'), null);
  assert.equal(S.parseTime('3:00').confidence, 'medium', 'a small hour with no am/pm is doubtful');
  assert.deepEqual(S.parseRange('de 08h00 a 10h00'), { start: '08:00', end: '10:00', confidence: 'high' });
  assert.deepEqual(S.parseRange('9 - 11 am'), { start: '09:00', end: '11:00', confidence: 'medium' });
  assert.equal(S.parseRange('1 pm - 3 pm').start, '13:00');
});

test('CSV (semicolons, accents): subjects, credits, instructors, rooms, kinds with confidence and sources', () => {
  const p = csv();
  assert.equal(p.summary.subjects, 4); assert.equal(p.classes.length, 7);
  const calc = p.subjects.find((s) => s.code.value === 'CSC2001');
  assert.equal(calc.name.value, 'Cálculo Vectorial'); assert.equal(calc.credits.value, 4); assert.equal(calc.instructors[0].value, 'Dra. Ana Ejemplo');
  assert.equal(calc.classIds.length, 3);
  const lab = p.classes.find((c) => c.kind.value === 'Lab');
  assert.equal(lab.weekday.value, 3); assert.equal(lab.start.value, '14:00'); assert.equal(lab.room.value, 'Lab. Electrónica');
  for (const c of p.classes) for (const f of [c.name, c.weekday, c.start, c.end]) { assert.ok(['high', 'medium', 'low'].includes(f.confidence)); assert.match(f.source, /timetable\.csv row \d+/); }
  assert.equal(p.needsReview.length, 0);
});

test('duplicates are kept once and overlaps are reported, not hidden', () => {
  const p = csv();
  assert.equal(p.problems.filter((x) => x.type === 'duplicate').length, 1);
  assert.equal(p.conflicts.length, 1);
  assert.match(p.conflicts[0].message, /Cálculo Vectorial.*Historia de la Ciencia.*Wednesday/);
});

test('.ics: weekly RRULE events become classes; local time is not shifted; UTC converts by -5 h', () => {
  const p = S.parseSchedule({ kind: 'ics', text: fx('timetable-sample.ics'), source: 'h.ics' });
  assert.equal(p.classes.length, 3);
  const [a, b, lab] = p.classes;
  assert.deepEqual([a.weekday.value, b.weekday.value], [0, 2]);
  assert.equal(a.start.value, '08:00'); assert.equal(a.end.value, '10:00');
  assert.equal(a.instructor.value, 'Dra. Ana Ejemplo'); assert.equal(a.credits.value, 4); assert.equal(a.code.value, 'CSC2001'); assert.equal(a.section.value, 'TE11');
  assert.equal(lab.start.value, '14:00', '19:00Z is 14:00 in UTC-5'); assert.equal(lab.weekday.value, 3); assert.equal(lab.kind.value, 'Lab');
  assert.ok(p.problems.some((x) => /Reunión única/.test(x.message)), 'a one-off event is not a class');
});

test('a late UTC time does not move the weekday the wrong way: 02:00Z Friday is Thursday 21:00 at UTC-5', () => {
  const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Taller Nocturno\nDTSTART:20270220T020000Z\nDTEND:20270220T030000Z\nRRULE:FREQ=WEEKLY\nEND:VEVENT\nEND:VCALENDAR';
  const c = S.parseSchedule({ kind: 'ics', text: ics }).classes[0];
  assert.equal(c.weekday.value, 4); assert.equal(c.start.value, '21:00'); // 2027-02-19 is a Friday
});

test('grid timetables (days across, hours down) merge consecutive slots; confidence is at most medium', () => {
  const p = S.parseSchedule({ kind: 'csv', text: fx('timetable-grid.csv') });
  const fisica = p.classes.filter((c) => c.name.value === 'Física Moderna');
  assert.deepEqual(fisica.map((c) => [c.weekday.value, c.start.value, c.end.value]), [[0, '07:00', '09:00'], [2, '07:00', '09:00']]);
  assert.equal(p.classes.find((c) => c.name.value === 'Álgebra Lineal' && c.weekday.value === 1).end.value, '10:00');
  assert.ok(p.classes.every((c) => c.name.confidence !== 'high'));
});

test('XLSX-derived rows work like CSV, with a title row above the header', () => {
  const rows = [['Timetable 2027SEM01', '', ''], ['Materia', 'Día', 'Inicio', 'Fin', 'Aula'], ['Química General', 'Martes', '8:00', '10:00', 'L-12'], ['', 'Jueves', '8:00', '10:00', 'L-12']];
  const p = S.parseSchedule({ kind: 'xlsx', rows, source: 'h.xlsx' });
  assert.equal(p.classes.length, 2); assert.equal(p.classes[1].name.value, 'Química General'); assert.equal(p.classes[1].name.confidence, 'medium', 'carried from the row above');
});

test('PDF text: found rows are low/medium and every one needs review', () => {
  const p = S.parseSchedule({ kind: 'pdf', text: fx('timetable-text.txt') });
  assert.equal(p.classes.length, 4);
  assert.ok(p.classes.every((c) => c.needsReview && c.name.confidence === 'low'));
  assert.equal(p.classes.find((c) => c.weekday.value === 4).start.value, '15:00');
  assert.ok(p.needsReview.every((n) => n.source && n.reason));
});

test('a real PDF table (text with tabs) is recovered at most "medium"', () => {
  const text = 'Código\tAsignatura\tDocente\tDía\tHora\tAula\nCSC2001\tCálculo Vectorial\tDra. Ana Ejemplo\tLunes\t08:00 - 10:00\tA-201';
  const p = S.parseSchedule({ kind: 'pdf', text, source: 'h.pdf' });
  assert.equal(p.classes.length, 1); assert.equal(p.classes[0].name.confidence, 'medium'); assert.equal(p.classes[0].start.confidence, 'medium');
});

test('an unreadable row is flagged (blocking) and correct() fixes it', () => {
  const text = 'Materia;Día;Hora\nÉtica Profesional;Lunes;a la tarde\nRedes;Martes;10:00 - 12:00';
  let p = S.parseSchedule({ kind: 'csv', text });
  assert.equal(p.classes.length, 2);
  const bad = p.classes.find((c) => c.name.value === 'Ética Profesional');
  assert.ok(bad.needsReview); assert.ok(p.needsReview.some((n) => n.classId === bad.id && n.field === 'start' && n.blocking));
  p = S.correct(p, { [bad.id]: { start: '15:00', end: '17:00' } });
  assert.equal(p.summary.blocking, 0); assert.equal(p.classes.find((c) => c.id === bad.id).start.source, 'corrected by you');
  assert.equal(S.correct(p, { [bad.id]: null }).classes.length, 1);
});

test('toSetup produces a setup file that core.setupRecords accepts; low rows are left out unless accepted', () => {
  const p = S.parseSchedule({ kind: 'pdf', text: fx('timetable-text.txt') });
  assert.equal(S.toSetup(p, { code: '2027SEM01' }).classes.length, 0);
  assert.equal(S.toSetup(p, { code: '2027SEM01' }).skipped.length, 4);
  const setup = S.toSetup(csv(), { code: '2027SEM01', term: { start: '2027-02-15', end: '2027-06-04' } });
  assert.equal(setup.studyflowSetup, 1);
  const rec = C.setupRecords(setup, { subjects: [], plans: [] });
  assert.deepEqual(rec.problems, []); assert.equal(rec.subjects.length, 4); assert.equal(rec.plans.length, 7);
  const calc = rec.subjects.find((s) => s.name === 'Cálculo Vectorial');
  assert.equal(calc.code, 'CSC2001'); assert.equal(calc.credits, 4); assert.ok(calc.aliases.includes('CSC2001'));
  const mon = rec.plans.find((x) => x.weekday === 0 && x.subjectId === calc.id);
  assert.equal(mon.date, '2027-02-15'); assert.equal(mon.duration, 2); assert.match(setup.classes[0].notes, /CSC2001 · TE11\. Instructors: Dra\. Ana Ejemplo/);
});

const baseState = () => {
  const cal = { id: '2027SEM01', source: 'x', events: K.normalize(K.fromCsv(calendarCsv).events, '2027SEM01') };
  return { schema: 1, subjects: [{ id: 'os', name: 'Operating Systems', semesterId: '2026SEM02' }], plans: [], tasks: [], sessions: [], settings: {}, semesters: [{ id: '2026SEM02', code: '2026SEM02', name: '2026 Semester 02', start: '2026-08-13', end: '2026-12-18', status: 'active', subjectIds: ['os'], results: {} }], academicCalendars: [cal], scheduleChanges: [], carryOver: [], modeLog: [], mode: 'academic' };
};

test('buildSemesterFromSchedule registers a NEW planned semester from the calendar, adds class-day holidays, and leaves the input untouched', () => {
  const state = baseState(), snap = JSON.stringify(state);
  const r = S.buildSemesterFromSchedule(state, { code: '2027SEM01', preview: csv() });
  assert.equal(r.ok, true, r.error);
  assert.equal(JSON.stringify(state), snap, 'input state not mutated');
  const sem = r.state.semesters.find((s) => s.id === '2027SEM01');
  assert.equal(sem.status, 'planned'); assert.equal(sem.start, '2027-01-04'); assert.equal(sem.classesStart, '2027-02-15'); assert.equal(sem.classesEnd, '2027-06-04'); assert.equal(sem.calendarId, '2027SEM01');
  assert.equal(r.report.subjectsAdded, 4); assert.equal(r.report.classesAdded, 7); assert.equal(r.report.created, true);
  const plans = r.state.plans;
  assert.ok(plans.every((p) => p.source === 'university-schedule' && p.repeatUntil === '2027-06-04' && p.semesterId === '2027SEM01'));
  assert.equal(plans.find((p) => p.weekday === 0).date, '2027-02-15');
  assert.ok(r.state.subjects.filter((s) => s.semesterId === '2027SEM01').every((s) => s.archived && s.plannedFor === '2027SEM01'), 'stored archived until activation');
  assert.ok(r.report.holidaysAdded > 0);
  const hol = r.state.scheduleChanges.filter((c) => c.kind === 'holiday');
  assert.ok(hol.every((h) => h.date >= '2027-02-15' && h.date <= '2027-06-04'));
  const days = new Set(plans.map((p) => p.weekday));
  assert.ok(hol.every((h) => days.has((new Date(`${h.date}T12:00:00Z`).getUTCDay() + 6) % 7)), 'only class days');
  assert.equal(C.validateState(r.state).ok, true);
});

test('into an existing empty planned semester it uses addToPlanned; a second run adds nothing (idempotent)', () => {
  const state = baseState();
  assert.equal(L.registerSemester(state, { code: '2027SEM01', start: '2027-01-04', end: '2027-06-30' }, { subjects: [], plans: [] }).ok, true);
  Object.assign(state.semesters[1], { classesStart: '2027-02-15', classesEnd: '2027-06-04', calendarId: '2027SEM01' });
  const first = S.buildSemesterFromSchedule(state, { code: '2027sem01', preview: csv() });
  assert.equal(first.ok, true, first.error); assert.equal(first.report.created, false); assert.equal(first.report.classesAdded, 7);
  const second = S.buildSemesterFromSchedule(first.state, { code: '2027SEM01', preview: csv() });
  assert.equal(second.ok, true); assert.equal(second.report.subjectsAdded, 0); assert.equal(second.report.classesAdded, 0); assert.equal(second.report.holidaysAdded, 0);
  assert.equal(second.state.plans.length, first.state.plans.length); assert.equal(second.state.scheduleChanges.length, first.state.scheduleChanges.length);
  assert.ok(second.report.skipped.length >= 4);
});

test('a retake gets its own record next to the failed one; ids never collide', () => {
  const state = baseState();
  const text = 'Materia;Día;Hora\nOperating Systems;Lunes;08:00 - 10:00';
  const r = S.buildSemesterFromSchedule(state, { code: '2027SEM01', preview: S.parseSchedule({ kind: 'csv', text }) });
  assert.equal(r.ok, true, r.error);
  const ids = r.state.subjects.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length); assert.equal(r.state.subjects.find((s) => s.id === 'os').semesterId, '2026SEM02');
  assert.equal(r.state.subjects.filter((s) => s.name === 'Operating Systems').length, 2);
});

test('low-confidence rows are skipped unless accepted; incomplete ones can never be accepted', () => {
  const state = baseState(), p = S.parseSchedule({ kind: 'pdf', text: fx('timetable-text.txt') });
  const none = S.buildSemesterFromSchedule(state, { code: '2027SEM01', preview: p });
  assert.equal(none.ok, false); assert.match(none.error, /No class could be registered/); assert.ok(none.report.skipped.length === 4);
  const ok = S.buildSemesterFromSchedule(state, { code: '2027SEM01', preview: p, accepted: [p.classes[0].id, p.classes[1].id] });
  assert.equal(ok.ok, true); assert.equal(ok.report.classesAdded, 2); assert.equal(ok.report.skipped.length, 2);
  const broken = S.parseSchedule({ kind: 'csv', text: 'Materia;Día;Hora\nRedes;Lunes;a la tarde' });
  assert.equal(S.buildSemesterFromSchedule(state, { code: '2027SEM01', preview: broken, accepted: 'all' }).ok, false);
});

test('failures change nothing: closed semester, bad code, no calendar and no dates, invalid result', () => {
  const state = baseState();
  assert.match(S.buildSemesterFromSchedule(state, { code: '<nope>', preview: csv() }).error, /short label/);
  assert.match(S.buildSemesterFromSchedule(state, { code: '2026SEM02', preview: (() => { state.semesters[0].status = 'closed'; return csv(); })() }).error, /closed/);
  const bare = { schema: 1, subjects: [], plans: [], semesters: [] };
  assert.match(S.buildSemesterFromSchedule(bare, { code: '2027SEM01', preview: csv() }).error, /dates are unknown/);
  const withDates = S.buildSemesterFromSchedule(bare, { code: '2027SEM01', preview: csv(), start: '2027-02-15', end: '2027-06-04' });
  assert.equal(withDates.ok, true); assert.equal(withDates.report.holidaysAdded, 0); assert.ok(withDates.report.warnings.some((w) => /No saved calendar/.test(w)));
  const wrongSchema = { ...baseState(), schema: 99 };
  assert.equal(S.buildSemesterFromSchedule(wrongSchema, { code: '2027SEM01', preview: csv() }).ok, true, 'uses the state\'s own schema number');
});

test('junk documents are refused with a plain sentence, never an object', () => {
  const garbage = Array.from({ length: 200 }, (_, i) => String.fromCharCode(i % 32 === 10 ? 11 : (i * 7) % 31 + 1) + (i % 5 ? '\uFFFD' : '')).join('');
  for (const [kind, text, re] of [
    ['csv', '', /empty/i], ['csv', '  \n \n', /empty/i], ['pdf', garbage, /not a (readable )?(text|schedule)/i], ['csv', garbage, /not a (readable )?(text|schedule)/i],
    ['ics', 'hello, this is not a calendar', /calendar file/i], ['ics', 'BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR', /no events|no classes/i],
  ]) {
    const p = S.parseSchedule({ kind, text });
    assert.equal(p.ok, false, kind + ' ' + text.slice(0, 10));
    assert.equal(typeof p.problems[0].message, 'string');
    assert.match(S.describeProblem(p.problems[0]), re);
  }
  assert.equal(S.describeProblem('plain'), 'plain');
});

test('plural helper: one row, two rows', () => {
  assert.equal(S.plural(1, 'weekly class'), '1 weekly class'); assert.equal(S.plural(2, 'weekly class'), '2 weekly classes'); assert.equal(S.plural(1, 'row'), '1 row'); assert.equal(S.plural(0, 'row'), '0 rows');
});
