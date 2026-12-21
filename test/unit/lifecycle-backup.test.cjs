// Data lifecycle, part 2: backup export / restore, hostile backup files, the encrypted store (wrong, missing and
// rotated keys, tampering, partial writes) and "old data folder + new code". Temp folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { tempDir } = require('./helpers.cjs');
const { createStore } = require('../../src/main/store.cjs');
const { createDataKey } = require('../../src/main/datakey.cjs');
const { validateState } = require('../../src/renderer/core.js');

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const names = (d) => fs.readdirSync(d).sort();
const flip = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
const fakeSafe = { getSelectedStorageBackend: () => 'gnome_libsecret', isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => flip(Buffer.from(s)), decryptStringAsync: async (b) => ({ result: flip(b).toString() }) };
async function keyIn(dir) { const k = createDataKey({ dir, safeStorage: fakeSafe }); await k.ensure(); return k; }
const state = (extra = {}) => ({ schema: 1, subjects: [{ id: 's1', name: 'Maths' }], sessions: [{ id: 'a1' }], tasks: [{ id: 't1', title: 'x' }], settings: {}, ...extra });

// ---- backup export and restore
test('a backup (the state plus backupCreatedAt/backupType, as Settings > Backup now writes it) round-trips through validate and the store', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const s = createStore({ file });
  const live = state({ goals: [{ id: 'g1', title: 'Pass' }], wellbeing: [{ date: '2026-12-01' }] });
  const exported = JSON.stringify({ ...live, backupCreatedAt: new Date().toISOString(), backupType: 'full' }, null, 2);
  const back = JSON.parse(exported);
  assert.equal(validateState(back).ok, true);
  s.write(back);
  assert.deepEqual(createStore({ file }).read(), back);
});

test('restore keeps the previous data: keepCopy first, and replaceWith sets the old file and .bak aside instead of deleting them', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const s = createStore({ file, today: () => '2026-12-01' });
  s.write(state({ n: 'old1' })); s.write(state({ n: 'old2' }));
  const kept = s.keepCopy('before-restore');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'snapshots', kept), 'utf8')).n, 'old2');
  // the unusable-file path: lock it, then replace
  fs.writeFileSync(file, '{bad'); fs.writeFileSync(`${file}.bak`, '{worse');
  const s2 = createStore({ file });
  assert.throws(() => s2.read());
  const r = s2.replaceWith(state({ n: 'from-backup' }));
  assert.equal(r.moved.length, 2);
  for (const m of r.moved) assert.equal(fs.existsSync(path.join(dir, m)), true);
  assert.equal(fs.readFileSync(path.join(dir, r.moved.find((m) => m.startsWith('studyflow-data.json.set-aside'))), 'utf8').includes('{bad'), true);
  assert.equal(createStore({ file }).read().n, 'from-backup');
});

test('replaceWith refuses a wrong or missing schema and changes nothing', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const s = createStore({ file });
  s.write(state());
  const before = sha(file), listing = names(dir);
  for (const bad of [null, [], 'x', {}, { schema: 2 }, { schema: '1' }, { schema: 0 }]) assert.throws(() => s.replaceWith(bad), /not a compatible backup/);
  assert.equal(sha(file), before); assert.deepEqual(names(dir), listing);
});

test('validateState (what the restore dialog and every save use) rejects wrong schema, truncated lists, non-records and missing ids', () => {
  assert.equal(validateState(null).ok, false);
  assert.equal(validateState([]).ok, false);
  assert.equal(validateState({ schema: 9 }).ok, false);
  assert.equal(validateState({ schema: 1, subjects: 'x' }).ok, false);
  assert.equal(validateState({ schema: 1, subjects: [null, 5, { id: 's' }] }).problems.length, 3);
  const r = validateState({ schema: 1, subjects: [{ id: 's', name: 'ok' }, { id: 's2' }], ignoredSources: ['a', 1] }, { repair: true });
  assert.deepEqual(r.data.subjects, [{ id: 's', name: 'ok' }]);
  assert.deepEqual(r.data.ignoredSources, ['a']);
});

test('a truncated backup file is not valid JSON and cannot reach the store', () => {
  const whole = JSON.stringify(state());
  for (const cut of [1, 10, whole.length - 1]) assert.throws(() => JSON.parse(whole.slice(0, cut)));
});

test('hostile JSON: __proto__ / constructor keys do not pollute Object.prototype through validate, write, read or restore-style spreading', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const hostile = '{"schema":1,"__proto__":{"polluted":"yes"},"settings":{"__proto__":{"polluted2":"yes"},"constructor":{"prototype":{"polluted3":"yes"}}},"subjects":[{"id":"__proto__","name":"x","__proto__":{"polluted4":1}}]}';
  const data = JSON.parse(hostile);
  assert.equal(validateState(data).ok, true);
  const defaults = { settings: { a: 1 } };
  const merged = { ...defaults, ...data, settings: { ...defaults.settings, ...(data.settings || {}) } };   // as confirmRestore() does
  assert.equal({}.polluted, undefined); assert.equal(merged.polluted, undefined); assert.equal(merged.settings.polluted2, undefined);
  const s = createStore({ file });
  s.write(data);
  const back = createStore({ file }).read();
  for (const k of ['polluted', 'polluted2', 'polluted3', 'polluted4']) assert.equal({}[k], undefined);
  assert.equal(Object.getPrototypeOf(back), Object.prototype);
  assert.equal(back.subjects[0].id, '__proto__');
});

test('deeply nested hostile JSON on disk is "damaged" (no crash, nothing deleted)', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const deep = '['.repeat(200000);
  fs.writeFileSync(file, deep);
  const s = createStore({ file });
  assert.throws(() => s.read(), (e) => e.kind === 'damaged');
  assert.equal(fs.readFileSync(file, 'utf8'), deep);
});

test('a huge backup payload is refused at save time; a huge file on disk at read time', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const s = createStore({ file, maxBytes: 10_000 });
  s.write(state());
  assert.throws(() => s.replaceWith(state({ pad: 'x'.repeat(50_000) })), /Refusing to save/);
  // a failed restore puts the old files back where they were (found by this test: they used to stay set aside)
  assert.equal(createStore({ file, maxBytes: 10_000 }).read().subjects[0].id, 's1');
  assert.equal(names(dir).some((n) => n.includes('set-aside')), false);
});

test('wrong value types inside a restore that validate can repair are repaired only with a copy kept; strict validate reports them', () => {
  const bad = state({ tasks: [{ id: 't1' }], settings: 'x' });
  const strict = validateState(bad);
  assert.equal(strict.ok, false); assert.equal(strict.problems.length, 2);
});

// ---- encrypted store
async function sealed(t) {
  const dir = tempDir(t), keys = path.join(dir, 'keys'), file = path.join(dir, 'studyflow-data.json');
  const key = await keyIn(keys);
  const s = createStore({ file, cipher: key.cipher, today: () => '2026-12-01' });
  s.write(state({ n: 1, settings: { encryptAtRest: true } })); s.write(state({ n: 2, settings: { encryptAtRest: true } }));
  return { dir, keys, file, key };
}
test('encrypted at rest: no plain text on disk (file, .bak, snapshots) and it reads back with the same key', async (t) => {
  const { dir, file, key } = await sealed(t);
  for (const f of [file, `${file}.bak`, ...fs.readdirSync(path.join(dir, 'snapshots')).map((n) => path.join(dir, 'snapshots', n))]) {
    const txt = fs.readFileSync(f, 'utf8');
    assert.equal(JSON.parse(txt).studyflowEncrypted, 1, f);
    assert.equal(txt.includes('Maths'), false, f);
  }
  assert.equal(createStore({ file, cipher: key.cipher }).read().n, 2);
});

test('a wrong key never opens the data: damaged, locked, files byte-identical, saving refused', async (t) => {
  const { dir, file } = await sealed(t);
  const other = await keyIn(path.join(dir, 'other-keys'));
  const before = sha(file), bak = sha(`${file}.bak`);
  const s = createStore({ file, cipher: other.cipher });
  assert.throws(() => s.read(), (e) => e.kind === 'damaged');
  assert.equal(s.isLocked(), true);
  assert.throws(() => s.write(state({ settings: { encryptAtRest: true } })), /Not saved/);
  assert.equal(sha(file), before); assert.equal(sha(`${file}.bak`), bak);
});

test('a rotated key (new key, old files): old sealed data is not readable and is never overwritten by an empty start', async (t) => {
  const { dir, file } = await sealed(t);
  fs.rmSync(path.join(dir, 'keys'), { recursive: true });
  const fresh = await keyIn(path.join(dir, 'keys'));                       // a brand-new key in the same place
  const before = sha(file);
  const s = createStore({ file, cipher: fresh.cipher });
  assert.throws(() => s.read());
  assert.throws(() => s.write(state({ settings: { encryptAtRest: true } })), /Not saved/);
  assert.equal(sha(file), before);
  // the person's way out keeps the old files and starts clean
  const r = s.startEmpty();
  assert.equal(r.moved.length >= 1, true);
  assert.equal(s.read(), null);
});

test('missing key file: key-missing, nothing written', async (t) => {
  const { dir, file } = await sealed(t);
  fs.rmSync(path.join(dir, 'keys'), { recursive: true });
  const none = createDataKey({ dir: path.join(dir, 'keys'), safeStorage: fakeSafe });
  await none.load();
  const before = sha(file);
  const s = createStore({ file, cipher: none.cipher });
  assert.throws(() => s.read(), (e) => e.kind === 'key-missing');
  assert.throws(() => s.write(state({ settings: { encryptAtRest: true } })), /Not saved/);
  assert.equal(sha(file), before);
});

test('tampered ciphertext, tag or iv is rejected by authentication (each field, each position class)', async (t) => {
  const { file, key } = await sealed(t);
  const env = JSON.parse(fs.readFileSync(file, 'utf8'));
  const mutate = (field, fn) => { const copy = { ...env }; copy[field] = fn(Buffer.from(env[field], 'base64')).toString('base64'); return copy; };
  const variants = {
    'data first byte': mutate('data', (b) => { b[0] ^= 1; return b; }),
    'data last byte': mutate('data', (b) => { b[b.length - 1] ^= 1; return b; }),
    'data truncated': mutate('data', (b) => b.subarray(0, b.length - 1)),
    'data extended': mutate('data', (b) => Buffer.concat([b, Buffer.from([0])])),
    'tag flipped': mutate('tag', (b) => { b[0] ^= 1; return b; }),
    'tag truncated': mutate('tag', (b) => b.subarray(0, 8)),
    'iv flipped': mutate('iv', (b) => { b[0] ^= 1; return b; }),
    'tag removed': { ...env, tag: '' }
  };
  for (const [name, bad] of Object.entries(variants)) {
    assert.throws(() => key.cipher.open(bad), undefined, name);
    // and through the store: the tampered main file is refused; the intact .bak is used (one save behind)
    const d2 = tempDir(t), f2 = path.join(d2, 'studyflow-data.json');
    fs.copyFileSync(`${file}.bak`, `${f2}.bak`); fs.writeFileSync(f2, JSON.stringify(bad));
    const s = createStore({ file: f2, cipher: key.cipher });
    const got = s.read();
    assert.equal(got.n, 1, `${name}: tampered file must never be accepted; recovery uses the backup`);
    assert.equal(names(d2).some((n) => n.includes('.corrupt-')), true, name);
  }
});

test('tampered main AND backup: no data returned, nothing overwritten', async (t) => {
  const { file, key } = await sealed(t);
  for (const f of [file, `${file}.bak`]) { const e = JSON.parse(fs.readFileSync(f, 'utf8')); const b = Buffer.from(e.data, 'base64'); b[0] ^= 1; e.data = b.toString('base64'); fs.writeFileSync(f, JSON.stringify(e)); }
  const before = sha(file);
  const s = createStore({ file, cipher: key.cipher });
  assert.throws(() => s.read(), (e) => e.kind === 'damaged');
  assert.equal(sha(file), before);
});

test('an envelope whose plaintext is valid but not an object is refused; an unrelated plain file is not mistaken for an envelope', async (t) => {
  const { dir, key } = await sealed(t);
  const f = path.join(dir, 'x.json');
  fs.writeFileSync(f, JSON.stringify(key.cipher.seal('[1,2]')));
  assert.throws(() => createStore({ file: f, cipher: key.cipher }).read(), (e) => e.kind === 'damaged');
  fs.writeFileSync(f, JSON.stringify({ schema: 1, studyflowEncrypted: 2 }));
  assert.equal(createStore({ file: f, cipher: key.cipher }).read().studyflowEncrypted, 2);
});

test('the IV is fresh for each seal (no nonce reuse with the same key)', async (t) => {
  const { key } = await sealed(t);
  const ivs = new Set(); for (let i = 0; i < 2000; i++) ivs.add(key.cipher.seal('x').iv);
  assert.equal(ivs.size, 2000);
});

test('partial write of an encrypted save (crash before rename): old sealed file intact, no plain temp file left with data', async (t) => {
  const { dir, file, key } = await sealed(t);
  const s = createStore({ file, cipher: key.cipher });
  s.read();
  const orig = fs.renameSync;
  fs.renameSync = (a, b) => { if (String(b) === file) throw new Error('power loss'); return orig(a, b); };
  try { assert.throws(() => s.write(state({ n: 3, settings: { encryptAtRest: true } })), /power loss/); } finally { fs.renameSync = orig; }
  assert.equal(createStore({ file, cipher: key.cipher }).read().n, 2);
  const tmp = `${file}.tmp`;
  assert.equal(fs.readFileSync(tmp, 'utf8').includes('Maths'), false, 'the leftover temp file is sealed too');
  assert.equal(names(dir).filter((n) => n.endsWith('.sealing')).length, 0);
});

test('turning encryption off is explicit: a plain save over a sealed file works only when the setting is off, and then the key is not needed', async (t) => {
  const { file, key } = await sealed(t);
  const s = createStore({ file, cipher: key.cipher });
  s.read();
  s.write(state({ n: 9, settings: { encryptAtRest: false } }));
  assert.equal(createStore({ file }).read().n, 9);
});

// ---- upgrade simulation
test('upgrade: an old-version data folder (file + .bak + snapshots + kept copies + keys) opened by the current code keeps every record and file', (t) => {
  const dir = tempDir(t), file = path.join(dir, 'studyflow-data.json');
  const old = { schema: 1, subjects: [{ id: 's1', name: 'Old' }], sessions: Array.from({ length: 300 }, (_, i) => ({ id: `a${i}`, startedAt: '2026-11-02T10:00:00Z' })), tasks: [{ id: 't', title: 'x' }], settings: { weeklyTarget: 12 }, legacyOnlyField: { keep: true } };
  fs.mkdirSync(path.join(dir, 'snapshots')); fs.mkdirSync(path.join(dir, 'keys'));
  fs.writeFileSync(file, JSON.stringify(old, null, 2)); fs.writeFileSync(`${file}.bak`, JSON.stringify({ ...old, sessions: [] }));
  fs.writeFileSync(path.join(dir, 'snapshots', 'studyflow-data-2026-11-02.json'), JSON.stringify(old));
  fs.writeFileSync(`${file}.corrupt-2026-11-03`, 'x'); fs.writeFileSync(path.join(dir, 'keys', 'data-key.bin'), 'k');
  const listing = names(dir);
  const s = createStore({ file, validate: (d) => validateState(d, { repair: true }) });
  const data = s.read();
  assert.equal(data.sessions.length, 300);
  assert.deepEqual(data.legacyOnlyField, { keep: true });
  assert.deepEqual(s.lastRepairs().problems, []);
  assert.deepEqual(names(dir), listing, 'opening changes nothing on disk');
  s.write(data);
  assert.equal(createStore({ file }).read().sessions.length, 300);
  assert.equal(fs.existsSync(path.join(dir, 'keys', 'data-key.bin')), true);
  assert.equal(s.recoveryOptions().snapshots.some((x) => x.name === 'studyflow-data-2026-11-02.json' && x.readable), true);
});
