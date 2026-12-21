const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const forge = require('../../forge.config.js');

test('postPackage strips group/other write, keeps exec and setuid bits, skips symlinks', { skip: process.platform === 'win32' }, async (t) => {
  const root = tempDir(t);
  const sub = path.join(root, 'resources', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  const f666 = path.join(root, 'a.bin'), f777 = path.join(sub, 'run'), suid = path.join(root, 'chrome-sandbox'), outside = path.join(tempDir(t), 'outside');
  fs.writeFileSync(f666, 'x'); fs.writeFileSync(f777, 'x'); fs.writeFileSync(suid, 'x'); fs.writeFileSync(outside, 'x');
  fs.chmodSync(f666, 0o666); fs.chmodSync(f777, 0o777); fs.chmodSync(suid, 0o4755); fs.chmodSync(outside, 0o666); fs.chmodSync(sub, 0o777);
  fs.symlinkSync(outside, path.join(root, 'link'));
  await forge.hooks.postPackage({}, { outputPaths: [root] });
  const mode = (p) => fs.lstatSync(p).mode & 0o7777;
  assert.equal(mode(f666), 0o644);
  assert.equal(mode(f777), 0o755);
  assert.equal(mode(sub), 0o755);
  assert.equal(mode(suid), 0o4755, 'setuid bit and 755 kept (no group/other write to remove)');
  assert.equal(mode(outside), 0o666, 'a symlink target outside the package is not touched');
  for (const p of [root, f666, f777, sub]) assert.equal(mode(p) & 0o022, 0, `${p} has no group/other write`);
});
