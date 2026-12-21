const test = require('node:test');
const assert = require('node:assert/strict');
const { createHardware } = require('../../src/main/hardware.cjs');
const { estimateFit, tierFor, routeByLevel } = require('../../src/main/model-fit.cjs');

const GB = 1024 ** 3;
const jsonRes = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });
const ollamaFetch = ({ models = [], loaded = [], down = false } = {}) => async (url) => {
  if (down) throw new Error('ECONNREFUSED');
  if (url.endsWith('/api/version')) return jsonRes({ version: '0.9.0' });
  if (url.endsWith('/api/tags')) return jsonRes({ models });
  if (url.endsWith('/api/ps')) return jsonRes({ models: loaded });
  return jsonRes({}, false);
};
const meminfo = (totalGb, availGb) => `MemTotal: ${totalGb * 1024 * 1024} kB\nMemAvailable: ${availGb * 1024 * 1024} kB\n`;
const mk = ({ cmds = {}, files = {}, fetch = ollamaFetch(), bin = '/usr/bin/ollama' } = {}) => createHardware({
  dataDir: '/data', findBinary: () => bin,
  env: {
    platform: 'linux', fetch,
    exec: async (cmd) => (cmds[cmd] != null ? { ok: true, out: cmds[cmd] } : { ok: false, out: '' }),
    readFile: (p) => { if (p in files) return files[p]; throw new Error('ENOENT'); }, readdir: () => { throw new Error('ENOENT'); },
    statfs: () => ({ bavail: 100, bsize: GB, blocks: 500 }),
    os: { release: () => '6.12', arch: () => 'x64', cpus: () => Array(12).fill({ model: 'AMD Ryzen 5 7235HS ' }), totalmem: () => 16 * GB, freemem: () => 8 * GB }
  }
});
const model = (name, gb, params, extra = {}) => ({ name, size: gb * GB, sizeBytes: gb * GB, parameterSize: params, details: { parameter_size: params, quantization_level: 'Q4_K_M', family: 'llama' }, ...extra });
const nvidia = '"NVIDIA GeForce RTX 4050 Laptop GPU", 6141, 5800, 550.1'.replace(/"/g, '');

test('NVIDIA laptop: GPU, RAM, disk, Ollama models and tier', async () => {
  const hw = mk({ cmds: { 'nvidia-smi': nvidia }, files: { '/proc/meminfo': meminfo(16, 10), '/etc/os-release': 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\n' },
    fetch: ollamaFetch({ models: [model('qwen2.5:7b', 4.7, '7.6B'), model('nomic-embed-text', 0.3, '137M')], loaded: [{ name: 'qwen2.5:7b', size: 5e9, size_vram: 5e9, context_length: 8192 }] }) });
  const r = await hw.detect();
  assert.equal(r.detected.os.name, 'Debian GNU/Linux 13 (trixie)');
  assert.equal(r.detected.cpu.logicalCores, 12);
  assert.equal(r.detected.gpus[0].vendor, 'NVIDIA');
  assert.equal(r.detected.gpus[0].vramTotalBytes, 6141 * 1024 * 1024);
  assert.equal(r.detected.disk.freeBytes, 100 * GB);
  assert.equal(r.detected.ollama.installed, true);
  assert.equal(r.detected.ollama.models[0].quantization, 'Q4_K_M');
  assert.equal(r.verifiedRuntime.gpuUsedByOllama, true);
  assert.equal(r.tier.tier, 'Standard'); // 5.7 GB free VRAM holds about 8B at 8k context
});

test('no GPU: gpus none found, GPU use unknown until a model is loaded, CPU fit', async () => {
  const r = await mk({ files: { '/proc/meminfo': meminfo(16, 12) }, fetch: ollamaFetch({ models: [model('llama3.2:3b', 2, '3.2B')] }) }).detect();
  assert.equal(r.detected.gpus, 'none found');
  assert.equal(r.verifiedRuntime.gpuUsedByOllama, 'unknown');
  assert.equal(r.modelFit[0].fit, 'cpu');
});

test('AMD through rocm-smi and sysfs-free path', async () => {
  const rocm = JSON.stringify({ card0: { 'Card Series': 'Radeon RX 7600', 'VRAM Total Memory (B)': String(8 * GB), 'VRAM Total Used Memory (B)': String(1 * GB) } });
  const r = await mk({ cmds: { 'rocm-smi': rocm }, files: { '/proc/meminfo': meminfo(32, 20) } }).detect();
  assert.equal(r.detected.gpus[0].vendor, 'AMD');
  assert.equal(r.detected.gpus[0].vramFreeBytes, 7 * GB);
});

test('lspci only: name known, memory unknown', async () => {
  const lspci = '00:02.0 "VGA compatible controller" "Intel Corporation" "UHD Graphics 620" -r02 "Lenovo" "x"';
  const r = await mk({ cmds: { lspci }, files: { '/proc/meminfo': meminfo(8, 4) } }).detect();
  assert.equal(r.detected.gpus[0].vendor, 'Intel');
  assert.equal(r.detected.gpus[0].vramTotalBytes, null);
});

test('low RAM machine is Basic and says why', async () => {
  const r = await mk({ files: { '/proc/meminfo': meminfo(4, 1.5) } }).detect();
  assert.equal(r.tier.tier, 'Basic');
  assert.ok(r.tier.reasons.length >= 1);
});

test('Ollama missing: installed false, running false, no throw', async () => {
  const r = await mk({ bin: '', fetch: ollamaFetch({ down: true }), files: { '/proc/meminfo': meminfo(16, 8) } }).detect();
  assert.equal(r.detected.ollama.installed, false);
  assert.equal(r.detected.ollama.running, false);
  assert.equal(r.verifiedRuntime.ollamaResponding, false);
});

test('a failing probe yields unknown, not an error', async () => {
  const hw = createHardware({ probes: { gpus: async () => [], os: async () => { throw new Error('x'); }, cpu: async () => { throw new Error('boom'); }, disk: async () => { throw new Error('x'); }, memory: async () => { throw new Error('x'); } }, env: { fetch: ollamaFetch({ down: true }) } });
  const r = await hw.detect();
  assert.equal(r.detected.cpu, 'unknown');
  assert.equal(r.detected.disk, 'unknown');
  assert.equal(r.detected.ram, 'unknown');
  assert.equal(r.tier.confident, false);
});

test('non-loopback Ollama URL is replaced by loopback', async () => {
  const seen = [];
  const hw = createHardware({ ollamaUrl: 'http://evil.example:11434', env: { fetch: async (u) => { seen.push(u); throw new Error('x'); } } });
  await hw.detect();
  assert.ok(seen.length && seen.every((u) => u.startsWith('http://127.0.0.1')));
});

test('estimateFit: documented KV formula and fit classes', () => {
  const m = { name: 'x', sizeBytes: 4 * GB, arch: { layers: 32, kvHeads: 8, headDim: 128 } };
  const f = estimateFit(m, { ram: { totalBytes: 16 * GB, availableBytes: 12 * GB }, gpus: [{ vramFreeBytes: 8 * GB }] }, { contextTokens: 8192, kvType: 'f16' });
  assert.equal(f.kvCacheBytes, 2 * 32 * 8 * 128 * 2 * 8192); // 1 GiB
  assert.equal(f.fit, 'gpu');
  const small = estimateFit(m, { ram: { totalBytes: 16 * GB, availableBytes: 12 * GB }, gpus: [{ vramFreeBytes: 3 * GB }] });
  assert.equal(small.fit, 'partial');
  const none = estimateFit({ name: 'big', sizeBytes: 40 * GB }, { ram: { totalBytes: 16 * GB, availableBytes: 12 * GB }, gpus: [] });
  assert.equal(none.fit, 'no');
  assert.equal(estimateFit({ name: 'n' }, {}).fit, 'unknown');
});

test('tier boundaries follow the documented rule', () => {
  assert.equal(tierFor({ ram: { totalBytes: 64 * GB, availableBytes: 50 * GB }, gpus: [{ name: 'RTX 4090', vramFreeBytes: 24 * GB }] }).tier, 'Advanced');
  assert.equal(tierFor({ ram: { totalBytes: 64 * GB, availableBytes: 50 * GB }, gpus: [] }).tier, 'Standard'); // capped without a GPU
  assert.equal(tierFor({ ram: { totalBytes: 16 * GB, availableBytes: 10 * GB }, gpus: [{ vramFreeBytes: 6 * GB }] }).tier, 'Standard');
  assert.equal(tierFor({}).confident, false);
});

const hw16 = { ram: { totalBytes: 16 * GB, availableBytes: 12 * GB }, gpus: [{ vramFreeBytes: 6 * GB }] };
const installed = [model('llama3.2:3b', 2, '3.2B'), model('qwen2.5:7b', 4.7, '7.6B'), model('qwen2.5:14b', 9, '14.8B'), model('nomic-embed-text', 0.3, '137M')]
  .map((m) => ({ name: m.name, sizeBytes: m.sizeBytes, parameterSize: m.details.parameter_size, family: m.name.includes('embed') ? 'nomic-bert' : 'llama' }));

test('routing by level: deterministic, skips embeddings, respects fit', () => {
  const low = routeByLevel({ level: 'LOW', installed, hw: hw16 });
  assert.equal(low.model, 'llama3.2:3b');
  assert.equal(routeByLevel({ level: 'MEDIUM', installed, hw: hw16 }).model, 'llama3.2:3b');
  assert.equal(routeByLevel({ level: 'HIGH', installed, hw: hw16 }).model, 'qwen2.5:7b');
  const crit = routeByLevel({ level: 'CRITICAL', installed, hw: hw16 });
  assert.equal(crit.model, 'qwen2.5:7b'); // 14b does not fit 6 GB VRAM but partial pool is not used while others fit
  assert.deepEqual(routeByLevel({ level: 'HIGH', installed, hw: hw16 }), routeByLevel({ level: 'HIGH', installed: [...installed].reverse(), hw: hw16 }));
});

test('routing fallbacks: none installed, nothing fits, smaller than wanted, pinned', () => {
  const none = routeByLevel({ level: 'HIGH', installed: [installed[3]], hw: hw16 });
  assert.equal(none.model, null); assert.equal(none.fallback, 'none-installed');
  const tiny = { ram: { totalBytes: 4 * GB, availableBytes: 2.5 * GB }, gpus: [] };
  const nofit = routeByLevel({ level: 'HIGH', installed, hw: tiny });
  assert.equal(nofit.fallback, 'nothing-fits'); assert.equal(nofit.model, 'llama3.2:3b');
  const smaller = routeByLevel({ level: 'HIGH', installed: [installed[0]], hw: hw16 });
  assert.equal(smaller.fallback, 'smaller-than-wanted');
  assert.equal(routeByLevel({ level: 'LOW', installed, hw: hw16, pinned: 'qwen2.5:7b' }).model, 'qwen2.5:7b');
  assert.equal(routeByLevel({ level: 'bogus', installed, hw: hw16 }).level, 'MEDIUM');
});

test('detect() probes the loopback endpoint it is given and ignores any other address', async () => {
  const seen = [];
  const hw = createHardware({ env: { fetch: async (u) => { seen.push(String(u)); throw new Error('down'); } }, probes: { gpus: async () => [], os: async () => ({}), cpu: async () => ({}), memory: async () => ({}), disk: async () => ({}) } });
  await hw.detect({ ollamaUrl: 'http://localhost:9999' });
  assert.ok(seen.length && seen.every((u) => u.startsWith('http://localhost:9999')), seen.join());
  seen.length = 0;
  await hw.detect({ ollamaUrl: 'http://evil.example:11434' });
  assert.ok(seen.length && seen.every((u) => u.startsWith('http://127.0.0.1:11434')), seen.join());
  seen.length = 0;
  await hw.detect();
  assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1:11434')));
});
