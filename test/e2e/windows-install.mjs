// Windows install smoke test (CI on windows-2022; it installs and uninstalls for the current user, so only run it on a
// throwaway Windows machine). Needs the Squirrel installer from `npm run make` in out/make.
//   1. StudyFlow-Setup.exe --silent installs to %LOCALAPPDATA%\StudyFlow and creates the shortcuts
//   2. the installed app starts with an isolated data folder (SF_DATA_DIR, SF_PROFILE_DIR), stays up for 15 s and
//      writes its data file; "start at sign-in" adds and removes its HKCU Run value, and it shows one notification
//      (both driven over the DevTools protocol, through the page's own bridge)
//   3. Update.exe --uninstall removes the app folder, the shortcuts (Squirrel's, and the one Electron adds for
//      notifications), the notification COM registration and the Run value, and leaves every data folder alone
// Not isolated from the real profile: the app always logs to %LOCALAPPDATA%\studyflow-data\state\logs (checked below),
// and the Squirrel hooks (--squirrel-install / --squirrel-uninstall) start Electron with the default %APPDATA%\studyflow.
// Only processes this script started are stopped: the instance Squirrel opens after installing (a child of the
// installer this script ran) and the one it launches itself, each by its own process id.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('windows-install.mjs runs on Windows only'); process.exit(2); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const LOCAL = process.env.LOCALAPPDATA, ROAMING = process.env.APPDATA;
const INSTALL = path.join(LOCAL, 'StudyFlow');
const APP_EXE = path.join(INSTALL, `app-${VERSION}`, 'studyflow.exe');
const UPDATE_EXE = path.join(INSTALL, 'Update.exe');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-win-smoke-'));
const DATA_DIR = path.join(WORK, 'data'), PROFILE_DIR = path.join(WORK, 'profile');
const DATA_FILE = path.join(DATA_DIR, 'studyflow-data.json');

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); return !!ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await sleep(500); } return false; };
const ps = (command) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true }).trim();
/** studyflow.exe processes as [{ pid, path }]. */
const studyflowProcesses = () => {
  const out = ps("Get-CimInstance Win32_Process -Filter \"Name = 'studyflow.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.ExecutablePath)\" }");
  return out ? out.split(/\r?\n/).map((l) => { const [pid, p] = l.split('|'); return { pid: Number(pid), path: p || '' }; }) : [];
};
/** Every process running from the install folder, with its command line (diagnostics for a failed uninstall). */
const installProcesses = () => ps(`Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${INSTALL.replace(/'/g, "''")}\\*' } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`);
const listTree = (dir, depth = 2) => { const out = []; const walk = (d, n) => { let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of names) { out.push(path.relative(dir, path.join(d, e.name))); if (e.isDirectory() && n > 1) walk(path.join(d, e.name), n - 1); } }; walk(dir, depth); return out.slice(0, 40).join(', '); };
const stopPid = (pid) => spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
const runValues = () => { const r = spawnSync('reg', ['query', RUN_KEY], { encoding: 'utf8', windowsHide: true }); return r.status === 0 ? r.stdout : ''; };
const shortcuts = () => {
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const programs = path.join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const found = [];
  const walk = (dir) => { let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of names) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (/^StudyFlow.*\.lnk$/i.test(e.name)) found.push(f); } };
  walk(programs);
  const onDesktop = path.join(desktop, 'StudyFlow.lnk');
  return { startMenu: found, desktop: fs.existsSync(onDesktop) ? [onDesktop] : [] };
};
const INSTALL_LIKE = `${INSTALL.replace(/'/g, "''")}\\*`;
/** Every .lnk under Start Menu\Programs or on the Desktop whose target is inside the install folder, whatever its name. */
const linksIntoInstall = () => ps(`$sh = New-Object -ComObject WScript.Shell; Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Programs')), ([Environment]::GetFolderPath('Desktop')) -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $sh.CreateShortcut($_.FullName).TargetPath -like '${INSTALL_LIKE}' } | ForEach-Object { $_.FullName }`);
/** HKCU COM classes whose LocalServer32 runs something in the install folder (Electron's notification activator). */
const comIntoInstall = () => ps(`Get-ChildItem 'HKCU:\\Software\\Classes\\CLSID' -ErrorAction SilentlyContinue | Where-Object { (Get-ItemProperty -LiteralPath (Join-Path $_.PSPath 'LocalServer32') -ErrorAction SilentlyContinue).'(default)' -like '${INSTALL_LIKE}' } | ForEach-Object { $_.PSChildName }`);

const started = new Set();
let app = null, runCommand = '';
try {
  const setup = path.join(ROOT, 'out', 'make', 'squirrel.windows', 'x64', 'StudyFlow-Setup.exe');
  if (!check('the Squirrel installer was built', fs.existsSync(setup), setup)) throw new Error('no installer');
  // A folder holding Squirrel's .dead marker is what an earlier uninstall left; the installer removes it first.
  check('nothing is installed yet', (!fs.existsSync(INSTALL) || fs.existsSync(path.join(INSTALL, '.dead'))) && studyflowProcesses().length === 0, fs.existsSync(INSTALL) ? `uninstalled folder left: ${listTree(INSTALL)}` : '');
  const before = new Set(studyflowProcesses().map((p) => p.pid));

  // ---- 1. install
  const install = spawnSync(setup, ['--silent'], { windowsHide: true, timeout: 300000 });
  check('StudyFlow-Setup.exe --silent exits with 0', install.status === 0, `status ${install.status}`);
  check(`the app is installed under %LOCALAPPDATA%\\StudyFlow\\app-${VERSION}`, await waitFor(() => fs.existsSync(APP_EXE) && fs.existsSync(UPDATE_EXE) && fs.existsSync(path.join(INSTALL, 'studyflow.exe')) && !fs.existsSync(path.join(INSTALL, '.dead')), 60000));
  check('the install folder holds the launcher stub, Update.exe and the versioned app', fs.existsSync(path.join(INSTALL, 'studyflow.exe')), fs.readdirSync(INSTALL).join(', '));
  check('Start menu and Desktop shortcuts are created', await waitFor(() => { const s = shortcuts(); return s.startMenu.length > 0 && s.desktop.length > 0; }, 30000), JSON.stringify(shortcuts()));
  // Squirrel opens the app once after installing (--squirrel-firstrun). That instance is a child of the installer run
  // above; it is stopped here so the next launch starts from the isolated data folder.
  await sleep(8000);
  const firstRun = studyflowProcesses().filter((p) => !before.has(p.pid));
  console.log(`      instances opened by the installer: ${JSON.stringify(firstRun)}`);
  for (const p of firstRun) stopPid(p.pid);
  check('the instance opened by the installer is stopped', await waitFor(() => !studyflowProcesses().some((p) => firstRun.some((f) => f.pid === p.pid)), 20000));

  // ---- 2. run the installed app with an isolated data folder
  const env = { ...process.env, SF_DATA_DIR: DATA_DIR, SF_PROFILE_DIR: PROFILE_DIR, SF_MANAGE_OLLAMA: '0', SF_OLLAMA_URL: 'http://127.0.0.1:9' };
  app = spawn(APP_EXE, ['--remote-debugging-port=0'], { env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false });
  started.add(app.pid);
  let stderr = '', exited = null;
  app.stderr.on('data', (d) => { stderr += d; });
  app.on('exit', (code, signal) => { exited = { code, signal }; });
  await sleep(15000);
  check('the installed app is still running after 15 s', exited === null, exited ? `exited ${JSON.stringify(exited)}: ${stderr.slice(-800)}` : `pid ${app.pid}`);
  check('it created its data file in the isolated data folder', await waitFor(() => fs.existsSync(DATA_FILE), 30000), DATA_FILE);
  check('the data file holds valid data', fs.existsSync(DATA_FILE) && (() => { try { const raw = fs.readFileSync(DATA_FILE, 'utf8'); return raw.startsWith('{') ? JSON.parse(raw).schema === 1 : raw.length > 0; } catch { return false; } })());
  check('it logs to %LOCALAPPDATA%\\studyflow-data\\state\\logs', fs.existsSync(path.join(LOCAL, 'studyflow-data', 'state', 'logs', 'main.log')));

  // "Start at sign-in" through the page's own bridge, over the DevTools protocol.
  const ws = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1];
  if (check('the DevTools endpoint answered', !!ws)) {
    const { port } = new URL(ws);
    let target;
    await waitFor(async () => { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page' && t.url.startsWith('file:')); return !!target; }, 30000);
    const sock = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { sock.onopen = resolve; sock.onerror = () => reject(new Error('CDP websocket error')); });
    let id = 0; const waiting = new Map();
    sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
    const evaluate = (expression) => new Promise((resolve) => { const n = ++id; waiting.set(n, (m) => resolve(m.result?.result?.value)); sock.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true } })); });
    await waitFor(() => evaluate('return window.SFApp?.ready === true'), 60000);
    check('the bridge reports win32 and an installed build', (await evaluate('return window.studyflow.platform')) === 'win32' && (await evaluate('return window.studyflow.isInstalled()')) === true);
    const on = await evaluate('return window.studyflow.setStartup(true)');
    const runOn = runValues();
    runCommand = runOn.split(/\r?\n/).find((l) => /studyflow/i.test(l))?.replace(/^\s*\S+\s+REG_SZ\s+/, '').trim() || '';
    check('start at sign-in writes an HKCU Run value that starts Update.exe --processStart', on === true && /Update\.exe.*--processStart.*studyflow\.exe/i.test(runOn), runOn.split(/\r?\n/).filter((l) => /studyflow/i.test(l)).join(' | ').trim());
    await evaluate('return window.studyflow.setStartup(false)');
    check('turning it off removes the Run value', !/studyflow/i.test(runValues()));
    // Left on, so the uninstall below has to remove it.
    await evaluate('return window.studyflow.setStartup(true)');
    // The first notification makes Electron add its own Start Menu shortcut (Programs\<product name>.lnk, with the app's
    // AppUserModelID and a toast activator CLSID) and an HKCU COM registration; the uninstall below must remove both.
    const shown = await evaluate('return window.studyflow.notify("StudyFlow install test", "Shown by test/e2e/windows-install.mjs")');
    check('a notification is shown and Electron adds its notification shortcut', shown === true && await waitFor(() => /\\Programs\\StudyFlow\.lnk$/im.test(linksIntoInstall()), 15000), `shown: ${shown}; links into the install folder: ${linksIntoInstall().split(/\r?\n/).join(' | ') || 'none'}; COM: ${comIntoInstall() || 'none'}`);
    sock.close();
  }

  // Stop the instance started above, and only that one (its whole process tree: renderer, GPU and utility processes).
  stopPid(app.pid);
  check('the launched app is stopped', await waitFor(() => exited !== null, 20000));
  await sleep(2000);

  // Run the start-at-sign-in command exactly as stored, the way Windows does at sign-in (CreateProcess with the stored
  // command line): Update.exe must find and start the app with --hidden.
  const m = runCommand.match(/^"([^"]+)"\s*(.*)$/);
  if (check('the Run value is a quoted program and its arguments', !!m, runCommand)) {
    const beforeRun = new Set(studyflowProcesses().map((p) => p.pid));
    const env = { ...process.env, SF_DATA_DIR: DATA_DIR, SF_PROFILE_DIR: PROFILE_DIR, SF_MANAGE_OLLAMA: '0', SF_OLLAMA_URL: 'http://127.0.0.1:9' };
    const r = spawnSync(m[1], [m[2]], { env, windowsVerbatimArguments: true, windowsHide: true, timeout: 60000, encoding: 'utf8' });
    let fromRun = [];
    const startedAtSignIn = await waitFor(() => { fromRun = studyflowProcesses().filter((p) => !beforeRun.has(p.pid) && p.path.toLowerCase() === APP_EXE.toLowerCase()); return fromRun.length > 0; }, 30000);
    const cmdLines = fromRun.length ? ps(`Get-CimInstance Win32_Process -Filter "ProcessId = ${fromRun[0].pid}" | ForEach-Object { $_.CommandLine }`) : '';
    check('the stored sign-in command starts the installed app with --hidden', startedAtSignIn && /--hidden/.test(cmdLines), `Update.exe exit ${r.status}; ${cmdLines || 'no new studyflow.exe'}`);
    for (const p of fromRun) stopPid(p.pid);
    await waitFor(() => !studyflowProcesses().some((p) => fromRun.some((f) => f.pid === p.pid)), 20000);
    await sleep(2000);
  }
  const profileBefore = fs.existsSync(path.join(ROAMING, 'studyflow'));

  // ---- 3. uninstall
  console.log(`      before uninstall, processes in the install folder: ${installProcesses() || 'none'}`);
  const uninstallStart = Date.now();
  const uninstall = spawnSync(UPDATE_EXE, ['--uninstall'], { windowsHide: true, timeout: 300000 });
  console.log(`      uninstall took ${Date.now() - uninstallStart} ms; processes in the install folder right after: ${installProcesses() || 'none'}`);
  check('Update.exe --uninstall exits with 0', uninstall.status === 0, `status ${uninstall.status}`);
  // Squirrel cannot delete the Update.exe that is running the uninstall: it may leave Update.exe (and its squirrel.exe copy)
  // with a .dead marker, and removes that folder on the next install. The app itself (studyflow.exe, resources, packages) must go.
  const gone = await waitFor(() => !fs.existsSync(INSTALL), 60000);
  const appLeft = () => { const left = []; const walk = (d) => { let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of names) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'packages' || e.name === 'resources') left.push(f); walk(f); } else if (/^(studyflow\.exe|app\.asar|.*\.nupkg)$/i.test(e.name)) left.push(f); } }; walk(INSTALL); return left; };
  console.log(`      after uninstall: ${gone ? 'folder gone' : `left in %LOCALAPPDATA%\\StudyFlow: ${listTree(INSTALL)}; processes there: ${installProcesses() || 'none'}`}`);
  check('the app is removed from %LOCALAPPDATA%\\StudyFlow (only Squirrel\'s own Update.exe and .dead marker may stay)', gone || (appLeft().length === 0 && fs.existsSync(path.join(INSTALL, '.dead'))), gone ? 'folder gone' : `app files left: ${appLeft().join(', ') || 'none'}`);
  // Update.exe --uninstall logs to %TEMP%\Squirrel-Uninstall.log, not next to itself.
  if (!gone) for (const log of [path.join(os.tmpdir(), 'Squirrel-Uninstall.log')]) if (fs.existsSync(log)) console.log(`---- ${log} (last lines)\n${fs.readFileSync(log, 'utf8').split(/\r?\n/).slice(-40).join('\n')}`);
  const s = shortcuts();
  check('the shortcuts are removed', s.startMenu.length === 0 && s.desktop.length === 0, JSON.stringify(s));
  check('no shortcut under Start Menu\\Programs or on the Desktop points into the install folder', !linksIntoInstall(), linksIntoInstall().split(/\r?\n/).join(' | '));
  check('no notification COM registration points into the install folder', !comIntoInstall(), comIntoInstall().split(/\r?\n/).join(' | '));
  check('the start-at-sign-in Run value is removed', !/studyflow/i.test(runValues()), runValues().split(/\r?\n/).filter((l) => /studyflow/i.test(l)).join(' | ').trim());
  check('the isolated data file is still there', fs.existsSync(DATA_FILE));
  check('%LOCALAPPDATA%\\studyflow-data (logs, state) is still there', fs.existsSync(path.join(LOCAL, 'studyflow-data', 'state', 'logs', 'main.log')));
  check('%APPDATA%\\studyflow (Electron profile, written by the install hook) is still there', profileBefore && fs.existsSync(path.join(ROAMING, 'studyflow')), `existed before uninstall: ${profileBefore}`);
  check('no StudyFlow process is left running', studyflowProcesses().length === 0, JSON.stringify(studyflowProcesses()));
} catch (error) {
  check('the install smoke test ran to completion', false, error.stack || String(error));
} finally {
  for (const pid of started) if (app && app.exitCode === null && app.signalCode === null) stopPid(pid);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
