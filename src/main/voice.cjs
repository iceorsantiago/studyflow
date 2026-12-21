// Offline English/Spanish speech-to-text: whisper.cpp's whisper-cli + the multilingual ggml small model.
// whisper.cpp publishes no Linux binaries, so the engine is found on the system or built once from a
// pinned, checksum-verified source release (needs cmake and a C++ compiler). The model is downloaded
// once and checksum-verified. The renderer only sends raw audio samples; this module is the only thing
// that runs the engine.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

const PINS = {
  source: { url: 'https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.5.tar.gz', sha256: 'ff1a9053feb509ff9d7729703355541ae9690073a6b1c40eb692c962e0dc1720', bytes: 9626464, label: 'speech engine source' },
  // "Accurate": Whisper large-v3-turbo, 5-bit (AA-WER ~4.6 %); about 1 s per 30 s of speech on the GPU engine, about
  // real time on a laptop CPU. Same pinned revision as the small model.
  turbo: { url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin', sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', bytes: 574041195, label: 'accurate speech model' },
  model: { url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin', sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', bytes: 487601967, label: 'speech model' }
};
const LANGUAGES = ['auto', 'en', 'es'];
// Whisper tends to invent these few phrases from silence or background noise; a transcript that is only one of them is dropped.
const PHANTOM = /^(?:(?:thank you|thanks|thanks for watching|thank you for watching|please subscribe|bye|you|gracias|gracias por ver el video|suscr[ií]bete)[.! ]*)+$/i;

/** First executable named `name` on PATH, or ''. On Windows only real .exe files count (no shell is used to run them). */
function which(name, envPath = process.env.PATH || '', platform = process.platform, isExe = (full) => { fs.accessSync(full, fs.constants.X_OK); return fs.statSync(full).isFile(); }) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path;
  for (const dir of String(envPath).split(P.delimiter).filter(Boolean)) {
    const full = P.join(dir.replace(/^"(.*)"$/, '$1'), win && !/\.exe$/i.test(name) ? `${name}.exe` : name);
    try { if (isExe(full)) return full; } catch {}
  }
  return '';
}
const pathOf = (env) => env.PATH ?? env.Path ?? '';

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.stdout.on('data', () => {});
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`))));
  });
}

// SF_WHISPER_GPU=vulkan or cuda builds the speech engine for the GPU (whisper.cpp's ggml backends). It needs
// the system packages first (Vulkan: libvulkan-dev glslc; CUDA: nvidia-cuda-toolkit), so it is opt-in.
// The Vulkan engine is built automatically when everything it needs is installed (the NVIDIA/Mesa Vulkan driver,
// libvulkan-dev, glslc, spirv-headers); SF_WHISPER_GPU=cpu turns that off.
function vulkanReady(env = process.env, exists = fs.existsSync, platform = process.platform) {
  if (platform !== 'linux') return false; // the build-from-source GPU path is Linux only
  if (String(env.SF_WHISPER_GPU || '').toLowerCase() === 'cpu') return false;
  const icd = ['/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d'].some((d) => { try { return fs.readdirSync(d).some((f) => f.endsWith('.json')); } catch { return false; } });
  const spirv = ['/usr/share/cmake/SPIRV-Headers', '/usr/lib/x86_64-linux-gnu/cmake/SPIRV-Headers', '/usr/lib/cmake/SPIRV-Headers'].some((d) => exists(d));
  return icd && spirv && exists('/usr/include/vulkan/vulkan.h') && !!which('glslc', pathOf(env));
}
function gpuFlags(env = process.env) {
  const gpu = String(env.SF_WHISPER_GPU || '').toLowerCase();
  return gpu === 'vulkan' ? ['-DGGML_VULKAN=ON'] : gpu === 'cuda' ? ['-DGGML_CUDA=ON'] : [];
}

function wav16(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const toFloat32 = (x) => { if (x instanceof Float32Array) return x; const u8 = x instanceof ArrayBuffer ? new Uint8Array(x) : new Uint8Array(x.buffer, x.byteOffset, x.byteLength); return new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)); };
// Whisper describes non-speech in brackets ([BLANK_AUDIO], (BEEPING), *music*) and turns noise into stray
// characters; none of that is something the person said.
const clean = (text) => String(text || '')
  .replace(/\[[^\]]{1,40}\]/g, ' ')
  .replace(/\([A-Z][A-Z\s]{1,39}\)/g, ' ')
  .replace(/\((?:silence|music|noise|inaudible|beep\w*|static|laugh\w*|cough\w*|sigh\w*)[^)]{0,30}\)/gi, ' ')
  .replace(/\*[^*]{1,30}\*/g, ' ')
  .replace(/♪+/g, ' ')
  .replace(/\s+/g, ' ').trim();
// English and Spanish speech always has Latin letters; output without any (noise read as Georgian, symbols) is dropped.
const finish = (text) => { const t = clean(text); return PHANTOM.test(t) || !/[A-Za-zÀ-ÿ]/.test(t) ? '' : t; };

/**
 * @param {{ dir: string, env?: NodeJS.ProcessEnv, log?: any, fetchImpl?: typeof fetch }} opts
 */
function createVoice({ dir, env = process.env, log, fetchImpl = fetch, customEngine = () => '', platform = process.platform }) {
  const win = platform === 'win32';
  const builtEngine = () => path.join(dir, 'engine', win ? 'whisper-cli.exe' : 'whisper-cli');
  // Which local model: 'small' (standard) or 'turbo' (accurate), kept next to the models.
  const choiceFile = () => path.join(dir, 'model-choice.json');
  const choice = () => { try { return JSON.parse(fs.readFileSync(choiceFile(), 'utf8')).model === 'turbo' ? 'turbo' : 'small'; } catch { return 'small'; } };
  const pin = () => (choice() === 'turbo' ? PINS.turbo : PINS.model);
  const modelPath = () => path.join(dir, choice() === 'turbo' ? 'ggml-large-v3-turbo-q5_0.bin' : 'ggml-small.bin');
  // How the engine this app built was compiled ('vulkan' or 'cpu'); an engine from before this file existed is 'cpu'.
  const flavorFile = () => path.join(dir, 'engine', 'flavor');
  const flavor = () => { try { return fs.readFileSync(flavorFile(), 'utf8').trim() || 'cpu'; } catch { return 'cpu'; } };
  function setModel(model) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(choiceFile(), JSON.stringify({ model: model === 'turbo' ? 'turbo' : 'small' }), { mode: 0o600 });
    return status();
  }
  const engineInfo = () => {
    if (env.SF_WHISPER_CLI) return { path: env.SF_WHISPER_CLI, source: 'env' };
    const chosen = customEngine();
    if (chosen && fs.existsSync(chosen)) return { path: chosen, source: 'chosen' };
    if (fs.existsSync(builtEngine())) return { path: builtEngine(), source: 'built' };
    const onPath = which('whisper-cli', pathOf(env), platform);
    return onPath ? { path: onPath, source: 'system' } : { path: '', source: null };
  };
  // Building whisper.cpp from source is only wired up for Linux (make + g++/clang). Windows and macOS use a whisper-cli
  // the person already has (SF_WHISPER_CLI or "Choose program").
  const canBuild = () => platform === 'linux' && !!which('cmake', pathOf(env)) && !!(which('c++', pathOf(env)) || which('g++', pathOf(env)) || which('clang++', pathOf(env))) && !!which('tar', pathOf(env));
  const status = () => {
    const engine = engineInfo();
    const model = fs.existsSync(modelPath()) && fs.statSync(modelPath()).size === pin().bytes;
    // The accurate model is meant for the GPU: an engine this app built for the CPU is rebuilt when Vulkan is ready.
    const rebuild = choice() === 'turbo' && engine.source === 'built' && flavor() !== 'vulkan' && canBuild() && vulkanReady(env, undefined, platform);
    const needEngine = !engine.path || rebuild;
    return {
      // SF_FAKE_STT (tests only) returns a fixed transcript, so it counts as ready.
      ready: (!!engine.path && model && !rebuild) || !!env.SF_FAKE_STT, engine: !!engine.path, engineSource: engine.source, model, canBuild: canBuild(),
      modelName: choice(), gpu: engine.source === 'built' ? flavor() === 'vulkan' : null, canGpu: vulkanReady(env, undefined, platform), rebuild,
      megabytes: Math.round(((needEngine ? PINS.source.bytes : 0) + (model ? 0 : pin().bytes)) / 1e6),
      fake: !!env.SF_FAKE_STT
    };
  };

  // Downloads with a checksum check. An interrupted download keeps its .part file and the next attempt asks the
  // server for the rest (HTTP Range), re-hashing what is already on disk; a server that ignores the range starts over.
  async function download(pin, dest, onProgress) {
    const part = dest + '.part', hash = crypto.createHash('sha256');
    let have = 0;
    try { have = fs.statSync(part).size; } catch {}
    if (have >= pin.bytes) { try { fs.unlinkSync(part); } catch {} have = 0; }
    if (have) await new Promise((resolve, reject) => fs.createReadStream(part).on('data', (c) => hash.update(c)).on('end', resolve).on('error', reject));
    const response = await fetchImpl(pin.url, { redirect: 'follow', headers: have ? { range: `bytes=${have}-` } : {} });
    if (!response.ok || !response.body) throw new Error(`Could not download the ${pin.label} (HTTP ${response.status}).`);
    if (have && response.status !== 206) { have = 0; hash.end(); }
    const sum = have ? hash : crypto.createHash('sha256');
    const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w', mode: 0o600 });
    let received = have;
    log?.info('download', { label: pin.label, resumeFrom: have });
    try {
      for await (const chunk of response.body) { // not Readable.fromWeb: it reads ahead and drops what it buffered when the connection breaks
        sum.update(chunk); received += chunk.length;
        if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve));
        onProgress?.(received, pin.bytes);
      }
      await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
    } catch { await new Promise((resolve) => out.end(resolve)); throw new Error(`The ${pin.label} download was interrupted. Try again: it continues where it stopped.`); }
    if (sum.digest('hex') !== pin.sha256 || received !== pin.bytes) { try { fs.unlinkSync(part); } catch {} throw new Error(`The downloaded ${pin.label} did not match its published checksum, so it was discarded.`); }
    fs.renameSync(part, dest);
  }


  async function buildEngine(send) {
    if (platform !== 'linux') throw new Error('This app can only build the speech engine on Linux. Download a Windows whisper-cli.exe from the whisper.cpp releases and choose it with "Choose program" (or set SF_WHISPER_CLI), or skip voice typing: typing works the same.');
    if (!canBuild()) throw new Error('Voice typing needs a speech engine, and building one needs the developer tools cmake and g++, which are not installed on this computer. Choose an existing whisper-cli program instead, ask someone to install those tools, or skip voice typing: typing works the same.');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-whisper-'));
    try {
      const explicit = gpuFlags(env), buildFlags = explicit.length ? explicit : vulkanReady(env, undefined, platform) ? ['-DGGML_VULKAN=ON'] : [];
      const tarball = path.join(work, 'src.tar.gz');
      await download(PINS.source, tarball, (r, t) => send('engine', r, t, 'Downloading the speech engine'));
      await run('tar', ['-xzf', tarball, '-C', work, '--no-same-owner']);
      const src = fs.readdirSync(work).map((n) => path.join(work, n)).find((p) => fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'CMakeLists.txt')));
      if (!src) throw new Error('The speech engine source archive was not in the expected format.');
      const build = path.join(work, 'build');
      send('build', 0, 1, 'Building the speech engine (a few minutes)');
      await run('cmake', ['-S', src, '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_SERVER=OFF', '-DWHISPER_SDL2=OFF', '-DWHISPER_CURL=OFF', ...buildFlags]);
      await run('cmake', ['--build', build, '--config', 'Release', '-j', String(Math.max(2, os.cpus().length)), '--target', 'whisper-cli']);
      const built = path.join(build, 'bin', 'whisper-cli');
      if (!fs.existsSync(built)) throw new Error('The speech engine build finished without producing whisper-cli.');
      fs.mkdirSync(path.dirname(builtEngine()), { recursive: true });
      fs.copyFileSync(built, builtEngine());
      fs.chmodSync(builtEngine(), 0o755);
      fs.writeFileSync(flavorFile(), buildFlags.includes('-DGGML_VULKAN=ON') ? 'vulkan' : buildFlags.includes('-DGGML_CUDA=ON') ? 'cuda' : 'cpu', { mode: 0o600 });
      send('build', 1, 1, 'Building the speech engine (a few minutes)');
      log?.info('whisper-cli built', { path: builtEngine() });
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  }

  let setupRun = null;
  let fakeTurn = 0;
  function setup(sender) {
    if (setupRun) return setupRun;
    setupRun = (async () => {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const st = status(), needEngine = !st.engine || st.rebuild, needModel = !st.model;
      const weight = { engine: needEngine ? 0.15 : 0, build: needEngine ? 0.25 : 0, model: needModel ? 0.6 : 0 };
      const total = weight.engine + weight.build + weight.model || 1;
      const before = { engine: 0, build: weight.engine, model: weight.engine + weight.build };
      const send = (stage, received, size, label) => { try { sender.send('voice:progress', { stage, label, received, total: size, overall: Math.min(1, (before[stage] + weight[stage] * (size ? received / size : 0)) / total) }); } catch {} };
      if (needEngine) await buildEngine(send);
      if (needModel) await download(pin(), modelPath(), (r, t) => send('model', r, t, choice() === 'turbo' ? 'Downloading the accurate speech model' : 'Downloading the speech model'));
      // The GPU engine compiles its shaders on first use (10-25 s): do that now, not on the first recording.
      if (flavor() === 'vulkan' && !env.SF_FAKE_STT) { send('model', 1, 1, 'Preparing the GPU (once)'); try { await transcribe(new Float32Array(16000 * 2), '', 'en'); } catch (error) { log?.warn('gpu warm-up failed', { error: String(error) }); } }
      for (const old of ['ggml-base.en.bin', 'whisper-bin-x64.zip']) { try { fs.unlinkSync(path.join(dir, old)); } catch {} }
      return status();
    })().finally(() => { setupRun = null; });
    return setupRun;
  }

  // A recording is written to a temporary WAV for the engine and deleted after. If the app was closed mid-transcription
  // the file stays: those leftovers (older than 10 minutes, so never one in use) are removed when voice starts.
  try { for (const f of fs.readdirSync(os.tmpdir())) if (/^studyflow-voice-[0-9a-f]+\.wav$/.test(f)) { const full = path.join(os.tmpdir(), f); if (Date.now() - fs.statSync(full).mtimeMs > 10 * 60000) fs.unlinkSync(full); } } catch {}
  // Free graphics memory in MB from nvidia-smi (null when it is not there or does not answer within a second).
  const GPU_NEED_MB = Number(env.SF_WHISPER_GPU_NEED_MB) || 600; // measured: the GPU still transcribes with 987 MB free
  const freeGpuMb = () => new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 1000, windowsHide: true }, (error, out) => { const n = parseInt(String(out || '').trim().split('\n')[0], 10); resolve(error || !Number.isFinite(n) ? null : n); });
  });
  async function transcribe(buffer, prompt, language) {
    // Tests only: a fixed transcript; several separated by ||| are returned one per recording.
    if (env.SF_FAKE_STT) { await new Promise((r) => setTimeout(r, 300)); const parts = env.SF_FAKE_STT.split('|||'); return parts[Math.min(fakeTurn++, parts.length - 1)].trim(); }
    if (!status().ready) throw new Error('Voice typing is not set up yet.');
    const samples = toFloat32(buffer);
    if (samples.length < 16000 * 0.4) return '';
    if (samples.length > 16000 * 60 * 6) throw new Error('That recording is longer than 6 minutes. Record in shorter pieces.');
    const wav = path.join(os.tmpdir(), `studyflow-voice-${crypto.randomBytes(6).toString('hex')}.wav`);
    fs.writeFileSync(wav, wav16(samples), { mode: 0o600 });
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 2)));
    const lang = LANGUAGES.includes(language) ? language : 'auto';
    const args = ['-m', modelPath(), '-f', wav, '-l', lang, '-bs', '5', '-nt', '-np', '-t', threads];
    if (prompt) args.push('--prompt', String(prompt).slice(0, 400));
    const exe = engineInfo().path, started = Date.now();
    // One run of the engine. The GPU engine can run out of graphics memory while the local AI model is loaded there:
    // then the same recording is transcribed on the processor (-ng), slower but always available.
    const runOnce = (extra) => new Promise((resolve, reject) => {
      const child = spawn(exe, [...args, ...extra], { cwd: path.dirname(exe), windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Transcription took too long. Try a shorter recording.')); }, 180000);
      child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', () => { clearTimeout(timer); reject(new Error('The speech engine could not start. Remove and set up voice typing again.')); });
      child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out, err }); });
    });
    try {
      // GPU memory already full (the local AI model is loaded there): go straight to the processor and RAM instead of
      // trying the GPU first. An unknown amount (no nvidia-smi) means try the GPU; the retry below still catches a failure.
      const gpuEngine = flavor() !== 'cpu' && engineInfo().source === 'built';
      const freeMb = gpuEngine ? await freeGpuMb() : null;
      const straightToCpu = gpuEngine && freeMb != null && freeMb < GPU_NEED_MB;
      if (straightToCpu) log?.info('gpu memory full, transcribing on the processor', { freeMb });
      let r = straightToCpu ? { ...(await runOnce(['-ng'])), cpu: true } : await runOnce([]);
      const gpuTrouble = (x) => x.code !== 0 || /OutOfDeviceMemory|failed to process audio|vk::|ggml_vulkan: .*failed/i.test(x.err);
      if (!r.cpu && gpuTrouble(r) && flavor() !== 'cpu' && engineInfo().source === 'built') { log?.warn('gpu transcription failed, retrying on the processor', { code: r.code, signal: r.signal, err: r.err.slice(-300) }); r = await runOnce(['-ng']); r.cpu = true; }
      log?.info('transcribe', { code: r.code, ms: Date.now() - started, seconds: Math.round(samples.length / 16000), cpu: !!r.cpu });
      if (r.code === 0 && !/failed to process audio/i.test(r.err)) return finish(r.out);
      log?.warn('whisper-cli failed', { code: r.code, signal: r.signal, err: r.err.slice(-500) });
      throw new Error('The speech engine failed (' + (r.code ?? r.signal) + ').');
    } finally { try { fs.unlinkSync(wav); } catch {} }
  }

  // Removes what this app downloaded or built. A system whisper-cli is left alone.
  function remove() { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} return status(); }

  return { status, setup, transcribe, remove, modelPath, engineInfo, setModel };
}

function register({ ipcMain, session, voice }) {
  // Only our own pages may use the microphone, and nothing else is granted.
  const ours = (webContents) => String(webContents?.getURL?.() || '').startsWith('file://');
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => callback(permission === 'media' && ours(webContents) && (details?.mediaTypes || ['audio']).every((t) => t === 'audio')));
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => permission === 'media' && ours(webContents));
  ipcMain.handle('voice:status', () => voice.status());
  ipcMain.handle('voice:setup', (event) => voice.setup(event.sender));
  ipcMain.handle('voice:transcribe', (_event, { samples, prompt, language }) => voice.transcribe(samples, prompt, language));
  ipcMain.handle('voice:remove', () => voice.remove());
  ipcMain.handle('voice:set-model', (_event, model) => voice.setModel(model));
}

module.exports = { createVoice, register, PINS, wav16, finish, which, gpuFlags, vulkanReady };
