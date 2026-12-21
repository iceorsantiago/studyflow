// Read-only hardware and local-AI detection. Nothing here installs, downloads, writes or sends anything:
// every result stays in this process until the app shows it to the person. Each probe is injectable (tests use
// fixtures) and a failing probe yields 'unknown' rather than an error.
// Output keeps two things apart:
//   detected         what the operating system / vendor tools report (a card exists, this much memory)
//   verifiedRuntime  what was observed working (Ollama answers; a loaded model really sits in graphics memory)
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { estimateFit, tierFor, paramBillions } = require('./model-fit.cjs');

const UNKNOWN = 'unknown';
const exec = (cmd, args, timeout = 5000) => new Promise((resolve) => {
  try { execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => resolve({ ok: !error, out: String(stdout || '').trim() })); }
  catch { resolve({ ok: false, out: '' }); }
});
const safe = async (fn, fallback = UNKNOWN) => { try { const v = await fn(); return v == null ? fallback : v; } catch { return fallback; } };
const MiB = 1024 * 1024;

// ---- individual probes (all take the injectable env: { exec, readFile, platform, os, statfs })
async function probeOs(e) {
  let pretty = '';
  if (e.platform === 'linux') { try { pretty = (e.readFile('/etc/os-release').match(/^PRETTY_NAME="?([^"\n]+)"?/m) || [])[1] || ''; } catch {} }
  return { platform: e.platform, name: pretty || e.platform, release: e.os.release(), arch: e.os.arch() };
}
async function probeCpu(e) {
  const cpus = e.os.cpus() || [];
  return { model: (cpus[0]?.model || UNKNOWN).trim(), arch: e.os.arch(), logicalCores: cpus.length || UNKNOWN };
}
async function probeMemory(e) {
  if (e.platform === 'linux') {
    try {
      const t = e.readFile('/proc/meminfo');
      const kb = (k) => { const m = t.match(new RegExp(`^${k}:\\s+(\\d+)\\s*kB`, 'm')); return m ? Number(m[1]) * 1024 : null; };
      const total = kb('MemTotal'), available = kb('MemAvailable');
      if (total) return { totalBytes: total, availableBytes: available ?? e.os.freemem(), source: '/proc/meminfo' };
    } catch {}
  }
  return { totalBytes: e.os.totalmem(), availableBytes: e.os.freemem(), source: 'os module (free, not "available")' };
}

const vendorOf = (s) => (/nvidia/i.test(s) ? 'NVIDIA' : /advanced micro|amd|ati\b|radeon/i.test(s) ? 'AMD' : /intel/i.test(s) ? 'Intel' : /apple/i.test(s) ? 'Apple' : UNKNOWN);

async function gpuNvidia(e) {
  const r = await e.exec('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits']);
  if (!r.ok || !r.out) return [];
  return r.out.split('\n').map((line) => {
    const [name, total, free, driver] = line.split(',').map((s) => s.trim());
    const t = Number(total), f = Number(free);
    return { vendor: 'NVIDIA', name, vramTotalBytes: Number.isFinite(t) ? t * MiB : null, vramFreeBytes: Number.isFinite(f) ? f * MiB : null, driver: driver || null, source: 'nvidia-smi' };
  }).filter((g) => g.name);
}
async function gpuRocm(e) {
  const r = await e.exec('rocm-smi', ['--showproductname', '--showmeminfo', 'vram', '--json']);
  if (!r.ok || !r.out) return [];
  let j; try { j = JSON.parse(r.out); } catch { return []; }
  return Object.entries(j).filter(([k]) => /^card/i.test(k)).map(([, v]) => {
    const total = Number(v['VRAM Total Memory (B)']), used = Number(v['VRAM Total Used Memory (B)']);
    return { vendor: 'AMD', name: v['Card Series'] || v['Card series'] || v['Card model'] || 'AMD GPU', vramTotalBytes: Number.isFinite(total) ? total : null, vramFreeBytes: Number.isFinite(total) && Number.isFinite(used) ? total - used : null, driver: null, source: 'rocm-smi' };
  });
}
async function gpuSysfs(e) { // AMD amdgpu exposes memory totals here without any tool
  const out = [];
  let cards = []; try { cards = e.readdir('/sys/class/drm').filter((n) => /^card\d+$/.test(n)); } catch {}
  for (const c of cards) {
    const dir = `/sys/class/drm/${c}/device`;
    try {
      const vendorId = e.readFile(`${dir}/vendor`).trim();
      const total = Number(e.readFile(`${dir}/mem_info_vram_total`)), used = Number(e.readFile(`${dir}/mem_info_vram_used`));
      if (vendorId === '0x1002' && Number.isFinite(total) && total > 0) out.push({ vendor: 'AMD', name: 'AMD GPU', vramTotalBytes: total, vramFreeBytes: Number.isFinite(used) ? total - used : null, driver: 'amdgpu', source: 'sysfs' });
    } catch {}
  }
  return out;
}
async function gpuLspci(e) {
  const r = await e.exec('lspci', ['-mm']);
  if (!r.ok) return [];
  return r.out.split('\n').filter((l) => /"(VGA compatible controller|3D controller|Display controller)"/.test(l)).map((l) => {
    const parts = l.match(/"([^"]*)"/g)?.map((s) => s.slice(1, -1)) || [];
    const name = `${parts[1] || ''} ${parts[2] || ''}`.trim();
    return { vendor: vendorOf(name), name: name || UNKNOWN, vramTotalBytes: null, vramFreeBytes: null, driver: null, source: 'lspci' };
  });
}
async function gpuWindows(e) {
  const r = await e.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress'], 8000);
  if (!r.ok || !r.out) return [];
  let j; try { j = JSON.parse(r.out); } catch { return []; }
  return (Array.isArray(j) ? j : [j]).map((g) => ({ vendor: vendorOf(g.Name || ''), name: g.Name || UNKNOWN,
    // AdapterRAM is a 32-bit field: it reads 4 GB for any bigger card, so it is not trusted as a size.
    vramTotalBytes: Number(g.AdapterRAM) > 0 && Number(g.AdapterRAM) < 4 * 1024 ** 3 - MiB ? Number(g.AdapterRAM) : null, vramFreeBytes: null, driver: g.DriverVersion || null, source: 'Get-CimInstance' }));
}
/** Merges tools: sized entries (nvidia-smi / rocm-smi / sysfs) win; lspci / PowerShell names fill in the rest. */
async function probeGpus(e) {
  const sized = [...(await gpuNvidia(e)), ...(await gpuRocm(e))];
  if (!sized.length) sized.push(...(e.platform === 'linux' ? await gpuSysfs(e) : []));
  const named = e.platform === 'win32' ? await gpuWindows(e) : e.platform === 'linux' ? await gpuLspci(e) : [];
  const out = [...sized];
  for (const g of named) {
    const dup = out.find((s) => s.vendor === g.vendor);
    if (dup) { if (dup.name === 'AMD GPU' && g.name !== UNKNOWN) dup.name = g.name; continue; }
    out.push(g);
  }
  return out;
}
async function probeDisk(e, dir) {
  const s = e.statfs(dir);
  return { path: dir, freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
}

/** Ollama installed / running / models, through the existing service and client code (GET only). */
async function probeOllama(e) {
  const out = { installed: UNKNOWN, binary: '', running: false, version: '', models: [], loaded: [] };
  if (e.findBinary) { const bin = await safe(() => e.findBinary(), ''); out.binary = bin || ''; out.installed = !!bin; }
  const base = e.ollamaUrl.replace(/\/$/, '');
  const get = async (route) => { const r = await e.fetch(`${base}${route}`, { method: 'GET', signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
  try { out.version = (await get('/api/version')).version || ''; out.running = true; } catch { return out; }
  if (out.installed === false || out.installed === UNKNOWN) out.installed = true; // it answers, so it is there
  try {
    const tags = await get('/api/tags');
    out.models = (tags.models || []).map((m) => ({
      name: m.name || m.model, sizeBytes: m.size || 0, digest: m.digest || '', modifiedAt: m.modified_at || '',
      parameterSize: m.details?.parameter_size || '', quantization: m.details?.quantization_level || '', family: m.details?.family || '', families: m.details?.families || [],
      format: m.details?.format || '', paramBillions: paramBillions(m.details?.parameter_size)
    })).filter((m) => m.name);
  } catch { out.models = UNKNOWN; }
  try { out.loaded = ((await get('/api/ps')).models || []).map((m) => ({ name: m.name || m.model, sizeBytes: m.size || 0, sizeVramBytes: m.size_vram || 0, contextLength: m.context_length || null })); } catch { out.loaded = UNKNOWN; }
  return out;
}

/**
 * @param {{ dataDir?: string, ollamaUrl?: string, findBinary?: () => string, probes?: object, env?: object }} opts
 *   probes: replace any of os, cpu, memory, gpus, disk, ollama with an async function (tests).
 */
const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/;
function createHardware({ dataDir = os.homedir(), ollamaUrl = 'http://127.0.0.1:11434', findBinary, probes = {}, env = {} } = {}) {
  const e = { exec, platform: process.platform, os, readFile: (p) => fs.readFileSync(p, 'utf8'), readdir: (p) => fs.readdirSync(p), statfs: (p) => fs.statfsSync(p), fetch: globalThis.fetch, findBinary, ollamaUrl, ...env };
  if (!LOOPBACK.test(ollamaUrl)) e.ollamaUrl = 'http://127.0.0.1:11434'; // loopback only
  const p = { os: probeOs, cpu: probeCpu, memory: probeMemory, gpus: probeGpus, disk: (x) => probeDisk(x, dataDir), ollama: probeOllama, ...probes };

  // `options.ollamaUrl` lets the caller probe the endpoint chosen in Settings; anything but a loopback address is ignored.
  async function detect(options = {}) {
    const ee = (typeof options?.ollamaUrl === 'string' && LOOPBACK.test(options.ollamaUrl)) ? { ...e, ollamaUrl: options.ollamaUrl } : e;
    const [osInfo, cpu, ram, gpus, disk, ollama] = await Promise.all(['os', 'cpu', 'memory', 'gpus', 'disk', 'ollama'].map((k) => safe(() => p[k](ee), k === 'gpus' ? [] : UNKNOWN)));
    const g = Array.isArray(gpus) ? gpus : [];
    const hw = { ram: ram === UNKNOWN ? null : ram, gpus: g };
    const models = Array.isArray(ollama?.models) ? ollama.models : [];
    const loaded = Array.isArray(ollama?.loaded) ? ollama.loaded : [];
    const onGpu = loaded.filter((m) => m.sizeVramBytes > 0);
    const verifiedRuntime = {
      ollamaResponding: ollama === UNKNOWN ? UNKNOWN : !!ollama.running,
      // Only a model that is loaded right now proves anything about the graphics card.
      gpuUsedByOllama: !loaded.length ? UNKNOWN : onGpu.length > 0,
      loadedModels: loaded.map((m) => ({ name: m.name, inGraphicsMemoryBytes: m.sizeVramBytes, totalBytes: m.sizeBytes, contextLength: m.contextLength })),
      note: 'Detected hardware is what the system reports. Only the fields here were seen working; "unknown" means nothing was loaded or measured yet.'
    };
    const fits = models.map((m) => ({ name: m.name, ...estimateFit(m, hw) }));
    return {
      detected: { os: osInfo, cpu, ram: hw.ram || UNKNOWN, gpus: g.length ? g : (Array.isArray(gpus) ? 'none found' : UNKNOWN), disk, ollama },
      verifiedRuntime,
      tier: tierFor(hw),
      modelFit: fits,
      privacy: 'Read on this computer only and never sent anywhere.'
    };
  }
  return { detect, _hw: (r) => ({ ram: r.detected.ram === UNKNOWN ? null : r.detected.ram, gpus: Array.isArray(r.detected.gpus) ? r.detected.gpus : [] }) };
}

module.exports = { createHardware, probeOs, probeCpu, probeMemory, probeGpus, probeDisk, probeOllama, UNKNOWN };
