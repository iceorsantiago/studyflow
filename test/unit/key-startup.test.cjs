const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createKeyStartup } = require('../../src/main/key-startup.cjs');
const { createDataKey } = require('../../src/main/datakey.cjs');
const { createStore } = require('../../src/main/store.cjs');
const { tempDir } = require('./helpers.cjs');

// A fake timer so the tests never wait: fire() runs the pending timeout callbacks.
function fakeTimers() {
  const pending = new Set();
  return { setTimer: (fn) => { const t = { fn }; pending.add(t); return t; }, clearTimer: (t) => pending.delete(t), fire: () => { for (const t of [...pending]) { pending.delete(t); t.fn(); } } };
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('key loaded in time: state ready, no timeout message', async () => {
  const ks = createKeyStartup({ load: async () => true, ...fakeTimers() });
  assert.equal(await ks.wait(), 'ready');
  assert.equal(ks.pending(), false);
  assert.equal(ks.message(), null);
});

test('no key (answered false) is "absent", not a timeout', async () => {
  const ks = createKeyStartup({ load: async () => false, ...fakeTimers() });
  assert.equal(await ks.wait(), 'absent');
  assert.equal(ks.message(), null);
});

test('a keyring that never answers times out with a clear message', async () => {
  const timers = fakeTimers(), never = deferred();
  const ks = createKeyStartup({ load: () => never.promise, ...timers });
  const waiting = ks.start();
  assert.equal(ks.pending(), true);
  timers.fire();
  assert.equal(await waiting, 'timeout');
  assert.equal(ks.pending(), false);
  assert.match(ks.message(), /keyring did not answer in time.*Your data was not touched.*Try again/s);
});

test('a late answer after the timeout is still accepted', async () => {
  const timers = fakeTimers(), slow = deferred();
  const ks = createKeyStartup({ load: () => slow.promise, ...timers });
  const waiting = ks.start();
  timers.fire();
  assert.equal(await waiting, 'timeout');
  slow.resolve(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(ks.state(), 'ready');
  assert.equal(ks.message(), null);
});

test('retry after a timeout reuses the call still in flight and is bounded again', async () => {
  const timers = fakeTimers(), slow = deferred();
  let calls = 0;
  const ks = createKeyStartup({ load: () => { calls++; return slow.promise; }, ...timers });
  const first = ks.start(); timers.fire(); await first;
  const again = ks.retry(); timers.fire();
  assert.equal(await again, 'timeout');
  assert.equal(calls, 1);
});

test('a loader that throws becomes "failed" and never rejects', async () => {
  const ks = createKeyStartup({ load: async () => { throw new Error('dbus'); }, ...fakeTimers() });
  assert.equal(await ks.wait(), 'failed');
});

test('timed-out key + encrypted data file: reads stay locked, nothing is written or lost', async (t) => {
  const dir = tempDir(t);
  // Build an encrypted file with a working keyring.
  const okStorage = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => Buffer.from(s), decryptStringAsync: async (b) => ({ result: b.toString() }), getSelectedStorageBackend: () => 'gnome_libsecret' };
  const dk1 = createDataKey({ dir: path.join(dir, 'keys'), safeStorage: okStorage });
  assert.equal(await dk1.ensure(), true);
  const file = path.join(dir, 'data.json');
  const s1 = createStore({ file, cipher: dk1.cipher });
  s1.write({ schema: 1, settings: { encryptAtRest: true }, sessions: [] });
  const before = fs.readFileSync(file, 'utf8');
  assert.match(before, /studyflowEncrypted/);
  // New start: the key file exists but the keyring never answers.
  const never = deferred();
  const stuck = { ...okStorage, decryptStringAsync: () => never.promise };
  const dk2 = createDataKey({ dir: path.join(dir, 'keys'), safeStorage: stuck });
  const timers = fakeTimers();
  const ks = createKeyStartup({ load: () => dk2.load(), ...timers });
  const waiting = ks.wait(); timers.fire();
  assert.equal(await waiting, 'timeout');
  const s2 = createStore({ file, cipher: dk2.cipher, platform: 'linux' }); // the Windows wording is checked in windows.test.cjs
  assert.throws(() => s2.read(), /keyring/);
  assert.equal(s2.lockInfo().kind, 'keyring-locked');
  assert.throws(() => s2.write({ schema: 1, settings: { encryptAtRest: true }, sessions: [] }));
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the encrypted file is byte-for-byte unchanged');
});
