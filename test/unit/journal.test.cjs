// The Day Journal and the other pure logic in src/renderer/core.js: the safety nets in parseJournal, the word
// readers, spoken time answers, the compact-confirmation rule, grade gaps, goals, spaced review, .ics and the bar.
process.env.TZ = 'Etc/GMT+5';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/renderer/core.js');

// Tuesday 2026-10-27 at UTC-5.
const at = (iso) => () => new Date(iso);
const SUBJECTS = [
  { id: 'physics', aliases: ['fisica', 'fisica ii', 'physics'], name: 'Physics II', short: 'Physics II', pass: 6, earned: 1.7, gradeMode: 'direct', target: 5 },
  { id: 'os', aliases: ['so', 'sistemas operativos', 'os'], name: 'Operating Systems', short: 'Operating Systems', pass: 6, earned: 2.6, gradeMode: 'direct', target: 3.25 },
  { id: 'networks', aliases: ['redes', 'networking'], name: 'Networks', short: 'Networks', pass: 6, earned: null, target: 2.25 },
  { id: 'agents', aliases: ['agentes', 'agents', 'agentes inteligentes', 'ai agents'], name: 'Intelligent Agents', short: 'Intelligent Agents', pass: 6, earned: null, target: 1.5 },
  { id: 'web', aliases: ['aplicaciones web', 'web apps', 'web'], name: 'Web Applications', short: 'Web Applications', pass: 6, earned: null, target: 1 },
  { id: 'database', aliases: ['bases de datos', 'bd', 'database'], name: 'Databases', short: 'Databases', pass: 6, earned: null, target: 1 }
];
// This student's own category list (Settings > Categories).
const STUDENT_CATEGORIES = ['Study', 'Class', 'University meeting', 'Student representation', 'Gym', 'Sleep', 'Meal', 'Break', 'Rest', 'Personal task', 'Social', 'Other'];
// The real timetable rows that matter for these tests (Monday = 0).
const klass = (sub, wd, time, hours, title, first) => ({ id: `term-${sub}-${wd}-${time.replace(':', '')}`, title, date: first, time, duration: hours, category: 'Class', subjectId: sub, sub: title.includes('Lab') ? 'Lab' : 'Lecture', recurrence: 'weekly', weekday: wd, repeatUntil: '2026-12-18', source: 'university-schedule' });
const PLANS = [
  klass('physics', 1, '09:00', 2, 'Physics II', '2026-08-18'),
  klass('physics', 1, '11:00', 2, 'Physics II · Lab', '2026-08-18'),
  klass('agents', 1, '17:00', 2, 'Intelligent Agents', '2026-08-18'),
  klass('web', 1, '15:00', 2, 'Web Applications', '2026-08-18'),
  klass('networks', 3, '11:00', 2, 'Networks', '2026-08-13')
];
function setup(now = '2026-10-27T21:00:00-05:00', extra = {}) {
  const state = { settings: { weeklyTarget: 13.5, dailyMaxStudyHours: 4, categories: STUDENT_CATEGORIES }, subjects: structuredClone(SUBJECTS), plans: structuredClone(PLANS), sessions: [], tasks: [], assessments: [], journals: [], scheduleChanges: [], ...extra };
  return { state, core: C.createCore({ getState: () => state, now: at(now) }) };
}
const answer = (over = {}) => JSON.stringify({ summary: '', mood: '', energy: 0, sleepHours: 0, activities: [], classes: [], cancellations: [], holidays: [], scheduled: [], unscheduled: [], tasks: [], learning: [], corrections: [], followUps: [], questions: [], ...over });

test('parseJournal: activities, attendance read from the words, a weekday task, a learning note', () => {
  const { core } = setup();
  const text = 'Went to physics at nine but skipped the lab because I was exhausted. Studied operating systems from 2 to 4 pm: I understood round robin but not MLFQ. I have to finish the networks lab report by Thursday.';
  const p = core.parseJournal(answer({
    activities: [{ category: 'Study', subject: 'Operating Systems', activity: 'Studied OS', start: '14:00', end: '16:00', notes: '', estimated: false }],
    classes: [{ subject: 'Physics II', start: '11:00', attended: true }], // the model got the lab wrong
    tasks: [{ title: 'Finish networks lab report', subject: 'Networks', due: '' }] // no date from the model: read from the words
  }), text, '2026-10-27');
  assert.equal(p.activities.length, 1);
  const lecture = p.classes.find((c) => c.start === '09:00'), lab = p.classes.find((c) => c.start === '11:00');
  assert.equal(lecture.attended, true);
  assert.equal(lab.attended, false, 'the words say the lab was skipped');
  assert.equal(p.tasks[0].due, '2026-10-29', 'Thursday after Tuesday');
  assert.deepEqual(p.learning, [{ subjectId: 'os', understood: 'round robin', struggled: 'MLFQ', review: 'MLFQ' }]);
  assert.match(p.summary, /Studied OS 14:00–16:00/);
  assert.match(p.summary, /Skipped Physics II 11:00–13:00/);
});

test('parseJournal: a plan said without a time is kept and asked about, never dropped', () => {
  const { core } = setup('2026-10-27T10:00:00-05:00');
  const p = core.parseJournal(answer(), "Later today I'm going to study databases.", '2026-10-27');
  assert.equal(p.scheduled.length, 1);
  assert.equal(p.scheduled[0].needsTime, true);
  assert.equal(p.scheduled[0].subjectId, 'database');
  assert.deepEqual(core.reviewReasons(p), ['a plan without a time']);
});

test('parseJournal: "12:20 to 1:35" said at 2:30 AM is the night that just passed, not the afternoon', () => {
  const { core } = setup('2026-10-27T02:30:00-05:00');
  const p = core.parseJournal(answer({ activities: [{ category: 'Study', subject: 'Physics II', activity: 'Physics', start: '12:20', end: '13:35', notes: '', estimated: false }] }), 'I studied physics from 12:20 to 1:35', '2026-10-27');
  assert.equal(p.activities[0].start, '00:20');
  assert.equal(p.activities[0].end, '01:35');
  assert.match(p.summary, /00:20–01:35/, 'the summary is built from the fields, so it agrees with them');
});

test('parseJournal: invented Break blocks and repeats are caught', () => {
  const { core, state } = setup();
  state.sessions.push({ id: 'x', category: 'Gym', activity: 'Gym', startedAt: '2026-10-27T18:00:00-05:00', endedAt: '2026-10-27T19:00:00-05:00' });
  const p = core.parseJournal(answer({ activities: [
    { category: 'Break', subject: '', activity: 'Break', start: '16:00', end: '17:00', notes: '', estimated: true },
    { category: 'Gym', subject: '', activity: 'Gym', start: '18:05', end: '19:00', notes: '', estimated: false }
  ] }), 'Went to the gym at 6.', '2026-10-27');
  assert.equal(p.activities.length, 1);
  assert.ok(p.activities[0].duplicate);
  assert.ok(core.reviewReasons(p).includes('possible repeat'));
});

test('reviewReasons: "gym tomorrow at 6" is clear enough for the short confirmation', () => {
  const { core } = setup('2026-10-27T10:00:00-05:00');
  const p = core.parseJournal(answer({ scheduled: [{ title: 'Gym', category: 'Gym', subject: '', date: '2026-10-28', start: '18:00', end: '', notes: '' }] }), "I'll go to the gym tomorrow at 6.", '2026-10-27');
  assert.deepEqual(core.reviewReasons(p), []);
  assert.equal(p.summary, 'Gym tomorrow 18:00');
  const vague = core.parseJournal(answer({ activities: [{ category: 'Study', subject: 'Web Applications', activity: 'Web homework', start: '19:00', end: '20:00', notes: '', estimated: true }] }), 'did a little web apps homework in the evening, maybe an hour', '2026-10-26');
  assert.deepEqual(core.reviewReasons(vague), ['estimated time']);
});

test('parseTimeAnswer: spoken answers to "what time?"', () => {
  const { core } = setup('2026-10-27T10:00:00-05:00');
  const today = '2026-10-27', later = '2026-10-29';
  assert.deepEqual(core.parseTimeAnswer('at 5', today), { start: '17:00', end: '18:00', estimatedEnd: true });
  assert.equal(core.parseTimeAnswer('5 pm', today).start, '17:00');
  assert.equal(core.parseTimeAnswer('17:30', today).start, '17:30');
  assert.deepEqual(core.parseTimeAnswer('from 4 to 6', today), { start: '16:00', end: '18:00' });
  assert.equal(core.parseTimeAnswer('a las cinco de la tarde', today).start, '17:00');
  assert.equal(core.parseTimeAnswer('A las 9.', later).start, '09:00');
  assert.equal(core.parseTimeAnswer('at 9', today).start, '21:00', '9 AM already passed today, so the evening');
  assert.equal(core.parseTimeAnswer('at noon', later).start, '12:00');
  assert.equal(core.parseTimeAnswer('ten thirty am', later).start, '10:30');
  assert.deepEqual(core.parseTimeAnswer('never mind', today), { skip: true });
  assert.equal(core.parseTimeAnswer('I studied for two hours with my friends', today), null);
  assert.equal(core.parseTimeAnswer('Went to the gym at 6 and then studied', today), null);
});

test('gradeGap: what is needed on the remaining confirmed weight', () => {
  const { core, state } = setup();
  const physics = state.subjects[0];
  assert.equal(core.gradeGap(physics).state, 'no-remaining');
  state.assessments.push({ id: 'a1', subjectId: 'physics', title: 'Final exam', weight: 40, weightConfirmed: true, points: null, due: '2026-12-10' });
  const g = core.gradeGap(physics);
  assert.equal(g.state, 'out-of-reach', '(6 - 1.7) / 0.4 = 10.75');
  state.assessments.push({ id: 'a2', subjectId: 'physics', title: 'Project', weight: 20, weightConfirmed: true, points: null, due: '2026-11-20' });
  const g2 = core.gradeGap(physics);
  assert.equal(g2.state, 'needed');
  assert.equal(g2.required.toFixed(2), '7.17');
  assert.equal(g2.next.title, 'Project');
  assert.match(g2.text, /You need 7\.2 \/ 10 on the remaining 60% to pass/);
  state.assessments.push({ id: 'a3', subjectId: 'physics', title: 'Unconfirmed', weight: 30, weightConfirmed: false, points: null });
  assert.equal(core.gradeGap(physics).weight, 60, 'unconfirmed weights never count');
});

test('goalProgress: goals measure themselves from the records', () => {
  const { core, state } = setup('2026-10-28T12:00:00-05:00');
  state.sessions.push({ id: 's', category: 'Study', subjectId: 'os', activity: 'OS', startedAt: '2026-10-27T14:00:00-05:00', endedAt: '2026-10-27T17:00:00-05:00', pauses: [] });
  const study = core.goalProgress({ metric: { kind: 'study-week', hours: 6 } });
  assert.equal(study.pct, 50);
  assert.match(study.detail, /3\.0 \/ 6 h/);
  const pass = core.goalProgress({ metric: { kind: 'subjects-passing' } });
  assert.match(pass.detail, /0 of 6 at the pass mark · 4 without grades yet/);
  state.tasks.push({ id: 't1', title: 'a', done: true, createdAt: '2026-10-28' }, { id: 't2', title: 'b', done: false, createdAt: '2026-10-28' });
  assert.equal(core.goalProgress({ metric: { kind: 'tasks-done' }, createdAt: '2026-10-01' }).pct, 50);
  assert.equal(core.goalProgress({ progress: 30 }).pct, 30);
});

test('spacedReviews and the .ics calendar', () => {
  const { core, state } = setup();
  const reviews = core.spacedReviews([{ subjectId: 'os', understood: 'round robin', struggled: 'mlfq', review: 'MLFQ' }], '2026-10-27');
  assert.deepEqual(reviews.map((r) => r.date), ['2026-10-28', '2026-10-30', '2026-11-03']);
  assert.equal(reviews[0].title, 'Review MLFQ');
  state.scheduleChanges.push({ id: 'c', kind: 'cancel', planId: 'term-networks-3-1100', date: '2026-10-29' });
  state.tasks.push({ id: 't', title: 'Lab report, networks', due: '2026-10-29', done: false });
  const ics = core.buildIcs({ stamp: new Date('2026-10-27T12:00:00Z') });
  assert.match(ics, /BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20261218T235959/);
  assert.match(ics, /EXDATE:20261029T110000/);
  assert.match(ics, /SUMMARY:Due: Lab report\\, networks/);
  assert.ok(ics.split('\r\n').every((l) => l.length <= 75));
});

test('barStatus: the running timer, else the next class', () => {
  const { core } = setup('2026-10-27T10:30:00-05:00');
  assert.deepEqual(core.barStatus(null).text, 'Now Physics II');
  const running = { activity: 'Physics study', status: 'running', startedAt: '2026-10-27T09:48:00-05:00', pauses: [] };
  assert.equal(core.barStatus(running).text, 'Physics study 0:42');
  const { core: late } = setup('2026-10-27T23:00:00-05:00');
  assert.equal(late.barStatus(null).text, 'Free');
});

test('categories come from Settings and unknown ones fall back', () => {
  const { core, state } = setup();
  state.settings.categories = ['Study', 'Gym', 'Other'];
  assert.deepEqual(core.journalSchema().properties.activities.items.properties.category.enum, ['Study', 'Gym', 'Other']);
  assert.equal(core.matchCategory('gym'), 'Gym');
  assert.equal(core.matchCategory('Alcohol'), 'Other');
});

test('parseJournal: a deadline the model also lists as a plan is not asked about, and its title loses the date', () => {
  const { core } = setup('2026-11-02T10:00:00-05:00');
  const text = 'I studied physics from 4 to 6 in the afternoon. I have to hand in the networks lab report on Thursday.';
  const p = core.parseJournal(answer({
    activities: [{ category: 'Study', subject: 'Physics II', activity: 'studied', start: '16:00', end: '18:00', notes: '', estimated: false }],
    unscheduled: [{ title: 'Hand in Networks lab report', category: 'Study', subject: 'Networks', date: '2026-11-08' }],
    tasks: [{ title: 'Hand in the networks lab report on Thursday', subject: 'Networks', due: '2026-11-05' }],
    questions: ['What time will you hand in the Networks lab report?']
  }), text, '2026-11-01');
  assert.equal(p.scheduled.length, 0);
  assert.deepEqual(p.questions, []);
  assert.equal(p.tasks[0].title, 'Hand in the networks lab report');
  assert.equal(p.tasks[0].due, '2026-11-05');
  assert.deepEqual(core.reviewReasons(p), ['new task to confirm'], 'a new task is always asked about (owner\'s rule), nothing else');
});

test('parseJournal: the same when only the word reader finds the task', () => {
  const { core } = setup('2026-11-02T10:00:00-05:00');
  const text = 'I studied physics from 4 to 6 in the afternoon. I have to hand in the networks lab report on Thursday.';
  const p = core.parseJournal(answer({ unscheduled: [{ title: 'Hand in Networks lab report', category: 'Study', subject: 'Networks', date: '2026-11-08' }], questions: ['What time will you hand in the Networks lab report?'] }), text, '2026-11-01');
  assert.equal(p.scheduled.length, 0);
  assert.deepEqual(p.questions, []);
  assert.equal(p.tasks[0].title, 'Hand in the networks lab report');
  assert.equal(p.tasks[0].due, '2026-11-05');
});

test('SF-040: an intention with no time is not logged as done, whatever time the model invents', () => {
  const HIST = { id: 'hist', aliases: ['history', 'historia'], name: 'History', short: 'History', pass: 6, earned: null, target: 2 };
  // the accuracy-test day, read on a later day (2026-11-17 journal, written that evening)
  let { core, state } = setup('2026-11-17T20:00:00-05:00'); state.subjects.push(HIST);
  const text = 'Did not go to history. Went running at 7am for 40 minutes. I will go to the library later to study history.';
  let p = core.parseJournal(answer({ activities: [
    { category: 'Gym', subject: '', activity: 'Running', start: '07:00', end: '07:40', notes: '', estimated: false },
    { category: 'Study', subject: 'History', activity: 'Study history at the library', start: '15:00', end: '17:00', notes: '', estimated: true }
  ] }), text, '2026-11-16');
  assert.deepEqual(p.activities.map((a) => a.activity), ['Running'], 'past day: the intention is dropped, the run is kept');
  // the same words on the same day: a plan to give a time to
  ({ core, state } = setup('2026-11-17T10:00:00-05:00')); state.subjects.push(HIST);
  p = core.parseJournal(answer({ activities: [{ category: 'Study', subject: 'History', activity: 'Study history at the library', start: '15:00', end: '17:00', notes: '', estimated: true }] }), text, '2026-11-17');
  assert.equal(p.activities.length, 0);
  assert.equal(p.scheduled.length, 1); assert.equal(p.scheduled[0].subjectId, 'hist');
  // Spanish, with a time said: the plan keeps it
  ({ core, state } = setup('2026-11-17T10:00:00-05:00')); state.subjects.push(HIST);
  p = core.parseJournal(answer({ activities: [{ category: 'Study', subject: 'Historia', activity: 'Estudiar historia', start: '16:00', end: '18:00', notes: '', estimated: false }] }), 'Hoy no fui a historia. Más tarde voy a estudiar historia a las 4.', '2026-11-17');
  assert.equal(p.activities.length, 0);
  assert.equal(p.scheduled[0].start, '16:00');
});

test('SF-040: done and partly-done activities stay activities', () => {
  const { core } = setup();
  const cases = [
    ['Studied physics from 2 to 4 and I will study more later.', 'Physics II', 'Physics', '14:00', '16:00'],
    ['Estudié física de 2 a 4, luego voy a descansar.', 'Physics II', 'Física', '14:00', '16:00'],
    ['I was going to skip it but I went to the gym from 6 to 7.', '', 'Gym', '06:00', '07:00'],
    ['Studied networks for an hour after lunch.', 'Networks', 'Networks', '13:00', '14:00']
  ];
  for (const [text, subject, activity, start, end] of cases) {
    const p = core.parseJournal(answer({ activities: [{ category: activity === 'Gym' ? 'Gym' : 'Study', subject, activity, start, end, notes: '', estimated: false }] }), text, '2026-10-27');
    assert.equal(p.activities.length, 1, text);
  }
});

test('SF-040: the real qwen2.5:7b answers for "library later" (scheduled at an invented 12:00) are not logged as done', () => {
  // Raw answers captured in qa-evidence/phase-g/acc-dump-040.log; journal written at 22:00 the same day.
  const HIST = { id: 'hist', aliases: ['history', 'historia'], name: 'History', short: 'History', pass: 6, earned: null, target: 2 };
  const histClass = klass('hist', 1, '10:00', 2, 'History', '2026-08-18');
  const days = [
    ['Did not go to history. Went running at 7am for 40 minutes. I will go to the library later to study history.', { title: 'Study', category: 'Study', subject: 'History', date: '2026-11-17', start: '12:00', end: '', notes: 'Going to the library later to study history.' }, 'Running'],
    ['No fui a historia. Salí a correr a las 7 de la mañana unos 40 minutos. Luego voy a ir a la biblioteca a estudiar historia.', { title: 'go to the library', category: 'Study', subject: 'History', date: '2026-11-17', start: '12:00', end: '', notes: '' }, 'ran']
  ];
  for (const [text, scheduled, run] of days) {
    const { core, state } = setup('2026-11-17T22:00:00-05:00'); state.subjects.push(HIST); state.plans.push(histClass);
    const p = core.parseJournal(answer({ activities: [{ category: 'Gym', subject: '', activity: run, start: '07:00', end: '07:40', notes: '', estimated: false }], classes: [{ subject: 'History', start: '10:00', attended: false }], scheduled: [scheduled] }), text, '2026-11-17');
    assert.deepEqual(p.activities.map((a) => a.activity), [run], text);
    assert.equal(p.classes.find((c) => c.subjectId === 'hist').attended, false, 'the later "go to ... history" is not attending the class');
    assert.ok(p.scheduled.some((x) => x.subjectId === 'hist' && x.needsTime), 'asked about instead');
  }
});

// ---- Smart deadlines: exams, quizzes and projects become tasks with a kind, a time and a priority; a deadline that is
// already saved is updated, never duplicated.
test('deadlines: "I have a quiz on Thursday at 10" is a high-priority quiz with its time, even when the model misses it', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00');
  const p = core.parseJournal(answer(), 'Long day. I have a networks quiz on Thursday at 10 about subnetting.', '2026-10-27');
  assert.equal(p.tasks.length, 1);
  const t = p.tasks[0];
  assert.deepEqual([t.kind, t.subjectId, t.due, t.time, t.priority], ['quiz', 'networks', '2026-10-29', '10:00', 'high']);
  assert.match(core.fieldSummary(p, '2026-10-27'), /Quiz: .*networks quiz/i);
});

test('deadlines: Spanish, and an exam the model put on the schedule becomes one task (no extra plan)', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00');
  const text = 'Tengo examen de redes el viernes a las 9.';
  let p = core.parseJournal(answer(), text, '2026-10-27');
  assert.deepEqual([p.tasks[0].kind, p.tasks[0].subjectId, p.tasks[0].due, p.tasks[0].time], ['exam', 'networks', '2026-10-30', '09:00']);
  p = core.parseJournal(answer({ scheduled: [{ title: 'Networks exam', category: 'Study', subject: 'Networks', date: '2026-10-30', start: '09:00', end: '11:00', notes: 'chapters 3-4' }] }), text, '2026-10-27');
  assert.equal(p.scheduled.length, 0);
  assert.equal(p.tasks.length, 1);
  assert.deepEqual([p.tasks[0].kind, p.tasks[0].due, p.tasks[0].time], ['exam', '2026-10-30', '09:00']);
});

test('deadlines: a saved deadline is updated (moved, more details, done), and a repeat adds nothing', () => {
  const saved = [{ id: 'mid', title: 'Physics II midterm', subjectId: 'physics', due: '2026-10-30', kind: 'exam', priority: 'high', done: false }, { id: 'rep', title: 'Networks lab report', subjectId: 'networks', due: '2026-10-29', kind: 'lab', done: false }];
  const { core } = setup('2026-10-27T21:00:00-05:00', { tasks: structuredClone(saved) });
  // the model refers to it by id
  let text = 'The physics midterm was moved to next Monday at 9, it covers chapters 5 and 6.';
  core.journalPrompt(text, '2026-10-27');
  let p = core.parseJournal(answer({ tasks: [{ title: 'Physics midterm', subject: 'Physics II', due: '2026-11-02', kind: 'exam', time: '09:00', priority: 'high', details: 'chapters 5 and 6', existing: 't2', status: 'open' }] }), text, '2026-10-27');
  assert.equal(p.tasks.length, 1);
  assert.equal(p.tasks[0].updateOf, 'mid');
  assert.deepEqual(p.tasks[0].changes, { due: '2026-11-02', time: '09:00', details: 'chapters 5 and 6' });
  assert.deepEqual(core.reviewReasons(p).includes('changes a saved task'), true);
  // no id from the model: same kind and subject, and the words say it moved
  p = core.parseJournal(answer({ tasks: [{ title: 'Exam', subject: 'Physics II', due: '2026-11-02', kind: 'exam', time: '', priority: 'high', details: '', existing: '', status: 'open' }] }), text, '2026-10-27');
  assert.equal(p.tasks[0].updateOf, 'mid');
  // said again with nothing new: dropped
  text = 'Reminder to self: physics midterm on Friday.';
  p = core.parseJournal(answer({ tasks: [{ title: 'Physics II midterm', subject: 'Physics II', due: '2026-10-30', kind: 'exam', time: '', priority: 'high', details: '', existing: '', status: 'open' }] }), text, '2026-10-27');
  assert.equal(p.tasks.length, 0);
  // done, only when the words say so
  text = 'I submitted the networks lab report today.';
  core.journalPrompt(text, '2026-10-27');
  p = core.parseJournal(answer({ tasks: [{ title: 'Networks lab report', subject: 'Networks', due: '', kind: 'lab', time: '', priority: 'normal', details: '', existing: 't1', status: 'done' }] }), text, '2026-10-27');
  assert.deepEqual(p.tasks[0].changes, { done: true });
  p = core.parseJournal(answer({ tasks: [{ title: 'Networks lab report', subject: 'Networks', due: '', kind: 'lab', time: '', priority: 'normal', details: '', existing: 't1', status: 'done' }] }), 'I worked on the networks lab report for an hour.', '2026-10-27');
  assert.equal(p.tasks.length, 0, 'the model said done; the words did not');
});

test('deadlines: "I have to test my app" is not a test; the prompt lists open deadlines with ids', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00', { tasks: [{ id: 'q', title: 'Networks quiz', subjectId: 'networks', due: '2026-10-29', time: '10:00', kind: 'quiz', priority: 'high', done: false }] });
  assert.deepEqual(core.eventsFromWords('I have to test my app tomorrow.', '2026-10-27'), []);
  const prompt = core.journalPrompt('hello there, nothing new', '2026-10-27');
  assert.match(prompt, /\[t1\] Quiz: Networks quiz \(Networks\) due 2026-10-29 10:00 · high priority/);
  assert.equal(core.timeIn('a las 3 de la tarde'), '15:00');
  assert.equal(core.timeIn('at 9am'), '09:00');
  assert.equal(core.timeIn('studied 40 minutes'), '');
});

test('deadlines: staged reminders, each sent once, only the latest after the app was closed', () => {
  const at = (iso) => new Date(iso);
  const quiz = { title: 'Networks quiz', due: '2026-10-30', time: '10:00', kind: 'quiz', priority: 'high', done: false };
  assert.equal(C.reminderStage(quiz, at('2026-10-26T09:00:00-05:00')), '');
  assert.equal(C.reminderStage(quiz, at('2026-10-27T09:00:00-05:00')), 'd3');
  assert.equal(C.reminderStage({ ...quiz, alerts: { d3: true } }, at('2026-10-28T09:00:00-05:00')), '');
  assert.equal(C.reminderStage({ ...quiz, alerts: { d3: true } }, at('2026-10-29T09:00:00-05:00')), 'd1');
  assert.equal(C.reminderStage({ ...quiz, alerts: { d3: true, d1: true } }, at('2026-10-30T06:00:00-05:00')), '', 'waits for the morning');
  assert.equal(C.reminderStage({ ...quiz, alerts: { d3: true, d1: true } }, at('2026-10-30T07:30:00-05:00')), 'd0');
  assert.equal(C.reminderStage({ ...quiz, alerts: {} }, at('2026-10-30T08:00:00-05:00')), 'd0', 'closed for days: only the latest');
  const report = { title: 'Lab report', due: '2026-10-30', kind: 'lab', priority: 'normal', done: false };
  assert.equal(C.reminderStage(report, at('2026-10-27T09:00:00-05:00')), '', 'no 3-day reminder for ordinary tasks');
  assert.equal(C.reminderStage(report, at('2026-10-29T09:00:00-05:00')), 'd1');
  assert.equal(C.reminderStage({ ...report, alertedAt: 'x' }, at('2026-10-29T09:00:00-05:00')), '', 'already reminded by an older version');
  assert.deepEqual(C.reminderText(quiz, 'd1', 'Networks'), { title: 'Quiz tomorrow at 10:00', body: 'Networks quiz (Networks)' });
});

test('"next Wednesday" said on a Tuesday is asked, not guessed; one a week away is not', () => {
  // 2026-10-27 is a Tuesday.
  const saved = [{ id: 'mid', title: 'Physics II midterm', subjectId: 'physics', due: '2026-10-30', kind: 'exam', priority: 'high', done: false }];
  const { core } = setup('2026-10-27T21:00:00-05:00', { tasks: structuredClone(saved) });
  let text = 'The physics midterm was moved to next Wednesday.';
  core.journalPrompt(text, '2026-10-27');
  let p = core.parseJournal(answer({ tasks: [{ title: 'Physics midterm', subject: 'Physics II', due: '2026-10-28', kind: 'exam', time: '', priority: 'high', details: '', existing: 't1', status: 'open' }] }), text, '2026-10-27');
  assert.deepEqual(p.tasks[0].askDate, { near: '2026-10-28', far: '2026-11-04', words: 'next wednesday' });
  assert.ok(core.reviewReasons(p).includes('which day?'), 'the short confirmation never skips the question');
  // Spanish, a new exam
  text = 'Tengo examen de redes el próximo miércoles.';
  p = core.parseJournal(answer(), text, '2026-10-27');
  assert.deepEqual([p.tasks[0].kind, p.tasks[0].askDate?.near, p.tasks[0].askDate?.far], ['exam', '2026-10-28', '2026-11-04']);
  // "next Tuesday" said on a Tuesday is a week away: no question
  p = core.parseJournal(answer(), 'I have a networks quiz next Tuesday.', '2026-10-27');
  assert.equal(p.tasks[0].askDate, undefined);
  // plain "Wednesday" is not asked
  p = core.parseJournal(answer(), 'I have a networks quiz on Wednesday.', '2026-10-27');
  assert.equal(p.tasks[0].askDate, undefined);
});

test('subjects: small typos match ("Netorks", "fisca II"), different words do not', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00');
  assert.equal(core.findSubject('Netorks')?.id, 'networks');
  assert.equal(core.findSubject('Operating Sistems')?.id, 'os');
  assert.equal(core.subjectIn('Lab oral defense tomorrow on Netorks')?.id, 'networks');
  assert.equal(core.subjectIn('physical activity at the gym'), null, '"physical" is not Physics');
  assert.equal(core.subjectIn('I went for a walk'), null);
  assert.equal(core.findSubject('Network')?.id, 'networks');
  // a typo'd presentation becomes a deadline of that subject
  const p = core.parseJournal(answer(), 'I have a lab oral defense tomorrow on Netorks.', '2026-10-27');
  assert.deepEqual([p.tasks[0]?.kind, p.tasks[0]?.subjectId, p.tasks[0]?.due], ['presentation', 'networks', '2026-10-28']);
});

test('deadlines are saved with their subject; a study deadline with none is asked', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00');
  // the model left the subject empty; the title names it with a typo
  let p = core.parseJournal(answer({ tasks: [{ title: 'Lab oral defense on Netorks', subject: '', due: '2026-10-28', kind: 'presentation', time: '', priority: 'high', details: '', existing: '', status: 'open' }] }), 'Lab oral defense tomorrow on Netorks.', '2026-10-27');
  assert.equal(p.tasks[0].subjectId, 'networks');
  assert.equal(p.tasks[0].askSubject, undefined);
  // nothing names a subject: asked
  p = core.parseJournal(answer({ tasks: [{ title: 'Oral defense', subject: '', due: '2026-10-28', kind: 'presentation', time: '', priority: 'high', details: '', existing: '', status: 'open' }] }), 'I have an oral defense tomorrow.', '2026-10-27');
  assert.equal(p.tasks[0].askSubject, true);
  assert.ok(core.reviewReasons(p).includes('which subject?'));
  // a personal commitment is not asked
  p = core.parseJournal(answer({ tasks: [{ title: 'Dentist appointment', subject: '', due: '2026-10-28', kind: 'commitment', time: '10:00', priority: 'normal', details: '', existing: '', status: 'open' }] }), 'Dentist appointment tomorrow at 10.', '2026-10-27');
  assert.equal(p.tasks[0].askSubject, undefined);
});




test('dates: a day table in the prompt; the model\'s "when" words decide, its date fills in when they name no day', () => {
  const { core } = setup('2026-11-15T16:00:00-05:00'); // Sunday, spoken today
  const prompt = core.journalPrompt('x', '2026-11-15');
  assert.match(prompt, /Day table \(look dates up here, do not calculate\): yesterday = 2026-11-14; today = 2026-11-15; tomorrow = 2026-11-16/);
  assert.match(prompt, /this Friday \/ coming Friday = 2026-11-20/);
  assert.match(prompt, /last Friday = 2026-11-13/);
  assert.match(core.journalSystem(), /look the date up in the "Day table"/);
  // the model's dates (from the table) are kept, item by item
  let p = core.parseJournal(answer({
    activities: [{ when: 'yesterday', date: '2026-11-14', category: 'Study', subject: 'Networks', activity: 'Studied networks', start: '14:00', end: '16:00', notes: '', estimated: false }],
    scheduled: [{ when: 'on Friday', title: 'Gym', category: 'Gym', subject: '', date: '2026-11-20', start: '08:00', end: '10:00', notes: '' }],
    holidays: [{ when: 'This Friday', date: '2026-11-20', name: '' }]
  }), 'Yesterday I studied networks from 2 to 4. This Friday is a holiday; I will go to the gym from 8 to 10 on Friday.', '2026-11-15');
  assert.deepEqual(p.activities.map((a) => [a.activity, a.date]), [['Studied networks', '2026-11-14']]);
  assert.ok(p.scheduled.some((x) => x.date === '2026-11-20' && x.start === '08:00'));
  assert.deepEqual(p.holidays.map((h) => h.date), ['2026-11-20']);
  assert.ok(core.reviewReasons(p).includes('schedule change'), 'a holiday always opens the review');
  // no date from the model: its "when" words are turned into one
  p = core.parseJournal(answer({ holidays: [{ when: 'This Friday', date: '', name: '' }] }), 'This Friday is a holiday.', '2026-11-15');
  assert.deepEqual(p.holidays.map((h) => h.date), ['2026-11-20']);
  // the date reader used for that fallback
  const d = (w, o) => core.dateInWords(w, '2026-11-15', o);
  assert.deepEqual([d('on Friday'), d('el viernes'), d('tomorrow'), d('mañana no hay clases'), d('estudié por la mañana'), d('pasado mañana'), d('the 20th'), d('el 20 de noviembre'), d('yesterday'), d('ayer'), d('last Friday'), d('Friday', { past: true }), d('nothing')],
    ['2026-11-20', '2026-11-20', '2026-11-16', '2026-11-16', '', '2026-11-17', '2026-11-20', '2026-11-20', '2026-11-14', '2026-11-14', '2026-11-13', '2026-11-13', '']);
});

test('the model copies "when" from context; the calendar resolves it even when the model\'s own date is wrong (real qwen2.5:7b case)', () => {
  const { core } = setup('2026-11-15T16:00:00-05:00'); // Sunday
  // captured: the model wrote when "this Friday" with date 2026-11-16 (tomorrow) for the holiday and the plans
  const text = 'This friday is holiday, no classes, until 13pm i will study physics II after gym from 8am to 10am on FRIDAY';
  const p = core.parseJournal(answer({ holidays: [{ when: 'this Friday', date: '2026-11-16', name: '' }], scheduled: [{ when: 'on FRIDAY', title: 'gym', category: 'Gym', subject: '', date: '2026-11-16', start: '08:00', end: '10:00', notes: '' }] }), text, '2026-11-15');
  assert.deepEqual(p.holidays.map((h) => h.date), ['2026-11-20']);
  assert.ok(p.scheduled.some((x) => x.title === 'gym' && x.date === '2026-11-20' && x.start === '08:00'));
  // done vs planned is the model's call: a done activity "on Friday" said on Sunday is last Friday
  const q = core.parseJournal(answer({ activities: [{ when: 'on Friday', date: '2026-11-20', category: 'Gym', subject: '', activity: 'Gym', start: '08:00', end: '10:00', notes: '', estimated: false }] }), 'On Friday I went to the gym from 8 to 10.', '2026-11-15');
  assert.deepEqual(q.activities.map((a) => a.date), ['2026-11-13']);
});

test('the journal AI reads how the day felt (mood, stress, feelings, concern), cleaned', () => {
  const { core } = setup('2026-10-27T21:00:00-05:00');
  const p = core.parseJournal(answer({ wellbeing: { mood: 2, stress: 9, emotions: ['anxious', 'Overwhelmed', 'bogus'], concern: false } }), 'Studied but my head was everywhere, I could not breathe before the exam.', '2026-10-27');
  assert.deepEqual(p.wellbeing, { mood: 2, stress: 0, emotions: ['anxious', 'overwhelmed'], concern: false });
  assert.ok(core.journalSchema().required.includes('wellbeing'));
  assert.match(core.journalSystem(), /concern: true when the words, read in context/);
});

test('reporting a task done never moves its due date (real case: "Hoy entregué el informe")', () => {
  const { core } = setup('2026-11-10T21:00:00-05:00', { tasks: [{ id: 'rep', title: 'Informe de química', subjectId: 'networks', due: '2026-11-12', kind: 'lab', done: false }] });
  const text = 'Hoy entregué el informe de química.';
  core.journalPrompt(text, '2026-11-10');
  const p = core.parseJournal(answer({ tasks: [{ when: 'Hoy', title: 'Informe de química', subject: 'Networks', due: '2026-11-10', kind: 'lab', time: '', priority: 'normal', details: 'Delivered', existing: 't1', status: 'done' }] }), text, '2026-11-10');
  assert.equal(p.tasks[0].changes.done, true);
  assert.equal(p.tasks[0].changes.due, undefined);
});

test('about you: facts, new projects, subjects and goals are proposed once, and the profile is context next time', () => {
  const { core, state } = setup('2026-11-15T16:00:00-05:00', { goals: [{ id: 'g', title: 'Pass Physics II', status: 'Active' }], profile: { facts: [{ id: 'f', text: 'I work at a café on weekends' }] } });
  const text = 'I am the president of the computer science club and we are organising a hackathon by March. I also take Linear Algebra now. I work at a café on weekends.';
  const p = core.parseJournal(answer({
    aboutMe: [{ fact: 'I am the president of the Computer Science Club', kind: 'role' }, { fact: 'I work at a cafe on weekends', kind: 'work' }],
    newProjects: [{ name: 'City Hackathon', kind: 'event', role: 'in charge of the web page and mobile app' }, { name: 'Physics II', kind: 'project', role: '' }, { name: 'City Hackathon hackathon', kind: 'event', role: 'dup' }],
    newSubjects: [{ name: 'Linear Algebra' }, { name: 'Physics II' }],
    goals: [{ title: 'Organise the club hackathon', area: 'CS Club', when: 'by March' }, { title: 'Pass Physics II', area: 'Physics II', when: '' }]
  }), text, '2026-11-15');
  assert.deepEqual(p.aboutMe.map((f) => f.fact), ['I am the president of the Computer Science Club'], 'the café fact is already known');
  assert.deepEqual(p.newProjects.map((a) => [a.name, a.kind, a.role]), [['City Hackathon', 'event', 'in charge of the web page and mobile app']], 'an existing subject and a repeat are left out');
  assert.deepEqual(p.newSubjects.map((n) => n.name), ['Linear Algebra'], 'Physics II already exists');
  assert.deepEqual(p.goals.map((g) => [g.title, g.due]), [['Organise the club hackathon', '2027-03-01']], 'an existing goal is not proposed again');
  assert.ok(core.reviewReasons(p).includes('about you'));
  assert.equal(core.dateInWords('I may go to the gym', '2026-11-15'), '', '"may" alone is not May');
  assert.equal(core.dateInWords('para marzo', '2026-11-15'), '2027-03-01');
  state.profile.facts.push({ id: 'f2', text: 'I am the president of the Computer Science Club' });
  assert.match(core.journalPrompt('x', '2026-11-15'), /About the person[^\n]*\n- I work at a café on weekends\n- I am the president of the Computer Science Club/);
  assert.match(core.journalPrompt('x', '2026-11-15'), /Their goals:\n- Pass Physics II/);
});

test('projects and organizations are tracked like subjects but never graded', () => {
  const { core } = setup('2026-11-15T16:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), { id: 'cf', name: 'City Hackathon', short: 'City Hackathon', aliases: [], kind: 'project', role: 'web page and app', earned: 1, pass: 6 }] });
  assert.equal(core.gradePoints(core.findSubject('City Hackathon')), null);
  assert.equal(core.gradeGap(core.findSubject('City Hackathon')).state, 'project');
  assert.match(core.journalSystem(), /City Hackathon/, 'the journal can link activities to it');
  assert.equal(core.subjectIn('worked on the city hackathon web page'), core.findSubject('City Hackathon'));
});

test('"right now I feel" reaches the AI for 12 hours (journal and Reflect)', () => {
  const W = require('../../src/renderer/wellbeing.js');
  const { core, state } = setup('2026-11-15T16:00:00-05:00', { feelingNow: { id: 'stressed', label: 'Stressed', at: '2026-11-15T14:00:00-05:00' } });
  assert.match(core.journalPrompt('x', '2026-11-15'), /Right now they say they feel: stressed \(said at 14:00\)/);
  state.feelingNow.at = '2026-11-14T22:00:00-05:00';
  assert.doesNotMatch(core.journalPrompt('x', '2026-11-15'), /Right now they say/, 'older than 12 hours: dropped');
  assert.match(W.reflectPrompt('hi', { date: '2026-11-15', feelingNow: 'Low' }), /Right now they say they feel: low\./);
});

test('"el club", "the hackathon": activities, plans and tasks link to the matching project', () => {
  const projects = [{ id: 'csc', name: 'Computer Science Club', short: 'Computer Science Club', aliases: [], kind: 'project', projectKind: 'club' }, { id: 'cf', name: 'City Hackathon', short: 'City Hackathon', aliases: [], kind: 'project', projectKind: 'event' }, { id: 'afu', name: 'AFU', short: 'AFU', aliases: [], kind: 'project', projectKind: 'organization' }];
  const { core } = setup('2026-11-15T19:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), ...projects] });
  const p = core.parseJournal(answer({
    activities: [{ when: 'hoy', category: 'Other', subject: '', activity: 'Conversatorio', start: '16:00', end: '18:00', notes: 'del club', estimated: false }],
    scheduled: [{ when: 'el viernes', title: 'Reunión de la asociación', category: 'Other', subject: '', date: '', start: '10:00', end: '11:00', notes: '' }],
    tasks: [{ when: '', title: 'Send the hackathon sponsors list', subject: '', due: '', kind: 'other', time: '', priority: 'normal', details: '', existing: '', status: 'open' }]
  }), 'Hoy organicé el conversatorio del club de 4 a 6. El viernes tengo reunión de la asociación a las 10. Tengo que enviar la lista de sponsors del hackathon.', '2026-11-15');
  assert.deepEqual(p.activities.map((a) => a.subjectId), ['csc']);
  assert.ok(p.scheduled.some((x) => x.subjectId === 'afu'));
  assert.equal(p.tasks[0]?.subjectId, 'cf');
  assert.match(core.journalSystem(), /my club/);
});

test('"the club" with no club project: the name comes from the facts and it is offered as a project', () => {
  const { core } = setup('2026-11-15T19:00:00-05:00', { profile: { facts: [{ text: 'I am the president of the Computer Science Club' }] } });
  const p = core.parseJournal(answer({ activities: [{ when: 'hoy', category: 'Other', subject: '', activity: 'Conversatorio', start: '16:00', end: '18:00', notes: '', estimated: false }] }), 'Hoy organizamos el conversatorio del club de 4 a 6.', '2026-11-15');
  assert.deepEqual(p.newProjects.map((x) => [x.name, x.kind, x.role]), [['Computer Science Club', 'club', 'president']]);
  const q = core.parseJournal(answer(), 'Studied networks for an hour.', '2026-11-15');
  assert.equal(q.newProjects.length, 0, 'no club in the words: nothing proposed');
});

test('CCC is the club, the hackathon is its own project: other names link, the hackathon wins over "club"', () => {
  const projects = [{ id: 'ccc', name: 'Computer Science Club', short: 'Computer Science Club', aliases: ['CCC', 'Club de Ciencias de la Computación'], kind: 'project', projectKind: 'club' }, { id: 'cf', name: 'City Hackathon', short: 'City Hackathon', aliases: [], kind: 'project', projectKind: 'event' }];
  const { core } = setup('2026-11-15T19:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), ...projects] });
  assert.equal(core.subjectIn('Reunión de la CCC a las 5')?.id, 'ccc');
  assert.equal(core.findSubject('club de ciencias de la computacion')?.id, 'ccc');
  assert.equal(core.projectRef('trabajé en el hackathon del club')?.id, 'cf', 'the hackathon wins over "club"');
  assert.equal(core.projectRef('el conversatorio del club')?.id, 'ccc');
  const p = core.parseJournal(answer({ newProjects: [{ name: 'Robotics Club', kind: 'club', role: 'member', aliases: ['RC', 'Robotics Club', 'Club de Robótica'] }] }), 'I also joined the robotics club.', '2026-11-15');
  assert.deepEqual(p.newProjects[0].aliases, ['RC', 'Club de Robótica']);
});

test('"didn\'t go to the gym today, erase that entry": the correction is about the gym, never another entry (real case)', () => {
  const t = (h) => new Date(`2026-11-16T${h}:00-05:00`).toISOString();
  const sessions = [{ id: 'hw', activity: 'Delivered homework', category: 'Study', startedAt: t('15:00'), endedAt: t('15:30') }, { id: 'gym', activity: 'Gym', category: 'Exercise', startedAt: t('07:00'), endedAt: t('08:00') }];
  const text = 'didnt go to the gym today, erase that entry, GYM';
  // 1. logged gym; the model picked the homework (s2 in time order is homework, s1 gym): retargeted to the gym
  let { core } = setup('2026-11-16T20:00:00-05:00', { sessions: structuredClone(sessions) });
  core.journalPrompt(text, '2026-11-16');
  let p = core.parseJournal(answer({ corrections: [{ target: 's2', action: 'remove', activity: '', start: '', end: '' }], questions: ['When did you finish your study session?'] }), text, '2026-11-16');
  assert.deepEqual(p.corrections.map((c) => [c.sessionId, c.action]), [['gym', 'remove']]);
  assert.deepEqual(p.questions, [], 'the unrelated question is dropped');
  // 2. the gym is a plan for today: removed as a plan
  ({ core } = setup('2026-11-16T20:00:00-05:00', { sessions: [structuredClone(sessions[0])], plans: [...structuredClone(PLANS), { id: 'gp', title: 'Gym', category: 'Gym', date: '2026-11-16', time: '18:00', duration: 1 }] }));
  const prompt = core.journalPrompt(text, '2026-11-16');
  assert.match(prompt, /Planned today and tomorrow[^\n]*\n- \[p1\] today 18:00 Gym: Gym/);
  p = core.parseJournal(answer({ corrections: [{ target: 's1', action: 'remove', activity: '', start: '', end: '' }] }), text, '2026-11-16');
  assert.deepEqual(p.corrections.map((c) => [c.planId, c.action, c.recurring]), [['gp', 'remove', false]]);
  // 3. nothing matches: nothing removed, asked
  ({ core } = setup('2026-11-16T20:00:00-05:00', { sessions: [structuredClone(sessions[0])] }));
  core.journalPrompt(text, '2026-11-16');
  p = core.parseJournal(answer({ corrections: [{ target: 's1', action: 'remove', activity: '', start: '', end: '' }] }), text, '2026-11-16');
  assert.equal(p.corrections.length, 0);
  assert.match(p.questions[0], /could not find the entry/);
});

test('habits & sports: "gimnasio", "corrí" and an exercise category land on the habit; never graded', () => {
  const habits = [{ id: 'gym', name: 'Gym', short: 'Gym', aliases: [], kind: 'project', projectKind: 'habit', timesPerWeek: 3 }, { id: 'run', name: 'Running', short: 'Running', aliases: [], kind: 'project', projectKind: 'habit' }];
  const { core } = setup('2026-11-16T20:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), ...habits] });
  assert.equal(core.habitRef('Fui al gimnasio de 7 a 8')?.id, 'gym');
  assert.equal(core.habitRef('corrí 5 km en la mañana')?.id, 'run');
  assert.equal(core.habitRef('I studied physics'), null);
  assert.equal(core.gradePoints(habits[0]), null);
  const p = core.parseJournal(answer({ activities: [{ when: 'hoy', date: '', category: 'Gym', subject: '', activity: 'Workout', start: '07:00', end: '08:00', notes: '', estimated: false }, { when: 'hoy', date: '', category: 'Study', subject: 'Physics II', activity: 'Studied physics', start: '10:00', end: '11:00', notes: '', estimated: false }] }), 'Fui al gimnasio de 7 a 8 y estudié física de 10 a 11.', '2026-11-16');
  assert.deepEqual(p.activities.map((a) => [a.activity, a.subjectId]), [['Workout', 'gym'], ['Studied physics', 'physics']]);
});

test('domains: every tracked thing has one, the prompt shows the tree, social items link, no false friends', () => {
  const items = [
    { id: 'ccc', name: 'Computer Science Club', short: 'Computer Science Club', aliases: ['CCC'], kind: 'project', projectKind: 'club' },
    { id: 'gym', name: 'Gym', short: 'Gym', aliases: [], kind: 'project', projectKind: 'habit' },
    { id: 'med', name: 'Meditation', short: 'Meditation', aliases: [], kind: 'project', projectKind: 'habit' },
    ...C.DEFAULT_ITEMS.map((it, k) => ({ id: `it${k}`, name: it.name, short: it.name, aliases: it.aliases, kind: 'project', projectKind: 'item', domain: it.domain }))
  ];
  const { core } = setup('2026-11-16T21:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), ...items] });
  assert.deepEqual(['physics', 'ccc', 'gym', 'med', 'it0'].map((id) => core.domainOf(core.findSubject(id))), ['academic', 'organizations', 'fitness', 'mental', 'social']);
  const sys = core.journalSystem();
  assert.match(sys, /Organizations: Computer Science Club \(also: CCC\)/);
  assert.match(sys, /Social: Birthdays[^\n]*Dating[^\n]*Night outs[^\n]*Drinking/);
  assert.match(sys, /Mental health: Meditation/);
  assert.equal(core.subjectIn('Fui al cumpleaños de Ana de 8 a 11')?.name, 'Birthdays');
  assert.equal(core.subjectIn('had some beers with friends')?.name, 'Drinking');
  assert.equal(core.subjectIn('estudié bases de datos')?.name, 'Databases', '"datos" is the course, not Dating');
  assert.notEqual(core.subjectIn('update the exam dates')?.name, 'Dating');
  assert.equal(core.domainOfCategory('Exercise'), 'fitness');
});

test('grades pasted from the university page: every course matched, codes ignored, comma decimals (sample table)', () => {
  const { core } = setup('2026-11-16T12:00:00-05:00', { subjects: [...structuredClone(SUBJECTS), { id: 'ccc', name: 'Computer Science Club', short: 'Computer Science Club', aliases: ['CCC'], kind: 'project', projectKind: 'club' }] });
  const table = `Nombre del curso\tCalificación
CA15-MA65-TA66 - BASES DE DATOS - 2026SEM02UNICA-A00009\t4,7
CA57 - APLICACIONES WEB - 2026SEM02UNICA-A00069\t4,2
PA - AGENTES INTELIGENTES - 2026SEM02UNICA-CSC-COM-1111-CA51-ELEC\t3,4
PA - REDES - 2026SEM02UNICA-CSC1023-CA20-LEC\t3,6
PA - SISTEMAS OPERATIVOS - 2026SEM02UNICA-CSC1021-CA16-LEC\t2,9
PE - FISICA II - 2026SEM02UNICA-CSC1002-TE11-LEC\t1,8`;
  assert.deepEqual(core.parseGradeTable(table).map((r) => [r.subjectId, r.value]), [['database', 4.7], ['web', 4.2], ['agents', 3.4], ['networks', 3.6], ['os', 2.9], ['physics', 1.8]]);
});
