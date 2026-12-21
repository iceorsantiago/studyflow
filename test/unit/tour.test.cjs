const test = require('node:test');
const assert = require('node:assert');
const T = require('../../src/renderer/tour.js');

test('tour has 8 to 10 steps with unique ids, titles and plain bodies', () => {
  assert.ok(T.STEPS.length >= 8 && T.STEPS.length <= 10);
  assert.equal(new Set(T.STEPS.map((s) => s.id)).size, T.STEPS.length);
  for (const s of T.STEPS) { assert.ok(s.title && s.body.length > 40); assert.ok(!/<|>/.test(s.body)); }
});
test('step counter and navigation clamp', () => {
  assert.equal(T.stepLabel(1), 'Step 2 of 9');
  assert.equal(T.clamp(-3), 0); assert.equal(T.clamp(99), T.STEPS.length - 1); assert.equal(T.clamp(NaN), 0);
  assert.equal(T.prevIndex(0), 0); assert.equal(T.nextIndex(T.STEPS.length - 1), T.STEPS.length);
});
test('seen state stores only tourSeen and tourVersion and can be reset', () => {
  const s = {};
  assert.equal(T.isSeenIn(s), false);
  T.markSeen(s);
  assert.deepEqual(Object.keys(s).sort(), ['tourSeen', 'tourVersion']);
  assert.equal(T.isSeenIn(s), true);
  assert.equal(T.isSeenIn({ tourSeen: true, tourVersion: 0 }), false);
  T.resetIn(s); assert.deepEqual(s, {});
});
test('onboarding migration only reopens empty, never-configured profiles', () => {
  const empty = { subjects: [], plans: [], sessions: [] };
  let s = { onboarded: true }; assert.equal(T.migrateOnboarding(s, empty), true); assert.equal(s.onboarded, false);
  s = { onboarded: true, modulesChosen: true }; assert.equal(T.migrateOnboarding(s, empty), false); assert.equal(s.onboarded, true);
  s = { onboarded: true }; assert.equal(T.migrateOnboarding(s, { ...empty, sessions: [{}] }), false);
  s = { onboarded: true, onboardingExplicit: true }; assert.equal(T.migrateOnboarding(s, empty), false);
  s = { onboarded: false }; assert.equal(T.migrateOnboarding(s, empty), false);
});
