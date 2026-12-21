// The data file's safety rules: what the store refuses to read, refuses to overwrite, and how it recovers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { tempDir } = require('./helpers.cjs');
const { createStore, CURRENT_SCHEMA } = require('../../src/main/store.cjs');

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function seeded(t, opts = {}) {
  const dir = tempDir(t);
  const store = createStore({ file: path.join(dir, 'studyflow-data.json'), today: () => '2026-11-01', ...opts });
  store.write({ schema: 1, sessions: [{ id: 'a', startedAt: '2026-11-01T10:00:00Z' }], n: 1 });
  store.write({ schema: 1, sessions: [{ id: 'a', startedAt: '2026-11-01T10:00:00Z' }], n: 2 });
  return { dir, store };
}

test('SF-003: a file from a newer version is not read, and nothing can be saved over it or its backup', (t) => {
  const { store } = seeded(t);
  const newer = JSON.parse(fs.readFileSync(store.file, 'utf8')); newer.schema = CURRENT_SCHEMA + 1;
  fs.writeFileSync(store.file, JSON.stringify(newer));
  const before = [sha(store.file), sha(store.backup)];
  const fresh = createStore({ file: store.file });
  assert.throws(() => fresh.read(), (e) => e.kind === 'newer-schema' && /newer version/.test(e.message));
  assert.equal(fresh.isLocked(), true);
  assert.throws(() => fresh.write({ schema: 1, sessions: [] }), /Not saved/);
  assert.deepEqual([sha(store.file), sha(store.backup)], before, 'file and .bak unchanged');
  assert.equal(fs.readdirSync(path.dirname(store.file)).filter((n) => n.includes('.corrupt-')).length, 0, 'not treated as damaged');
});

test('SF-003: a missing or nonsense format version is refused too, and the backup is not used instead', (t) => {
  for (const bad of [undefined, null, 'one', 0, 1.5]) {
    const { store } = seeded(t);
    const data = JSON.parse(fs.readFileSync(store.file, 'utf8')); data.schema = bad; if (bad === undefined) delete data.schema;
    fs.writeFileSync(store.file, JSON.stringify(data));
    const before = sha(store.file);
    const fresh = createStore({ file: store.file });
    assert.throws(() => fresh.read(), (e) => e.kind === 'unknown-schema', String(bad));
    assert.throws(() => fresh.write({ schema: 1 }), /Not saved/);
    assert.equal(sha(store.file), before);
  }
});

test('SF-003: the store never writes a payload in another format', (t) => {
  const { store } = seeded(t);
  assert.throws(() => store.write({ schema: 2 }), /format 2 is not 1/);
  assert.throws(() => store.write({ sessions: [] }), /format null/);
});

test('SF-003: older data is upgraded through the migration chain after a copy is kept in snapshots', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'studyflow-data.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, tasks: [{ id: 't', name: 'old field' }] }));
  const migrations = { 1: (d) => ({ ...d, tasks: d.tasks.map((x) => ({ id: x.id, title: x.name })) }), 2: (d) => ({ ...d, upgradedTwice: true }) };
  const store = createStore({ file, schema: 3, migrations });
  const data = store.read();
  assert.equal(data.schema, 3);
  assert.deepEqual(data.tasks, [{ id: 't', title: 'old field' }]);
  assert.equal(data.upgradedTwice, true);
  const kept = fs.readdirSync(store.snapshotDir).filter((n) => n.startsWith('studyflow-data-before-schema2-'));
  assert.equal(kept.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(store.snapshotDir, kept[0]), 'utf8')).tasks[0].name, 'old field');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).schema, 1, 'disk unchanged until the next save');
  store.write(data);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).schema, 3);
  // A gap in the chain is refused rather than half-upgraded.
  fs.writeFileSync(file, JSON.stringify({ schema: 1 }));
  assert.throws(() => createStore({ file, schema: 3, migrations: { 1: (d) => d } }).read(), (e) => e.kind === 'unknown-schema');
});

test('SF-003: a schema-1 file still loads normally and unlocks the store', (t) => {
  const { store } = seeded(t);
  const fresh = createStore({ file: store.file });
  assert.equal(fresh.read().n, 2);
  assert.equal(fresh.isLocked(), false);
  fresh.write({ schema: 1, n: 3 });
  assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).n, 3);
});

test('SF-004: when the file and its backup are both damaged, saving is refused until the person chooses', (t) => {
  const { store } = seeded(t);
  fs.writeFileSync(store.file, '{"schema":1, broken'); fs.writeFileSync(store.backup, 'garbage');
  const fresh = createStore({ file: store.file, today: () => '2026-11-02' });
  assert.throws(() => fresh.read(), (e) => e.kind === 'damaged' && /Nothing has been overwritten/.test(e.message));
  const before = [sha(store.file), sha(store.backup)];
  assert.throws(() => fresh.write({ schema: 1, sessions: [] }), /Not saved/);
  assert.deepEqual([sha(store.file), sha(store.backup)], before);
});

test('SF-004: recovery lists snapshots newest first and restores one, keeping the damaged files', (t) => {
  const dir = tempDir(t);
  let day = '2026-11-01';
  const store = createStore({ file: path.join(dir, 'studyflow-data.json'), today: () => day });
  for (const [d, n] of [['2026-11-01', 1], ['2026-11-02', 2], ['2026-11-03', 3]]) { day = d; store.write({ schema: 1, sessions: Array.from({ length: n }, (_, i) => ({ id: `s${i}` })), subjects: [] }); }
  // make mtimes follow the day order
  for (const [i, n] of ['studyflow-data-2026-11-02.json', 'studyflow-data-2026-11-03.json'].entries()) fs.utimesSync(path.join(store.snapshotDir, n), new Date(2026, 10, 2 + i), new Date(2026, 10, 2 + i));
  fs.writeFileSync(store.file, 'damaged'); fs.writeFileSync(store.backup, 'damaged too');
  const fresh = createStore({ file: store.file, today: () => '2026-11-04' });
  assert.throws(() => fresh.read());
  const o = fresh.recoveryOptions();
  assert.deepEqual(o.snapshots.map((s) => s.name), ['studyflow-data-2026-11-03.json', 'studyflow-data-2026-11-02.json']);
  assert.equal(o.snapshots[0].sessions, 2, 'the snapshot taken on 11-03 holds the data saved on 11-02');
  assert.equal(o.kept.length, 1);
  assert.throws(() => fresh.restoreSnapshot('../../etc/passwd'), /not found/);
  fresh.restoreSnapshot('studyflow-data-2026-11-03.json');
  assert.equal(fresh.isLocked(), false);
  assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).sessions.length, 2);
  const names = fs.readdirSync(dir);
  assert.ok(names.some((n) => n.startsWith('studyflow-data.json.set-aside-')), 'damaged main file kept');
  assert.ok(names.some((n) => n.startsWith('studyflow-data.json.bak.set-aside-')), 'damaged .bak kept');
  assert.ok(names.some((n) => n.includes('.corrupt-')));
});

test('SF-004: start empty renames the damaged files so a first run can begin; a backup file can replace them', (t) => {
  const { store, dir } = seeded(t);
  fs.writeFileSync(store.file, 'x'); fs.writeFileSync(store.backup, 'y');
  const a = createStore({ file: store.file });
  assert.throws(() => a.read());
  assert.throws(() => a.replaceWith({ schema: 2 }), /not a compatible backup/);
  a.startEmpty();
  assert.equal(a.read(), null, 'first run');
  assert.equal(fs.readdirSync(dir).filter((n) => n.includes('.set-aside-')).length, 2);
  fs.writeFileSync(store.file, 'x');
  const b = createStore({ file: store.file });
  assert.throws(() => b.read());
  b.replaceWith({ schema: 1, sessions: [{ id: 'from-backup' }] });
  assert.equal(b.read().sessions[0].id, 'from-backup');
});

test('SF-006: a missing key and a locked keyring are told apart, and neither allows a save', async (t) => {
  const dir = tempDir(t);
  const { createDataKey } = require('../../src/main/datakey.cjs');
  const flip = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
  let unlocked = true;
  const safeStorage = { getSelectedStorageBackend: () => 'gnome_libsecret', isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => flip(Buffer.from(s)), decryptStringAsync: async (b) => { if (!unlocked) throw new Error('locked'); return { result: flip(b).toString() }; } };
  const keys = path.join(dir, 'keys'), file = path.join(dir, 'studyflow-data.json');
  const key = createDataKey({ dir: keys, safeStorage });
  await key.ensure();
  createStore({ file, cipher: key.cipher }).write({ schema: 1, n: 1, settings: { encryptAtRest: true } });
  const sealed = sha(file);
  // keyring locked: the key file is there but cannot be decrypted
  unlocked = false;
  const lockedKey = createDataKey({ dir: keys, safeStorage });
  assert.equal(await lockedKey.load(), false);
  assert.equal(lockedKey.cipher.problem(), 'locked');
  const a = createStore({ file, cipher: lockedKey.cipher });
  assert.throws(() => a.read(), /did not unlock its key/);
  assert.equal(a.lockInfo().kind, 'keyring-locked');
  assert.throws(() => a.write({ schema: 1 }), /Not saved/);
  // unlocking later and retrying opens it
  unlocked = true;
  assert.equal(await lockedKey.load(), true);
  assert.equal(a.read().n, 1);
  // key missing: new computer, or the folder was copied without keys/
  fs.renameSync(path.join(keys, 'data-key.bin'), path.join(dir, 'moved.bin'));
  const noKey = createDataKey({ dir: keys, safeStorage });
  assert.equal(await noKey.load(), false);
  assert.equal(noKey.cipher.problem(), 'missing');
  const b = createStore({ file, cipher: noKey.cipher });
  assert.throws(() => b.read(), (e) => e.kind === 'key-missing' && /Signing in again will not bring it back/.test(e.message));
  assert.throws(() => b.write({ schema: 1 }), /Not saved/);
  assert.equal(sha(file), sealed, 'encrypted file untouched');
  assert.equal(b.recoveryOptions().snapshots.every((s) => !s.readable), true);
});

test('encryption requested but no key: the save is refused, never written as plain JSON, and nothing on disk changes', (t) => {
  const cipher = { ready: () => false, problem: () => 'missing', seal: () => { throw new Error('no key'); }, open: () => { throw new Error('no key'); } };
  const { store } = seeded(t, { cipher });
  const before = [sha(store.file), sha(store.backup)];
  assert.throws(() => store.write({ schema: 1, settings: { encryptAtRest: true }, sessions: [], n: 3 }), (e) => e.kind === 'encryption-unavailable' && /encrypt/i.test(e.message) && /not saved/i.test(e.message));
  assert.deepEqual([sha(store.file), sha(store.backup)], before, 'file and .bak unchanged');
  assert.equal(fs.existsSync(`${store.file}.tmp`), false);
  assert.equal(store.isLocked(), false, 'a later save without the encryption request still works');
  assert.equal(store.write({ schema: 1, settings: { encryptAtRest: false }, sessions: [], n: 4 }), true);
});

// ---- privacy follow-up: side copies are sealed with the same key as the main file
function realCipher() {
  const crypto = require('node:crypto'), key = crypto.randomBytes(32);
  return {
    ready: () => true, problem: () => null,
    seal(text) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); const d = Buffer.concat([c.update(text, 'utf8'), c.final()]); return { studyflowEncrypted: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: d.toString('base64') }; },
    open(e) { const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(e.iv, 'base64')); d.setAuthTag(Buffer.from(e.tag, 'base64')); return Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8'); },
  };
}
const secretOf = (n) => ({ schema: 1, secret: 'PLAIN-SECRET-TEXT', n, settings: { encryptAtRest: true } });
const sidecopies = (dir) => fs.readdirSync(dir).filter((n) => /\.(corrupt|before-repair|set-aside)-/.test(n)).map((n) => path.join(dir, n));

test('privacy: existing plain .corrupt / .before-repair / .set-aside copies are sealed when encryption turns on, and still readable', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json'), cipher = realCipher();
  const plain = createStore({ file, cipher, today: () => '2026-11-01' });
  plain.write({ schema: 1, secret: 'PLAIN-SECRET-TEXT', n: 1 });
  fs.writeFileSync(`${file}.corrupt-2026-01-01`, '{"schema":1,"secret":"PLAIN-SECRET-TEXT"');
  fs.writeFileSync(`${file}.before-repair-2026-01-01`, JSON.stringify({ schema: 1, secret: 'PLAIN-SECRET-TEXT' }));
  fs.writeFileSync(`${file}.set-aside-2026-01-01`, JSON.stringify({ schema: 1, secret: 'PLAIN-SECRET-TEXT' }));
  fs.writeFileSync(`${file}.bak.set-aside-2026-01-01`, Buffer.from([0xff, 0xfe, 0x53, 0x46]));
  plain.write(secretOf(2));
  const copies = sidecopies(dir);
  assert.equal(copies.length, 4);
  for (const c of copies) { const text = fs.readFileSync(c, 'utf8'); assert.doesNotMatch(text, /PLAIN-SECRET/, c); assert.ok(JSON.parse(text).studyflowEncrypted === 1, c); }
  // nothing lost: the exact original text / bytes come back
  const back = (n) => cipher.open(JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')));
  assert.equal(back('studyflow-data.json.corrupt-2026-01-01'), '{"schema":1,"secret":"PLAIN-SECRET-TEXT"');
  assert.equal(JSON.parse(back('studyflow-data.json.set-aside-2026-01-01')).secret, 'PLAIN-SECRET-TEXT');
  assert.deepEqual(Buffer.from(JSON.parse(back('studyflow-data.json.bak.set-aside-2026-01-01')).studyflowRawBase64, 'base64'), Buffer.from([0xff, 0xfe, 0x53, 0x46]));
  // sealing twice changes nothing; the sealed set-aside file can still be restored through the store
  const before = copies.map(sha); plain.write(secretOf(3)); assert.deepEqual(sidecopies(dir).map(sha), before);
});

test('privacy: copies made while encryption is on (damaged file kept, set-aside, keepCopy, repair copy) are sealed at once', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json'), cipher = realCipher();
  const store = createStore({ file, cipher, today: () => '2026-11-01', validate: (d) => ({ problems: d.broken ? ['x'] : [], data: { ...d, broken: undefined } }) });
  store.write(secretOf(1)); store.write(secretOf(2));
  const readSealed = () => sidecopies(dir).concat(fs.readdirSync(path.join(dir, 'snapshots')).map((n) => path.join(dir, 'snapshots', n)));
  // damaged plain file with a readable secret in it (e.g. a half-written plain save)
  fs.writeFileSync(file, '{"schema":1,"secret":"PLAIN-SECRET-TEXT",');
  const fresh = createStore({ file, cipher, today: () => '2026-11-01' });
  fresh.read();   // falls back to the sealed .bak, keeps the damaged file
  // the store has seen an encrypted file (the .bak), so the kept damaged copy is sealed
  for (const c of sidecopies(dir)) assert.doesNotMatch(fs.readFileSync(c, 'utf8'), /PLAIN-SECRET/);
  assert.equal(sidecopies(dir).length, 1);
  const kept = fresh.keepCopy('before-restore');
  assert.ok(JSON.parse(fs.readFileSync(path.join(fresh.snapshotDir, kept), 'utf8')).studyflowEncrypted === 1);
  fresh.startEmpty();
  for (const c of readSealed()) assert.doesNotMatch(fs.readFileSync(c, 'utf8'), /PLAIN-SECRET/, c);
});

test('privacy: the copy kept before a repair is sealed when the data is encrypted', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json'), cipher = realCipher();
  const validate = (d) => ({ problems: d.broken ? ['x'] : [], data: { ...d, broken: undefined } });
  const store = createStore({ file, cipher, validate });
  store.write({ ...secretOf(1), broken: true });
  createStore({ file, cipher, validate }).read();
  const kept = sidecopies(dir);
  assert.equal(kept.length, 1);
  assert.doesNotMatch(fs.readFileSync(kept[0], 'utf8'), /PLAIN-SECRET/);
});
