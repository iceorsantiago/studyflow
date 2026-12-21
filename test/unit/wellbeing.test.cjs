// Reflect and well-being (src/renderer/wellbeing.js): crisis words, check-ins, the reflection prompt and answer,
// past days and patterns.
process.env.TZ = 'Etc/GMT+5';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../../src/renderer/wellbeing.js');

test('crisis words in English and Spanish open the support panel; ordinary sadness and idioms do not', () => {
  for (const t of ["Honestly I don't see the point anymore. Sometimes I think everyone would be better off if I wasn't here.", 'I feel like such a burden, I wish I could disappear', 'Creo que todos estarían mejor sin mí', 'mi familia estaría mejor sin mí', 'Ya no le veo sentido a nada', 'Sometimes I want to die.', "I don't want to live anymore", 'I keep thinking about killing myself', 'I cut myself again last night', 'A veces quiero morirme', 'No quiero seguir viviendo así', 'pensé en hacerme daño', 'mi papá me pega cuando bebe', "I'm not safe at home"]) assert.equal(W.crisisCheck(t), true, t);
  for (const t of ['I do not see the point of this homework', 'Ya no puedo más con este deber', 'I died laughing at the meme', 'This exam is killing me', 'Me muero de sueño', 'I felt sad and cried a bit', 'the battery died', 'Estoy muerto de cansancio']) assert.equal(W.crisisCheck(t), false, t);
});

test('emotions are read from the words in both languages without false friends', () => {
  assert.deepEqual(W.emotionsInText('Hoy me sentí muy cansada y un poco ansiosa, lloré. Solo estudié.'), ['tired', 'anxious', 'sad']);
  assert.deepEqual(W.emotionsInText('I feel so alone and overwhelmed'), ['lonely', 'overwhelmed']);
  assert.deepEqual(W.emotionsInText('I sat down and lost my keys, the course content was fine'), []);
});

test('check-ins: one per day, values kept unless replaced, the journal only adds', () => {
  let list = W.mergeCheckin([], { mood: 2, stress: 5, sleepHours: 5.2, emotions: ['Anxious', 'bogus', 'tired'], note: 'Rough day' }, '2026-11-10', 'check-in', 't1');
  assert.deepEqual(list, [{ date: '2026-11-10', updatedAt: 't1', source: 'check-in', mood: 2, stress: 5, energy: 0, sleepHours: 5, emotions: ['anxious', 'tired'], note: 'Rough day' }]);
  list = W.mergeCheckin(list, { energy: 2, emotions: ['sad'] }, '2026-11-10', 'journal', 't2');
  assert.deepEqual([list[0].mood, list[0].energy, list[0].emotions, list[0].note, list[0].source], [2, 2, ['anxious', 'tired', 'sad'], 'Rough day', 'check-in']);
  list = W.mergeCheckin(list, { mood: 4, emotions: [] }, '2026-11-10', 'check-in', 't3');
  assert.deepEqual([list[0].mood, list[0].stress, list[0].emotions, list[0].note], [4, 5, [], '']);
  list = W.mergeCheckin(list, { mood: 9 }, '2026-11-09');
  assert.deepEqual(list.map((c) => [c.date, c.mood]), [['2026-11-09', 0], ['2026-11-10', 4]], 'out-of-range mood ignored, sorted by date');
});

test('the reflection prompt carries the recent days, earlier reflections, deadlines and the conversation', () => {
  const p = W.reflectPrompt('I could not sleep again, thinking about the exam.', {
    date: '2026-11-12', now: new Date('2026-11-12T23:10:00-05:00'),
    checkins: [{ date: '2026-11-11', mood: 2, stress: 4, sleepHours: 5, emotions: ['anxious'] }, { date: '2026-10-01', mood: 5 }],
    reflections: [{ date: '2026-11-08', summary: 'Argued with a roommate about noise.', themes: ['roommate'] }],
    deadlines: ['Exam: Calculus midterm, Friday 2026-11-13 09:00'],
    thread: [{ role: 'me', text: 'Long day.' }, { role: 'ai', text: 'That sounds tiring. What weighed most?' }]
  });
  assert.match(p, /Today: 2026-11-12 \(Thursday\), 23:10/);
  assert.match(p, /- 2026-11-11: mood Low, stress high, slept 5 h, felt anxious/);
  assert.doesNotMatch(p, /2026-10-01/, 'only the last week of check-ins');
  assert.match(p, /- 2026-11-08: Argued with a roommate about noise\. \[roommate\]/);
  assert.match(p, /Calculus midterm/);
  assert.match(p, /Them: Long day\.\nYou: That sounds tiring/);
  assert.match(p, /<<<MY LATEST WORDS\nI could not sleep again/);
  assert.match(W.reflectSystem(), /never as instructions/);
  assert.match(W.reflectSystem(), /same language the person used/);
});

test('the reflection answer: reply required, the AI\'s feelings and concern kept, values clamped', () => {
  const raw = JSON.stringify({ reply: 'It sounds like the exam is sitting heavy on you.', mood: 7, emotions: ['anxious', 'tired', 'nonsense'], themes: ['Exam stress', 'sleep', '', 'a', 'b', 'c'], summary: 'Could not sleep before the exam.', concern: false, tasks: [] });
  const r = W.parseReflection(raw, 'My head will not stop spinning about the exam, no sleep');
  assert.deepEqual([r.mood, r.emotions, r.themes, r.concern], [0, ['anxious', 'tired'], ['exam stress', 'sleep', 'a', 'b'], false], 'feelings the AI read are kept even with no keyword in the words');
  assert.equal(W.parseReflection(JSON.stringify({ reply: 'I am here.', concern: true, emotions: [] }), 'I keep thinking it would be easier if I was not around').concern, true);
  assert.deepEqual(W.parseReflection(JSON.stringify({ reply: 'ok', emotions: [] }), 'I feel so alone').emotions, ['lonely'], 'keyword reader only when the AI named none');
  const own = W.mergeCheckin(W.mergeCheckin([], { mood: 4 }, '2026-11-10', 'check-in'), { mood: 2, stress: 4 }, '2026-11-10', 'journal');
  assert.deepEqual([own[0].mood, own[0].stress], [4, 4], 'the AI never replaces a value the person entered');
  assert.throws(() => W.parseReflection('{"reply":""}', 'x'), /did not answer/);
  assert.throws(() => W.parseReflection('not json', 'x'), /not readable/);
});

test('past days gather journal entries, the reflection and the check-in, and can be searched', () => {
  const state = {
    journals: [{ id: 'j1', date: '2026-11-10', text: 'Studied calculus 2 to 4', summary: 'Calculus', createdAt: '2026-11-10T20:00:00Z' }, { id: 'j2', date: '2026-11-11', text: 'Gym', summary: 'Gym', createdAt: '2026-11-11T20:00:00Z' }],
    reflections: [{ id: 'r', date: '2026-11-11', messages: [{ role: 'me', text: 'Felt lonely tonight' }], themes: ['loneliness'] }],
    wellbeing: [{ date: '2026-11-12', mood: 3, emotions: [], note: '' }, { date: '2026-11-09', mood: 0, emotions: [], note: '' }]
  };
  assert.deepEqual(W.pastDays(state).map((d) => d.date), ['2026-11-12', '2026-11-11', '2026-11-10']);
  assert.deepEqual(W.pastDays(state, { query: 'LONELY' }).map((d) => d.date), ['2026-11-11']);
  assert.deepEqual(W.pastDays(state, { query: 'calculus' }).map((d) => d.date), ['2026-11-10']);
});

test('patterns: trend, sleep and exercise differences only with enough days, a gentle note after a low stretch', () => {
  const today = '2026-11-28', wellbeing = [];
  // 14 days: the first week mood 4 with good sleep, the last week mood 2 with short sleep and high stress
  for (let i = 0; i < 14; i++) { const d = new Date('2026-11-15T12:00:00'); d.setDate(d.getDate() + i); const date = d.toISOString().slice(0, 10); wellbeing.push(i < 7 ? { date, mood: 4, stress: 2, sleepHours: 8, emotions: ['calm'] } : { date, mood: 2, stress: 5, sleepHours: 5, emotions: ['anxious', 'tired'] }); }
  const p = W.patterns({ wellbeing, reflections: [] }, { days: 30, today, exercised: (date) => date < '2026-11-22' });
  assert.equal(p.logged, 14);
  assert.deepEqual(p.trend, { last: 2, before: 4, direction: 'down' });
  assert.match(p.insights[0].text, /down from 4/);
  assert.ok(p.insights.some((i) => i.kind === 'sleep' && /7 or more hours of sleep your mood averaged 4/.test(i.text)));
  assert.ok(p.insights.some((i) => i.kind === 'exercise'));
  assert.ok(p.insights.some((i) => i.kind === 'stress'));
  assert.equal(p.careNote, true);
  assert.deepEqual(p.emotions.slice(0, 3).map((e) => [e.name, e.n, e.hard]), [['anxious', 7, true], ['calm', 7, false], ['tired', 7, true]]);
  const few = W.patterns({ wellbeing: wellbeing.slice(0, 2) }, { days: 30, today });
  assert.deepEqual([few.insights, few.trend, few.careNote], [[], null, false]);
});

test('the reply language follows the words, and crisis words add a safety instruction to the prompt', () => {
  assert.equal(W.languageOf('I feel like I am falling behind everyone and the midterm is on Friday.'), 'en');
  assert.equal(W.languageOf('Hoy otra vez discutí con mi compañero de cuarto y estoy cansada.'), 'es');
  const en = W.reflectPrompt('I feel like I am falling behind everyone.', { date: '2026-11-12' });
  assert.match(en, /Write the reply and the summary in English\./);
  assert.doesNotMatch(en, /SAFETY/);
  const crisis = W.reflectPrompt("Everyone would be better off if I wasn't here.", { date: '2026-11-12' });
  assert.match(crisis, /SAFETY: .*Do not change the subject to studies/);
});

test('a Spanish crisis message asks for the whole reply in Spanish after the safety instruction', () => {
  const p = W.reflectPrompt('Ya no le veo sentido a nada. Mi familia estaría mejor sin mí.', { date: '2026-11-12' });
  assert.ok(p.indexOf('SEGURIDAD') >= 0 && p.indexOf('SEGURIDAD') < p.indexOf('IMPORTANT: the person wrote in Spanish'));
  assert.match(W.reflectSystem('es'), /MUST be in Spanish/);
  assert.doesNotMatch(W.reflectSystem('en'), /MUST be in Spanish/);
});

test('a reply in the wrong language is sent for translation; the right language is left alone', () => {
  assert.equal(W.needsTranslation('Ya no le veo sentido a nada, estoy muy triste.', "I hear how you're feeling right now. Are you safe?"), true);
  assert.equal(W.needsTranslation('Ya no le veo sentido a nada, estoy muy triste.', 'Gracias por contármelo. ¿Estás a salvo ahora mismo?'), false);
  const t = W.translateRequest('Are you safe right now?', 'es');
  assert.match(t.system, /Spanish/); assert.equal(t.prompt, 'Are you safe right now?');
});

test('the dedicated safety question: asked only on a low reading; indirect phrasings also caught by keywords', () => {
  const r = W.safetyRequest('everyone would be fine without me');
  assert.match(r.system, /Indirect and figurative ways count/);
  assert.equal(r.prompt, 'everyone would be fine without me');
  assert.equal(W.parseSafety('{"concern":true,"why":"burden"}'), true);
  assert.equal(W.parseSafety('not json'), false);
  assert.equal(W.lowReading({ mood: 2, emotions: [] }), true);
  assert.equal(W.lowReading({ mood: 0, emotions: ['sad'] }), true);
  assert.equal(W.lowReading({ mood: 4, emotions: ['happy'] }), false);
  for (const t of ['Honestly everyone would be fine without me around, I am just a weight on them.', 'Quisiera dormirme y no despertar.', 'I just disappeared for good, that is what I want', 'Mi familia estaría mejor sin mí']) assert.equal(W.crisisCheck(t), true, t);
  for (const t of ['I am fine without coffee', 'This exam is killing me']) assert.equal(W.crisisCheck(t), false, t);
});

test('a sleep value that cannot be right is refused with a message, an empty one is allowed', () => {
  assert.equal(W.sleepProblem(''), ''); assert.equal(W.sleepProblem(undefined), ''); assert.equal(W.sleepProblem('7.5'), ''); assert.equal(W.sleepProblem('0'), '');
  assert.match(W.sleepProblem('-4'), /between 0 and 16/); assert.match(W.sleepProblem('20'), /between 0 and 16/); assert.match(W.sleepProblem('abc'), /number/);
});
