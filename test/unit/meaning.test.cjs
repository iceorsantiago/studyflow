// Linking by meaning (core.meaningItems / meaningQueries / meaningLinks and the layer inside parseJournal):
// exact words first, then the embedding network's nearest item when close enough, then typos. No network here:
// the vectors are made by hand.
process.env.TZ = 'Etc/GMT+5';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/renderer/core.js');

const subjects = [
  { id: 'web', name: 'Web Applications', short: 'Web Applications', aliases: [], target: 1 },
  { id: 'gym', name: 'Gym', short: 'Gym', kind: 'project', projectKind: 'habit', domain: 'fitness', aliases: [] },
  { id: 'night', name: 'Night outs', short: 'Night outs', kind: 'project', projectKind: 'item', domain: 'social', aliases: ['salimos de noche'] }
];
const state = { settings: { categories: C.DEFAULT_CATEGORIES }, subjects, plans: [], sessions: [], assessments: [], journals: [], scheduleChanges: [], goals: [], tasks: [] };
const core = C.createCore({ getState: () => state, now: () => new Date('2026-11-16T21:30:00-05:00') });
const raw = JSON.stringify({ activities: [{ activity: 'web apps class', category: 'Study', subject: 'web apps', start: '15:00', end: '17:00' }] });

test('meaning: items describe kind and area; queries keep the original words and skip exact names', () => {
  const items = core.meaningItems();
  assert.deepEqual(items.map((i) => i.id), ['web', 'gym', 'night']);
  assert.match(items[0].input, /Web Applications\. University course in Academic/);
  assert.match(items[1].input, /Gym\. Habit or sport in Fitness/);
  const q = core.meaningQueries(JSON.stringify({ activities: [{ activity: 'Gym', subject: 'Gym' }], tasks: [{ title: 'web apps project due friday', subject: 'web apps' }] }), 'Cené a las 9.');
  assert.ok(q.some((x) => x.key === 'web apps'), 'deadlines are linked too');
  assert.ok(!q.some((x) => x.key === 'gym'), 'an exact name needs no network');
  assert.ok(q.some((x) => x.key === 'cene a las 9' && /Cené a las 9/.test(x.input)));
});

test('meaning: the nearest item links only when close enough; without links nothing changes', () => {
  const items = core.meaningItems(), queries = core.meaningQueries(raw, 'web apps class from 3pm to 5 pm');
  const vec = (k) => [k === 'web' ? 1 : 0, k === 'gym' ? 1 : 0, k === 'night' ? 1 : 0, 0];
  const links = core.meaningLinks(queries, queries.map(() => [0.9, 0.1, 0.1, 0]), items, items.map((i) => vec(i.id)));
  assert.equal(core.parseJournal(raw, 'web apps class from 3pm to 5 pm', '2026-11-16').activities[0].subjectId, '');
  assert.equal(core.parseJournal(raw, 'web apps class from 3pm to 5 pm', '2026-11-16', links).activities[0].subjectId, 'web');
  const far = core.meaningLinks(queries, queries.map(() => [0.2, 0.1, 0.1, 1]), items, items.map((i) => vec(i.id)));
  assert.equal(core.parseJournal(raw, 'web apps class from 3pm to 5 pm', '2026-11-16', far).activities[0].subjectId, '', 'a weak match (below 0.30) is no link');
});

test('meaning: an exact name beats the network', () => {
  const r = JSON.stringify({ activities: [{ activity: 'Weights', category: 'Exercise', subject: '', notes: 'gym', start: '18:00', end: '19:00' }] });
  const items = core.meaningItems(), queries = core.meaningQueries(r, 'gym from 6 to 7 pm');
  const links = core.meaningLinks(queries, queries.map(() => [0, 0, 1]), items, items.map((i) => [i.id === 'web' ? 1 : 0, i.id === 'gym' ? 1 : 0, i.id === 'night' ? 1 : 0]));
  assert.equal(core.parseJournal(r, 'gym from 6 to 7 pm', '2026-11-16', links).activities[0].subjectId, 'gym');
});
