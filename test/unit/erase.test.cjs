// "Delete everything": confirmation token, scope, symlinks. Every deletion here happens inside a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { deleteAllData, safeRoot, CONFIRM_TOKEN } = require('../../src/main/erase.cjs');
const { createStore } = require('../../src/main/store.cjs');

function populated(t) {
  const base = tempDir(t), data = path.join(base, 'data'), state = path.join(base, 'state');
  const store = createStore({ file: path.join(data, 'studyflow-data.json'), today: () => '2026-11-01' });
  store.write({ schema: 1, n: 1 }); store.write({ schema: 1, n: 2 });                 // file + .bak + snapshot
  fs.writeFileSync(`${store.file}.corrupt-x`, 'x'); fs.writeFileSync(`${store.file}.before-repair-x`, 'x'); fs.writeFileSync(`${store.file}.set-aside-x`, 'x');
  store.keepCopy('before-restore');
  fs.mkdirSync(path.join(data, 'keys'), { recursive: true }); fs.writeFileSync(path.join(data, 'keys', 'data-key.bin'), 'k');
  fs.mkdirSync(path.join(data, 'voice', 'deep'), { recursive: true }); fs.writeFileSync(path.join(data, 'voice', 'deep', 'ggml.bin'), 'm'); fs.writeFileSync(path.join(data, 'calendar.ics'), 'c');
  fs.mkdirSync(path.join(state, 'logs'), { recursive: true }); fs.writeFileSync(path.join(state, 'logs', 'main.log'), 'l');
  return { base, data, state, store };
}
const list = (dir) => fs.readdirSync(dir, { recursive: true });
// A fake home inside the temp folder, so the "never empty home" rule is exercised without touching the real one.
const homeOf = (base) => path.join(base, 'fakehome');

test('without the exact token nothing is deleted', (t) => {
  const { base, data, state } = populated(t); const before = list(data).length;
  for (const bad of [undefined, '', 'delete everything', 'yes', true, `${CONFIRM_TOKEN} `]) assert.throws(() => deleteAllData({ token: bad, roots: [data, state], home: homeOf(base) }), (e) => e.code === 'TOKEN' && /Nothing was deleted/.test(e.message));
  assert.equal(list(data).length, before);
});

test('with the token everything in the folders goes: data, .bak, snapshots, kept copies, keys, voice, state; the folders stay', (t) => {
  const { data, state, base } = populated(t);
  fs.writeFileSync(path.join(base, 'neighbour.txt'), 'keep me');
  const r = deleteAllData({ token: CONFIRM_TOKEN, roots: [data, state, path.join(base, 'does-not-exist')], home: homeOf(base) });
  assert.deepEqual(list(data), []); assert.deepEqual(list(state), []);
  assert.ok(r.files >= 10 && r.folders >= 4 && r.bytes > 0);
  assert.equal(fs.readFileSync(path.join(base, 'neighbour.txt'), 'utf8'), 'keep me', 'nothing outside the folders is touched');
  assert.equal(deleteAllData({ token: CONFIRM_TOKEN, roots: [data], home: homeOf(base) }).files, 0, 'running it again is harmless');
});

test('a link that points outside the folder stops everything, before anything is deleted', (t) => {
  const { data, base } = populated(t), outside = path.join(base, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'precious.txt'), 'p');
  fs.symlinkSync(outside, path.join(data, 'voice', 'escape'));
  fs.symlinkSync(path.join(outside, 'precious.txt'), path.join(data, 'file-link'));
  const before = list(data).length;
  assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: [data], home: homeOf(base) }), (e) => e.code === 'SYMLINK');
  assert.equal(list(data).length, before, 'nothing was deleted');
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'p');
});

test('a link that stays inside the folder is removed as a link, never followed', (t) => {
  const { data, base } = populated(t);
  fs.symlinkSync(path.join(data, 'keys'), path.join(data, 'keys-alias'));
  deleteAllData({ token: CONFIRM_TOKEN, roots: [data], home: homeOf(base) });
  assert.deepEqual(list(data), []);
});

test('a symlinked data folder is resolved first; relative paths and home or its parents are refused', (t) => {
  const { data, base } = populated(t), outside = path.join(base, 'real'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'f'), 'x');
  const link = path.join(base, 'link-to-real'); fs.symlinkSync(outside, link);
  deleteAllData({ token: CONFIRM_TOKEN, roots: [link], home: homeOf(base) });
  assert.deepEqual(list(outside), [], 'the target of the link is emptied, nothing else');
  // The rule itself, with no deletion involved:
  assert.equal(safeRoot('/', '/home/u'), false); assert.equal(safeRoot('/home', '/home/u'), false);
  assert.equal(safeRoot('/home/u', '/home/u'), false); assert.equal(safeRoot('/home/u/.local/share/studyflow', '/home/u'), true);
  // End to end on harmless folders: a root that contains the (fake) home is refused untouched.
  const home = path.join(data, 'fakehome'); fs.mkdirSync(home);
  assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: [data], home }), (e) => e.code === 'PATH');
  assert.ok(fs.existsSync(path.join(data, 'studyflow-data.json')));
  assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: ['relative/dir'], home }), (e) => e.code === 'PATH');
});

test('the IPC channel and the preload entry exist and agree', () => {
  const main = fs.readFileSync(path.join(__dirname, '../../src/main/main.cjs'), 'utf8'), preload = fs.readFileSync(path.join(__dirname, '../../src/main/preload.cjs'), 'utf8');
  assert.match(main, /ipcMain\.handle\('data:delete-all'/);
  assert.match(preload, /deleteAllData: \(token\) => ipcRenderer\.invoke\('data:delete-all', token\)/);
});
