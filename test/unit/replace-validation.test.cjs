// store:replace must reject data that fails the shared validation, whatever the page sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('main.cjs validates restore payloads with validateState before replaceWith', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/main/main.cjs'), 'utf8');
  const at = src.indexOf("ipcMain.handle('store:replace'");
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf("ipcMain.handle('store:start-empty'"));
  assert.match(block, /validateState\(payload\)/);
  assert.match(block, /checked\.ok !== true/);
  assert.ok(block.indexOf('validateState') < block.indexOf('replaceWith'));
});

test('validateState result shape: ok flag, rejects non-objects and wrong schema', () => {
  const { validateState } = require('../../src/renderer/core.js');
  assert.equal(validateState(null).ok, false);
  assert.equal(validateState({ schema: 99 }).ok, false);
  assert.equal(validateState('x').ok, false);
});
