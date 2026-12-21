// Live end-to-end check of "say something and the calendar updates", through the real UI with the REAL local
// Ollama. The app runs headless in a throwaway HOME with Chromium's fake microphone; SF_FAKE_STT stands in
// for whisper so the spoken words are repeatable (whisper itself is checked separately). Three turns:
//   1. yesterday, past tense: activities + an "I have to ... on Thursday" task
//   2. today, a plan with a time ("tomorrow at 6 pm")       -> on the schedule
//   3. today, a plan without a time ("later I'll study ...") -> the review asks when; we leave it empty
//   4. the spoken answer "at 3 pm" resolves the pending question without the AI -> 15:00 on the schedule
// A clear update (turn 2) is registered with a short "Added: ... · Undo" note instead of the review.
//   node test/live/voice-journal.mjs        (needs Ollama running with the model chosen in Settings)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELECTRON = require('electron');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-live-'));
const TURNS = [
  'I studied physics from 4 to 6 in the afternoon and finally understood electric fields. Then I went to the gym at 7. I have to hand in the networks lab report on Thursday.',
  "I'll go to the gym tomorrow at 6 pm.",
  "Later today I'm going to study databases.",
  'At 3 pm.'
];
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const isoLocal = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const today = isoLocal(new Date());
const yesterday = isoLocal(new Date(Date.now() - 86400000));
const tomorrow = isoLocal(new Date(Date.now() + 86400000));
const thursdayAfter = (() => { const d = new Date(`${yesterday}T12:00:00`); do d.setDate(d.getDate() + 1); while (d.getDay() !== 4); return isoLocal(d); })();

// A made-up student (new installs start empty): subjects with their own aliases, a weekly timetable, categories
// that include Gym, and the first-run setup already done, written before the app starts.
{
  const sub = (id, name, aliases) => ({ id, name, short: name, aliases, target: 2, units: [] });
  const klass = (subjectId, wd, time, hours, title) => ({ id: `live-${subjectId}-${wd}-${time}`, title, date: '2026-08-17', time, duration: hours, category: 'Class', subjectId, recurrence: 'weekly', weekday: wd, repeatUntil: '2027-12-18' });
  const dir = path.join(HOME, '.local', 'share', 'studyflow');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'studyflow-data.json'), JSON.stringify({
    schema: 1,
    settings: { onboarded: true, startupAsked: true, categories: ['Study', 'Class', 'Meeting', 'Gym', 'Sleep', 'Meal', 'Break', 'Rest', 'Personal', 'Social', 'Other'], weeklyTarget: 12, llmProvider: 'ollama', ollamaEnabled: true, ollamaModel: process.env.SF_OLLAMA_MODEL || 'qwen2.5:7b', llmDefaultsV2: true, voiceDefaultsV2: true, voiceAutoProcess: true },
    subjects: [sub('physics', 'Physics II', ['fisica', 'physics']), sub('networks', 'Networks', ['redes', 'networking']), sub('database', 'Databases', ['bases de datos', 'database'])],
    plans: [klass('physics', 1, '09:00', 2, 'Physics II'), klass('networks', 3, '11:00', 2, 'Networks'), klass('database', 0, '15:00', 3, 'Databases')],
    sessions: [], tasks: [], goals: [], journals: []
  }), { mode: 0o600 });
}
const keep = ['PATH', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG'];
const env = { ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), HOME, SF_FAKE_STT: TURNS.join(' ||| ') };
const child = spawn(ELECTRON, [ROOT, '--remote-debugging-port=0', '--ozone-platform=headless', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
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
let id = 0; const waiting = new Map(); const errors = [];
sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description); };
const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); sock.send(JSON.stringify({ id: n, method, params })); });
await send('Runtime.enable');
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${x} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const until = async (x, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(x)) return true; await new Promise((r) => setTimeout(r, 400)); } return false; };
const load = () => ev('return (await window.studyflow.load()).data');

// Pick the day on Home, then speak from the given tab with the top-bar microphone; returns the review text.
async function speak(day, fromTab) {
  await ev(`document.querySelector('[data-page="Home"]').click(); await new Promise(r => setTimeout(r, 200));
    const input = document.querySelector('#journalDate'); input.value = '${day}'; input.dispatchEvent(new Event('change', { bubbles: true })); return true`);
  if (fromTab !== 'Home') await ev(`document.querySelector('[data-page="${fromTab}"]').click(); return true`);
  await ev("document.querySelector('#topMic').click(); return true");
  if (!(await until("return document.querySelector('#topMic').classList.contains('recording')", 8000))) return null;
  await new Promise((r) => setTimeout(r, 1500));
  await ev("document.querySelectorAll('.toast').forEach((t) => t.remove()); return true"); // an earlier turn's note must not count
  await ev("document.querySelector('#topMic').click(); return true");
  const t0 = Date.now();
  // Either the full review opens, or a clear update is registered with a short "Added: ..." note.
  const shown = "return (!document.querySelector('#modalBackdrop').classList.contains('hidden') && !!document.querySelector('[data-action=\"journal-register\"]')) || [...document.querySelectorAll('.toast strong')].some((t) => /^Added:/.test(t.textContent))";
  if (!(await until(shown, 240000))) return null;
  const review = await ev("return !document.querySelector('#modalBackdrop').classList.contains('hidden')");
  const text = review ? await ev("return document.querySelector('#modal').innerText.replace(/\\s+/g, ' ')") : await ev("return [...document.querySelectorAll('.toast strong')].map((t) => t.textContent).find((t) => /^Added:/.test(t))");
  console.log(`      (${Math.round((Date.now() - t0) / 1000)} s) ${review ? 'review' : 'short note'}: ${text.slice(0, 420)}`);
  if (!review) await new Promise((r) => setTimeout(r, 800)); // let the save land before the file is read
  return { review, text };
}
const register = async () => { await ev("document.querySelector('[data-action=\"journal-register\"]').click(); return true"); await new Promise((r) => setTimeout(r, 700)); };

try {
  await until("return document.querySelector('#content')?.children.length > 0", 20000);
  check('Home shows the schedule and the voice/text box together', await ev("return !!document.querySelector('#homeSchedule') && !!document.querySelector('.home-composer #journalText') && !!document.querySelector('.home-composer #voiceBar')"));
  check('top-bar microphone is ready', await until("const m = document.querySelector('#topMic'); return m && !m.hidden && /Tell me about your day/.test(m.title)", 15000));

  // 1. past tense, yesterday, spoken from the Planner tab
  const r1 = await speak(yesterday, 'Planner');
  check('turn 1: speaking from another tab opens the review', r1?.review);
  if (r1) {
    if (r1.review) await register();
    check('after registering, the day picker is back on today', (await ev("document.querySelector('[data-page=\"Home\"]').click(); await new Promise(r => setTimeout(r, 200)); return document.querySelector('#journalDate').value")) === today);
    const s = await load();
    const acts = s.sessions.filter((x) => x.source === 'day-journal').map((x) => ({ a: x.activity, cat: x.category, sub: x.subjectId, at: new Date(x.startedAt).toTimeString().slice(0, 5), day: isoLocal(new Date(x.startedAt)) }));
    console.log('      saved activities:', JSON.stringify(acts), ' tasks:', JSON.stringify(s.tasks.map((t) => [t.title, t.due])));
    check('turn 1: physics study 16:00 recorded on that day', acts.some((x) => x.cat === 'Study' && x.at === '16:00' && x.day === yesterday));
    check('turn 1: gym 19:00 recorded', acts.some((x) => x.cat === 'Gym' && x.at === '19:00'));
    check(`turn 1: task due Thursday ${thursdayAfter}`, s.tasks.some((t) => /network|lab report/i.test(t.title) && t.due === thursdayAfter), JSON.stringify(s.tasks.map((t) => [t.title, t.due])));
  }

  // 2. a plan with a time, spoken from Home
  const r2 = await speak(today, 'Home');
  check('turn 2: a clear plan gets the short "Added: ... · Undo" note instead of the full review', r2 && !r2.review, r2?.text);
  if (r2) {
    if (r2.review) await register();
    const s = await load();
    const plan = s.plans.find((p) => p.date === tomorrow && p.category === 'Gym');
    check('turn 2: "gym tomorrow at 6 pm" is on tomorrow\'s schedule at 18:00', plan && plan.time === '18:00', JSON.stringify(s.plans.filter((p) => p.source !== 'university-schedule')));
  }

  // 3. a plan without a time: the review must ask, and answering puts it on the schedule
  const r3 = await speak(today, 'Home');
  check('turn 3: review opens', r3?.review);
  if (r3?.review) {
    const asks = await ev("return [...document.querySelectorAll('.jr-row.needs-time')].filter((r) => /database|study/i.test(r.querySelector('input[id^=jrSchName]').value)).length");
    check('turn 3: the review asks for a time instead of dropping the plan', asks > 0 && /When\?/.test(r3.text));
    await register(); // time left empty: the question waits for a spoken answer
    check('turn 3: the question waits on Home', await ev("document.querySelector('[data-page=\"Home\"]').click(); await new Promise(r => setTimeout(r, 300)); return /Waiting for a time/.test(document.querySelector('.home-composer').innerText)"));
  }

  // 4. the answer, by voice
  const r4 = await speak(today, 'Home');
  check('turn 4: "at 3 pm" is answered without the review', r4 && !r4.review, r4?.text);
  {
    const s = await load();
    check('turn 4: the answered plan is on today\'s schedule at 15:00', s.plans.some((p) => p.date === today && p.time === '15:00' && /database|study/i.test(p.title)), JSON.stringify(s.plans.filter((p) => p.source !== 'university-schedule').map((p) => [p.title, p.date, p.time])));
    const home = await ev("document.querySelector('[data-page=\"Home\"]').click(); await new Promise(r => setTimeout(r, 300)); return document.querySelector('#homeSchedule').innerText");
    check('Home schedule shows the new plan right away', /15:00/.test(home) && /from your journal/i.test(home), home.replace(/\s+/g, ' ').slice(0, 220));
  }
  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (error) {
  check('live run completed', false, error.message);
} finally {
  child.kill();
  setTimeout(() => { try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {} }, 1000);
  await new Promise((r) => setTimeout(r, 1200));
  console.log(failed ? `\n${failed} check(s) failed` : '\nvoice-to-calendar flow works');
  process.exit(failed ? 1 : 0);
}
