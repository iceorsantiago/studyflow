// SF-024: the main process only reads, extracts and opens files inside the chosen materials folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { createFileGate, sameFileUrl } = require('../../src/main/fileaccess.cjs');

// A system folder and file that exist outside home on this host.
const SYSTEM_DIR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc') : '/etc';
const SYSTEM_FILE = process.platform === 'win32' ? path.join(SYSTEM_DIR, 'hosts') : '/etc/passwd';

function setup(t) {
  const home = tempDir(t), mat = path.join(home, 'Documents', 'materials');
  fs.mkdirSync(path.join(mat, 'unit'), { recursive: true });
  fs.writeFileSync(path.join(mat, 'unit', 'notes.md'), 'ok');
  fs.writeFileSync(path.join(mat, 'tool.sh'), '#!/bin/sh'); fs.chmodSync(path.join(mat, 'tool.sh'), 0o755);
  fs.writeFileSync(path.join(mat, 'app.desktop'), '[Desktop Entry]');
  fs.writeFileSync(path.join(home, 'secret.txt'), 'private');
  fs.symlinkSync(path.join(home, 'secret.txt'), path.join(mat, 'escape.txt'));
  fs.symlinkSync(home, path.join(mat, 'up'));
  let saved = '';
  const gate = createFileGate({ getRoot: () => saved, setRoot: (d) => { saved = d; }, home });
  return { home, mat, gate, saved: () => saved };
}

test('the first folder proposed inside home is adopted once; others need the dialog', (t) => {
  const { home, mat, gate, saved } = setup(t);
  assert.throws(() => gate.folder(home), /Choose the materials folder/, 'home itself is never adopted');
  assert.equal(gate.folder(mat), fs.realpathSync(mat));
  assert.equal(saved(), fs.realpathSync(mat));
  assert.equal(gate.folder(path.join(mat, 'unit')), fs.realpathSync(path.join(mat, 'unit')), 'subfolders are fine');
  assert.throws(() => gate.folder(path.join(home, 'Documents')), /Choose the materials folder/);
  assert.throws(() => gate.folder(SYSTEM_DIR), /Choose the materials folder/);
  assert.equal(gate.choose(path.join(home, 'Documents')), fs.realpathSync(path.join(home, 'Documents')), 'the dialog can change it');
});

test('files must resolve inside the folder; symlink escapes and other paths are refused', (t) => {
  const { home, mat, gate } = setup(t);
  gate.folder(mat);
  assert.equal(gate.file(path.join(mat, 'unit', 'notes.md')), fs.realpathSync(path.join(mat, 'unit', 'notes.md')));
  assert.throws(() => gate.file(path.join(home, 'secret.txt')), /outside your materials folder/);
  assert.throws(() => gate.file(path.join(mat, 'escape.txt')), /outside your materials folder/);
  assert.throws(() => gate.file(path.join(mat, 'up', 'secret.txt')), /outside your materials folder/);
  assert.throws(() => gate.file(path.join(mat, 'unit', '..', '..', '..', 'secret.txt')), /outside|not found/);
  assert.throws(() => gate.file('relative.md'), /absolute path/);
  assert.throws(() => gate.file(path.join(mat, 'unit')), /Not a file/);
  assert.throws(() => gate.file(SYSTEM_FILE), /outside/);
});

test('only documents and images can be opened; never scripts or .desktop launchers', (t) => {
  const { mat, gate } = setup(t);
  gate.folder(mat);
  assert.ok(gate.openable(path.join(mat, 'unit', 'notes.md')));
  assert.throws(() => gate.openable(path.join(mat, 'tool.sh')), /Only documents/);
  assert.throws(() => gate.openable(path.join(mat, 'app.desktop')), /Only documents/);
});

test('scanned entries that resolve outside the folder are dropped', (t) => {
  const { mat, gate } = setup(t);
  gate.folder(mat);
  const kept = gate.keepInside([{ path: path.join(mat, 'unit', 'notes.md') }, { path: path.join(mat, 'escape.txt') }, { path: path.join(mat, 'up', 'secret.txt') }]);
  assert.deepEqual(kept.map((f) => path.basename(f.path)), ['notes.md']);
});

test('the window may only navigate to its own page', () => {
  const own = 'file:///opt/app/src/renderer/index.html';
  assert.equal(sameFileUrl('file:///opt/app/src/renderer/index.html#x', own), true);
  assert.equal(sameFileUrl('file:///etc/hostname', own), false);
  assert.equal(sameFileUrl('https://example.com/', own), false);
  assert.equal(sameFileUrl('not a url', own), false);
});
