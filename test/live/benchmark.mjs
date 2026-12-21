// Runs the app's own Quick test (Settings > Quick test this AI: six made-up days, 29 checks) against the
// provider configured by default (local Ollama) in a throwaway HOME, and prints the score and every miss.
//   node test/live/benchmark.mjs            (needs Ollama running with the default model)
//   APPROOT=/path/to/other/checkout node test/live/benchmark.mjs   to score another version of the app
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = process.env.APPROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELECTRON = require('electron');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-bench-'));
// The Quick test reads made-up days against its own made-up student, so the install only needs the first-run
// setup marked done (a new install would otherwise open it over the page).
fs.mkdirSync(path.join(HOME, '.local', 'share', 'studyflow'), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(HOME, '.local', 'share', 'studyflow', 'studyflow-data.json'), JSON.stringify({ schema: 1, settings: { onboarded: true, startupAsked: true, llmDefaultsV2: true, ollamaModel: process.env.SF_OLLAMA_MODEL || 'qwen2.5:7b' }, subjects: [], sessions: [], plans: [] }), { mode: 0o600 });
const keep = ['PATH', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG'];
const env = { ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME };
const child = spawn(ELECTRON, [ROOT, '--remote-debugging-port=0', '--ozone-platform=headless'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
const wsUrl = await new Promise((resolve, reject) => {
  child.stderr.on('data', (d) => { stderr += d; const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('no DevTools\n' + stderr.slice(-1500))), 30000);
});
const port = new URL(wsUrl).port;
let target;
for (let i = 0; i < 50 && !target; i++) { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); if (!target) await new Promise((r) => setTimeout(r, 200)); }
const sock = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => { sock.onopen = r; });
let id = 0; const waiting = new Map();
sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); sock.send(JSON.stringify({ id: n, method, params })); });
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${x} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };

let code = 1;
try {
  await new Promise((r) => setTimeout(r, 2500));
  const result = await ev(`
    document.querySelector('[data-page="Settings"]').click(); await new Promise((r) => setTimeout(r, 500));
    const button = document.querySelector('[data-action="bench-run"]'); if (!button) return { error: 'no Quick test button' };
    button.click(); await new Promise((r) => setTimeout(r, 1500));
    const end = Date.now() + 900000;
    while (Date.now() < end) { const b = document.querySelector('[data-action="bench-run"]'); if (b && !b.disabled) break; await new Promise((r) => setTimeout(r, 2000)); }
    await new Promise((r) => setTimeout(r, 800));
    const runs = (await window.studyflow.load()).data.benchmarks || {}; const run = runs[Object.keys(runs)[0]];
    return run ? { label: run.label, score: run.score, total: run.total, readable: run.readable, of: run.of, seconds: run.seconds, samples: run.samples.map((s) => ({ name: s.name, failed: s.failed, error: s.error })) } : { error: 'no result saved' };`);
  if (result.error) throw new Error(result.error);
  console.log(`${result.label}: ${result.score} / ${result.total} checks, ${result.readable} / ${result.of} readable answers, ${result.seconds.toFixed(1)} s per day`);
  for (const s of result.samples) for (const f of s.failed) console.log(`  miss  ${s.name}: ${f}${s.error ? ` (${s.error})` : ''}`);
  code = 0;
} catch (error) {
  console.log('benchmark did not complete:', error.message);
} finally {
  child.kill();
  setTimeout(() => { try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {} }, 1000);
  await new Promise((r) => setTimeout(r, 1200));
  process.exit(code);
}
