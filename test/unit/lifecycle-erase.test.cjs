// Data lifecycle, part 3: deletion touches only what it should; delete-all leaves nothing and refuses escaping links.
// Everything runs inside temp folders with a fake home. No test passes a real path to the deleter, so even a
// regression in erase.cjs could only damage the temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers.cjs');
const { deleteAllData, safeRoot, CONFIRM_TOKEN } = require('../../src/main/erase.cjs');
const { createStore } = require('../../src/main/store.cjs');

const tree = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((p) => p.split(path.sep).join('/')).sort() : [];
const isMine = (p) => p.startsWith('.local/share/studyflow/') || p.startsWith('.local/state/studyflow/') || p === '.local/share/studyflow' || p === '.local/state/studyflow';
function world(t) {
  const base = tempDir(t), home = path.join(base, 'home'), data = path.join(home, '.local', 'share', 'studyflow'), state = path.join(home, '.local', 'state', 'studyflow');
  const mine = { 'studyflow-data.json': 'd', 'studyflow-data.json.bak': 'b', '.hidden': 'h', 'snapshots/studyflow-data-2026-12-01.json': 's', 'keys/data-key.bin': 'k', 'voice/a/b/c/model.bin': 'm', 'deep/1/2/3/4/5/6.txt': 'x' };
  for (const [rel, text] of Object.entries(mine)) { const f = path.join(data, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  fs.mkdirSync(path.join(data, 'empty-folder')); fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(path.join(state, 'main.log'), 'l');
  const other = { 'Documents/thesis.docx': 't', '.local/share/other-app/x.db': 'o', '.local/share/studyflow-sibling/y': 'y', '.config/studyflow/settings': 'c', 'exports/studyflow-backup-2026-12-01.json': 'e' };
  for (const [rel, text] of Object.entries(other)) { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  return { base, home, data, state, other: Object.keys(other) };
}

test('delete-all empties both folders completely (hidden files, nested and empty folders) and touches nothing else', (t) => {
  const w = world(t);
  const outside = tree(w.home).filter((p) => !isMine(p));
  const r = deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data, w.state], home: w.home });
  assert.deepEqual(tree(w.data), []); assert.deepEqual(tree(w.state), []);
  assert.equal(fs.statSync(w.data).isDirectory(), true, 'the folder itself stays');
  assert.equal(r.files >= 8, true);
  assert.deepEqual(tree(w.home).filter((p) => !isMine(p)), outside);
  for (const rel of w.other) assert.equal(fs.existsSync(path.join(w.home, rel)), true, rel);
});

test('delete-all twice, or with a missing folder, is harmless', (t) => {
  const w = world(t);
  deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data, w.state, path.join(w.home, 'does-not-exist')], home: w.home });
  assert.equal(deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data, w.state], home: w.home }).files, 0);
});

test('wrong, near-miss and non-string tokens delete nothing', (t) => {
  const w = world(t); const before = tree(w.data);
  for (const token of ['delete everything', 'DELETE EVERYTHING ', ' DELETE EVERYTHING', 'DELETE', '', null, undefined, 1, ['DELETE EVERYTHING'], { toString: () => CONFIRM_TOKEN }])
    assert.throws(() => deleteAllData({ token, roots: [w.data], home: w.home }), (e) => e.code === 'TOKEN');
  assert.deepEqual(tree(w.data), before);
});

test('a link pointing outside (file, folder, relative, nested, to home, to a sibling folder) refuses everything; the targets survive', (t) => {
  const w = world(t);
  const before = tree(w.home);
  const cases = [
    ['link-to-docs', path.join(w.home, 'Documents')],
    ['link-to-file', path.join(w.home, 'Documents', 'thesis.docx')],
    ['rel', '../../../../Documents'],
    ['deep/1/2/3/link', path.join(w.home, 'Documents')],
    ['link-to-home', w.home],
    ['link-to-sibling', path.join(w.home, '.local/share/studyflow-sibling')]
  ];
  for (const [rel, target] of cases) {
    fs.symlinkSync(target, path.join(w.data, rel));
    assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data, w.state], home: w.home }), (e) => e.code === 'SYMLINK');
    assert.equal(fs.existsSync(path.join(w.home, 'Documents', 'thesis.docx')), true);
    fs.unlinkSync(path.join(w.data, rel));
  }
  assert.deepEqual(tree(w.home), before, 'nothing was deleted by any refused run');
});

test('a refusal in the second folder happens before the first folder loses anything', (t) => {
  const w = world(t);
  fs.symlinkSync(path.join(w.home, 'Documents'), path.join(w.state, 'escape'));
  const before = tree(w.data);
  assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data, w.state], home: w.home }), (e) => e.code === 'SYMLINK');
  assert.deepEqual(tree(w.data), before);
});

test('links that stay inside are removed as links, never followed', (t) => {
  const w = world(t);
  fs.symlinkSync(path.join(w.data, 'studyflow-data.json'), path.join(w.data, 'alias'));
  fs.symlinkSync(path.join(w.data, 'voice'), path.join(w.data, 'voicelink'));
  deleteAllData({ token: CONFIRM_TOKEN, roots: [w.data], home: w.home });
  assert.deepEqual(tree(w.data), []);
});

test('the home folder, its parent, relative paths and a file are refused (checked on temp paths only); the real root is rejected by safeRoot', (t) => {
  const w = world(t);
  for (const root of [w.home, w.base, path.join(w.home, '.local', '..'), 'relative/dir', path.join(w.data, 'studyflow-data.json')])
    assert.throws(() => deleteAllData({ token: CONFIRM_TOKEN, roots: [root], home: w.home }), (e) => e.code === 'PATH');
  assert.equal(safeRoot('/', w.home), false);        // pure function: deletes nothing
  assert.equal(tree(w.data).includes('studyflow-data.json'), true);
  assert.equal(fs.existsSync(path.join(w.home, 'Documents', 'thesis.docx')), true);
});

test('deleting a record is a normal save: the .bak is one save behind and the daily snapshot is the first save of the day (documented limit)', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const s = createStore({ file, today: () => '2026-12-01' });
  s.write({ schema: 1, subjects: [{ id: 's1', name: 'Gone' }, { id: 's2', name: 'Stay' }] });
  s.write({ schema: 1, subjects: [{ id: 's2', name: 'Stay' }] });
  assert.equal(fs.readFileSync(file, 'utf8').includes('Gone'), false);
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8').includes('Gone'), true, 'still in the .bak until the next save');
  s.write({ schema: 1, subjects: [{ id: 's2', name: 'Stay' }], n: 3 });
  assert.equal(fs.readFileSync(`${file}.bak`, 'utf8').includes('Gone'), false);
});
