// Starts Ollama when the app opens and stops it when the app quits, so the model only holds VRAM while
// StudyFlow is open. Only an Ollama this app started is ever stopped: one that was already running
// (started by hand, or by a system service) is left alone.
//   - With a systemd user unit named ollama.service: systemctl --user start/stop (logs go to the journal).
//   - Otherwise: runs `ollama serve` itself (logs to ~/.local/state/studyflow/logs/ollama.log). This is the only
//     mode on Windows (ollama.exe, no shell, hidden console; stopped with taskkill /T) and macOS (untested).
// A marker file remembers that this app started it, so after a crash the next run still stops it on quit.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const UNIT = 'ollama.service';

const SYSTEM_BINS = ['/usr/local/bin/ollama', '/usr/bin/ollama'];
// PATH is "Path" in a plain copy of the Windows environment (process.env itself is case-insensitive there).
const pathVar = (env) => env.PATH ?? env.Path ?? env.path ?? '';
function findBinary(env = process.env, home = os.homedir(), systemBins = SYSTEM_BINS, { platform = process.platform, isFile } = {}) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path;
  const candidates = [env.SF_OLLAMA_BIN];
  if (win) {
    // The official installer puts ollama.exe in a per-user folder and adds it to the user's PATH.
    candidates.push(P.join(env.LOCALAPPDATA || P.join(home, 'AppData', 'Local'), 'Programs', 'Ollama', 'ollama.exe'));
  } else candidates.push(P.join(home, '.local', 'opt', 'ollama', 'bin', 'ollama'), P.join(home, '.local', 'bin', 'ollama'), ...systemBins);
  // Only a real .exe is run (spawn without a shell cannot start .cmd/.bat files).
  for (const dir of String(pathVar(env)).split(P.delimiter)) if (dir) candidates.push(P.join(dir.replace(/^"(.*)"$/, '$1'), win ? 'ollama.exe' : 'ollama'));
  const ok = isFile || ((p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } });
  return candidates.find((p) => p && ok(p)) || '';
}

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (error, stdout) => resolve({ ok: !error, out: String(stdout || '').trim() })));

/**
 * @param {{ endpoint?: string, markerFile: string, logFile: string, log?: any, env?: NodeJS.ProcessEnv, home?: string,
 *   isUp?: () => Promise<boolean>, exec?: typeof run, spawnImpl?: typeof spawn, readyTimeoutMs?: number }} opts
 */
function createOllamaService({ endpoint = 'http://127.0.0.1:11434', markerFile, logFile, log, env = process.env, home = os.homedir(), isUp, exec = run, spawnImpl = spawn, readyTimeoutMs = 20000, systemBins = SYSTEM_BINS, platform = process.platform, isFile }) {
  const url = new URL(endpoint);
  isUp = isUp || (async () => { try { return (await fetch(`${url.origin}/api/version`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } });
  let child = null;      // an `ollama serve` we spawned
  let viaUnit = false;   // we started the systemd user unit
  let starting = null;

  const ours = () => !!child || viaUnit || fs.existsSync(markerFile);
  const mark = (how) => { try { fs.mkdirSync(path.dirname(markerFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(markerFile, how, { mode: 0o600 }); } catch {} };
  const unmark = () => { try { fs.unlinkSync(markerFile); } catch {} };
  // systemd user units exist on Linux only; Windows and macOS always run the binary directly.
  const hasUnit = async () => platform === 'linux' && (await exec('systemctl', ['--user', 'cat', UNIT])).ok;
  // Windows: end the whole process tree (the model runner is a child process), and check a leftover pid is still ollama.
  const winKillTree = (pid) => exec('taskkill', ['/PID', String(pid), '/T', '/F']);
  const winIsOllama = async (pid) => /ollama/i.test((await exec('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])).out);

  async function waitUp() {
    const end = Date.now() + readyTimeoutMs;
    while (Date.now() < end) { if (await isUp()) return true; await new Promise((r) => setTimeout(r, 250)); }
    return false;
  }

  /** Makes sure Ollama answers. Returns { running, started, how } and never throws. */
  function ensure() {
    if (starting) return starting;
    starting = (async () => {
      if (await isUp()) {
        // Already up: ours only if a previous run of the app started it (marker), otherwise leave it alone.
        if (fs.existsSync(markerFile)) viaUnit = fs.readFileSync(markerFile, 'utf8') === 'unit';
        log?.info('ollama already running', { ours: fs.existsSync(markerFile) });
        return { running: true, started: false, how: fs.existsSync(markerFile) ? 'adopted' : 'external' };
      }
      unmark();
      if (await hasUnit()) {
        const r = await exec('systemctl', ['--user', 'start', UNIT]);
        if (r.ok) { viaUnit = true; mark('unit'); log?.info('ollama started', { how: 'systemd user unit' }); return { running: await waitUp(), started: true, how: 'unit' }; }
        log?.warn('systemctl --user start ollama failed; starting the binary instead');
      }
      const bin = findBinary(env, home, systemBins, { platform, isFile });
      if (!bin) { log?.warn('ollama not found'); return { running: false, started: false, how: 'missing' }; }
      fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
      const out = fs.openSync(logFile, 'a', 0o600);
      // Flash attention + 8-bit K/V cache: about half the context memory, so the chat model and voice both fit on the GPU.
      child = spawnImpl(bin, ['serve'], { env: { OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0', ...env, OLLAMA_HOST: url.host }, stdio: ['ignore', out, out], windowsHide: true });
      fs.closeSync(out);
      child.on('exit', (code, signal) => { log?.info('ollama exited', { code, signal }); child = null; });
      child.on('error', (error) => { log?.warn('ollama could not start', { error }); child = null; });
      mark(`process:${child.pid}`);
      log?.info('ollama started', { how: 'process', bin, pid: child.pid });
      return { running: await waitUp(), started: true, how: 'process' };
    })().finally(() => { starting = null; });
    return starting;
  }

  /** Stops Ollama if (and only if) this app started it. Resolves when it is down or after a short wait. */
  async function stop() {
    if (!ours()) return { stopped: false, reason: 'not ours' };
    if (child) {
      const c = child;
      const gone = new Promise((r) => c.once('exit', r));
      if (platform === 'win32' && c.pid) await winKillTree(c.pid); else c.kill('SIGTERM');
      await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
      if (child) { try { c.kill('SIGKILL'); } catch {} }
      child = null;
    } else {
      const marker = (() => { try { return fs.readFileSync(markerFile, 'utf8'); } catch { return ''; } })();
      const pid = Number((marker.match(/^process:(\d+)$/) || [])[1]);
      if (pid) {
        // Left over from an earlier run that crashed: stop it only if that pid is still an ollama process.
        if (platform === 'win32') { if (await winIsOllama(pid)) await winKillTree(pid); }
        else if (platform === 'linux') {
          let cmd = ''; try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch {}
          if (/ollama/.test(cmd)) { try { process.kill(pid, 'SIGTERM'); } catch {} }
        }
      } else if (viaUnit || marker === 'unit') await exec('systemctl', ['--user', 'stop', UNIT]);
      viaUnit = false;
    }
    unmark();
    log?.info('ollama stopped');
    return { stopped: true };
  }

  return { ensure, stop, ours, findBinary: () => findBinary(env, home, systemBins, { platform, isFile }) };
}

module.exports = { createOllamaService, findBinary };
