// Academic calendar import (src/renderer/calendar.js), checked against the real 2027SEM01 calendar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const K = require('../../src/renderer/calendar.js');
const csv = fs.readFileSync(path.join(__dirname, '../../calendars/sample-academic-calendar.csv'), 'utf8');

test('the real calendar reads without problems and keeps every label exactly', () => {
  const r = K.fromCsv(csv);
  assert.deepEqual(r.problems, []);
  assert.equal(r.events.length, 39);
  assert.ok(r.events.some((e) => e.label === 'Feriado: Carnaval / Feriado local'));
  assert.ok(r.events.some((e) => e.label === 'Entrega de Calificaciones de Exámenes de Recuperación'));
});

test('the app understands the semester from the labels', () => {
  const u = K.understand({ events: K.normalize(K.fromCsv(csv).events, '2027SEM01') });
  assert.equal(u.periodStart, '2027-01-04'); assert.equal(u.periodEnd, '2027-06-30');
  assert.equal(u.classesStart, '2027-02-15'); assert.equal(u.classesEnd, '2027-06-04');
  assert.deepEqual(u.finalExams && [u.finalExams.start, u.finalExams.end], ['2027-06-08', '2027-06-11']);
  assert.deepEqual(u.recoveryExams && [u.recoveryExams.start, u.recoveryExams.end], ['2027-06-16', '2027-06-17']);
  assert.equal(u.englishExam.start, '2027-06-07');
  assert.equal(u.holidays.length, 5);
});

test('table dates: ranges, two months, the New Year, and what is not a date', () => {
  const from = { year: 2026, month: 12 };
  assert.deepEqual(K.parseSpan('14-23 DIC', from), { start: '2026-12-14', end: '2026-12-23' });
  assert.deepEqual(K.parseSpan('14-23 DEC', { year: 2026, month: 12 }), { start: '2026-12-14', end: '2026-12-23' });
  assert.deepEqual(K.parseSpan('04 ENE', from), { start: '2027-01-04', end: '2027-01-04' });
  assert.deepEqual(K.parseSpan('28-12 ENE-FEB', from), { start: '2027-01-28', end: '2027-02-12' });
  assert.equal(K.parseSpan('31 FEB', from), null);
  assert.equal(K.parseSpan('soon', from), null);
  const t = K.fromText('11 DIC | Apertura de ficha socioeconómica\n14-23 DIC\tCompletar ficha socioeconómica\n04 ENE | Inicio del período 2027SEM01', { year: 2026, month: 12 });
  assert.deepEqual(t.events.map((e) => e.start), ['2026-12-11', '2026-12-14', '2027-01-04']);
  assert.equal(t.events[2].type, 'period');
});

test('bad CSV rows are reported, not guessed', () => {
  const r = K.fromCsv('start,end,label\n2027-02-30,2027-02-30,Imposible\n2027-03-02,2027-03-01,Al revés\n2027-03-03,,Bien');
  assert.equal(r.events.length, 1); assert.equal(r.problems.length, 2);
  assert.match(K.fromCsv('a,b\n1,2').problems[0], /needs at least/);
});

test('preview changes nothing; apply never creates tasks and never overwrites', () => {
  const state = { tasks: [{ id: 't', title: 'Lab', due: '2027-03-26', done: false }], scheduleChanges: [], academicCalendars: [] };
  const { events } = K.fromCsv(csv);
  const p = K.preview(state, { code: '2027SEM01', events });
  assert.equal(p.ok, true); assert.equal(state.academicCalendars.length, 0);
  assert.ok(p.conflicts.some((c) => /Lab.*holiday/.test(c)));
  assert.equal(p.holidayCancellations.length, 3);
  const r = K.apply(state, { code: '2027SEM01', events, source: 'x.pdf', done: ['socioeconómica'], addHolidays: true });
  assert.equal(r.ok, true); assert.equal(state.tasks.length, 1, 'no tasks created'); assert.equal(r.holidaysAdded, 3);
  assert.equal(state.academicCalendars[0].events.filter((e) => e.completed).length, 3, 'the three ficha rows are shown as done');
  assert.equal(K.apply(state, { code: '2027SEM01', events }).ok, false);
  assert.equal(state.academicCalendars.length, 1);
});

test('layout reproduces the table and shades the month grids', () => {
  const state = {}; K.apply(state, { code: '2027SEM01', events: K.fromCsv(csv).events });
  const lay = K.layout(state.academicCalendars[0]);
  assert.equal(lay.months.length, 7);
  assert.equal(lay.months[0].title, 'DECEMBER 2026');
  assert.deepEqual(lay.rows.slice(0, 5).map((r) => r.dates), ['11 DEC', '14-23 DEC', '04-08 JAN', '04 JAN', '28-12 JAN-FEB']);
  assert.equal(lay.rows.find((r) => r.label === 'Feriado: Viernes Santo').dates, '26 MAR');
});

test('PDF text is never trusted: unpairable text is reported, paired text is low confidence', () => {
  const bad = K.fromPdfText('11\nDIC\n14-23\nDIC\nApertura de ficha socioeconómica', { year: 2026, month: 12 });
  assert.equal(bad.events.length, 0); assert.match(bad.problems[0], /cannot be paired/);
  const ok = K.fromPdfText('11\nDIC\nApertura de ficha socioeconómica', { year: 2026, month: 12 });
  assert.equal(ok.events[0].confidence, 'low'); assert.equal(ok.needsReview, true);
});

test('status reports facts from the saved calendar only', () => {
  const state = {}; K.apply(state, { code: '2027SEM01', events: K.fromCsv(csv).events });
  const s = K.status(state, '2026-12-18');
  assert.equal(s.phase, 'before classes'); assert.equal(s.daysToClasses, 59);
  assert.equal(K.status({}, '2026-12-18'), null);
});

test('English labels are understood like the Spanish ones, and typed rows count by their type', () => {
  const en = 'start,end,label,type\n2027-01-04,2027-01-04,Start of period,period\n2027-02-15,2027-02-15,Classes start,classes-boundary\n2027-02-15,2027-02-16,Carnival,holiday\n2027-06-04,2027-06-04,Last day of classes,classes-boundary\n2027-06-08,2027-06-11,Final exams,special\n2027-06-30,2027-06-30,End of period,period\n';
  const r = K.fromCsv(en); assert.deepEqual(r.problems, []);
  const u = K.understand({ events: K.normalize(r.events, 'X') });
  assert.equal(u.periodStart, '2027-01-04'); assert.equal(u.periodEnd, '2027-06-30');
  assert.equal(u.classesStart, '2027-02-15'); assert.equal(u.classesEnd, '2027-06-04');
  assert.deepEqual(u.finalExams && [u.finalExams.start, u.finalExams.end], ['2027-06-08', '2027-06-11']);
  // no type column: the labels alone decide
  const noType = K.fromCsv('start,end,label\n2027-01-04,2027-01-04,Period start\n2027-02-15,2027-02-15,First day of classes\n2027-06-04,2027-06-04,End of classes\n2027-06-30,2027-06-30,Period end\n2027-04-02,2027-04-02,Public holiday: Good Friday\n');
  assert.deepEqual(noType.events.map((e) => e.type), ['period', 'classes-boundary', 'classes-boundary', 'period', 'holiday']);
  const v = K.understand({ events: K.normalize(noType.events, 'Y') });
  assert.equal(v.classesStart, '2027-02-15'); assert.equal(v.classesEnd, '2027-06-04'); assert.equal(v.holidays.length, 1);
});

test('the accepted CSV type values are listed for the UI hint', () => {
  assert.deepEqual(K.TYPES, ['period', 'special', 'holiday', 'regular', 'classes-boundary']);
  assert.match(K.TYPE_HINT, /period.*classes-boundary.*holiday.*regular.*special/s);
});
