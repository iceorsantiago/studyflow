// Ollama lifecycle: started with the app, stopped on quit, and never stops an Ollama it did not start.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { tempDir } = require('./helpers.cjs');
const { createOllamaService } = require('../../src/main/ollama-service.cjs');

function setup(t, { up = false, unit = false, startOk = true, platform = process.platform } = {}) {
  const dir = tempDir(t);
  const state = { up, calls: [], spawned: [] };
  const exec = async (cmd, args) => {
    state.calls.push(args.join(' '));
    if (args[1] === 'cat') return { ok: unit };
    if (args[1] === 'start') { if (startOk) state.up = true; return { ok: startOk }; }
    if (args[1] === 'stop') { state.up = false; return { ok: true }; }
    return { ok: false };
  };
  const spawnImpl = (bin, args, opts) => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.kill = (sig) => { state.up = false; setImmediate(() => child.emit('exit', null, sig)); };
    state.spawned.push({ bin, args, host: opts.env.OLLAMA_HOST });
    state.up = true;
    return child;
  };
  const fakeBin = path.join(dir, 'ollama');
  fs.writeFileSync(fakeBin, '#!/bin/sh\n', { mode: 0o755 });
  const svc = createOllamaService({ markerFile: path.join(dir, 'state', 'ollama-started'), logFile: path.join(dir, 'logs', 'ollama.log'), env: { SF_OLLAMA_BIN: fakeBin, PATH: '' }, isUp: async () => state.up, exec, spawnImpl, readyTimeoutMs: 500, platform });
  return { svc, state, marker: path.join(dir, 'state', 'ollama-started') };
}

test('ollama service: an Ollama that is already running is used and left running on quit', async (t) => {
  const { svc, state } = setup(t, { up: true, unit: true });
  assert.deepEqual(await svc.ensure(), { running: true, started: false, how: 'external' });
  assert.equal(svc.ours(), false);
  assert.deepEqual(await svc.stop(), { stopped: false, reason: 'not ours' });
  assert.equal(state.up, true);
  assert.ok(!state.calls.includes('--user stop ollama.service'));
});

test('ollama service: starts the systemd user unit when there is one, and stops it on quit', async (t) => {
  const { svc, state, marker } = setup(t, { unit: true, platform: 'linux' }); // systemd user units exist on Linux only
  assert.deepEqual(await svc.ensure(), { running: true, started: true, how: 'unit' });
  assert.equal(fs.readFileSync(marker, 'utf8'), 'unit');
  await svc.stop();
  assert.ok(state.calls.includes('--user stop ollama.service'));
  assert.equal(state.up, false);
  assert.equal(fs.existsSync(marker), false);
});

test('ollama service: without a unit it runs ollama serve itself and stops that process on quit', async (t) => {
  const { svc, state, marker } = setup(t, { unit: false });
  const r = await svc.ensure();
  assert.deepEqual(r, { running: true, started: true, how: 'process' });
  assert.deepEqual(state.spawned[0].args, ['serve']);
  assert.equal(state.spawned[0].host, '127.0.0.1:11434');
  assert.equal(fs.readFileSync(marker, 'utf8'), 'process:4242');
  await svc.stop();
  assert.equal(state.up, false);
  assert.equal(fs.existsSync(marker), false);
});

test('ollama service: after a crash, the next run adopts the Ollama it started and stops it on quit', async (t) => {
  const { svc, state, marker } = setup(t, { up: true, unit: true });
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, 'unit');
  assert.deepEqual(await svc.ensure(), { running: true, started: false, how: 'adopted' });
  assert.equal(svc.ours(), true);
  await svc.stop();
  assert.ok(state.calls.includes('--user stop ollama.service'));
});

test('ollama service: concurrent requests start it only once; a missing binary is reported, not thrown', async (t) => {
  const { svc, state } = setup(t, { unit: false });
  await Promise.all([svc.ensure(), svc.ensure(), svc.ensure()]);
  assert.equal(state.spawned.length, 1);
  const dir = tempDir(t);
  const none = createOllamaService({ markerFile: path.join(dir, 'm'), logFile: path.join(dir, 'l'), env: { PATH: '' }, home: dir, isUp: async () => false, exec: async () => ({ ok: false }), spawnImpl: () => { throw new Error('must not spawn'); }, readyTimeoutMs: 100, systemBins: [] });
  assert.deepEqual(await none.ensure(), { running: false, started: false, how: 'missing' });
  assert.deepEqual(await none.stop(), { stopped: false, reason: 'not ours' });
});
