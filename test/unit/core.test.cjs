// paths, env, log, store, autostart
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, POSIX_MODES } = require('./helpers.cjs');
const { resolvePaths } = require('../../src/main/paths.cjs');
const { parseEnv, loadEnvFiles } = require('../../src/main/env.cjs');
const { createLogger, redact } = require('../../src/main/log.cjs');
const { createStore } = require('../../src/main/store.cjs');
const { setAutostart, desktopEntry, linuxLaunchCommand } = require('../../src/main/autostart.cjs');

const mode = (file) => fs.statSync(file).mode & 0o777;

test('paths follow XDG defaults', () => {
  const p = resolvePaths({ platform: 'linux', env: {}, home: '/home/u', documents: '/home/u/Documents' });
  assert.equal(p.store, '/home/u/.local/share/studyflow/studyflow-data.json');
  assert.equal(p.logs, '/home/u/.local/state/studyflow/logs');
  assert.equal(p.voice, '/home/u/.local/share/studyflow/voice');
  assert.equal(p.envFile, '/home/u/.config/studyflow/.env');
  assert.equal(p.autostart, '/home/u/.config/autostart/studyflow.desktop');
  assert.equal(p.materials, '/home/u/Documents/Course materials');
});

test('paths honour XDG variables and app overrides, ignore relative XDG values', () => {
  const p = resolvePaths({ platform: 'linux', env: { XDG_DATA_HOME: '/x/data', XDG_STATE_HOME: 'relative', SF_MATERIALS_DIR: '/m', SF_VOICE_DIR: '/v' }, home: '/h' });
  assert.equal(p.store, '/x/data/studyflow/studyflow-data.json');
  assert.equal(p.logs, '/h/.local/state/studyflow/logs');
  assert.equal(p.materials, '/m');
  assert.equal(p.voice, '/v');
  assert.equal(resolvePaths({ platform: 'linux', env: { SF_DATA_DIR: '/d' }, home: '/h' }).store, '/d/studyflow-data.json');
});

test('parseEnv handles quotes, export, comments', () => {
  assert.deepEqual(parseEnv('# c\nexport A=1\nB = "two words"\nC=\'x#y\'\nD=val # note\nbad line\n'), { A: '1', B: 'two words', C: 'x#y', D: 'val' });
});

test('loadEnvFiles never overrides existing variables and skips missing files', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'a.env'), 'X=file\nY=file');
  const env = { X: 'shell' };
  const loaded = loadEnvFiles([path.join(dir, 'missing'), path.join(dir, 'a.env')], env);
  assert.deepEqual(env, { X: 'shell', Y: 'file' });
  assert.equal(loaded.length, 1);
});

test('logger writes JSON lines, redacts keys, rotates', (t) => {
  const dir = tempDir(t);
  const log = createLogger({ dir, level: 'info' });
  log.debug('hidden');
  log.info('saved', { key: 'sk-ant-api03-abcdefghijklmnop', other: 'AIzaSyAbcdefghijklmnopqrstu' });
  const lines = fs.readFileSync(log.file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].msg, 'saved');
  assert.doesNotMatch(JSON.stringify(lines), /abcdefghijklmnop|bcdefghijklmnopqrstu/);
  if (POSIX_MODES) assert.equal(mode(log.file), 0o600);
  fs.writeFileSync(log.file, 'x'.repeat(1024 * 1024 + 1));
  log.error('after rotate', { error: new Error('boom') });
  assert.ok(fs.existsSync(log.file + '.1'));
  assert.match(fs.readFileSync(log.file, 'utf8'), /"error":"boom"/);
  assert.equal(redact('token AQ.Ab12cdefgh'), 'token AQ.Ab12…[redacted]');
});

test('redact masks API keys, bearer tokens and URL credentials everywhere', (t) => {
  const openai = 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWx';
  assert.doesNotMatch(redact(`key ${openai}`), /MnOpQrSt/);
  assert.match(redact(`key ${openai}`), /sk-proj…\[redacted\]/);
  assert.doesNotMatch(redact('sk-ant-api03-secretsecretsecret'), /secretsecret/);
  assert.equal(redact('Authorization: Bearer abc123.def456-ghi789'), 'Authorization: Bearer [redacted]');
  assert.equal(redact('GET /v1?key=AIzaSyAbcdefghijklmnop&alt=json'), 'GET /v1?key=[redacted]&alt=json');
  assert.equal(redact('plain text, sk-short and task-list stay'), 'plain text, sk-short and task-list stay');
  // Messages and error fields are masked too, not only field values.
  const dir = tempDir(t);
  const log = createLogger({ dir, level: 'info' });
  log.warn(`request failed for ${openai}`, { error: new Error('401 Bearer abcdefghijklmnop rejected') });
  const text = fs.readFileSync(log.file, 'utf8');
  assert.doesNotMatch(text, /MnOpQrSt|abcdefghijklmnop/);
});

test('store round-trips, keeps a backup, uses private permissions', (t) => {
  const dir = tempDir(t);
  const store = createStore({ file: path.join(dir, 'data', 'studyflow-data.json') });
  assert.equal(store.read(), null);
  store.write({ schema: 1, n: 1 });
  store.write({ schema: 1, n: 2 });
  assert.deepEqual(store.read(), { schema: 1, n: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.backup, 'utf8')), { schema: 1, n: 1 });
  if (POSIX_MODES) { assert.equal(mode(store.file), 0o600); assert.equal(mode(path.dirname(store.file)), 0o700); }
  assert.equal(fs.existsSync(store.file + '.tmp'), false);
  assert.throws(() => store.write(null), /must be an object/);
  assert.throws(() => store.write([1]), /must be an object/);
});

test('store recovers from a damaged file using the backup and keeps the damaged copy', (t) => {
  const dir = tempDir(t);
  const store = createStore({ file: path.join(dir, 'studyflow-data.json') });
  store.write({ schema: 1, n: 1 });
  store.write({ schema: 1, n: 2 });
  fs.writeFileSync(store.file, '{"schema":1, broken');
  assert.deepEqual(store.read(), { schema: 1, n: 1 });
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.corrupt-')).length, 1);
  // The next save must back up the recovered data, not the damaged file.
  store.write({ schema: 1, n: 3 });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.backup, 'utf8')), { schema: 1, n: 1 });
});

test('store refuses to pretend a damaged file is empty when the backup is damaged too', (t) => {
  const dir = tempDir(t);
  const store = createStore({ file: path.join(dir, 'studyflow-data.json') });
  fs.writeFileSync(store.file, 'not json');
  assert.throws(() => store.read(), (e) => e.kind === 'damaged' && /could not be read/.test(e.message));
  assert.equal(store.isLocked(), true);
});

test('store migrates a legacy file by copying, never deleting the original', (t) => {
  const dir = tempDir(t);
  const legacy = path.join(dir, 'old', 'studyflow-data.json');
  fs.mkdirSync(path.dirname(legacy));
  fs.writeFileSync(legacy, '{"schema":1,"from":"old"}');
  const store = createStore({ file: path.join(dir, 'new', 'studyflow-data.json'), legacyFiles: [legacy] });
  assert.equal(store.migrateLegacy(), legacy);
  assert.deepEqual(store.read(), { schema: 1, from: 'old' });
  assert.ok(fs.existsSync(legacy));
  assert.equal(store.migrateLegacy(), null); // already migrated: never overwritten
});

test('autostart writes, quotes and removes the desktop entry', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'autostart', 'studyflow.desktop');
  assert.deepEqual(setAutostart({ file, command: ['/home/u/My Apps/studyflow'] }, true), { ok: true, enabled: true });
  assert.match(fs.readFileSync(file, 'utf8'), /^Exec="\/home\/u\/My Apps\/studyflow" --hidden$/m);
  assert.equal(setAutostart({ file, command: null }, true).ok, false);
  setAutostart({ file, command: null }, false);
  assert.equal(fs.existsSync(file), false);
  assert.match(desktopEntry(['/bin/x$y']), /Exec="\/bin\/x\\\$y" --hidden/);
});

test('autostart on Linux: an AppImage is started from its file, never from its temporary mount', () => {
  const mount = '/tmp/.mount_StudyFabc123', image = '/home/u/Apps/StudyFlow-0.2.0-x64.AppImage';
  const run = (o) => linuxLaunchCommand({ home: '/home/u', packaged: true, exists: () => false, env: {}, ...o });
  assert.deepEqual(run({ env: { APPIMAGE: image, APPDIR: mount }, execPath: `${mount}/usr/lib/studyflow/studyflow` }), [image]);
  // the .deb started from a terminal that is itself an AppImage inherits that terminal's variables
  assert.deepEqual(run({ env: { APPIMAGE: '/home/u/term.AppImage', APPDIR: '/tmp/.mount_term' }, execPath: '/usr/lib/studyflow/studyflow' }), ['/usr/lib/studyflow/studyflow']);
  assert.deepEqual(run({ execPath: '/usr/lib/studyflow/studyflow' }), ['/usr/lib/studyflow/studyflow']);
  assert.equal(run({ packaged: false, execPath: '/x/electron' }), null);
  if (process.platform !== 'win32') assert.deepEqual(run({ exists: (p) => p === '/home/u/.local/bin/studyflow', execPath: '/x' }), ['/home/u/.local/bin/studyflow']);
});

test('store keeps one snapshot per day, at most 7', (t) => {
  const dir = tempDir(t);
  let day = '2026-10-01';
  const store = createStore({ file: path.join(dir, 'studyflow-data.json'), today: () => day });
  for (let i = 1; i <= 10; i++) { day = `2026-10-${String(i).padStart(2, '0')}`; store.write({ schema: 1, n: i }); store.write({ schema: 1, n: i, again: true }); }
  const snaps = fs.readdirSync(store.snapshotDir).sort();
  assert.equal(snaps.length, 7);
  assert.equal(snaps.at(-1), 'studyflow-data-2026-10-10.json');
  // a snapshot is the data as it was before the first save of that day
  assert.equal(JSON.parse(fs.readFileSync(path.join(store.snapshotDir, 'studyflow-data-2026-10-10.json'), 'utf8')).n, 9);
  if (POSIX_MODES) assert.equal(mode(path.join(store.snapshotDir, snaps[0])), 0o600);
});

test('store encrypts at rest when asked, seals the old copies, and refuses to save over data it cannot open', async (t) => {
  const dir = tempDir(t);
  const { createDataKey } = require('../../src/main/datakey.cjs');
  const flip = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
  const safeStorage = { getSelectedStorageBackend: () => 'gnome_libsecret', isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => flip(Buffer.from(s)), decryptStringAsync: async (b) => ({ result: flip(b).toString() }) };
  const key = createDataKey({ dir: path.join(dir, 'keys'), safeStorage });
  assert.equal(await key.ensure(), true);
  const file = path.join(dir, 'studyflow-data.json');
  const store = createStore({ file, cipher: key.cipher, today: () => '2026-10-01' });
  store.write({ schema: 1, grades: 'plain first' });
  store.write({ schema: 1, grades: 'secret 1.7/10', settings: { encryptAtRest: true } });
  const raw = fs.readFileSync(file, 'utf8');
  assert.match(raw, /"studyflowEncrypted":1/);
  assert.doesNotMatch(raw, /secret/);
  assert.doesNotMatch(fs.readFileSync(store.backup, 'utf8'), /plain first/, 'the plain .bak was sealed too');
  assert.doesNotMatch(fs.readFileSync(path.join(store.snapshotDir, 'studyflow-data-2026-10-01.json'), 'utf8'), /plain first/);
  assert.equal(store.read().grades, 'secret 1.7/10');
  // a second launch with the key loaded from the keyring
  const again = createDataKey({ dir: path.join(dir, 'keys'), safeStorage });
  assert.equal(await again.load(), true);
  assert.equal(createStore({ file, cipher: again.cipher }).read().grades, 'secret 1.7/10');
  // without the keyring: no reading, and no saving over the real data
  const lockedOut = createStore({ file, cipher: { ready: () => false } });
  assert.throws(() => lockedOut.read(), /encrypted/);
  assert.throws(() => lockedOut.write({ schema: 1 }), /Not saved/);
  assert.match(fs.readFileSync(file, 'utf8'), /studyflowEncrypted/);
  assert.equal(fs.readdirSync(dir).filter((n) => n.includes('.corrupt-')).length, 0, 'locked data is not treated as damaged');
});

test('a repeating plan that ended before its first date never occurs (paused objective)', () => {
  const core = require('../../src/renderer/core.js').createCore({ getState: () => ({ plans: [], scheduleChanges: [] }) });
  const plan = { id: 'p', date: '2026-12-21', recurrence: 'weekly', weekday: 0, repeatUntil: '2026-12-18' };
  assert.equal(core.occursOn(plan, '2026-12-21'), false);
  assert.equal(core.occursOn({ ...plan, repeatUntil: '2027-01-30' }, '2026-12-21'), true);
});
