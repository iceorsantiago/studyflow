// End-to-end smoke test: launches the real Electron app with a throwaway HOME, drives it over the
// Chrome DevTools Protocol and checks startup, pages, IPC, AI providers (mock servers), voice (fake
// engine), autostart, persistence across restarts, single-instance and recovery from a damaged data file.
//
//   node test/e2e/smoke.mjs                 visible window on the current Wayland/X11 session
//   SF_E2E_HEADLESS=1 node test/e2e/smoke.mjs   Chromium's headless Ozone backend: no visible window. GTK still needs the desktop
//                                       session (display and D-Bus session bus), so this works inside one (99/99 on Debian 13 +
//                                       Electron 45, 2026-12-22) but aborts without it ("Can't create a GtkStyleContext"). Use xvfb-run there (CI does).
//   SF_E2E_KEYRING=1 ...                   also saves and removes a fake key in the real keyring
// On Windows the throwaway home is passed as USERPROFILE, APPDATA and LOCALAPPDATA (Electron's own profile through
// SF_PROFILE_DIR); no Xvfb is needed. POSIX-only checks (file modes, the XDG autostart file) are reported as SKIP there.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELECTRON = require('electron');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-e2e-home-'));
const WIN = process.platform === 'win32';
// Where the app is expected to keep things inside the throwaway home (see src/main/paths.cjs and INSTALLATION_*.md).
const DIRS = WIN
  ? { data: path.join(HOME, 'AppData', 'Local', 'studyflow-data', 'data'), state: path.join(HOME, 'AppData', 'Local', 'studyflow-data', 'state'), profile: path.join(HOME, 'AppData', 'Roaming', 'studyflow') }
  : { data: path.join(HOME, '.local', 'share', 'studyflow'), state: path.join(HOME, '.local', 'state', 'studyflow'), profile: path.join(HOME, '.config', 'studyflow') };
const DATA = path.join(DIRS.data, 'studyflow-data.json');
// A system folder and file outside the home folder.
const SYSTEM_DIR = WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc') : '/etc';
const SYSTEM_FILE = WIN ? path.join(SYSTEM_DIR, 'hosts') : '/etc/hostname';
const FAKE_GEMINI_KEY = 'AIzaE2EFAKEKEY0000000000000';
const FAKE_CLAUDE_KEY = 'sk-ant-e2e-fake-000000000000';
const results = [];
const skipCheck = (name, reason) => console.log(`SKIP  ${name}  (${reason})`);
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

// ---- mock AI servers
function mock(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = ''; for await (const c of req) body += c;
      const out = handler(req, body ? JSON.parse(body) : null);
      res.writeHead(out.status || 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out.json));
    }).listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
const ollamaMock = await mock((req) => req.url === '/api/chat' ? { json: { message: { content: '{"from":"ollama"}' } } }
  : req.url === '/api/tags' ? { json: { models: [{ name: 'qwen2.5:7b' }] } } : { json: { version: 'mock' } });
const geminiMock = await mock((req) => ({ json: { candidates: [{ content: { parts: [{ text: req.headers['x-goog-api-key'] === FAKE_GEMINI_KEY ? 'gemini ok' : 'wrong key' }] }, finishReason: 'STOP' }] } }));
const claudeMock = await mock(() => ({ json: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'claude ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } }));

// ---- launching and CDP
const baseEnv = () => {
  const keep = ['PATH', 'TZ', 'WAYLAND_DISPLAY', 'DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'LANG', 'XAUTHORITY'];
  const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  // Windows needs its whole environment (SystemRoot, TEMP...); the home, profile folders and Electron profile point into HOME.
  const platformEnv = WIN ? { ...process.env, USERPROFILE: HOME, APPDATA: path.join(HOME, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(HOME, 'AppData', 'Local'), SF_PROFILE_DIR: DIRS.profile } : env;
  return { ...platformEnv, HOME, SF_MANAGE_OLLAMA: '0', SF_IDLE_SECONDS: '0', SF_OLLAMA_URL: 'http://127.0.0.1:9', SF_FAKE_STT: 'hola, fui a física', SF_GEMINI_BASE: geminiMock.url, SF_GEMINI_API_KEY: FAKE_GEMINI_KEY, SF_LLM_BASE: claudeMock.url, SF_ANTHROPIC_API_KEY: FAKE_CLAUDE_KEY };
};
const NETLOG = path.join(HOME, 'first-run-netlog.json');
const extraArgs = [...(process.env.SF_E2E_HEADLESS ? ['--ozone-platform=headless', '--disable-gpu'] : []), `--log-net-log=${NETLOG}`];

function launch() {
  const child = spawn(ELECTRON, [ROOT, '--remote-debugging-port=0', ...extraArgs], { env: baseEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const ws = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Electron did not open DevTools in 30 s:\n' + stderr.slice(-2000))), 30000);
    child.stderr.on('data', (d) => { stderr += d; const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    exited.then(() => reject(new Error((process.env.SF_E2E_HEADLESS && /GtkStyleContext|display connection/.test(stderr) ? 'Headless Ozone cannot start Electron here (GTK needs a display); run without SF_E2E_HEADLESS or under xvfb-run.\n' : '') + 'Electron exited early:\n' + stderr.slice(-2000))));
  });
  return { child, exited, ws, stderr: () => stderr };
}

async function cdp(browserWs) {
  const { port } = new URL(browserWs);
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = list.find((t) => t.type === 'page' && t.url.startsWith('file://'));
    if (!page) await new Promise((r) => setTimeout(r, 200));
  }
  if (!page) throw new Error('no page target');
  const sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { sock.onopen = resolve; sock.onerror = (e) => reject(new Error("CDP websocket error: " + (e.message || e.error?.message || e.error?.cause || e.type))); });
  let id = 0; const waiting = new Map(); const problems = [];
  sock.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') problems.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); sock.send(JSON.stringify({ id: n, method, params })); });
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // a window on a compositor that never focuses it still counts as focused
  // The animations under test stop under prefers-reduced-motion, which a host can switch on for everyone (Windows Server
  // turns off animations by default). Test the animated app regardless of the host's setting.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
    return r.result?.result?.value;
  };
  const browser = new WebSocket(browserWs);
  await new Promise((resolve) => { browser.onopen = resolve; });
  const close = () => { browser.send(JSON.stringify({ id: 1, method: 'Browser.close' })); };
  return { evaluate, problems, close, sock, send };
}

const waitFor = async (fn, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await new Promise((r) => setTimeout(r, 200)); } return false; };

let app;
try {
  // ---- first run
  app = launch();
  let page = await cdp(await app.ws);
  check('app starts and renders Home', await waitFor(() => page.evaluate("return document.querySelector('#content')?.children.length > 0 && !document.querySelector('#sfLoading')")));
  check('first run creates a private data file', await waitFor(() => fs.existsSync(DATA)), DATA.replace(HOME, '~'));
  if (WIN) skipCheck('data file is 0600', 'Windows has no POSIX modes; the per-user profile ACL protects it');
  else check('data file is 0600', fs.existsSync(DATA) && (fs.statSync(DATA).mode & 0o777) === 0o600);
  const firstRun = await page.evaluate("const d = (await window.studyflow.load()).data; return { subjects: d?.subjects?.length, classes: (d?.plans || []).filter((p) => p.category === 'Class').length, goals: d?.goals?.length, text: document.body.innerText }");
  check('SF-001: a first run starts empty (no subjects, classes, goals or personal names)', firstRun.subjects === 0 && firstRun.classes === 0 && firstRun.goals === 0 && !/Physics|Room P|Instructor|University meeting|Student representation/i.test(firstRun.text), JSON.stringify({ ...firstRun, text: undefined }));
  check('SF-001: the context-file bridge is gone', await page.evaluate("return !('readContext' in window.studyflow) && !('openContext' in window.studyflow)"));
  check(`preload bridge reports ${process.platform}`, (await page.evaluate('return window.studyflow.platform')) === process.platform);

  // ---- a brand-new profile: empty, every module off, labelled navigation, skip link, guarded erase
  check('the app finishes starting up (page logic ready)', await waitFor(() => page.evaluate('return window.SFApp?.ready === true'), 90000));
  // A new profile opens the setup wizard. An incidental close (Escape, backdrop) must NOT mark it done; Skip does, after confirmation.
  const sl = (ms) => new Promise((r) => setTimeout(r, ms));
  const wizOpen = () => page.evaluate(`return !document.getElementById('modalBackdrop').classList.contains('hidden') && /Set up/.test(document.getElementById('modal').innerText)`);
  const onb = () => page.evaluate(`return window.SFApp.state().settings.onboarded === true`);
  check('first run: the setup wizard is shown on a fresh profile', await wizOpen());
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 300));`);
  const afterEsc = await page.evaluate(`return { closed: document.getElementById('modalBackdrop').classList.contains('hidden'), focusOnHeading: document.activeElement?.tagName === 'H1', shellInert: document.querySelector('.app-shell').inert, banner: !!document.getElementById('setupBanner') }`);
  check('first-run wizard: Escape hides it but does NOT mark setup done; Home shows "Finish setting up"; focus lands on the heading', afterEsc.closed && afterEsc.focusOnHeading && !afterEsc.shellInert && afterEsc.banner && !(await onb()), JSON.stringify(afterEsc));
  await page.evaluate(`document.querySelector('#setupBanner [data-action=open-onboarding]').click()`); await sl(300);
  check('"Finish setting up" reopens the wizard', await wizOpen());
  await page.evaluate(`const b = document.getElementById('modalBackdrop'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.dispatchEvent(new MouseEvent('click', { bubbles: true }));`); await sl(300);
  check('a backdrop click does not mark setup done either', !(await wizOpen()) && !(await onb()));
  await page.evaluate(`document.querySelector('#setupBanner [data-action=open-onboarding]').click()`); await sl(300);
  await page.evaluate(`document.querySelector('[data-wiz=skip]').click()`); await sl(300);
  const confirmText = await page.evaluate(`return { text: document.getElementById('modal').innerText, done: window.SFApp.state().settings.onboarded === true }`);
  check('Skip setup asks for confirmation first and marks nothing yet', /Skip setup\?/.test(confirmText.text) && !confirmText.done);
  await page.evaluate(`document.querySelector('[data-action=confirm-yes]').click()`); await sl(700);
  check('confirming Skip marks setup done explicitly and starts the tour', (await onb()) && await page.evaluate(`return window.SFApp.state().settings.onboardingExplicit === true && !!document.querySelector('.tour-card')`));
  const tour1 = await page.evaluate(`const card = document.querySelector('.tour-card'); const lab = document.getElementById(card.getAttribute('aria-labelledby')), desc = document.getElementById(card.getAttribute('aria-describedby'));
    const inside = card.contains(document.activeElement); const btns = [...card.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height);
    const key = (k, shift) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: !!shift, bubbles: true, cancelable: true }));
    const all = [...card.querySelectorAll('button')]; all.at(-1).focus(); key('Tab'); const wrapped = document.activeElement === all[0]; key('Tab', true); const wrappedBack = document.activeElement === all.at(-1);
    return { role: card.getAttribute('role'), modal: card.getAttribute('aria-modal'), label: lab?.textContent, desc: !!desc?.textContent, count: card.querySelector('.tour-count').textContent, inside, minH: Math.min(...btns), wrapped, wrappedBack, inert: document.querySelector('.app-shell').inert }`);
  check('tour: dialog with aria-labelledby/describedby, "Step 1 of 9" text, focus inside, targets >= 24 px, shell inert', tour1.role === 'dialog' && tour1.modal === 'true' && tour1.label && tour1.desc && tour1.count === 'Step 1 of 9' && tour1.inside && tour1.minH >= 24 && tour1.inert, JSON.stringify(tour1));
  check('tour: Tab and Shift+Tab wrap inside the dialog (focus trap)', tour1.wrapped && tour1.wrappedBack);
  const tnav = await page.evaluate(`const c = () => document.querySelector('.tour-count').textContent; const click = async (n) => { document.querySelector('[data-tour=' + n + ']').click(); await new Promise((r) => setTimeout(r, 120)); };
    await click('next'); const two = c(); await click('next'); await click('back'); const back = c(); let n = 0; while (document.querySelector('[data-tour=next]') && n++ < 20) await click('next'); const last = c();
    const w = [700, 1000, 1400].length; return { two, back, last, hasDone: !!document.querySelector('[data-tour=done]'), w }`);
  check('tour: Next/Back move through 9 steps, the last one offers Done', tnav.two === 'Step 2 of 9' && tnav.back === 'Step 2 of 9' && tnav.last === 'Step 9 of 9' && tnav.hasDone, JSON.stringify(tnav));
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 200));`);
  const endTour = await page.evaluate(`const s = window.SFApp.state().settings; return { gone: !document.querySelector('.tour-layer'), seen: s.tourSeen === true && s.tourVersion === window.SFTour.VERSION, onboarded: s.onboarded, inert: document.querySelector('.app-shell').inert, focusBack: document.activeElement && document.activeElement !== document.body }`);
  check('tour: Escape closes it, remembers only tourSeen/tourVersion, returns focus and leaves setup state alone', endTour.gone && endTour.seen && endTour.onboarded && !endTour.inert && endTour.focusBack, JSON.stringify(endTour));
  const reopen = await page.evaluate(`const out = {}; document.querySelector('[data-action=start-tour]').click(); await new Promise((r) => setTimeout(r, 200)); out.home = !!document.querySelector('.tour-card'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 150));
    document.querySelector('.nav-item[data-page=Help]').click(); await new Promise((r) => setTimeout(r, 300)); document.querySelector('#content [data-action=start-tour]').click(); await new Promise((r) => setTimeout(r, 200)); out.help = !!document.querySelector('.tour-card'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 150));
    document.querySelector('.nav-item[data-page=Home]').click(); await new Promise((r) => setTimeout(r, 200)); return out`);
  check('the Home button and Help both reopen the tour', reopen.home && reopen.help, JSON.stringify(reopen));
  check('migration: an old profile with onboarded=true, no modules chosen and no content is treated as not set up; real content is untouched',
    await page.evaluate(`const T = window.SFTour; const a = { onboarded: true }, b = { onboarded: true }; return T.migrateOnboarding(a, { subjects: [], plans: [], sessions: [] }) && a.onboarded === false && !T.migrateOnboarding(b, { subjects: [{}], plans: [], sessions: [] }) && b.onboarded === true`));
  const fresh = await page.evaluate(`const st = window.SFApp.state(); const M = window.SFModules;
    return { lists: ['subjects', 'plans', 'tasks', 'goals', 'sessions'].map((k) => (st[k] || []).length), modules: M.current(st.settings),
      hidden: ['Your Subjects', 'Planner', 'Semester', 'Tasks', 'Your Week', 'Objectives', 'Well-being', 'Priorities', 'Calendar', 'Vacation'].filter((n) => document.querySelector('.nav-item[data-page="' + n + '"]')?.hidden),
      notice: /Nothing is switched on/.test(document.querySelector('#content').innerText), social: /Birthdays|Night outs|Drinking/.test(document.body.innerText) }`);
  check('fresh profile: no subjects, plans, tasks, goals or sessions, and no placeholder items', fresh.lists.every((n) => n === 0) && !fresh.social, JSON.stringify(fresh.lists));
  check('fresh profile: Academic, Tasks and calendar, and Well-being are on, the other modules off, and the nav shows every page of the three', fresh.modules.academic && fresh.modules.tasks && fresh.modules.personal && !fresh.modules.fitness && !fresh.modules.career && !fresh.modules.technical && fresh.hidden.length === 0 && !fresh.notice, JSON.stringify({ modules: fresh.modules, hidden: fresh.hidden, notice: fresh.notice }));
  // safety: the support dialog works with the Well-being module off (crisis route), and Help has a Support button
  const crisis = await page.evaluate(`const st = window.SFApp.state(); const before = { ...st.settings.modules }; st.settings.modules = { ...before, personal: false }; window.SFApp.renderPage();
    const hidden = document.querySelector('.nav-item[data-page="Well-being"]').hidden;
    window.SFApp.openSupport(); await new Promise((r) => setTimeout(r, 200));
    const dlg = document.getElementById('supportDialog'); const text = dlg ? document.getElementById('modal').innerText : '';
    window.SFApp.closeModal(); document.querySelector('.nav-item[data-page=Help]').click(); await new Promise((r) => setTimeout(r, 300));
    const helpBtn = !!document.querySelector('#content [data-action=open-support]'); st.settings.modules = before; window.SFApp.renderPage();
    document.querySelector('.nav-item[data-page=Home]').click(); await new Promise((r) => setTimeout(r, 200));
    return { hidden, open: !!dlg, emergency: /emergency number/.test(text), noDx: !/diagnos(is|e)d/i.test(text), helpBtn }`);
  check('crisis route: with Well-being off the support dialog still opens (emergency number text) and Help has a Support button', crisis.hidden && crisis.open && crisis.emergency && crisis.noDx && crisis.helpBtn, JSON.stringify(crisis));
  // finishing the wizard starts the tour (tour reset first) and adding a subject switches Academic on
  await page.evaluate(`window.SFTour.reset(); document.querySelector('.nav-item[data-page=Settings]').click(); await new Promise((r) => setTimeout(r, 300)); document.querySelector('#content [data-action=open-onboarding]').click(); await new Promise((r) => setTimeout(r, 200));`);
  await page.evaluate(`const go = async (a) => { document.querySelector('[data-wiz=' + a + ']').click(); await new Promise((r) => setTimeout(r, 120)); };
    await go('next'); await go('next'); document.getElementById('wizSub0').value = 'Biology'; await go('next'); await go('next'); await go('next'); await go('finish'); await new Promise((r) => setTimeout(r, 700));`);
  const fw = await page.evaluate(`const s = window.SFApp.state(); return { tour: !!document.querySelector('.tour-card'), academic: s.settings.modules?.academic === true, subjects: s.subjects.length }`);
  check('finishing the wizard starts the tour, and the subject entered switches the Academic module on', fw.tour && fw.academic && fw.subjects === 1, JSON.stringify(fw));
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 200));`);
  const navLabels = await page.evaluate(`const items = [...document.querySelectorAll('.nav-item[data-page]')]; const labels = items.map((b) => b.getAttribute('aria-label') || '');
    return { total: items.length, missing: items.filter((b) => !(b.getAttribute('aria-label') || '').trim()).length, distinct: new Set(labels).size === labels.length,
      matchText: items.every((b) => b.getAttribute('aria-label') === b.dataset.page), icons: items.every((b) => b.querySelector('.nav-icon')?.getAttribute('aria-hidden') === 'true'),
      navNamed: [...document.querySelectorAll('nav')].every((n) => n.getAttribute('aria-label')), landmarks: [...document.querySelectorAll('[role=complementary]')].filter((x) => x.closest('#catLayer')).length,
      oneH1: document.querySelectorAll('#content h1').length }`);
  check(`navigation: all ${navLabels.total} buttons have a distinct aria-label that matches the page, icons are hidden, navs are named, the cats are not a landmark`, navLabels.total >= 15 && navLabels.missing === 0 && navLabels.distinct && navLabels.matchText && navLabels.icons && navLabels.navNamed && navLabels.landmarks === 0 && navLabels.oneH1 === 1, JSON.stringify(navLabels));
  const skip = await page.evaluate(`const first = document.querySelector('a[href],button:not([hidden]),input,select,textarea,[tabindex="0"]'); const link = document.getElementById('skipLink');
    link.focus(); const reachable = document.activeElement === link; link.click(); await new Promise((r) => setTimeout(r, 100));
    const landed = document.activeElement === document.getElementById('content');
    document.querySelector('.nav-item[data-page="Help"]').click(); await new Promise((r) => setTimeout(r, 300));
    const afterNav = document.activeElement?.tagName === 'H1' && document.title.startsWith('Help');
    document.querySelector('.nav-item[data-page="Home"]').click(); await new Promise((r) => setTimeout(r, 200));
    return { firstIsSkip: first === link, reachable, landed, afterNav }`);
  check('skip link is the first stop, moves focus to the content, and a page change moves focus to the new heading and title', skip.firstIsSkip && skip.reachable && skip.landed && skip.afterNav, JSON.stringify(skip));
  const eraseGate = await page.evaluate(`const st = window.SFApp.state(); const before = JSON.stringify(st.settings.modules);
    document.querySelector('.nav-item[data-page="Settings"]').click(); await new Promise((r) => setTimeout(r, 300));
    document.querySelector('[data-action="delete-all-open"]').click(); await new Promise((r) => setTimeout(r, 200));
    const input = document.getElementById('deleteConfirm'); const out = { opened: !!input, focus: document.activeElement === input };
    const tryPhrase = async (text) => { input.value = text; document.querySelector('[data-action="delete-all-confirm"]').click(); await new Promise((r) => setTimeout(r, 400)); return { stillOpen: !document.getElementById('modalBackdrop').classList.contains('hidden') && !!document.getElementById('deleteConfirm'), invalid: document.getElementById('deleteConfirm')?.getAttribute('aria-invalid') === 'true' }; };
    out.empty = await tryPhrase(''); out.lower = await tryPhrase('delete everything'); out.partial = await tryPhrase('DELETE'); out.extra = await tryPhrase('DELETE EVERYTHING please');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise((r) => setTimeout(r, 150));
    out.closed = document.getElementById('modalBackdrop').classList.contains('hidden'); out.dataKept = !!(await window.studyflow.load()).data;
    document.querySelector('.nav-item[data-page="Home"]').click(); return out;`);
  check('Delete all my data: only the exact phrase passes; empty, lower case, partial and extra text are refused and nothing is deleted', eraseGate.opened && eraseGate.focus && [eraseGate.empty, eraseGate.lower, eraseGate.partial, eraseGate.extra].every((r) => r.stillOpen && r.invalid) && eraseGate.closed && eraseGate.dataKept && fs.existsSync(DATA), JSON.stringify(eraseGate));
  const modGate = await page.evaluate(`const st = window.SFApp.state(); st.settings.modules = { ...st.settings.modules, tasks: false, academic: false }; st.currentPage = 'Tasks'; window.SFApp.renderPage();
    const shown = !!document.querySelector('#moduleGate') && /Tasks/.test(document.querySelector('#moduleGate').innerText) && !document.querySelector('#content .task-list, #content [data-open="addTask"]');
    document.querySelector('#moduleGate [data-action="enable-module"]').click(); await new Promise((r) => setTimeout(r, 300));
    const on = st.settings.modules.tasks === true && !document.querySelector('#moduleGate') && !document.querySelector('.nav-item[data-page="Tasks"]').hidden;
    st.currentPage = 'Home'; window.SFApp.renderPage(); return { shown, on }`);
  check('a page of a module that is off shows a "turn it on" prompt, and turning it on opens the page', modGate.shown && modGate.on, JSON.stringify(modGate));
  // From here on every module is on so the sweep below still visits every page.
  await page.evaluate("const st = window.SFApp.state(); for (const k of Object.keys(st.settings.modules)) st.settings.modules[k] = true; st.settings.modulesChosen = true; window.SFApp.persist(); window.SFApp.renderPage(); await new Promise((r) => setTimeout(r, 300)); return true");

  const pages = await page.evaluate("return [...document.querySelectorAll('[data-page]')].map(b => b.dataset.page).filter((v,i,a)=>a.indexOf(v)===i)");
  const blank = [];
  for (const name of pages) {
    const ok = await page.evaluate(`document.querySelector('[data-page="${name}"]').click(); await new Promise(r => setTimeout(r, 150)); return document.querySelector('#content').innerText.trim().length > 20`);
    if (!ok) blank.push(name);
  }
  check(`all ${pages.length} pages render`, blank.length === 0, blank.join(', '));

  // ---- accessibility behaviours (beta pass 2): dialogs, focus, announcements, tabs, settings
  const sleep = "const sleep = (ms) => new Promise((r) => setTimeout(r, ms));";
  const dlg = await page.evaluate(`${sleep}
    const st0 = window.SFApp.state(), snap = JSON.stringify({ subjects: st0.subjects, semesters: st0.semesters, mode: st0.mode });
    document.querySelector('[data-page="Your Subjects"]').click(); await sleep(200);
    window.SFApp.toast('Could not do that', 'A test problem');
    document.querySelector('[data-open="addSubject"]').click(); await sleep(300);
    const modal = document.getElementById('modal'), footer = modal.querySelector('.modal-actions');
    const tabbableOutside = [...document.querySelectorAll('#skipLink, #toastRegion button')].filter((b) => !b.closest('[inert]') && b.getAttribute('tabindex') !== '-1');
    const out = { skipInert: !!document.getElementById('skipLink').closest('[inert]'), toastButtonsOut: tabbableOutside.length === 0, footerAttr: modal.dataset.footer };
    // make the dialog short (like 200% text) and focus the last field: it must end up clear of the sticky footer
    modal.style.maxHeight = '300px'; modal.dispatchEvent(new Event('x'));
    const fields = [...modal.querySelectorAll('input:not([type=hidden]),select,textarea')]; fields.at(-1).focus(); await sleep(250);
    const r = fields.at(-1).getBoundingClientRect(), f = footer.getBoundingClientRect(), sticky = getComputedStyle(footer).position === 'sticky';
    out.clear = !sticky || r.bottom <= f.top + 1;
    if (!out.clear) { const h = modal.querySelector('.modal-head')?.getBoundingClientRect(); out.rects = { field: [r.top, r.bottom].map(Math.round), tag: fields.at(-1).tagName, head: h && Math.round(h.bottom), foot: Math.round(f.top), modal: [modal.clientHeight, modal.scrollTop, modal.scrollHeight], win: [innerWidth, innerHeight] }; }
    modal.style.maxHeight = '';
    document.getElementById('subjectName').value = 'Accessibility check'; document.querySelector('[data-action="save-subject"]').click(); await sleep(400);
    out.focusAfterSave = document.activeElement?.tagName !== 'BODY' && document.activeElement?.isConnected === true;
    out.savedAnnounced = /Subject added/.test(document.getElementById('toastRegion').innerText) && !!document.querySelector('#toastRegion [role=status]');
    const back = JSON.parse(snap); Object.assign(window.SFApp.state(), back); window.SFApp.persist(); window.SFApp.renderPage();
    return out;`);
  check('dialog: skip link and toast buttons are out of the Tab order while it is open', dlg.skipInert && dlg.toastButtonsOut, JSON.stringify(dlg));
  check('dialog: a short dialog keeps the focused field clear of its sticky footer', dlg.clear, JSON.stringify(dlg));
  check('saving a dialog keeps focus on the page (not <body>) and announces "Subject added"', dlg.focusAfterSave && dlg.savedAnnounced, JSON.stringify(dlg));
  const cal = await page.evaluate(`${sleep}
    document.querySelector('[data-page="Calendar"]').click(); await sleep(250);
    document.querySelector('[data-sv-import-calendar]').click(); await sleep(250);
    document.querySelector('[data-sv-calendar-preview]').click(); await sleep(300);
    const prev = document.getElementById('svCalPreview'), area = document.getElementById('svCalText');
    const out = { live: prev.getAttribute('role') === 'status', text: /Choose a file or paste/.test(prev.innerText), invalid: area.getAttribute('aria-invalid') === 'true' && area.getAttribute('aria-describedby') === 'svCalPreview', modalText: document.getElementById('modal').innerText };
    area.value = 'x'; area.dispatchEvent(new Event('input', { bubbles: true })); out.cleared = !area.hasAttribute('aria-invalid') && !!document.getElementById('svCalPreview');
    const labelled = [...document.querySelectorAll('#modal label:has(.info-dot)')].every((l) => { const f = document.getElementById(l.getAttribute('for')); return !f || f.getAttribute('aria-labelledby'); });
    out.labelsClean = labelled;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200);
    return out;`);
  check('calendar import: the empty-preview message is a live status, the textarea is aria-invalid and described by it, and editing clears the mark', cal.live && cal.text && cal.invalid && cal.cleared, JSON.stringify({ ...cal, modalText: undefined }));
  check('calendar import: no Spanish month or "Feriado" in the English text', !/Feriado|\bDIC\b/.test(cal.modalText), '');
  const tabs = await page.evaluate(`${sleep}
    document.querySelector('[data-page="Well-being"]').click(); await sleep(300);
    const tabs = [...document.querySelectorAll('[role=tab]')], panel = document.querySelector('[role=tabpanel]');
    const out = { n: tabs.length, panel: !!panel, controls: tabs.every((t) => t.getAttribute('aria-controls') === panel?.id), labelled: panel?.getAttribute('aria-labelledby') === tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.id, roving: tabs.filter((t) => t.tabIndex === 0).length === 1 };
    const first = tabs[0]; first.focus(); first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await sleep(300);
    const sel = document.querySelector('[role=tab][aria-selected=true]'); out.arrow = sel?.id === tabs[1].id && document.activeElement === sel;
    document.querySelector('[role=tab]').click(); await sleep(200);
    return out;`);
  check('Well-being tabs: tabpanel, aria-controls, one tab stop, arrow keys move and select', tabs.n === 3 && tabs.panel && tabs.controls && tabs.labelled && tabs.roving && tabs.arrow, JSON.stringify(tabs));
  const appearance = await page.evaluate(`${sleep}
    document.querySelector('[data-page="Settings"]').click(); await sleep(300);
    const sel = document.getElementById('companionSelect'), tog = document.getElementById('heroAnimToggle');
    const out = { has: !!sel && !!tog, options: sel ? [...sel.options].map((o) => o.value).join() : '' };
    if (sel) { sel.value = 'dog'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(100); out.saved = window.SFApp.state().settings.companion === 'dog'; out.applied = !window.SFCompanion || window.SFCompanion.getMode() === 'dog'; sel.value = 'cat'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    if (tog) { tog.checked = false; tog.dispatchEvent(new Event('change', { bubbles: true })); out.hero = window.SFApp.state().settings.heroAnimated === false; tog.checked = true; tog.dispatchEvent(new Event('change', { bubbles: true })); }
    out.text = document.getElementById('content').innerText;
    return out;`);
  check('Settings > Appearance: companion (cat, dog, none) and hero animation are saved and applied', appearance.has && appearance.options === 'cat,dog,off' && appearance.saved && appearance.applied && appearance.hero, JSON.stringify({ ...appearance, text: undefined }));
  check('Settings: no regional phone placeholder or desktop-shell name in the English text', !/099 123|Noctalia/.test(appearance.text) && !/placeholder="e\.g\. Ana/.test(await page.evaluate('return document.getElementById("content").innerHTML')), '');
  const doc = await page.evaluate(`${sleep}
    window.scrollTo(0, 80); document.documentElement.scrollTop = 60; await sleep(120);
    return { y: window.scrollY, top: document.documentElement.scrollTop };`);
  check('the document itself never stays scrolled (the shell cannot be shifted)', doc.y === 0 && doc.top === 0, JSON.stringify(doc));
  const voiceConfirm = await page.evaluate(`${sleep}
    document.querySelector('[data-page="Home"]').click(); await sleep(300);
    const b = document.querySelector('[data-action="voice-setup"]'); if (!b) return { skipped: true };
    const described = !!document.getElementById(b.getAttribute('aria-describedby') || '');
    b.click(); await sleep(250);
    const open = !document.getElementById('modalBackdrop').classList.contains('hidden'), title = document.getElementById('modalTitle')?.textContent || '', downloading = !!document.querySelector('.voice-progress');
    const focusSafe = document.activeElement?.dataset?.action === 'close-modal';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200);
    return { described, open, title, downloading, focusSafe, still: !document.querySelector('.voice-progress') };`);
  check('voice typing setup asks for confirmation (with the size) and does not start a download by itself', voiceConfirm.skipped || (voiceConfirm.described && voiceConfirm.open && /Download voice typing/.test(voiceConfirm.title) && !voiceConfirm.downloading && voiceConfirm.focusSafe && voiceConfirm.still), JSON.stringify(voiceConfirm));

  // Every dialog button on every tab opens a dialog, and every cross-link lands on the tab it names.
  const sweep = await page.evaluate(`
    const out = { opened: 0, broken: [], links: 0, badLinks: [] };
    const pages = [...new Set([...document.querySelectorAll('[data-page]')].map((b) => b.dataset.page))];
    const go = async (name) => { document.querySelector('[data-page="' + name + '"]').click(); await new Promise((r) => setTimeout(r, 120)); };
    for (const name of pages) {
      await go(name);
      const opens = [...new Set([...document.querySelectorAll('#content [data-open]')].map((b) => b.dataset.open))];
      for (const key of opens) {
        await go(name);
        const button = document.querySelector('#content [data-open="' + key + '"]');
        if (!button) continue;
        button.click(); await new Promise((r) => setTimeout(r, 120));
        const shown = !document.querySelector('#modalBackdrop').classList.contains('hidden') && document.querySelector('#modal').innerText.trim().length > 0;
        if (shown) out.opened++; else out.broken.push(name + ' > ' + key);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (!document.querySelector('#modalBackdrop').classList.contains('hidden')) document.querySelector('#modalBackdrop').click();
        await new Promise((r) => setTimeout(r, 60));
      }
      await go(name);
      const navs = [...new Set([...document.querySelectorAll('#content [data-nav]')].map((b) => b.dataset.nav))];
      for (const target of navs) {
        await go(name);
        document.querySelector('#content [data-nav="' + target + '"]')?.click(); await new Promise((r) => setTimeout(r, 120));
        const active = document.querySelector('.nav-item.active')?.dataset.page;
        out.links++;
        if (active !== target) out.badLinks.push(name + ' > ' + target + ' (got ' + active + ')');
      }
    }
    await go('Home');
    return out;`);
  check(`every dialog button opens a dialog (${sweep.opened} checked)`, sweep.broken.length === 0, sweep.broken.join(', '));
  check(`every cross-link navigates (${sweep.links} checked)`, sweep.badLinks.length === 0, sweep.badLinks.join(', '));
  check('top-bar voice button is present on every tab', await page.evaluate("return !!document.querySelector('#topMic') && !document.querySelector('#topMic').hidden"));
  const week = await page.evaluate("document.querySelector('[data-page=\"Your Week\"]').click(); await new Promise(r => setTimeout(r, 200)); return { days: document.querySelectorAll('.week-day').length, drop: document.querySelectorAll('[data-drop-day]').length }");
  check('Your Week shows seven days to drop plans on', week.days === 7 && week.drop === 7, JSON.stringify(week));
  const chips = await page.evaluate("document.querySelector('[data-page=\"Home\"]').click(); await new Promise(r => setTimeout(r, 200)); const n = document.querySelectorAll('#activityBar [data-quick-start]').length; document.querySelector('#activityBar [data-quick-start]').click(); await new Promise(r => setTimeout(r, 300)); const running = !!document.querySelector('#activityBar [data-timer=\"finish\"]'); document.querySelector('#activityBar [data-timer=\"finish\"]')?.click(); await new Promise(r => setTimeout(r, 300)); const asked = !!document.querySelector('#modal [data-action=\"keep-short\"]'); document.querySelector('#modal [data-action=\"keep-short\"]')?.click(); await new Promise(r => setTimeout(r, 300)); return { n, running, asked, stopped: !!document.querySelector('#activityBar [data-quick-start]') }");
  check('the bottom bar starts a timer with one tap and stops it (a session under a minute asks first)', chips.n === 5 && chips.running && chips.asked && chips.stopped, JSON.stringify(chips));
  const barFile = path.join(DIRS.state, 'bar.json'), icsFile = path.join(DIRS.data, 'calendar.ics');
  check('the bar status and the calendar file are written', await waitFor(() => fs.existsSync(barFile) && fs.existsSync(icsFile), 8000) && JSON.parse(fs.readFileSync(barFile, 'utf8')).visible === true && /BEGIN:VCALENDAR/.test(fs.readFileSync(icsFile, 'utf8')));
  const help = await page.evaluate("document.querySelector('[data-page=\"Help\"]').click(); await new Promise(r => setTimeout(r, 150)); const t = document.querySelector('#content').innerText; document.querySelector('[data-page=\"Home\"]').click(); return /Planning rule/.test(t) && /Evidence limits/.test(t)");
  check('the rule boxes live on the Help page', help);
  // The companion is decoration: hidden from assistive technology, never focusable, never a live region; "None" removes it.
  const comp = await page.evaluate(`document.getElementById('toastRegion').innerHTML = ''; await new Promise((r) => setTimeout(r, 200));
    const el = document.getElementById('sfCompanion'); if (!el) return { absent: true };
    const live = [...document.querySelectorAll('[aria-live],[role=status],[role=alert]')].filter((n) => el.contains(n) || n.closest('#sfCompanion'));
    const focusable = el.querySelectorAll('a,button,input,select,textarea,[tabindex]').length;
    const was = window.SFCompanion?.getMode?.(); window.SFCompanion?.setMode?.('off'); const hiddenWhenOff = el.hidden; window.SFCompanion?.setMode?.(was || 'cat');
    return { ariaHidden: el.getAttribute('aria-hidden') === 'true', live: live.length, focusable, hiddenWhenOff };`);
  check('the companion is aria-hidden art: no live region, nothing focusable, hidden when set to None', comp.absent || (comp.ariaHidden && comp.live === 0 && comp.focusable === 0 && comp.hiddenWhenOff), JSON.stringify(comp));
  // F10: the corner companion shows on pages without a hero and does not hide itself behind the focusable #content scroller.
  const compPages = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const out = {};
    window.SFCompanion?.setMode?.('cat');
    for (const p of ['Day Journal', 'Activity', 'Reports']) { document.querySelector('.nav-item[data-page="' + p + '"]').click(); await sleep(600); const el = document.getElementById('sfCompanion'); out[p] = !!el && !el.hidden && !el.classList.contains('is-hidden'); }
    document.querySelector('.nav-item[data-page=Home]').click(); await sleep(300); return out`);
  check('the corner companion is visible on Day Journal, Activity and Reports (not hidden by the #content scroller)', Object.values(compPages).every(Boolean), JSON.stringify(compPages));
  // F7 and F12: no empty dialog in the DOM while nothing is open; small controls are at least 24 x 24 px
  const emptyDlg = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const empty = [...document.querySelectorAll('[role=dialog][aria-modal=true]')].filter((d) => !d.textContent.trim()).length; const modalAttr = document.getElementById('modal').hasAttribute('role');
    document.querySelector('.nav-item[data-page=Settings]').click(); await sleep(500);
    const small = [...document.querySelectorAll('#content button,#content select,#content input:not([type=hidden]):not([type=file])')].filter((e) => e.offsetParent && !e.closest('.toggle')).map((e) => { const r = e.getBoundingClientRect(); return { n: (e.id || e.textContent || e.tagName).trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((r) => r.w < 24 || r.h < 24);
    document.querySelector('.nav-item[data-page=Home]').click(); await sleep(300); return { empty, modalAttr, small }`);
  check('no empty role=dialog aria-modal section is in the DOM while nothing is open', emptyDlg.empty === 0 && !emptyDlg.modalAttr, JSON.stringify(emptyDlg));
  check('Settings controls are at least 24 x 24 px', emptyDlg.small.length === 0, JSON.stringify(emptyDlg.small.slice(0, 5)));
  // The hero (rainy window, big laptop, cat beside it) sits at the top of Home; the cat never walks and its pose follows what the user does.
  const hero = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('[data-page="Home"]').click(); await sleep(500);
    const h = document.querySelector('#homeHero.sf-hero'); if (!h) return { absent: true, view: document.querySelector('#content')?.dataset.view, slot: !!document.querySelector('#homeHero'), slotHtml: (document.querySelector('#homeHero')?.innerHTML || '').length, btn: !!document.querySelector('[data-page="Home"]'), mode: window.SFCompanion?.getMode?.() };
    const st = () => h.querySelector('.sf-cat')?.getAttribute('data-state');
    // The cat may be changing pose when Home opens (it falls asleep after 22:00), and it crosses the edge for a moment
    // while it moves. The rule is about where it comes to rest, so wait (up to 4 s) until it stands still.
    const catBox = () => { const r = h.querySelector('.sf-cat').getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; };
    for (let i = 0, still = 0, last = catBox(); i < 20 && still < 3; i++) { await sleep(200); const next = catBox(); still = next.every((v, k) => Math.abs(v - last[k]) < 3) ? still + 1 : 0; last = next; }
    const box = h.querySelector('.hero-laptop').getBoundingClientRect(), hb = h.getBoundingClientRect(), cb = h.querySelector('.sf-cat').getBoundingClientRect();
    const pr = h.parentElement.getBoundingClientRect(), pcs = getComputedStyle(h.parentElement), col = pr.width - parseFloat(pcs.paddingLeft) - parseFloat(pcs.paddingRight) - (h.parentElement.offsetWidth - h.parentElement.clientWidth), inside = cb.left >= hb.left + 6 && cb.right <= hb.right - 6 && cb.top >= hb.top + 2 && cb.bottom <= hb.bottom - 2;
    return { role: h.getAttribute('role'), label: !!h.getAttribute('aria-label'), hidden: h.querySelector('svg').getAttribute('aria-hidden'), laptopShare: Math.round(box.width / hb.width * 100), fullWidth: hb.width >= Math.min(col, 1040) - 3, heroW: Math.round(hb.width), heroH: Math.round(hb.height), catInside: inside, catOverLaptop: cb.left < box.right - 4 && cb.right > box.left + 4 && cb.top < box.bottom && cb.bottom > box.top, first: st(), count: window.SFHero.count(),
      noLive: h.querySelectorAll('[aria-live],[role=status],[role=alert],button,a,[tabindex]').length };`);
  check('Home shows the hero (a single role=img label, decorative inside), the hero is as wide as the column, the laptop is the big subject (55 to 62 percent) and the cat is inside the frame and does not cover it', !hero.absent && hero.role === 'img' && hero.label && hero.hidden === 'true' && hero.laptopShare >= 55 && hero.laptopShare <= 62 && hero.fullWidth && hero.heroH >= 180 && hero.heroH <= 330 && hero.catInside && !hero.catOverLaptop && hero.noLive === 0 && hero.count === 1, JSON.stringify(hero));
  const poses = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const C = window.SFCompanion; if (!C || !window.SFCatArt) return { absent: true };
    C.setMode('cat'); C.setEnabled(true);
    const el = document.getElementById('sfCompanion'); const out = { fixed: getComputedStyle(el).position === 'fixed', pe: getComputedStyle(el).pointerEvents };
    const state = () => document.querySelector('#homeHero .sf-cat')?.getAttribute('data-state'); const seen = {};
    document.querySelector('#activityBar [data-quick-start]').click(); await sleep(500); seen.timerStart = state(); out.working = document.querySelector('#homeHero.sf-hero').classList.contains('is-working');
    document.querySelector('#activityBar [data-timer="toggle"]').click(); await sleep(400); seen.timerPause = state();
    document.querySelector('#activityBar [data-timer="toggle"]').click(); await sleep(400); seen.timerResume = state();
    C.notify('break-start'); seen.breakStart = state();
    C.notify('break-end'); seen.breakEnd = state();
    C.notify('task-done'); seen.task = state();
    C.notify('goal-done'); seen.goal = state();
    C.notify('study-start'); seen.study = state();
    C.notify('study-pause'); seen.pause = state();
    C.notify('app-blur'); out.blurPaused = C.debugState().paused; C.notify('app-focus');
    out.noWalk = !('walk' in C) && !document.querySelector('#sfCompanion [class*="walk"]');
    out.companionStepsAside = C.debugState().hero === true && getComputedStyle(el).opacity === '0';
    return Object.assign(out, { seen });`);
  check('the cat stays in one spot and its pose follows the timer (sleep), a break (play), a finished task (happy), a goal (play); app blur pauses it', poses.absent || (poses.fixed && poses.pe === 'none' && poses.seen.timerStart === 'sleep' && poses.working && poses.seen.timerPause === 'look' && poses.seen.timerResume === 'sleep' && poses.seen.breakStart === 'play' && poses.seen.breakEnd === 'look' && poses.seen.task === 'happy' && poses.seen.goal === 'play' && poses.seen.study === 'sleep' && poses.seen.pause === 'look' && poses.blurPaused && poses.noWalk && poses.companionStepsAside), JSON.stringify(poses));
  // F3: finishing a goal (progress 100) fires the cat's goal-done reaction
  const goalDone = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const st = window.SFApp.state(); const seen = []; const C = window.SFCompanion; const orig = C.notify; C.notify = (e) => { seen.push(e); return orig?.call(C, e); };
    st.goals.push({ id: 'e2e-goal', title: 'E2E goal', status: 'Active', progress: 40, metric: { kind: 'manual' }, created: new Date().toISOString() }); window.SFApp.renderPage();
    document.querySelector('.nav-item[data-page=Goals]').click(); await sleep(400);
    document.querySelector('[data-goal-progress="e2e-goal"]').click(); await sleep(200); document.getElementById('askInput').value = '100'; document.querySelector('[data-action=ask-ok]').click(); await sleep(300);
    C.notify = orig; st.goals = st.goals.filter((g) => g.id !== 'e2e-goal'); document.querySelector('.nav-item[data-page=Home]').click(); await sleep(300); return seen`);
  check('setting a goal to 100 percent fires the cat goal-done reaction', goalDone.includes('goal-done'), JSON.stringify(goalDone));
  const toggles = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.SFHero.setAnimated(false); await sleep(200); const h = document.querySelector('#homeHero.sf-hero');
    const stopped = h.classList.contains('is-still'); const rain = getComputedStyle(h.querySelector('.hero-rain-a')).animationName;
    window.SFHero.setPose('eat'); const poseStill = h.querySelector('.sf-cat').getAttribute('data-state');
    window.SFHero.setAnimated(true); window.SFHero.setPose('look');
    document.querySelector('[data-page="Home"]').click(); await sleep(400);
    const again = document.querySelectorAll('.sf-hero').length;
    document.querySelector('[data-page="Settings"]').click(); await sleep(500); const left = window.SFHero.count();
    window.SFCompanion.setEnabled(false); const hiddenOff = document.getElementById('sfCompanion').hidden; window.SFCompanion.setEnabled(true);
    document.querySelector('[data-page="Home"]').click(); await sleep(300);
    return { stopped, rain, poseStill, again, left, hiddenOff };`);
  check('the Hero animation switch stops it (still image), no duplicate heroes after navigation, the hero is released when Home is left, the companion None/off hides it', toggles.stopped && toggles.rain === 'none' && toggles.poseStill === 'eat' && toggles.again === 1 && toggles.left === 0 && toggles.hiddenOff, JSON.stringify(toggles));

  // ---- cat reactions: coarse in-app events only, nothing typed is exposed, calm by default, Off keeps it still, idle sleep and wake, no duplicate loops
  const SECRET = 'SECRETWORDS-12345';
  const react1 = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const C = window.SFCompanion, H = window.SFHero; if (!C || !H || !window.SFCatMind) return { absent: true };
    document.querySelector('[data-page="Home"]').click(); await sleep(500);
    C.setReactions('calm', true); C.notify('study-stop'); C.debugAdvance(1);
    const out = { level: C.getReactions(), hero: !!document.querySelector('#homeHero.sf-hero') };
    const box = document.getElementById('journalText'); out.box = !!box;
    const cb = document.querySelector('#homeHero .sf-cat').getBoundingClientRect(), bb = box.getBoundingClientRect();
    document.getElementById('content').scrollTop = 0; box.focus({ preventScroll: true }); box.value = ${JSON.stringify(SECRET)}; box.dispatchEvent(new Event('input', { bubbles: true }));
    let maxEar = 0, gx = 0, gy = 0; for (let i = 0; i < 14; i++) { await sleep(60); const d = H.debugCat(); maxEar = Math.max(maxEar, d.earUp); if (Math.abs(d.gx) > Math.abs(gx)) gx = d.gx; if (Math.abs(d.gy) > Math.abs(gy)) gy = d.gy; }
    out.typed = C.debugState().log.includes('typing'); out.maxEar = +maxEar.toFixed(2); out.gx = +gx.toFixed(2);
    const dx = (bb.left + bb.width / 2) - (cb.left + cb.width / 2), dy = (bb.top + 40) - (cb.top + cb.height * 0.35); out.gy = +gy.toFixed(2); out.towardBox = (Math.abs(gx) + Math.abs(gy)) > 0.15 && (Math.abs(dy) > Math.abs(dx) ? Math.sign(gy) === Math.sign(dy) : Math.sign(gx) === Math.sign(dx));
    const dump = JSON.stringify(C.debugState()) + document.getElementById('sfCompanion').outerHTML + document.getElementById('homeHero').outerHTML + document.getElementById('sfCatStatus').outerHTML + JSON.stringify(Object.keys(C));
    out.leaks = dump.includes(${JSON.stringify(SECRET)});
    out.statusQuiet = document.getElementById('sfCatStatus').textContent === '';
    C.notify('save'); C.notify('task-done'); await sleep(200); out.statusQuietAmbient = document.getElementById('sfCatStatus').textContent === '';
    box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true }));
    return out;`);
  check('typing in the Tell me box makes the cat look toward the box and perk its ears; the text is never exposed; ambient events announce nothing', !react1.absent && react1.hero && react1.typed && react1.maxEar > 0.3 && react1.towardBox && !react1.leaks && react1.statusQuiet && react1.statusQuietAmbient, JSON.stringify(react1));
  const petInfo = await page.evaluate(`const b = document.getElementById('petCat'); if (!b) return { absent: true }; const r = b.getBoundingClientRect();
    window.SFCompanion.debugAdvance(70000); // let cooldowns pass
    window.__st = []; const st = document.getElementById('sfCatStatus'); new MutationObserver(() => { if (st.textContent) window.__st.push(st.textContent); }).observe(st, { childList: true, characterData: true, subtree: true });
    b.focus(); return { hidden: b.hidden, w: Math.round(r.width), h: Math.round(r.height), label: b.getAttribute('aria-label'), tag: b.tagName, focused: document.activeElement === b, inLive: !!b.closest('[aria-live]'), outline: getComputedStyle(b).outlineStyle, behindInert: !!b.closest('[inert]'), dialog: ([...document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open]')].filter((d) => d.offsetParent || d.open).map((d) => (d.id || '') + ':' + (d.getAttribute('aria-label') || d.textContent || '').trim().slice(0, 60))[0] || null), active: document.activeElement?.id || document.activeElement?.tagName };`);
  const key = (type) => page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
  await key('keyDown'); await key('keyUp'); await new Promise((r) => setTimeout(r, 500));
  const purr1 = await page.evaluate(`const C = window.SFCompanion; return { purring: C.debugState().purring, text: document.getElementById('sfCatStatus').textContent, eyeDown: window.SFHero.debugCat().eyeDown, bubble: !!document.querySelector('#homeHero .hero-bubble'), ambient: document.querySelectorAll('#sfCompanion [aria-live],#sfCompanion [role=status]').length };`);
  await key('keyDown'); await key('keyUp'); await new Promise((r) => setTimeout(r, 300)); // pressed again while purring: no second announcement
  await new Promise((r) => setTimeout(r, 3500));
  const purr2 = await page.evaluate(`return { purring: window.SFCompanion.debugState().purring, text: document.getElementById('sfCatStatus').textContent, announced: window.__st.length, bubble: !!document.querySelector('#homeHero .hero-bubble') };`);
  check('Pet the cat: a real button (24 px, label, focus), works with the keyboard, purrs about 3 s (eyes close, small bubble) and announces "The cat is purring" once', !petInfo.absent && !petInfo.hidden && petInfo.tag === 'BUTTON' && petInfo.w >= 24 && petInfo.h >= 24 && petInfo.label === 'Pet the cat' && petInfo.focused && !petInfo.inLive && purr1.purring && purr1.text === 'The cat is purring' && purr1.eyeDown > 0.5 && purr1.bubble && purr1.ambient === 0 && !purr2.purring && purr2.text === '' && purr2.announced === 1 && !purr2.bubble, JSON.stringify({ petInfo, purr1, purr2 }));
  const modes = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const C = window.SFCompanion, M = window.SFCatMind, out = {};
    document.querySelector('[data-page="Settings"]').click(); await sleep(500);
    const sel = document.getElementById('catReactionsSelect'); out.opts = sel ? [...sel.options].map((o) => o.value).join(',') : ''; out.defaultCalm = sel?.value === 'calm';
    out.labelled = !!sel && document.getElementById(sel.getAttribute('aria-labelledby'))?.textContent === 'Cat reactions';
    sel.value = 'off'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(200);
    out.savedOff = window.SFApp.state().settings.catReactions === 'off' && C.getReactions() === 'off';
    document.querySelector('[data-page="Home"]').click(); await sleep(500);
    out.petHidden = document.getElementById('petCat').hidden; out.petRefused = C.pet({ announce: true }) === false; out.noStatus = document.getElementById('sfCatStatus').textContent === '';
    const before = C.getPose(), logLen = C.debugState().log.length; C.notify('task-done'); C.notify('typing', { x: 10, y: 10 }); C.notify('goal-done'); await sleep(300);
    out.stillOff = C.getPose() === before && C.debugState().log.length === logLen;
    C.notify('study-start'); out.stateTracked = C.debugState().ctx === 'study' && C.getPose() === before; C.notify('study-stop');
    document.querySelector('[data-page="Settings"]').click(); await sleep(400);
    const sel2 = document.getElementById('catReactionsSelect'); sel2.value = 'lively'; sel2.dispatchEvent(new Event('change', { bubbles: true })); await sleep(200);
    out.lively = C.getReactions() === 'lively' && M.allow('idle-tail', { now: 1e6, last: {}, overlay: null, level: C.getReactions(), focus: false }).ok;
    sel2.value = 'calm'; sel2.dispatchEvent(new Event('change', { bubbles: true })); await sleep(200);
    out.calm = C.getReactions() === 'calm' && M.allow('idle-tail', { now: 1e6, last: {}, overlay: null, level: C.getReactions(), focus: false }).reason === 'lively-only';
    document.querySelector('[data-page="Home"]').click(); await sleep(500); out.petBack = !document.getElementById('petCat').hidden;
    C.setMode('dog'); out.dogNoReact = !C.isReactive(); C.setMode('cat'); window.SFHero.setAnimated(false); C.setReactions('calm', false); out.stillNoReact = !C.isReactive(); window.SFHero.setAnimated(true); C.setReactions('calm', true);
    return out;`);
  check('Settings > Appearance > Cat reactions: Lively / Calm (default) / Off are saved and applied; Off keeps the cat still and hides the Pet button; dog or a still hero react to nothing', modes.opts === 'lively,calm,off' && modes.defaultCalm && modes.labelled && modes.savedOff && modes.petHidden && modes.petRefused && modes.noStatus && modes.stillOff && modes.stateTracked && modes.lively && modes.calm && modes.petBack && modes.dogNoReact && modes.stillNoReact, JSON.stringify(modes));
  const idle = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const C = window.SFCompanion, out = {};
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); C.notify('study-stop'); C.debugHour(13); await sleep(100);
    C.debugAdvance(121000); out.active = C.debugState().asleepBy; C.debugAdvance(50000); C.debugAdvance(50000);
    out.variety = C.debugState().log.filter((x) => x.startsWith('idle-') && x !== 'idle-sleep').length >= 1;
    C.debugAdvance(480000); out.asleep = C.debugState().asleepBy === 'idle' && C.getPose() === 'sleep' && C.debugState().log.includes('idle-sleep');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); await sleep(150);
    out.woke = C.debugState().asleepBy === null && C.getPose() === 'look' && C.debugState().log.includes('wake');
    const n = C.debugState().log.filter((x) => x === 'idle-sleep').length; C.debugAdvance(30000); out.noEarlySleep = C.debugState().log.filter((x) => x === 'idle-sleep').length === n;
    // a focus session: no idle variety or idle sleep, one slow blink about every 25 minutes
    C.notify('study-start'); await sleep(100); const l0 = C.debugState().log.length;
    C.debugAdvance(700000); const quiet = C.debugState().log.slice(l0); C.debugAdvance(800000); const later = C.debugState().log.slice(l0);
    out.focusQuiet = !quiet.some((x) => x.startsWith('idle-')) && C.getPose() === 'sleep' && C.debugState().asleepBy === null && later.filter((x) => x === 'focus-tick').length === 1 && !later.some((x) => x.startsWith('idle-'));
    C.notify('study-stop');
    // late night and morning
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); C.debugHour(23); await sleep(150);
    out.late = C.debugState().late && C.getPose() === 'sleep' && document.body.classList.contains('cat-late');
    C.debugHour(14); await sleep(150); out.lateEnds = !C.debugState().late && C.getPose() === 'look' && !document.body.classList.contains('cat-late');
    C.debugHour(7); C.debugAdvance(5000); C.debugAdvance(5000); out.morningOnce = C.debugState().log.filter((x) => x === 'morning').length === 1;
    C.debugHour(null); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    out.intervals = C.debugState().intervals;
    return out;`);
  check('idle: variety after 2 minutes, sleep after 10, any input wakes with an ear flick; a focus session stays still with one slow blink per ~25 min; late night sleeps and dims, a morning stretches once', idle.active === null && idle.variety && idle.asleep && idle.woke && idle.noEarlySleep && idle.focusQuiet && idle.late && idle.lateEnds && idle.morningOnce && idle.intervals === 1, JSON.stringify(idle));
  const loops = await page.evaluate(`const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const raf = window.requestAnimationFrame.bind(window); let n = 0; window.requestAnimationFrame = (f) => { n++; return raf(f); };
    const rate = async () => { n = 0; await sleep(1000); return n; };
    const base = await rate();
    for (let i = 0; i < 4; i++) { for (const p of ['Settings', 'Home']) { document.querySelector('[data-page="' + p + '"]').click(); await sleep(250); } }
    const C = window.SFCompanion; C.setMode('dog'); C.setMode('cat'); C.setReactions('lively', true); C.setReactions('calm', true); await sleep(300);
    const after = await rate(); window.requestAnimationFrame = raf;
    return { base, after, heroes: window.SFHero.count(), live: document.querySelectorAll('#sfCatStatus').length, comp: document.querySelectorAll('#sfCompanion').length, intervals: C.debugState().intervals, buttons: document.querySelectorAll('#petCat').length };`);
  check('no duplicate loops: the frame rate does not grow after navigating and switching settings; one hero, one companion, one status region, one tick', loops.heroes === 1 && loops.live === 1 && loops.comp === 1 && loops.intervals === 1 && loops.buttons === 1 && loops.after <= Math.max(loops.base * 1.4, loops.base + 20), JSON.stringify(loops));
  check('no console errors while the cat reacts', page.problems.length === 0, page.problems.slice(0, 3).join(' | '));

  const folder = await page.evaluate('return window.studyflow.defaultFolder()');
  // Windows resolves the Documents folder from USERPROFILE (set to HOME here) unless it is redirected, e.g. to OneDrive.
  check('SF-028: the default materials folder is "Course materials" in the Documents dir', folder.startsWith(HOME) && path.basename(folder) === 'Course materials', folder.replace(HOME, '~'));
  const mat = fs.mkdtempSync(path.join(HOME, 'studyflow-e2e-mat-'));
  fs.mkdirSync(path.join(mat, 'OS'));
  fs.writeFileSync(path.join(mat, 'OS', 'unit2.md'), '# Round robin and MLFQ');
  const scan = await page.evaluate(`return window.studyflow.scanFolder(${JSON.stringify(mat)})`);
  check('folder scan finds materials', scan.files?.length === 1 && scan.files[0].name === 'unit2.md');
  const extracted = await page.evaluate(`return window.studyflow.extractText(${JSON.stringify(path.join(mat, 'OS', 'unit2.md'))})`);
  check('text extraction over IPC', /MLFQ/.test(extracted.text));
  // SF-034: a PDF is read inside Electron (pdf.js used to load a native addon that aborted the app)
  const pdfBody = 'BT /F1 12 Tf 50 750 Td (Round robin scheduling notes) Tj ET';
  const pdfObjs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${pdfBody.length} >>\nstream\n${pdfBody}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdfText = '%PDF-1.4\n'; const pdfOffs = [];
  pdfObjs.forEach((o, i) => { pdfOffs.push(pdfText.length); pdfText += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const pdfXref = pdfText.length;
  pdfText += `xref\n0 6\n0000000000 65535 f \n${pdfOffs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdfXref}\n%%EOF\n`;
  fs.writeFileSync(path.join(mat, 'OS', 'notes.pdf'), pdfText, 'latin1');
  const pdfOut = await page.evaluate(`return window.studyflow.extractText(${JSON.stringify(path.join(mat, 'OS', 'notes.pdf'))})`);
  check('SF-034: a PDF is extracted inside the app without crashing it', pdfOut.supported && /Round robin/.test(pdfOut.text), JSON.stringify(pdfOut).slice(0, 120));
  const rejected = await page.evaluate("try { const r = await window.studyflow.extractText('relative/path.md'); return r.supported ? 'accepted' : r.reason; } catch (e) { return String(e.message); }");
  check('IPC rejects relative paths', /absolute path/.test(rejected));
  // SF-024: only files inside the materials folder; symlinks cannot lead out; only documents open; no other folder
  const outside = path.join(HOME, 'secret.md'); fs.writeFileSync(outside, 'private');
  fs.symlinkSync(outside, path.join(mat, 'OS', 'link.md')); fs.symlinkSync(SYSTEM_DIR, path.join(mat, 'etc-link'));
  fs.writeFileSync(path.join(mat, 'OS', 'run.desktop'), '[Desktop Entry]\nExec=xterm');
  const gate = await page.evaluate(`const g = window.studyflow; const r = (p) => g.extractText(p).then((x) => x.supported ? 'read' : x.reason);
    return { outside: await r(${JSON.stringify(outside)}), symlink: await r(${JSON.stringify(path.join(mat, 'OS', 'link.md'))}), etc: await r(${JSON.stringify(SYSTEM_FILE)}),
      open: await g.openFile(${JSON.stringify(path.join(mat, 'OS', 'run.desktop'))}).then(() => 'opened', (e) => e.message),
      rescan: (await g.scanFolder(${JSON.stringify(mat)})).files.map((f) => f.name).sort(), otherFolder: (await g.scanFolder(${JSON.stringify(HOME)})).error || 'scanned' }`);
  check('SF-024: reading outside the materials folder, through a symlink, or a system file is refused', /outside your materials folder/.test(gate.outside) && /outside/.test(gate.symlink) && /outside/.test(gate.etc), JSON.stringify(gate));
  check('SF-024: a .desktop file is never opened; symlinked folders leaving it are not scanned; another folder is refused', /Only documents/.test(gate.open) && JSON.stringify(gate.rescan) === JSON.stringify(['notes.pdf', 'unit2.md']) && /Choose the materials folder/.test(gate.otherFolder), JSON.stringify(gate));
  const nav = await page.evaluate(`const before = location.href; location.href = ${JSON.stringify(pathToFileURL(SYSTEM_FILE).href)}; await new Promise((r) => setTimeout(r, 800)); return location.href === before`);
  check('SF-024: navigation to another local file is blocked', nav);
  const badSave = await page.evaluate("try { await window.studyflow.save({ schema: 1, tasks: 'oops' }); return 'saved'; } catch (e) { return String(e.message); }");
  check('SF-024: the main process refuses to save data of the wrong shape', /Refusing to save/.test(badSave) && JSON.parse(fs.readFileSync(DATA, 'utf8')).schema === 1, badSave.slice(0, 120));

  check('Ollama chat over IPC (mock)', (await page.evaluate(`return window.studyflow.askLocalAI(${JSON.stringify(ollamaMock.url)}, 'qwen2.5:7b', 'hi', null, 'sys', 'r1')`)) === '{"from":"ollama"}');
  const status = await page.evaluate(`return window.studyflow.ollamaStatus(${JSON.stringify(ollamaMock.url)}, 'qwen2.5:7b')`);
  check('Ollama status over IPC (mock)', status.running && status.modelInstalled);
  const remote = await page.evaluate("try { await window.studyflow.askLocalAI('http://10.0.0.1:11434', 'm', 'x'); return 'sent'; } catch (e) { return e.message; }");
  check('Ollama refuses non-local endpoints', /Only a local/.test(remote));
  // The main process refuses cloud calls until the person consents (settings.remoteEnabled, saved by the page).
  const noConsent = await page.evaluate("try { await window.studyflow.geminiChat({ prompt: 'hi' }); return 'sent'; } catch (e) { return e.message; }");
  check('cloud AI is refused before the person consents', /Remote processing is off/.test(noConsent), noConsent.slice(0, 80));
  // Grant it the way the app does (the consent dialog sets this setting and saves); the main process reads the saved file.
  await page.evaluate("const st = window.SFApp.state(); st.settings.remoteEnabled = true; window.SFApp.persist(); await new Promise((r) => setTimeout(r, 600)); return true");
  check('Gemini over IPC with env key (mock)', (await page.evaluate("return window.studyflow.geminiChat({ prompt: 'hi', model: 'gemini-x' })")) === 'gemini ok');
  check('Claude over IPC with env key (mock)', (await page.evaluate("return window.studyflow.claudeChat({ prompt: 'hi' })")) === 'claude ok');
  const keys = await page.evaluate('return window.studyflow.llmKeyStatus()');
  check('key status reports env sources and the keyring backend', keys.claudeSource === 'env' && keys.geminiSource === 'env', `backend=${keys.backend}, encryption=${keys.encryption}`);
  if (process.env.SF_E2E_KEYRING) {
    const saved = await page.evaluate(`try { return await window.studyflow.llmSetKey('gemini', '${FAKE_GEMINI_KEY}'); } catch (e) { return e.message; }`);
    const keyFile = path.join(DIRS.data, 'keys', 'llm-key-gemini.bin');
    check('key saved through the system keyring', saved === true && fs.existsSync(keyFile) && !fs.readFileSync(keyFile, 'latin1').includes(FAKE_GEMINI_KEY), String(saved));
    check('saved key is used for requests', (await page.evaluate("return window.studyflow.geminiChat({ prompt: 'hi' })")) === 'gemini ok');
    await page.evaluate("return window.studyflow.llmClearKey('gemini')");
    check('key removed', !fs.existsSync(keyFile));
  }

  const voice = await page.evaluate('return window.studyflow.voiceStatus()');
  check('voice status answers', typeof voice.ready === 'boolean', `engine=${voice.engineSource}, canBuild=${voice.canBuild}`);
  check('voice transcription over IPC (fake engine)', (await page.evaluate('return window.studyflow.voiceTranscribe(new Float32Array(16000), "", "es")')) === 'hola, fui a física');

  if (WIN) {
    // The Run value is per user, not per HOME: only the refusal is checked here; test/e2e/windows-install.mjs turns it on
    // and off in an installed build.
    const runKey = () => spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' }).stdout || '';
    // A value Electron's login item could write: named after the AppUserModelId (electron.app.Electron in a dev checkout,
    // com.squirrel.StudyFlow.studyflow installed), or starting electron.exe, studyflow.exe or Update.exe --processStart studyflow.exe.
    // Whole names and program basenames only: other apps' values ("Electronic Arts\EA Desktop") must not count.
    const ourRunValue = (line) => {
      const m = /^\s+(.+?)\s{4}REG_\w+\s{4}(.*)$/.exec(line);
      if (!m) return false;
      const [, name, data] = m;
      const exe = path.win32.basename((/^"([^"]+)"/.exec(data) || /^(\S+)/.exec(data) || [])[1] || '').toLowerCase();
      return /^electron\.app\.|studyflow/i.test(name) || exe === 'electron.exe' || exe === 'studyflow.exe' || (exe === 'update.exe' && /--processStart\s+"?studyflow\.exe/i.test(data));
    };
    check('start at sign-in refused for a dev checkout (no Run value written)', (await page.evaluate('return window.studyflow.setStartup(true)')) === false && !runKey().split(/\r?\n/).some(ourRunValue));
    skipCheck('autostart entry written when installed / removed', 'XDG autostart file, Linux only');
  } else {
    const autostart = path.join(HOME, '.config', 'autostart', 'studyflow.desktop');
    check('autostart refused for a dev checkout without the launcher', (await page.evaluate('return window.studyflow.setStartup(true)')) === false && !fs.existsSync(autostart));
    fs.mkdirSync(path.join(HOME, '.local', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(HOME, '.local', 'bin', 'studyflow'), '#!/bin/sh\n', { mode: 0o755 });
    check('autostart entry written when installed', (await page.evaluate('return window.studyflow.setStartup(true)')) === true && /Exec=.*studyflow --hidden/.test(fs.readFileSync(autostart, 'utf8')));
    await page.evaluate('return window.studyflow.setStartup(false)');
    check('autostart entry removed', !fs.existsSync(autostart));
  }
  check('idle time is readable', typeof (await page.evaluate('return window.studyflow.idleSeconds()')) === 'number');

  await page.evaluate("window.__spoke = 0; window.studyflow.onSpeak(() => { window.__spoke++; }); return true");
  const speaker = spawn(ELECTRON, [ROOT, '--speak'], { env: baseEnv(), stdio: 'ignore' });
  await Promise.race([new Promise((r) => speaker.on('exit', r)), new Promise((r) => setTimeout(r, 15000))]);
  check('"studyflow --speak" reaches the running app', await waitFor(() => page.evaluate('return window.__spoke > 0'), 5000));
  await page.evaluate("document.querySelector('#topMic').classList.contains('recording') && document.querySelector('#topMic').click(); return true");
  // ---- single instance
  const second = spawn(ELECTRON, [ROOT], { env: baseEnv(), stdio: 'ignore' });
  const secondExit = await Promise.race([new Promise((r) => second.on('exit', (c) => r(c))), new Promise((r) => setTimeout(() => r('still running'), 15000))]);
  check('a second launch hands over and exits', secondExit === 0, String(secondExit));
  if (secondExit === 'still running') second.kill('SIGKILL');

  // ---- persistence across restart
  const savedBefore = await page.evaluate("return (await window.studyflow.load()).data.cleanExit");
  check('no renderer errors in the first run', page.problems.length === 0, page.problems.slice(0, 3).join(' | '));
  page.close();
  const first = await Promise.race([app.exited, new Promise((r) => setTimeout(() => r('timeout'), 15000))]);
  check('app quits cleanly', first !== 'timeout' && first.code === 0, JSON.stringify(first));
  check('the renderer saved its state on quit', savedBefore === false && JSON.parse(fs.readFileSync(DATA, 'utf8')).cleanExit === true);
  // Offline by default: the whole first run (fresh profile, wizard, tour, mock AI on loopback) made no request to any other host.
  const netHosts = (() => { try { return [...new Set([...fs.readFileSync(NETLOG, 'utf8').matchAll(/"url":"(https?:\/\/[^"/]+)/g)].map((m) => m[1]))].filter((h) => !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h)); } catch (error) { return ['netlog unreadable: ' + error.message]; } })();
  check('no network request leaves this computer during a fresh first run (no spell-check dictionary download)', netHosts.length === 0, netHosts.join(', '));
  // Simulate data written by an earlier session: it must be loaded and kept, not reset.
  const onDisk = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  onDisk.e2eMarker = 'kept-across-restart';
  onDisk.tasks = [...(onDisk.tasks || []), { id: 'e2e-task', title: 'E2E persisted task', status: 'Open', due: null }];
  // A class today (weekly, 23:58) so Home has a live timeline to draw.
  const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  onDisk.plans = [...(onDisk.plans || []), { id: 'e2e-class', title: 'E2E class', date: todayIso, time: '23:58', duration: 0.02, category: 'Class', recurrence: 'weekly', weekday: (new Date().getDay() + 6) % 7 }];
  fs.writeFileSync(DATA, JSON.stringify(onDisk));

  app = launch();
  page = await cdp(await app.ws);
  await waitFor(() => page.evaluate("return document.querySelector('#content')?.children.length > 0 && !document.querySelector('#sfLoading')"));
  const homeLive = await page.evaluate("document.querySelector('[data-page=\"Home\"]').click(); await new Promise(r => setTimeout(r, 200)); return { nowLine: !!document.querySelector('#homeSchedule .now-line'), timing: /Starts in|Ends in|No more classes/i.test(document.querySelector('#homeSchedule').innerText) }");
  check('Home schedule shows a live now-line and countdown', homeLive.nowLine && homeLive.timing, JSON.stringify(homeLive));
  check('data survives a restart', (await page.evaluate("const s = (await window.studyflow.load()).data; return s.e2eMarker + '|' + s.tasks.some(t => t.id === 'e2e-task')")) === 'kept-across-restart|true');
  page.close();
  await app.exited;

  // ---- damaged data file
  const backupBefore = fs.readFileSync(DATA + '.bak', 'utf8');
  fs.writeFileSync(DATA, '{ damaged');
  app = launch();
  page = await cdp(await app.ws);
  await waitFor(() => page.evaluate("return document.querySelector('#content')?.children.length > 0 && !document.querySelector('#sfLoading')"));
  const recovered = await page.evaluate('return (await window.studyflow.load()).data?.schema');
  const corrupt = fs.readdirSync(path.dirname(DATA)).filter((f) => f.includes('.corrupt-'));
  check('a damaged data file is recovered from the backup and kept aside', recovered === 1 && corrupt.length === 1 && JSON.parse(backupBefore).schema === 1, `corrupt copies: ${corrupt.length}`);
  check('the backup is still good after recovery', JSON.parse(fs.readFileSync(DATA + '.bak', 'utf8')).schema === 1);
  page.close();
  await app.exited;

  // ---- data made by a newer version (SF-003): left untouched, explained, nothing can be started
  const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const goodCopy = fs.readFileSync(DATA, 'utf8');
  fs.writeFileSync(DATA, JSON.stringify({ ...JSON.parse(goodCopy), schema: 2 }));
  const newerBefore = [sha(DATA), sha(DATA + '.bak')];
  app = launch();
  page = await cdp(await app.ws);
  const screen = await waitFor(() => page.evaluate("return /newer version/.test(document.querySelector('#blockingScreen')?.innerText || '')"), 60000);
  await new Promise((r) => setTimeout(r, 1500));
  const startable = await page.evaluate("return !document.querySelector('.app-shell').inert && !!document.querySelector('[data-quick-start]')");
  page.close();
  await app.exited;
  check('SF-003: data from a newer version shows a blocking screen', screen && !startable);
  check('SF-003: data from a newer version and its .bak are byte-for-byte unchanged', JSON.stringify([sha(DATA), sha(DATA + '.bak')]) === JSON.stringify(newerBefore));
  fs.writeFileSync(DATA, goodCopy);

  // ---- data file and .bak both damaged (SF-004): recovery screen, nothing overwritten, a snapshot restores
  fs.writeFileSync(DATA, '{"schema":1, broken'); fs.writeFileSync(DATA + '.bak', 'garbage');
  const damagedBefore = [sha(DATA), sha(DATA + '.bak')];
  app = launch();
  page = await cdp(await app.ws);
  const offered = await waitFor(() => page.evaluate("return !!document.querySelector('#blockingScreen [data-blocked=snapshot]')"), 15000);
  await new Promise((r) => setTimeout(r, 1500));
  check('SF-004: double corruption shows the recovery screen and overwrites nothing', offered && JSON.stringify([sha(DATA), sha(DATA + '.bak')]) === JSON.stringify(damagedBefore));
  await page.evaluate("document.querySelector('#blockingScreen [data-blocked=snapshot]').click(); return true");
  await new Promise((r) => setTimeout(r, 2500));
  page.sock.close();
  page = await cdp(await app.ws);
  const back = await waitFor(() => page.evaluate("return !document.querySelector('#blockingScreen') && document.querySelector('#content')?.children.length > 0 && !document.querySelector('#sfLoading')"), 15000);
  check('SF-004: restoring the newest snapshot brings the data back', back && JSON.parse(fs.readFileSync(DATA, 'utf8')).schema === 1 && fs.readdirSync(path.dirname(DATA)).some((n) => n.includes('.set-aside-')));
  page.close();
  await app.exited;

  // ---- wrong types in the data file (SF-005): repaired on load, reported, original kept, no page errors
  fs.writeFileSync(DATA, JSON.stringify({ ...JSON.parse(goodCopy), tasks: 'oops', plans: null, goals: 5 }));
  app = launch();
  page = await cdp(await app.ws);
  const noticed = await waitFor(() => page.evaluate("return /left out/.test(document.querySelector('#repairNotice')?.innerText || '')"), 90000);
  await page.evaluate(`for (const p of ['Your Week','Planner','Goals','Reports','Home']) { document.querySelector('[data-page="' + p + '"]').click(); await new Promise((r) => setTimeout(r, 150)); } return true`);
  check('SF-005: a file with wrong types is repaired on load with a notice and no page errors', noticed && page.problems.length === 0 && fs.readdirSync(path.dirname(DATA)).some((n) => n.includes('.before-repair-')), JSON.stringify({ noticed, problems: page.problems.slice(0, 2), backup: fs.readdirSync(path.dirname(DATA)).some((n) => n.includes('.before-repair-')) }));
  page.close();
  await app.exited;

  const logFile = path.join(DIRS.state, 'logs', 'main.log');
  const logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  check('main log written', /"msg":"start"/.test(logText) && /"msg":"quit"/.test(logText));
  check('log contains no API keys', !logText.includes(FAKE_GEMINI_KEY) && !logText.includes(FAKE_CLAUDE_KEY));
  check('log has no errors except the deliberate damaged-data tests', logText.split('\n').filter((l) => /"level":"error"/.test(l) && !/store unreadable|store locked|backup unreadable/.test(l)).length === 0);
} catch (error) {
  check('smoke test ran to completion', false, error.message || String(error.stack || error));
  try { app?.child.kill('SIGKILL'); } catch {}
} finally {
  for (const m of [ollamaMock, geminiMock, claudeMock]) m.server.close();
  if (!process.env.SF_E2E_KEEP) fs.rmSync(HOME, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
