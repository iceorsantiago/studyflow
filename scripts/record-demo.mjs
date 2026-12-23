// Records docs/demo.gif: the real app from this checkout, a throwaway HOME filled with the synthetic sample profile
// (src/renderer/demo.js), and the "tell me" step read by the local Ollama model. No personal data is involved.
//
//   node scripts/record-demo.mjs [--model qwen2.5:7b] [--out docs/demo.gif] [--frames <dir>]
//
// Needs: Ollama running on 127.0.0.1:11434 with the model installed, ffmpeg, and a desktop session (the window is
// rendered with Chromium's headless backend, so nothing shows on screen, but GTK still needs the display and the D-Bus
// session bus; without them it aborts with "Can't create a GtkStyleContext without a display connection").
// The time spent waiting for the model is cut from the GIF; the "Reading (local AI)..." state is kept for a moment.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = require('electron');
const SFDemo = require(path.join(ROOT, 'src', 'renderer', 'demo.js'));

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const MODEL = arg('model', 'qwen2.5:7b');
const OUT = path.resolve(arg('out', path.join(ROOT, 'docs', 'demo.gif')));
const WIDTH = 1280, HEIGHT = 800, GIF_WIDTH = 960, FPS = 10;
const SAY = 'This morning I studied Sample Course A from 9 to 11, and I have a Sample Course B quiz on Thursday at 10';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-demo-home-'));
const FRAMES = path.resolve(arg('frames', path.join(HOME, 'frames')));
fs.mkdirSync(FRAMES, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ---- the sample profile, set up as if the person had finished setup and the tour
const state = SFDemo.generateDemo({ today: isoDay(), seed: 1 });
Object.assign(state.settings, { llmProvider: 'ollama', ollamaModel: MODEL, tourSeen: true, tourVersion: 1, startupAsked: true, wbNoteSeen: true, onboardingExplicit: true, briefs: false });
// The app runs on the real session bus (GTK needs it next to the display): mark the sample reminders as sent so no
// desktop notification pops up while recording. Nothing else on the bus is touched (no keys are saved, encryption is off).
const today = isoDay(), sentAt = new Date().toISOString();
for (const t of state.tasks) { t.alerts = { d3: true, d1: true, d0: true }; t.alertedAt = sentAt; }
for (const g of state.goals) g.alertedAt = sentAt;
for (const p of state.plans) p.remindedAt = today;
const dataDir = path.join(HOME, '.local', 'share', 'studyflow');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(dataDir, 'studyflow-data.json'), JSON.stringify(state), { mode: 0o600 });

// ---- launch: only the display, D-Bus and runtime variables pass through
const keep = ['PATH', 'WAYLAND_DISPLAY', 'DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_SESSION_TYPE', 'XAUTHORITY'];
const env = { ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME, LANG: 'en_US.UTF-8', TZ: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone, SF_MANAGE_OLLAMA: '0', SF_OLLAMA_URL: 'http://127.0.0.1:11434' };
const child = spawn(ELECTRON, [ROOT, '--remote-debugging-port=0', '--ozone-platform=headless', '--disable-gpu', `--window-size=${WIDTH},${HEIGHT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
const wsUrl = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('Electron did not open DevTools:\n' + stderr.slice(-2000))), 30000);
  child.stderr.on('data', (d) => { stderr += d; const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
  child.on('exit', () => reject(new Error('Electron exited early:\n' + stderr.slice(-2000))));
});

// ---- DevTools protocol
const { port } = new URL(wsUrl);
let target;
for (let i = 0; i < 100 && !target; i++) {
  target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page' && t.url.startsWith('file://'));
  if (!target) await sleep(200);
}
if (!target) throw new Error('no page target');
const sock = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { sock.onopen = resolve; sock.onerror = (e) => reject(new Error('DevTools socket: ' + (e.message || e.type))); });
let id = 0;
const waiting = new Map();
const frames = [];
let recording = false;
const send = (method, params = {}) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); sock.send(JSON.stringify({ id: n, method, params })); });
sock.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  if (msg.method === 'Page.screencastFrame') {
    send('Page.screencastFrameAck', { sessionId: msg.params.sessionId });
    if (recording) frames.push({ t: Date.now(), data: msg.params.data });
  }
};
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
  return r.result?.result?.value;
};
const waitFor = async (expr, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await evaluate(expr)) return true; } catch {} await sleep(150); } return false; };
const click = (selector) => evaluate(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ${selector.replace(/'/g, '')}'); el.scrollIntoView({ block: 'center' }); el.click(); return true;`);
const go = (page) => click(`.nav-item[data-page="${page}"]`);

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
if (!(await waitFor('return window.SFApp?.ready === true', 90000))) throw new Error('the app did not finish starting');
await sleep(1500);
await send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
const hold = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) { await send('Runtime.evaluate', { expression: '1' }); await sleep(50); } };

try {
  // 1. Home with today's timeline and the sample week
  await go('Home');
  recording = true;
  await hold(3000);
  // 2. Tell me: typed into the Home box, then read by the local model
  await evaluate(`const b = document.getElementById('journalText'); b.scrollIntoView({ block: 'center' }); b.focus(); return true;`);
  for (const word of SAY.split(' ')) { await send('Input.insertText', { text: word + ' ' }); await sleep(110); }
  await hold(600);
  await click('[data-action="journal-process"]');
  await hold(1200);
  recording = false; // the model's thinking time is cut
  if (!(await waitFor(`return /Review your update/.test(document.getElementById('modal')?.innerText || '') && !document.getElementById('modalBackdrop').classList.contains('hidden')`, 240000))) {
    throw new Error('no review dialog from the model: ' + (await evaluate(`return document.body.innerText.slice(0, 800)`)));
  }
  const review = await evaluate(`return document.getElementById('modal').innerText`);
  console.log('--- review dialog text ---\n' + review + '\n---');
  recording = true;
  await hold(2500);
  // every question in the review needs an answer: track new tasks (Yes); extra suggestions (about you, new projects,
  // subjects or goals) are declined (No), so only the study block and the deadline are saved
  await evaluate(`const m = document.getElementById('modal'); for (const r of m.querySelectorAll('[id^=jrTaskYes]')) r.click();
    for (const r of m.querySelectorAll('input[type=radio][value=no]')) if (!/^jrTask/.test(r.id)) r.click();
    (m.querySelector('[id^=jrTaskOn], [id^=jrTaskYes]') || m.querySelector('[data-action="journal-register"]')).scrollIntoView({ block: 'center', behavior: 'smooth' }); return true;`);
  await hold(2500);
  await click('#modal [data-action="journal-register"]');
  await hold(2500);
  // 3. The deadline in "Coming up" on Home
  await evaluate(`const c = [...document.querySelectorAll('#content h2, #content h3')].find((h) => /Coming up/i.test(h.textContent)); c?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return !!c;`);
  await hold(2500);
  // 4. Your Week
  await go('Your Week');
  await hold(3500);
  // 5. A subject: grade and what is needed to pass
  await go('Your Subjects');
  await hold(1200);
  await evaluate(`const s = document.querySelector('#content [data-subject], #content [data-action="open-subject"]'); s?.click(); return !!s;`);
  await hold(3500);
  recording = false;
} finally {
  await send('Page.stopScreencast').catch(() => {});
  const saved = await evaluate(`const d = (await window.studyflow.load()).data; return { journals: (d.journals || []).length, sessions: d.sessions.filter((s) => !s.demo).map((s) => [s.activity, s.start, s.end]), quiz: d.tasks.filter((t) => t.kind === 'quiz').map((t) => [t.title, t.due, t.time]) }`).catch((e) => ({ error: e.message }));
  console.log('saved by the flow:', JSON.stringify(saved));
  child.kill();
}

// ---- frames -> GIF: each frame lasts until the next one (gaps where recording was off are dropped)
if (frames.length < 10) throw new Error(`only ${frames.length} frames captured`);
const list = [];
frames.forEach((f, i) => {
  const file = path.join(FRAMES, `f${String(i).padStart(5, '0')}.png`);
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
  const next = frames[i + 1];
  const dur = next ? Math.min(0.6, Math.max(0.02, (next.t - f.t) / 1000)) : 1.5;
  list.push(`file '${file}'`, `duration ${dur.toFixed(3)}`);
});
list.push(`file '${path.join(FRAMES, `f${String(frames.length - 1).padStart(5, '0')}.png`)}'`);
fs.writeFileSync(path.join(FRAMES, 'list.txt'), list.join('\n') + '\n');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const ff = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(FRAMES, 'list.txt'),
  '-vf', `fps=${FPS},scale=${GIF_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
  '-loop', '0', OUT], { stdio: 'inherit' });
if (ff.status !== 0) throw new Error('ffmpeg failed');
const total = list.filter((l) => l.startsWith('duration')).reduce((s, l) => s + Number(l.split(' ')[1]), 0);
console.log(`${OUT}: ${(fs.statSync(OUT).size / 1e6).toFixed(2)} MB, about ${total.toFixed(1)} s, ${frames.length} frames (kept in ${FRAMES})`);
if (!arg('frames')) fs.rmSync(HOME, { recursive: true, force: true });
