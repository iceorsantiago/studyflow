// Windows behaviour checked on any host: platform, paths and environment are injected, so nothing here
// proves the app runs on Windows (it has never been run there). It checks the logic that was written for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { tempDir } = require('./helpers.cjs');
const { resolvePaths } = require('../../src/main/paths.cjs');
const { windowsPathProblem } = require('../../src/main/winpaths.cjs');
const { handleSquirrelEvent, removeNotificationShortcut, updateExePath, APP_USER_MODEL_ID, NOTIFICATION_SHORTCUT } = require('../../src/main/squirrel.cjs');
const { loginItemOptions, setLoginItem } = require('../../src/main/autostart.cjs');
const { findBinary, createOllamaService } = require('../../src/main/ollama-service.cjs');
const { createSecrets } = require('../../src/main/secrets.cjs');
const { which, createVoice, vulkanReady } = require('../../src/main/voice.cjs');
const { createStore } = require('../../src/main/store.cjs');
const C = require('../../src/renderer/core.js');

const WIN_ENV = { APPDATA: 'C:\\Users\\Ana\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' };

test('paths on Windows: roaming profile, machine-local data, no XDG, no autostart file', () => {
  const p = resolvePaths({ platform: 'win32', env: { ...WIN_ENV, XDG_DATA_HOME: '/x' }, home: 'C:\\Users\\Ana' });
  assert.equal(p.config, 'C:\\Users\\Ana\\AppData\\Roaming\\studyflow');
  assert.equal(p.data, 'C:\\Users\\Ana\\AppData\\Local\\studyflow-data\\data');
  assert.equal(p.store, 'C:\\Users\\Ana\\AppData\\Local\\studyflow-data\\data\\studyflow-data.json');
  assert.equal(p.keys, 'C:\\Users\\Ana\\AppData\\Local\\studyflow-data\\data\\keys');
  assert.equal(p.logs, 'C:\\Users\\Ana\\AppData\\Local\\studyflow-data\\state\\logs');
  assert.equal(p.envFile, 'C:\\Users\\Ana\\AppData\\Roaming\\studyflow\\.env');
  assert.equal(p.autostart, null);
  assert.equal(p.materials, 'C:\\Users\\Ana\\Documents\\Course materials');
  // data and state are siblings: erasing one never contains the other
  assert.ok(!p.logs.startsWith(p.data + '\\') && !p.data.startsWith(path.win32.dirname(p.logs) + '\\'));
});

test('paths on Windows: missing or non-absolute APPDATA falls back to the profile; overrides still win', () => {
  const p = resolvePaths({ platform: 'win32', env: { APPDATA: 'relative', LOCALAPPDATA: '' }, home: 'C:\\Users\\Ana', documents: 'D:\\OneDrive\\Documents' });
  assert.equal(p.config, 'C:\\Users\\Ana\\AppData\\Roaming\\studyflow');
  assert.equal(p.data, 'C:\\Users\\Ana\\AppData\\Local\\studyflow-data\\data');
  assert.equal(p.materials, 'D:\\OneDrive\\Documents\\Course materials');
  assert.equal(resolvePaths({ platform: 'win32', env: { ...WIN_ENV, SF_DATA_DIR: 'E:\\sf' }, home: 'C:\\Users\\Ana' }).store, 'E:\\sf\\studyflow-data.json');
});

test('paths: each app id gets its own folders (nothing shared with another Electron app)', () => {
  const p = resolvePaths({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\Ana' });
  assert.match(p.config, /\\studyflow$/);
  for (const value of [p.data, p.logs, p.cache]) assert.match(value, /\\studyflow-data\\/);
  const l = resolvePaths({ platform: 'linux', env: {}, home: '/home/u' });
  for (const value of [l.config, l.data, l.logs, l.cache]) assert.match(value, /\/studyflow(\/|$)/);
});

test('paths on Windows: no data folder is inside the Squirrel install folder, which uninstall deletes (names ignore case)', () => {
  const squirrel = require('../../forge.config.js').makers.find((m) => m.name === '@electron-forge/maker-squirrel').config.name;
  const installDir = path.win32.join(WIN_ENV.LOCALAPPDATA, squirrel).toLowerCase();
  const p = resolvePaths({ platform: 'win32', env: WIN_ENV, home: 'C:\\Users\\Ana' });
  for (const value of [p.config, p.data, p.store, p.keys, p.voice, p.logs, p.barStatus, p.calendar, p.cache, p.envFile]) {
    const v = value.toLowerCase();
    assert.ok(v !== installDir && !v.startsWith(installDir + '\\'), `${value} is inside ${squirrel}`);
  }
});

test('paths on macOS stay out of Linux dot folders (unsupported, untested)', () => {
  const p = resolvePaths({ platform: 'darwin', env: {}, home: '/Users/a' });
  assert.equal(p.data, '/Users/a/Library/Application Support/studyflow/data');
  assert.equal(p.autostart, null);
});

test('windowsPathProblem refuses device, drive-relative, reserved, stream and trailing-dot paths', () => {
  const bad = ['\\\\.\\C:\\x', '\\\\?\\C:\\x', '//./pipe/x', 'C:folder\\a.pdf', '\\folder\\a.pdf', 'C:\\x\\CON', 'C:\\x\\nul.txt', 'C:\\x\\COM1.pdf', 'C:\\x\\a.txt:stream', 'C:\\x\\a.pdf.', 'C:\\x\\a ', 'C:\\x\\a?.pdf', 'relative\\a.pdf', 'C:\\x\\a\0.pdf'];
  for (const p of bad) assert.notEqual(windowsPathProblem(p, 'win32'), '', JSON.stringify(p));
  const good = ['C:\\Users\\Ana\\Documents\\Course materials\\Notes.pdf', 'D:/materials/a b.docx', '\\\\server\\share\\course\\a.pdf', 'C:\\x\\console.txt', 'C:\\x\\COM10.pdf', 'C:\\x\\..\\y\\a.pdf'];
  for (const p of good) assert.equal(windowsPathProblem(p, 'win32'), '', p);
  assert.equal(windowsPathProblem('C:\\x\\CON', 'linux'), ''); // not a Windows host: no-op
});

test('Windows inside-folder check is case-insensitive and cross-drive safe (path.win32.relative)', () => {
  const rel = (a, b) => path.win32.relative(a, b);
  assert.equal(rel('C:\\Mat', 'c:\\mat\\a.pdf'), 'a.pdf');
  assert.ok(path.win32.isAbsolute(rel('C:\\Mat', 'D:\\Mat\\a.pdf'))); // fileaccess.inside() rejects absolute results
  assert.ok(rel('C:\\Mat', 'C:\\Other\\a.pdf').startsWith('..'));
});

test('squirrel: install and update create shortcuts, uninstall removes them and the login item, then the app quits', () => {
  for (const [flag, arg] of [['--squirrel-install', '--createShortcut'], ['--squirrel-updated', '--createShortcut'], ['--squirrel-uninstall', '--removeShortcut']]) {
    const calls = [], loginItems = [];
    let quit = 0;
    const child = new EventEmitter(); child.unref = () => {};
    const handled = handleSquirrelEvent({
      argv: ['C:\\Users\\Ana\\AppData\\Local\\StudyFlow\\app-0.2.0\\studyflow.exe', flag, '0.2.0'], platform: 'win32',
      execPath: 'C:\\Users\\Ana\\AppData\\Local\\StudyFlow\\app-0.2.0\\studyflow.exe',
      app: { quit: () => quit++, setLoginItemSettings: (o) => loginItems.push(o) }, spawnImpl: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return child; }
    });
    assert.equal(handled, true);
    assert.equal(calls[0].cmd, 'C:\\Users\\Ana\\AppData\\Local\\StudyFlow\\Update.exe');
    assert.deepEqual(calls[0].args, [arg, 'studyflow.exe']);
    assert.equal(calls[0].opts.windowsHide, true);
    assert.equal(quit, 0); child.emit('close', 0); assert.equal(quit, 1);
    assert.deepEqual(loginItems, flag === '--squirrel-uninstall' ? [{ openAtLogin: false }] : []);
  }
});

test('squirrel: firstrun re-creates the shortcuts without quitting (the install hook may have been cut off)', () => {
  const calls = []; let quit = 0;
  const spawnImpl = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-firstrun'], platform: 'win32', execPath: 'C:\\L\\StudyFlow\\app-0.2.0\\studyflow.exe', app: { quit: () => quit++ }, spawnImpl }), false);
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [['C:\\L\\StudyFlow\\Update.exe', ['--createShortcut', 'studyflow.exe']]]);
  assert.equal(calls[0].opts.detached, true);
  assert.equal(quit, 0, 'the app keeps starting');
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-firstrun'], platform: 'win32', execPath: 'C:\\L\\StudyFlow\\app-0.2.0\\studyflow.exe', app: { quit: () => quit++ }, spawnImpl: () => { throw new Error('no Update.exe'); } }), false);
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-firstrun'], platform: 'linux', execPath: '/usr/bin/studyflow', app: {}, spawnImpl: () => assert.fail('never on Linux') }), false);
});

test('squirrel: obsolete quits at once; normal starts are not handled; other platforms never', () => {
  let quit = 0; const app = { quit: () => quit++ };
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-obsolete', '0.1.0'], platform: 'win32', execPath: 'C:\\a\\app-1\\studyflow.exe', app, spawnImpl: () => assert.fail('no spawn') }), true);
  assert.equal(quit, 1);
  assert.equal(handleSquirrelEvent({ argv: ['x', '--hidden'], platform: 'win32', execPath: 'C:\\a\\app-1\\studyflow.exe', app }), false);
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-install'], platform: 'linux', execPath: '/usr/bin/studyflow', app }), false);
  assert.equal(updateExePath('C:\\L\\StudyFlow\\app-0.2.0\\studyflow.exe'), 'C:\\L\\StudyFlow\\Update.exe');
});

test('squirrel: a failing Update.exe still lets the app quit (the installer never hangs)', () => {
  let quit = 0;
  handleSquirrelEvent({ argv: ['x', '--squirrel-install'], platform: 'win32', execPath: 'C:\\a\\app-1\\studyflow.exe', app: { quit: () => quit++ }, spawnImpl: () => { throw new Error('ENOENT'); } });
  assert.equal(quit, 1);
});

test('squirrel handler source deletes no file but Electron\'s notification shortcut (uninstall keeps the user data)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/main/squirrel.cjs'), 'utf8');
  const calls = src.replace(/\/\/.*$/gm, '').match(/\b(unlink|rm|rmSync|rmdir|rename|writeFile)\w*\s*\([^)]*\)/g) || [];
  assert.deepEqual(calls, ['unlinkSync(shortcut)']);
});

// Fakes for removeNotificationShortcut: a Start Menu shortcut as shell.readShortcutLink reports it, and reg.exe.
const ROOT_DIR = 'C:\\Users\\Ana\\AppData\\Local\\StudyFlow';
const LNK = 'C:\\Users\\Ana\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\StudyFlow.lnk';
const CLSID = '{729AC275-318A-44C3-B495-17847BD5DE0C}';
function toastFakes({ link = { target: `${ROOT_DIR}\\studyflow.exe`, appUserModelId: 'com.squirrel.StudyFlow.studyflow', toastActivatorClsid: CLSID }, server = `${ROOT_DIR}\\app-0.2.0\\studyflow.exe`, exists = true } = {}) {
  const removed = [], reg = [];
  return {
    removed, reg,
    opts: {
      execPath: `${ROOT_DIR}\\app-0.2.0\\studyflow.exe`,
      app: { getPath: (name) => (assert.equal(name, 'appData'), 'C:\\Users\\Ana\\AppData\\Roaming') },
      shell: { readShortcutLink: (p) => (assert.equal(p, LNK), link) },
      fsImpl: { existsSync: (p) => exists && p === LNK, unlinkSync: (p) => removed.push(p) },
      spawnSyncImpl: (cmd, args) => { assert.match(cmd, /\\System32\\reg\.exe$/i); reg.push(args.join(' ')); return args[0] === 'query' ? { status: 0, stdout: `\r\n    (Default)    REG_SZ    ${server}\r\n` } : { status: 0 }; }
    }
  };
}

test('squirrel uninstall removes Electron\'s notification shortcut and its COM registration, and only those', () => {
  const ok = toastFakes();
  assert.equal(handleSquirrelEvent({ argv: ['x', '--squirrel-uninstall', '0.2.0'], platform: 'win32', ...ok.opts, app: { ...ok.opts.app, quit() {}, setLoginItemSettings() {} }, spawnImpl: () => new EventEmitter() }), true);
  assert.deepEqual(ok.removed, [LNK]);
  assert.deepEqual(ok.reg, [`query HKCU\\Software\\Classes\\CLSID\\${CLSID}\\LocalServer32 /ve`, `delete HKCU\\Software\\Classes\\CLSID\\${CLSID} /f`]);
  // install and update never touch it
  const install = toastFakes();
  handleSquirrelEvent({ argv: ['x', '--squirrel-install', '0.2.0'], platform: 'win32', ...install.opts, app: { ...install.opts.app, quit() {} }, spawnImpl: () => new EventEmitter() });
  assert.deepEqual([install.removed, install.reg], [[], []]);
  // a COM class that runs something else stays
  const otherServer = toastFakes({ server: 'C:\\Other\\app.exe' });
  removeNotificationShortcut(otherServer.opts);
  assert.deepEqual([otherServer.removed, otherServer.reg.length], [[LNK], 1]);
  // a StudyFlow.lnk that is not this install's (another AppUserModelID, a target elsewhere) or is missing stays untouched
  for (const fakes of [
    toastFakes({ link: { target: `${ROOT_DIR}\\studyflow.exe`, appUserModelId: 'someone.else', toastActivatorClsid: CLSID } }),
    toastFakes({ link: { target: 'D:\\Portable\\StudyFlow\\studyflow.exe', appUserModelId: 'com.squirrel.StudyFlow.studyflow', toastActivatorClsid: CLSID } }),
    toastFakes({ link: { target: `${ROOT_DIR}-old\\studyflow.exe`, appUserModelId: 'com.squirrel.StudyFlow.studyflow', toastActivatorClsid: CLSID } }),
    toastFakes({ exists: false })
  ]) { removeNotificationShortcut(fakes.opts); assert.deepEqual([fakes.removed, fakes.reg], [[], []]); }
  // a shortcut that cannot be read is left, and the uninstall goes on
  const unreadable = toastFakes();
  unreadable.opts.shell.readShortcutLink = () => { throw new Error('Failed to read shortcut link'); };
  removeNotificationShortcut(unreadable.opts);
  assert.deepEqual(unreadable.removed, []);
});

test('squirrel names match the build: AppUserModelID, notification shortcut name, Squirrel package without squirrel.exe', () => {
  const forge = require('../../forge.config.js');
  const maker = forge.makers.find((m) => m.name === '@electron-forge/maker-squirrel').config;
  assert.equal(APP_USER_MODEL_ID, `com.squirrel.${maker.name}.${maker.exe.replace(/\.exe$/, '')}`);
  assert.equal(NOTIFICATION_SHORTCUT, `${forge.packagerConfig.name}.lnk`);
  // The template is electron-winstaller's own minus the squirrel.exe line (and our comment), so an upgrade that changes
  // the stock template shows up here.
  const lines = (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->\s*/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const ours = lines(maker.nuspecTemplate);
  const stock = lines(path.join(__dirname, '../../node_modules/electron-winstaller/template.nuspectemplate'));
  assert.ok(!ours.some((l) => /squirrel\.exe/i.test(l)));
  assert.deepEqual(ours, stock.filter((l) => !/squirrel\.exe/i.test(l)));
});

test('login item on Windows: Squirrel starts through Update.exe --processStart; zip build uses the exe; dev checkout is refused', () => {
  const execPath = 'C:\\L\\StudyFlow\\app-0.2.0\\studyflow.exe';
  assert.deepEqual(loginItemOptions({ platform: 'win32', execPath, packaged: true, exists: () => true, enabled: true }),
    { openAtLogin: true, path: 'C:\\L\\StudyFlow\\Update.exe', args: ['--processStart', 'studyflow.exe', '--process-start-args', '--hidden'] });
  assert.deepEqual(loginItemOptions({ platform: 'win32', execPath: 'D:\\portable\\studyflow.exe', packaged: true, exists: () => false, enabled: false }),
    { openAtLogin: false, path: 'D:\\portable\\studyflow.exe', args: ['--hidden'] });
  assert.equal(loginItemOptions({ platform: 'win32', execPath, packaged: false, enabled: true }), null);
  assert.equal(loginItemOptions({ platform: 'linux', execPath, packaged: true, enabled: true }), null);
  let stored = {};
  const app = { isPackaged: true, setLoginItemSettings: (o) => { stored = o; }, getLoginItemSettings: () => ({ openAtLogin: stored.openAtLogin }) };
  assert.deepEqual(setLoginItem({ app, platform: 'win32', execPath, exists: () => true }, true), { ok: true, enabled: true });
  assert.deepEqual(setLoginItem({ app: { ...app, isPackaged: false }, platform: 'win32', execPath }, true).ok, false);
});

test('ollama.exe is found in LOCALAPPDATA\\Programs\\Ollama or on Path (case-insensitive variable), never .cmd', () => {
  const have = new Set(['C:\\Users\\Ana\\AppData\\Local\\Programs\\Ollama\\ollama.exe']);
  const isFile = (p) => have.has(p);
  assert.equal(findBinary({ LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local', Path: '' }, 'C:\\Users\\Ana', [], { platform: 'win32', isFile }), 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Ollama\\ollama.exe');
  have.clear(); have.add('D:\\tools\\ollama.exe');
  assert.equal(findBinary({ Path: 'C:\\Windows;"D:\\tools"' }, 'C:\\Users\\Ana', [], { platform: 'win32', isFile }), 'D:\\tools\\ollama.exe');
  have.clear(); have.add('D:\\tools\\ollama.cmd');
  assert.equal(findBinary({ Path: 'D:\\tools' }, 'C:\\Users\\Ana', [], { platform: 'win32', isFile }), '');
});

function winService(t, { up = false, markerBody = null } = {}) {
  const dir = tempDir(t);
  const state = { up, exec: [], spawned: [] };
  const exec = async (cmd, args) => { state.exec.push([cmd, ...args].join(' ')); if (cmd === 'taskkill') state.onKill?.(); return { ok: true, out: cmd === 'tasklist' ? 'ollama.exe,4242,Console' : '' }; };
  const spawnImpl = (bin, args, opts) => { const c = new EventEmitter(); c.pid = 4242; c.kill = () => assert.fail('must use taskkill'); state.spawned.push({ bin, args, opts }); state.child = c; state.up = true; return c; };
  const marker = path.join(dir, 'state', 'ollama-started');
  if (markerBody) { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, markerBody); }
  const svc = createOllamaService({ markerFile: marker, logFile: path.join(dir, 'logs', 'ollama.log'), platform: 'win32', env: { SF_OLLAMA_BIN: 'C:\\O\\ollama.exe', Path: '' }, isFile: (p) => p === 'C:\\O\\ollama.exe', isUp: async () => state.up, exec, spawnImpl, readyTimeoutMs: 500 });
  return { svc, state, marker };
}

test('ollama service on Windows: no systemctl, runs ollama.exe hidden without a shell, stops the tree with taskkill', async (t) => {
  const { svc, state } = winService(t);
  assert.equal((await svc.ensure()).how, 'process');
  assert.equal(state.spawned[0].bin, 'C:\\O\\ollama.exe');
  assert.equal(state.spawned[0].opts.windowsHide, true);
  assert.ok(!state.spawned[0].opts.shell);
  assert.ok(!state.exec.some((c) => c.startsWith('systemctl')));
  state.onKill = () => state.child.emit('exit', 1, null); // taskkill ends the process
  assert.deepEqual(await svc.stop(), { stopped: true });
  assert.ok(state.exec.includes('taskkill /PID 4242 /T /F'));
});

test('ollama service on Windows: a leftover marker pid is killed only when tasklist says it is ollama', async (t) => {
  const { svc, state, marker } = winService(t, { up: true, markerBody: 'process:4242' });
  await svc.ensure();
  assert.deepEqual(await svc.stop(), { stopped: true });
  assert.deepEqual(state.exec, ['tasklist /FI PID eq 4242 /FO CSV /NH', 'taskkill /PID 4242 /T /F']);
  assert.ok(!fs.existsSync(marker));
});

test('secrets: Windows reports dpapi, never calls chmod, and its error message names Windows paths', async (t) => {
  const dir = tempDir(t);
  const calls = [];
  const real = fs.chmodSync; fs.chmodSync = (...a) => { calls.push(a); return real(...a); };
  t.after(() => { fs.chmodSync = real; });
  const safeStorage = { getSelectedStorageBackend() { throw new Error('Linux only'); }, isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s) => Buffer.from(s), decryptStringAsync: async (b) => ({ result: b.toString() }) };
  const secrets = createSecrets({ dir, safeStorage, env: {}, platform: 'win32' });
  assert.equal(secrets.backend(), 'dpapi');
  await secrets.save('claude', 'sk-ant-api03-abcdefghijklmnop');
  assert.equal(calls.length, 0);
  assert.equal(await secrets.read('claude'), 'sk-ant-api03-abcdefghijklmnop');
  assert.equal((await secrets.status()).encryption, true);
  const off = createSecrets({ dir: path.join(dir, 'x'), safeStorage: { ...safeStorage, isAsyncEncryptionAvailable: async () => false }, env: {}, platform: 'win32' });
  await assert.rejects(off.save('claude', 'sk-ant-api03-abcdefghijklmnop'), /%APPDATA%\\studyflow\\\.env/);
});

test('voice on Windows: which() needs .exe, engine is whisper-cli.exe, no source build, no Vulkan build', (t) => {
  const dir = tempDir(t);
  const present = new Set(['W:\\bin\\whisper-cli.exe', 'W:\\bin\\cmake.cmd']);
  const isExe = (full) => { if (!present.has(full)) throw new Error('ENOENT'); return true; };
  assert.equal(which('whisper-cli', '"W:\\bin";C:\\x', 'win32', isExe), 'W:\\bin\\whisper-cli.exe');
  assert.equal(which('cmake', 'W:\\bin', 'win32', isExe), '');
  assert.equal(vulkanReady({}, () => true, 'win32'), false);
  const v = createVoice({ dir: path.join(dir, 'voice'), env: { SF_WHISPER_CLI: '' }, platform: 'win32', customEngine: () => '' });
  const s = v.status();
  assert.equal(s.canBuild, false);
  assert.equal(s.canGpu, false);
  assert.equal(v.engineInfo().source, null);
});

// The preload script with a stand-in for Electron, so the bridge's own code runs.
function loadPreload(invoke) {
  const Module = require('node:module');
  let api; const original = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } }, ipcRenderer: { invoke, on() {}, send() {}, sendSync() {} } };
    return original.call(this, request, ...rest);
  };
  try { delete require.cache[require.resolve('../../src/main/preload.cjs')]; require('../../src/main/preload.cjs'); } finally { Module._load = original; }
  return api;
}

test('start at sign-in on Windows: the refusal names the Windows installer, never ./install.sh, and reaches the page', async () => {
  const r = setLoginItem({ app: { isPackaged: false }, platform: 'win32', execPath: 'C:\\x\\studyflow.exe' }, true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /StudyFlow-Setup\.exe/);
  assert.doesNotMatch(r.reason, /install\.sh/);
  assert.doesNotMatch(setLoginItem({ app: { isPackaged: false }, platform: 'darwin' }, true).reason, /install\.sh|Windows/);
  // main answers { ok, reason }; setStartup stays a boolean (the e2e tests rely on it), setStartupResult carries the reason
  const main = fs.readFileSync(path.join(__dirname, '../../src/main/main.cjs'), 'utf8');
  assert.match(main, /return \{ ok: !!result\.ok, reason: result\.reason \|\| '' \};/);
  const calls = [];
  const api = loadPreload(async (channel, ...args) => { calls.push([channel, ...args]); return { ok: false, reason: r.reason }; });
  assert.equal(await api.setStartup(true), false);
  assert.deepEqual(await api.setStartupResult(true), { ok: false, reason: r.reason });
  assert.deepEqual(calls, [['app:startup', true], ['app:startup', true]]);
  assert.equal(await loadPreload(async () => ({ ok: true, reason: '' })).setStartup(true), true);
  // the page has no hard-coded install hint left; its fallback text follows the platform
  assert.match(C.platformText('win32').startupNotSet, /StudyFlow-Setup\.exe/);
  assert.match(C.platformText('linux').startupNotSet, /\.\/install\.sh/);
});

test('text a Windows user sees names no Linux-only tool, path or package', (t) => {
  const win = C.platformText('win32');
  for (const [key, text] of Object.entries(win)) assert.doesNotMatch(text, /install\.sh|\.deb|sudo|apt |gnome|libvulkan|glslc|spirv|cmake|g\+\+|~\/|\/linux\b|Debian/, key);
  assert.equal(win.ollamaDownload, 'https://ollama.com/download/windows');
  assert.equal(C.platformText('linux').ollamaDownload, 'https://ollama.com/download/linux');
  assert.match(win.supported, /Windows/); assert.doesNotMatch(win.supported, /Windows and macOS are not supported/);
  // Linux keeps its own instructions
  const linux = C.platformText('linux');
  assert.match(linux.updates, /install\.sh/); assert.match(linux.voiceGpu, /libvulkan-dev/); assert.match(linux.unlockKey, /gnome-keyring/);
  // the page uses these instead of hard-coded Linux text
  const app = fs.readFileSync(path.join(__dirname, '../../src/renderer/app.js'), 'utf8');
  assert.doesNotMatch(app, /install\.sh|sudo apt|download\/linux|gnome-keyring|libvulkan|cmake and g\+\+|Windows and macOS are not supported/);
  assert.match(app, /`<a class="primary-button small-button" href="\$\{PT\.ollamaDownload\}"/, 'the Ollama link is a template literal, so the URL is filled in');
  // the data-file lock message on Windows talks about the Windows account, not gnome-keyring
  const file = path.join(tempDir(t), 'studyflow-data.json');
  fs.writeFileSync(file, JSON.stringify({ studyflowEncrypted: 1, iv: 'x', tag: 'x', data: 'x' }));
  const locked = (platform) => { try { createStore({ file, cipher: { ready: () => false }, platform }).read(); } catch (e) { return e.message; } return ''; };
  assert.match(locked('win32'), /Windows account/); assert.doesNotMatch(locked('win32'), /gnome|Passwords and Keys/);
  assert.match(locked('linux'), /gnome-keyring/);
});

test('Settings lists every saved API key with a Remove button, whatever AI provider is selected', () => {
  const status = { encryption: true, backend: 'dpapi', claude: true, claudeSource: 'keyring', claudeDecrypts: true, gemini: true, geminiSource: 'keyring', geminiDecrypts: false, openai: true, openaiSource: 'env', openaiDecrypts: null };
  const rows = C.savedKeyRows(status);
  assert.deepEqual(rows.map((r) => [r.provider, r.removable, r.decrypts]), [['gemini', true, false], ['claude', true, true], ['openai', false, null]]);
  assert.match(rows[0].text, /cannot be decrypted on this computer/);
  assert.match(rows[1].text, /decrypts on this computer/);
  // on Linux a locked keyring looks the same as a foreign key, so the text asks to unlock it before removing anything
  const locked = C.savedKeyRows({ ...status, backend: 'gnome_libsecret' })[0].text;
  assert.match(locked, /keyring may be locked: unlock it/); assert.doesNotMatch(locked, /another computer/);
  assert.match(rows[2].text, /environment or the \.env file/);
  assert.deepEqual(C.savedKeyRows({ claude: false, gemini: false, openai: false }), []);
  assert.deepEqual(C.savedKeyRows(null), []);
  // the list is rendered outside the per-provider branches, and its button removes the key it names
  const app = fs.readFileSync(path.join(__dirname, '../../src/renderer/app.js'), 'utf8');
  assert.match(app, /\n\s*\$\{savedKeysHtml\(\)\}\r?\n\s*<div class="field" style="margin-top:13px"><label for="gpuUse">/);
  assert.match(app, /data-action="clear-key" data-provider="\$\{r\.provider\}"/);
  assert.match(app, /if\(action==='clear-key'\)\{const provider=actionEl\.dataset\.provider;await window\.studyflow\?\.llmClearKey\?\.\(provider\)/);
});
