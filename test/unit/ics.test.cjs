// SF-009: calendar import (RFC 5545 subset) and the repeats it creates.
process.env.TZ = 'Etc/GMT+5';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../src/renderer/core.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', f), 'utf8');
let n = 0; const newId = () => `p${++n}`;
const on = (plans, date) => C.createCore({ getState: () => ({ plans, scheduleChanges: [] }) }).plansOn(date).map((p) => `${p.title}@${p.allDay ? 'all-day' : p.time}`);

test('the audit file: an all-day event, a 10-day daily series at 03:00 UTC-5 from Madrid, and the UTC event at 10:00', () => {
  const { events, skipped } = C.parseIcs(read('qa-cal.ics'));
  assert.deepEqual(skipped, []);
  const r = C.icsPlans(events, [], { category: 'Meeting', newId });
  assert.equal(r.add.length, 3);
  const [utc, bday, daily] = r.add;
  assert.deepEqual([utc.date, utc.time, utc.duration, utc.recurrence], ['2026-11-12', '10:00', 1, null]);
  assert.deepEqual([bday.date, bday.allDay, bday.time, bday.duration], ['2026-11-13', true, '', 0]);
  assert.deepEqual([daily.date, daily.time, daily.duration, daily.recurrence, daily.repeatUntil], ['2026-11-16', '03:00', 0.5, 'daily', '2026-11-25']);
  const series = Array.from({ length: 12 }, (_, i) => C.addDays('2026-11-15', i)).filter((d) => on(r.add, d).some((x) => x.startsWith('Madrid')));
  assert.equal(series.length, 10);
  assert.ok(r.add.every((p) => p.category === 'Meeting'));
  // importing the same file again adds nothing
  const again = C.icsPlans(C.parseIcs(read('qa-cal.ics')).events, r.add, { newId });
  assert.deepEqual([again.add.length, again.update.length, again.same], [0, 0, 3]);
  // a changed event updates the plan that is already there
  const changed = C.icsPlans(C.parseIcs(read('qa-cal.ics').replace('20261112T150000Z', '20261112T170000Z')).events, r.add, { newId });
  assert.deepEqual([changed.add.length, changed.update.length], [0, 1]);
  assert.equal(changed.update[0].patch.time, '12:00');
});

test('weekly on two days with COUNT and EXDATE, an edited occurrence, every-2-months, cancelled and unsupported rules', () => {
  const { events, skipped } = C.parseIcs(read('hard-cal.ics'));
  assert.equal(events.find((e) => e.uid === 'lab@qa' && !e.recurrenceId).summary, 'Chem lab, section A');
  assert.equal(events[0].location, 'Room 4; north');
  assert.deepEqual(skipped.map((s) => s.summary), ['Cancelled talk', 'Anniversary dinner with a very long title that is folded across two lines']);
  assert.match(skipped[1].reason, /repeat rule not supported.*imported once/);
  const plans = C.icsPlans(events, [], { newId }).add;
  // COUNT=4 on Mon/Wed from Nov 2: Nov 2, 4 (excluded), 9 (moved to the 10th), 11
  const labDays = ['2026-11-02', '2026-11-04', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-16'].map((d) => [d, on(plans, d).filter((x) => x.startsWith('Chem')).join()]);
  assert.deepEqual(labDays, [['2026-11-02', 'Chem lab, section A@08:00'], ['2026-11-04', ''], ['2026-11-09', ''], ['2026-11-10', 'Chem lab (moved)@08:00'], ['2026-11-11', 'Chem lab, section A@08:00'], ['2026-11-16', '']]);
  // every two months on the 5th, 1.5 h, until May
  const club = plans.find((p) => p.title === 'Book club');
  assert.deepEqual([club.recurrence, club.interval, club.duration, club.repeatUntil], ['monthly', 2, 1.5, '2027-04-30']);
  assert.deepEqual(['2026-12-05', '2027-01-05', '2027-03-05', '2027-05-05'].map((d) => on(plans, d).some((x) => x.startsWith('Book'))), [false, true, true, false]);
  assert.ok(plans.some((p) => p.title.startsWith('Anniversary') && !p.recurrence));
});

test('the calendar export writes daily and monthly repeats, intervals and skipped dates back out', () => {
  const plans = C.icsPlans(C.parseIcs(read('hard-cal.ics')).events.concat(C.parseIcs(read('qa-cal.ics')).events), [], { newId }).add;
  const ics = C.createCore({ getState: () => ({ plans, tasks: [], scheduleChanges: [] }), now: () => new Date('2026-11-10T12:00:00Z') }).buildIcs();
  assert.match(ics, /RRULE:FREQ=DAILY;UNTIL=20261125T235959/);
  assert.match(ics, /RRULE:FREQ=MONTHLY;INTERVAL=2;UNTIL=20270430T235959/);
  assert.match(ics, /EXDATE:20261104T080000/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261113/);
  // and it reads back to the same schedule
  const back = C.icsPlans(C.parseIcs(ics).events, [], { newId }).add;
  for (const d of ['2026-11-11', '2026-11-13', '2026-11-20', '2027-01-05']) assert.deepEqual(on(back, d).sort(), on(plans, d).sort(), d);
});

test('SF-030: a repeating event from a zone that changes clocks keeps its own wall time on both sides', () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:m@x\r\nSUMMARY:Madrid\r\nDTSTART;TZID=Europe/Madrid:20261020T090000\r\nDTEND;TZID=Europe/Madrid:20261020T100000\r\nRRULE:FREQ=DAILY;COUNT=10\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const r = C.icsPlans(C.parseIcs(ics).events, [], { newId });
  // Madrid is UTC+2 until Oct 25, then UTC+1; UTC-5 has no DST: 02:00 before, 03:00 after.
  assert.deepEqual(r.add.map((p) => [p.date, p.time, p.repeatUntil]), [['2026-10-20', '02:00', '2026-10-24'], ['2026-10-25', '03:00', '2026-10-29']]);
  assert.deepEqual(['2026-10-24', '2026-10-25', '2026-10-29', '2026-10-30'].map((d) => on(r.add, d).join()), ['Madrid@02:00', 'Madrid@03:00', 'Madrid@03:00', '']);
  const again = C.icsPlans(C.parseIcs(ics).events, r.add, { newId });
  assert.deepEqual([again.add.length, again.update.length, again.same], [0, 0, 2], 'idempotent');
  // weekly on Mon/Wed, open-ended: still split at each change, last segment open
  const weekly = C.icsPlans(C.parseIcs(ics.replace('RRULE:FREQ=DAILY;COUNT=10', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE')).events, [], { newId }).add;
  assert.ok(weekly.length >= 4 && weekly.some((p) => p.repeatUntil === null));
  assert.equal(on(weekly, '2026-10-21').join(), 'Madrid@02:00');
  assert.equal(on(weekly, '2026-10-26').join(), 'Madrid@03:00');
});

test('a weekly plan whose start date is not on its weekday starts on the next one', () => {
  const plan = { id: 'w', title: 'Lab', date: '2026-08-17', time: '09:00', category: 'Class', recurrence: 'weekly', weekday: 3, repeatUntil: '2026-09-30' }; // Monday start, Thursday class
  const days = ['2026-08-17', '2026-08-20', '2026-08-27', '2026-08-24', '2026-09-03'].map((d) => [d, on([plan], d).length]);
  assert.deepEqual(days, [['2026-08-17', 0], ['2026-08-20', 1], ['2026-08-27', 1], ['2026-08-24', 0], ['2026-09-03', 1]]);
  const fortnight = { ...plan, interval: 2 };
  assert.deepEqual(['2026-08-20', '2026-08-27', '2026-09-03'].map((d) => on([fortnight], d).length), [1, 0, 1]);
});
