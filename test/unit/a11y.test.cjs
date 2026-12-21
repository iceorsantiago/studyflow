// Renderer accessibility helpers that are pure logic (src/renderer/a11y.js): the dialog focus clearance.
const test = require('node:test');
const assert = require('node:assert/strict');
const { modalClearance } = require('../../src/renderer/a11y.js');

const box = { top: 100, bottom: 600 };
test('a field hidden under the sticky footer is scrolled clear of it, with a margin', () => {
  // footer starts at 540; the field spans 415..457 in the issue, here 520..560 (partly under the footer)
  const by = modalClearance({ top: 520, bottom: 560 }, box, 140, 540);
  assert.equal(by, 560 - (540 - 12));
});
test('a field fully behind the footer scrolls into view', () => {
  const by = modalClearance({ top: 560, bottom: 590 }, box, 140, 540);
  assert.ok(by >= 560 - 540 + 12 - 1, String(by));
});
test('a field above the sticky header scrolls up (negative)', () => {
  assert.ok(modalClearance({ top: 120, bottom: 150 }, box, 140, 540) < 0);
});
test('a visible field does not scroll; a tall field is not scrolled past its own top', () => {
  assert.equal(modalClearance({ top: 300, bottom: 340 }, box, 140, 540), 0);
  const by = modalClearance({ top: 200, bottom: 900 }, box, 140, 540); // taller than the room: show its top
  assert.equal(by, 200 - (140 + 12));
});

const { loadingMessage } = require('../../src/renderer/a11y.js');
test('the loading line starts at once, then explains a slow keyring, then admits a long wait', () => {
  assert.equal(loadingMessage(0).text, 'Opening your data…');
  assert.equal(loadingMessage(0).slow, false);
  const slow = loadingMessage(4000); assert.equal(slow.slow, true); assert.match(slow.detail, /keyring/);
  assert.match(loadingMessage(20000).text, /longer than expected/);
});
