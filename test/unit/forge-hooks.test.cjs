const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const forge = require('../../forge.config.js');

test('postPackage strips group/other write, keeps exec and setuid bits, skips symlinks', { skip: process.platform === 'win32' ? 'POSIX mode bits only; the hook does nothing on Windows' : false }, async (t) => {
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

test('packager ignore list keeps dev files out of app.asar and keeps the app files', () => {
  const ignored = (p) => forge.packagerConfig.ignore.some((re) => re.test(p));
  for (const p of ['/.prettierrc.json', '/.prettierignore', '/eslint.config.js', '/forge.config.js', '/assets/make-brand.cjs', '/assets/make-icons.cjs', '/assets/screenshots/home.png', '/packaging/studyflow.desktop', '/docs/demo.gif', '/scripts/record-demo.mjs', '/test/e2e/smoke.mjs', '/README.md', '/install.sh', '/.github/workflows/ci.yml', '/.env.example', '/.gitleaks.toml']) {
    assert.ok(ignored(p), `${p} is packaged`);
  }
  for (const p of ['/package.json', '/LICENSE', '/THIRD_PARTY_NOTICES.txt', '/src/main/main.cjs', '/src/renderer/index.html', '/assets/icon.png', '/assets/tray-22.png', '/assets/logo.svg', '/calendars/sample-academic-calendar.csv', '/node_modules/jszip/package.json']) {
    assert.ok(!ignored(p), `${p} is left out`);
  }
});
