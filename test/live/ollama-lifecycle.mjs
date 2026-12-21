// Live check: opening the app starts Ollama, closing it stops Ollama (only when the app started it).
// Uses the real Ollama on this machine (systemd user unit or binary). Ollama must be stopped before it runs.
//   node test/live/ollama-lifecycle.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELECTRON = require('electron');
const up = async () => { try { return (await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
const ollamaProcs = () => { try { return execFileSync('pgrep', ['-f', 'ollama serve'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { return []; } };
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

if (await up()) { console.log('Ollama is already running; stop it first (systemctl --user stop ollama) so this test can see the app start it.'); process.exit(2); }
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-life-'));
const keep = ['PATH', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG'];
const env = { ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME };
const child = spawn(ELECTRON, [ROOT, '--remote-debugging-port=0', '--ozone-platform=headless'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
const exited = new Promise((r) => child.on('exit', (code) => r(code)));
try {
  const wsUrl = await new Promise((resolve, reject) => {
    child.stderr.on('data', (d) => { stderr += d; const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]); });
    setTimeout(() => reject(new Error('no DevTools')), 30000);
  });
  const t0 = Date.now();
  check('opening the app starts Ollama', await until(up, 30000), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const port = new URL(wsUrl).port;
  let target;
  for (let i = 0; i < 50 && !target; i++) { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); if (!target) await new Promise((r) => setTimeout(r, 200)); }
  const sock = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { sock.onopen = r; });
  let id = 0; const waiting = new Map();
  sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: `(async () => { ${x} })()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await new Promise((r) => setTimeout(r, 1500));
  const answer = await ev("try { return await window.studyflow.askLocalAI('http://localhost:11434', 'qwen2.5:7b', 'Reply with the single word: ready', null, '', 'life'); } catch (e) { return 'error: ' + e.message; }");
  check('the local model answers through the app', /ready/i.test(String(answer)), String(answer).slice(0, 60));
  check('Settings reports that the app manages Ollama', (await ev('return window.studyflow.ollamaManaged()')) === true);
  const browser = new WebSocket(wsUrl);
  await new Promise((r) => { browser.onopen = r; });
  browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20000))]);
  check('the app quits cleanly', code === 0, String(code));
  check('closing the app stops Ollama', await until(async () => !(await up()) && ollamaProcs().length === 0, 15000), ollamaProcs().join(', '));
} catch (error) {
  check('lifecycle run completed', false, error.message);
  child.kill();
} finally {
  setTimeout(() => { try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {} }, 500);
  await new Promise((r) => setTimeout(r, 800));
  console.log(failed ? `\n${failed} check(s) failed` : '\nOllama follows the app');
  process.exit(failed ? 1 : 0);
}
