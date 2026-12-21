// SF-008: checks on hand-entered values.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/renderer/core.js');

const NOW = new Date('2026-11-10T20:00:00Z');
test('entryCheck refuses impossible entries and asks about long or future ones', () => {
  const at = (iso) => new Date(iso);
  assert.match(C.entryCheck(at('2026-11-10T15:00Z'), at('2026-11-10T14:00Z'), NOW).error, /end must be after/);
  assert.match(C.entryCheck(at('2026-11-10T15:00Z'), at('2026-11-10T15:00Z'), NOW).error, /end must be after/);
  assert.match(C.entryCheck(at('2026-11-10T15:00Z'), at('2027-11-10T14:00Z'), NOW).error, /at most 7 days/);
  assert.match(C.entryCheck(at('2028-01-01T10:00Z'), at('2028-01-01T11:00Z'), NOW).error, /more than a year away/);
  assert.match(C.entryCheck(new Date('x'), at('2026-11-10T15:00Z'), NOW).error, /start date/);
  assert.deepEqual(C.entryCheck(at('2026-11-10T13:00Z'), at('2026-11-10T15:00Z'), NOW).confirm, []);
  assert.deepEqual(C.entryCheck(at('2026-11-10T00:00Z'), at('2026-11-10T18:00Z'), NOW).confirm, ['It lasts 18 hours.']);
  assert.deepEqual(C.entryCheck(at('2027-01-01T10:00Z'), at('2027-01-01T11:00Z'), NOW).confirm, ['It is in the future.']);
  assert.deepEqual(C.entryCheck(at('2026-11-10T19:00Z'), at('2026-11-10T21:00Z'), NOW).confirm, ['It ends in the future.']);
});

test('confirmedWeight adds only confirmed numeric weights of one subject, leaving the edited one out', () => {
  const list = [{ id: 'a', subjectId: 's', weight: 60, weightConfirmed: true }, { id: 'b', subjectId: 's', weight: 30, weightConfirmed: false }, { id: 'c', subjectId: 's', weight: null, weightConfirmed: true }, { id: 'd', subjectId: 't', weight: 50, weightConfirmed: true }, { id: 'e', subjectId: 's', weight: 25, weightConfirmed: true }];
  assert.equal(C.confirmedWeight(list, 's'), 85);
  assert.equal(C.confirmedWeight(list, 's', 'a'), 25);
});

test('SF-023: CSV cells that a spreadsheet would run as formulas stay text', () => {
  assert.equal(C.csvCell('=HYPERLINK("http://x","click")'), `"'=HYPERLINK(""http://x"",""click"")"`);
  for (const lead of ['=', '+', '-', '@', '\t', '\r']) assert.ok(C.csvCell(`${lead}1+1`).startsWith(`"'${lead}`), JSON.stringify(lead));
  assert.equal(C.csvCell('Study'), '"Study"');
  assert.equal(C.csvCell(null), '""');
  assert.equal(C.csvCell(1.5), '"1.5"');
  assert.equal(C.csvCell('a, "b"'), '"a, ""b"""');
  assert.equal(C.toCsv([['a', '=b'], ['c', 'd']]), `"a","'=b"\r\n"c","d"`);
});

test('overlapping commitments are found by time; untimed ones and back-to-back ones are not overlaps', () => {
  const day = [{ title: 'Calculus', time: '09:00', duration: 1.5 }, { title: 'Lunch', time: '12:00', duration: 1 }, { title: 'Read', time: 'Flexible', duration: 1 }];
  assert.deepEqual(C.findOverlaps(day, { time: '09:30', duration: 2 }).map((x) => x.title), ['Calculus']);
  assert.deepEqual(C.findOverlaps(day, { time: '10:30', duration: 1.5 }).map((x) => x.title), []);
  assert.deepEqual(C.findOverlaps(day, { time: '08:00', duration: 5 }).map((x) => x.title), ['Calculus', 'Lunch']);
  assert.deepEqual(C.findOverlaps(day, { time: 'Flexible', duration: 1 }), []);
});

test('a goal date in the past is refused, today and later are fine, empty is fine', () => {
  assert.equal(C.goalDueProblem('', '2026-12-19'), ''); assert.equal(C.goalDueProblem('2026-12-19', '2026-12-19'), ''); assert.equal(C.goalDueProblem('2027-01-01', '2026-12-19'), '');
  assert.match(C.goalDueProblem('2020-01-01', '2026-12-19'), /2020.*already passed/);
  assert.match(C.goalDueProblem('banana', '2026-12-19'), /valid date/);
});
