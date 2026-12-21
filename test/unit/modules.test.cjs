const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/modules.js');

test('a new profile has Academic, Tasks and calendar, and Well-being on; the rest off', () => {
  const s = {};
  assert.deepEqual(M.current(s), { academic: true, fitness: false, career: false, technical: false, personal: true, tasks: true });
  for (const p of ['Your Subjects', 'Planner', 'Semester', 'Priorities', 'Vacation', 'Tasks', 'Your Week', 'Calendar', 'Well-being', 'Objectives', 'Home', 'Settings', 'Help', 'Day Journal', 'Reports']) assert.equal(M.pageVisible(s, p), true, p);
  assert.equal(M.areaVisible(s, 'fitness'), false);
  assert.match(M.wizardHtml(), /wizMod_academic" checked/);
  assert.match(M.wizardHtml(), /wizMod_personal" checked/);
  assert.doesNotMatch(M.wizardHtml(), /wizMod_fitness" checked/);
  assert.equal(M.MODULES.find((m) => m.key === 'personal').label, 'Well-being and personal growth');
});
test('a profile that never chose (all off) gets the defaults; a deliberate all-off stays', () => {
  const old = { modules: { academic: false, personal: false }, modulesChosen: false };
  assert.equal(M.upgradeLoaded(old), true);
  assert.equal(M.isOn(old, 'personal'), true);
  const deliberate = { modules: { academic: false }, modulesChosen: true };
  assert.equal(M.upgradeLoaded(deliberate), false);
  assert.equal(M.anyOn(deliberate), false);
});
test('modules show their own pages only', () => {
  const s = { modules: { fitness: true } };
  assert.equal(M.pageVisible(s, 'Objectives'), true);
  assert.equal(M.pageVisible(s, 'Vacation'), true);
  assert.equal(M.pageVisible(s, 'Well-being'), false);
  assert.equal(M.pageVisible(s, 'Your Subjects'), false);
  assert.equal(M.areaVisible(s, 'fitness'), true);
  assert.equal(M.areaVisible(s, 'career'), false);
});
test('a profile saved before modules existed keeps everything on, once', () => {
  const s = { onboarded: true };
  assert.equal(M.upgradeLoaded(s), true);
  assert.equal(M.anyOn(s), true);
  assert.equal(M.upgradeLoaded(s), false);
  const chosen = { modules: { tasks: true } };
  assert.equal(M.upgradeLoaded(chosen), false);
  assert.equal(M.isOn(chosen, 'academic'), false);
});
test('only an explicit true counts as on', () => {
  assert.equal(M.isOn({ modules: { academic: 'yes' } }, 'academic'), false);
  assert.equal(M.isOn({ modules: { academic: true } }, 'academic'), true);
});
