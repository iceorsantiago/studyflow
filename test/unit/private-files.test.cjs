// Owner-only permissions for small state files and the data folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, POSIX_MODES } = require('./helpers.cjs');
const { writePrivate, ensurePrivateDir, tightenTree } = require('../../src/main/private-files.cjs');
const mode = (p) => fs.statSync(p).mode & 0o777;
const skip = POSIX_MODES ? false : 'POSIX mode bits only; Windows has none (the app skips tightening there)';

test('writePrivate creates 0600 files in a 0700 folder and tightens an existing wide file', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'sub', 'ui.json');
  writePrivate(file, '{"zoom":1}');
  if (POSIX_MODES) { assert.equal(mode(file), 0o600); assert.equal(mode(path.dirname(file)), 0o700); }
  fs.chmodSync(file, 0o644); fs.writeFileSync(`${file}.tmp`, 'stale', { mode: 0o666 });
  writePrivate(file, '{"zoom":2}');
  if (POSIX_MODES) assert.equal(mode(file), 0o600);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"zoom":2}');
});

test('ensurePrivateDir tightens a folder that already exists', { skip }, (t) => {
  const dir = tempDir(t); fs.chmodSync(dir, 0o755);
  ensurePrivateDir(dir); assert.equal(mode(dir), 0o700);
});

test('tightenTree fixes old modes, leaves symlinks and kept-executable folders alone', { skip }, (t) => {
  const dir = tempDir(t), outside = tempDir(t);
  fs.mkdirSync(path.join(dir, 'snapshots'), { mode: 0o755 }); fs.mkdirSync(path.join(dir, 'voice'), { mode: 0o755 });
  const a = path.join(dir, 'ui.json'), b = path.join(dir, 'snapshots', 's.json'), exe = path.join(dir, 'voice', 'whisper-cli');
  for (const f of [a, b]) fs.writeFileSync(f, '{}', { mode: 0o644 });
  fs.writeFileSync(exe, '#!/bin/sh', { mode: 0o755 });
  const target = path.join(outside, 'x.txt'); fs.writeFileSync(target, 'x', { mode: 0o644 });
  fs.symlinkSync(target, path.join(dir, 'link'));
  tightenTree(dir, { keepFiles: [path.join(dir, 'voice')] });
  assert.equal(mode(a), 0o600); assert.equal(mode(b), 0o600); assert.equal(mode(path.join(dir, 'snapshots')), 0o700);
  assert.equal(mode(exe), 0o755); assert.equal(mode(path.join(dir, 'voice')), 0o700);
  assert.equal(mode(target), 0o644, 'the file behind a symlink is not touched');
});
