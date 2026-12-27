// Electron main process: window, tray, IPC routing and startup/shutdown. The work itself lives in the
// modules next to this file; each one is plain Node and is unit-tested without Electron.
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, Notification, dialog, shell, powerMonitor, safeStorage, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// Squirrel.Windows runs the app once per install/update/uninstall event and expects it to exit at once.
// This must come before anything else touches the disk, the single-instance lock or a window.
const squirrel = require('./squirrel.cjs');
if (squirrel.handleSquirrelEvent({ app, shell })) return;

const { resolvePaths } = require('./paths.cjs');
const { loadEnvFiles } = require('./env.cjs');
const { createLogger } = require('./log.cjs');
const { createStore } = require('./store.cjs');
const { createSecrets } = require('./secrets.cjs');
const { createOllama } = require('./llm/ollama.cjs');
const { createRouter, EFFORTS: ROUTE_EFFORTS } = require('./llm/router.cjs');
const { createClaude } = require('./llm/claude.cjs');
const { createGemini } = require('./llm/gemini.cjs');
const materials = require('./materials.cjs');
const { setAutostart, setLoginItem } = require('./autostart.cjs');
const { windowsPathProblem } = require('./winpaths.cjs');
const { createDataKey } = require('./datakey.cjs');
const voiceModule = require('./voice.cjs');
const { createFileGate, sameFileUrl } = require('./fileaccess.cjs');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', '..');
const RENDERER = path.join(__dirname, '..', 'renderer', 'index.html');
// Windows wants a multi-size .ico for the window, taskbar and tray; Linux uses the PNG.
const ICON = path.join(ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// The app's name decides Electron's profile folder (~/.config/studyflow) and the Wayland app_id,
// which must match the installed .desktop file so niri and the launcher show the right icon.
app.setName('studyflow');
if (process.env.SF_PROFILE_DIR) app.setPath('userData', process.env.SF_PROFILE_DIR);
// Windows notifications (and the taskbar grouping) need the AppUserModelID Squirrel registers: com.squirrel.<name>.<exe>.
// The first notification also makes Electron add its own Start Menu shortcut, which the uninstall removes (squirrel.cjs).
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(squirrel.APP_USER_MODEL_ID);
const paths = resolvePaths({ documents: (() => { try { return app.getPath('documents'); } catch { return undefined; } })() });
loadEnvFiles([paths.envFile, path.join(ROOT, '.env')]);
const log = createLogger({ dir: paths.logs });

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('class', 'studyflow');
  // US English (the project's language). SF_LANG overrides it. The spell checker is switched off below, so no dictionary
  // is downloaded for this language at launch.
  // On Linux the session's LANGUAGE (e.g. en_US:en) wins over --lang, so it is set for this app as well.
  if (!app.commandLine.hasSwitch('lang')) { const lang = process.env.SF_LANG || 'en-US'; app.commandLine.appendSwitch('lang', lang); process.env.LANGUAGE = `${lang.replace('-', '_')}:en`; }
  // Chromium only picks a keyring automatically on desktops it recognises (GNOME, KDE...). On niri it
  // would fall back to "basic_text", so ask for the Secret Service (gnome-keyring) unless told otherwise.
  if (!app.commandLine.hasSwitch('password-store')) app.commandLine.appendSwitch('password-store', process.env.SF_PASSWORD_STORE || 'gnome-libsecret');
}

let win = null;
let tray = null;
let watcher = null;
const dataKey = createDataKey({ dir: paths.keys, safeStorage, log });
const keyStartup = require('./key-startup.cjs').createKeyStartup({ load: () => dataKey.load(), timeoutMs: Number(process.env.SF_KEY_TIMEOUT_MS) || undefined, log });
const { validateState } = require('../renderer/core.js');
const store = createStore({ file: paths.store, legacyFiles: [path.join(app.getPath('userData'), 'studyflow-data.json')], log, cipher: dataKey.cipher, validate: (data) => validateState(data, { repair: true }) });
const secrets = createSecrets({ dir: paths.keys, legacyDirs: [app.getPath('userData')], safeStorage, log });
// "studyflow --speak" (bound to Super+G in niri) opens the mic; a running instance receives it too.
const wantsSpeak = (argv) => argv.includes('--speak');
let speakOnLoad = wantsSpeak(process.argv);
const ollama = createOllama({ log });
const { createOllamaService, findBinary } = require('./ollama-service.cjs');
const ollamaService = createOllamaService({ markerFile: path.join(path.dirname(paths.logs), 'ollama-started'), logFile: path.join(paths.logs, 'ollama.log'), log });
// Start Ollama with the app and stop it on quit (Settings > AI provider, or SF_MANAGE_OLLAMA=0 to turn off).
const manageOllama = () => process.env.SF_MANAGE_OLLAMA !== '0' && readUi().manageOllama !== false;
const localEndpoint = (endpoint) => { try { const u = new URL(String(endpoint || '')); return u.port === '11434' || (!u.port && u.protocol === 'http:'); } catch { return false; } };
const ensureOllama = async (endpoint) => { if (manageOllama() && localEndpoint(endpoint)) await ollamaService.ensure(); };
const consent = require('./consent.cjs').createConsent();
const claude = createClaude({ getKey: () => secrets.read('claude'), log, consent });
const gemini = createGemini({ getKey: () => secrets.read('gemini'), log, consent });
const { createOpenAIStt } = require('./stt-openai.cjs');
const openaiStt = createOpenAIStt({ getKey: () => secrets.read('openai'), log, consent });
// The materials folder the page may read from (chosen in the native dialog, remembered in ui.json).
const gate = createFileGate({ getRoot: () => readUi().materialsFolder || '', setRoot: (dir) => writeUi({ materialsFolder: dir }), home: require('node:os').homedir(), defaultRoot: paths.materials });
const voice = voiceModule.createVoice({ dir: paths.voice, log, customEngine: () => readUi().whisperCli || '' });

// A stable command for the autostart entry: the installed launcher, or the packaged binary.
const launchCommand = () => {
  if (process.platform !== 'linux') return null; // Windows/macOS use the login item API (autostart.cjs), not this command
  const launcher = path.join(require('node:os').homedir(), '.local', 'bin', 'studyflow');
  if (fs.existsSync(launcher)) return [launcher];
  return app.isPackaged ? [process.execPath] : null;
};

function showWindow() {
  if (!win) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Text size: one zoom factor for the whole UI (the stylesheet uses small pixel sizes), remembered in
// ~/.config/studyflow/ui.json and applied when the window is created so nothing flashes small first.
// The stylesheet's sizes are readable at 100 % (they used to rely on a 130 % default); a zoom saved before that
// change is divided by 1.3 once so everything looks the same as before.
const ZOOM = { default: 1, min: 0.6, max: 2, step: 0.1 };
const uiFile = () => path.join(app.getPath('userData'), 'ui.json');
const clampZoom = (z) => Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, Number(z) || ZOOM.default)) * 100) / 100;
function readUi() { try { return JSON.parse(fs.readFileSync(uiFile(), 'utf8')) || {}; } catch { return {}; } }
function writeUi(patch) {
  try { writePrivate(uiFile(), JSON.stringify({ ...readUi(), ...patch })); } catch (error) { log.warn('ui settings not saved', { error }); }
}
function readZoom() {
  const ui = readUi();
  if (ui.zoom && ui.zoomScale !== 2) { const zoom = clampZoom(ui.zoom / 1.3); writeUi({ zoom, zoomScale: 2 }); return zoom; }
  return ui.zoom ? clampZoom(ui.zoom) : ZOOM.default;
}
function setZoom(z) {
  const zoom = clampZoom(z);
  writeUi({ zoom, zoomScale: 2 });
  if (win && !win.isDestroyed()) { win.webContents.setZoomFactor(zoom); win.webContents.send('app:zoom-changed', zoom); }
  return zoom;
}

function createWindow() {
  const icon = nativeImage.createFromPath(ICON);
  const zoom = readZoom();
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 980, minHeight: 680,
    backgroundColor: '#121212', title: "StudyFlow", icon: icon.isEmpty() ? undefined : icon,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, zoomFactor: zoom }
  });
  // Ctrl+mouse wheel; the Ctrl+= / Ctrl+- / Ctrl+0 keys are handled by the page (app.js).
  win.webContents.on('zoom-changed', (_event, direction) => setZoom(win.webContents.getZoomFactor() + (direction === 'in' ? ZOOM.step : -ZOOM.step)));
  win.loadFile(RENDERER);
  if (process.argv.includes('--hidden')) win.once('ready-to-show', () => win.hide());
  // The renderer may only show our own page: links open in the default browser, navigation is blocked.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  // Only our own page: any other URL (including another local file) is refused.
  win.webContents.on('will-navigate', (event, url) => { if (!sameFileUrl(url, pathToFileURL(RENDERER).href)) { event.preventDefault(); log.warn('navigation blocked', { url: String(url).slice(0, 200) }); } });
  win.webContents.on('render-process-gone', (_event, details) => (details?.reason === 'clean-exit' ? log.info : log.error)('renderer gone', details));
  // Closing the window quits the app; the tray icon is a quick way back in while it runs.
  win.on('closed', () => { win = null; });
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(ICON);
    const size = process.platform === 'win32' ? 16 : 22; // the Windows notification area shows 16 px icons at 100 % scale
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: size, height: size }));
    tray.setToolTip("StudyFlow");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open StudyFlow", click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ]));
    tray.on('click', showWindow); // Linux StatusNotifier trays send click, not double-click
  } catch (error) {
    // No StatusNotifier host (for example a bare compositor): the app still works without a tray.
    log.warn('tray unavailable', { error });
  }
}

function speak() {
  showWindow();
  if (win && !win.webContents.isLoading()) win.webContents.send('app:speak');
  else speakOnLoad = true;
}

// action 'speak': clicking the notification opens the window and starts the mic (the evening check-in).
function notify(title, body, action = '') {
  if (!Notification.isSupported()) return false;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => (action === 'speak' ? speak() : showWindow()));
  n.show();
  return true;
}

// Small files other programs read: the bar status for Noctalia and the calendar for calendar apps.
const { writePrivate, tightenTree } = require('./private-files.cjs');
const HIDDEN_STATUS = JSON.stringify({ visible: false });

// ---- IPC: every handler validates what the page sends; nothing here trusts the renderer.
const str = (value, name, max = 4096) => { if (typeof value !== 'string' || !value || value.length > max) throw new Error(`Invalid ${name}.`); return value; };
// A path from the page: absolute, and on Windows free of device/drive-relative/reserved-name tricks (winpaths.cjs).
const checkedPath = (value) => { str(value, 'path'); const problem = windowsPathProblem(value); if (problem) throw new Error(problem); if (!path.isAbsolute(value)) throw new Error('Expected an absolute path.'); return value; };
const absPath = (value) => path.normalize(checkedPath(value));
const llmRequest = (r) => ({ model: typeof r?.model === 'string' ? r.model : '', system: typeof r?.system === 'string' ? r.system : '', prompt: str(r?.prompt, 'prompt', 2_000_000), schema: r?.schema && typeof r.schema === 'object' ? r.schema : null, ...(Array.isArray(r?.backups) ? { backups: r.backups.filter((m) => typeof m === 'string').slice(0, 6) } : {}) });

function registerIpc() {
  // { status: 'empty' } on first run, { status: 'ok', data } normally, or { status: 'blocked', kind, message }
  // when the file on disk cannot be used. Then the store refuses every save until the person chooses what to do.
  ipcMain.handle('store:load', async () => {
    await keyStartup.wait(); // the window is already open; reading waits (bounded) for the keyring
    try { const data = store.read(); consent.update(data); return data ? { status: 'ok', data, repairs: store.lastRepairs() } : { status: 'empty' }; }
    catch (error) { const info = store.lockInfo() || { kind: 'damaged', message: error.message }; return { status: 'blocked', kind: info.kind, message: info.kind === 'keyring-locked' && keyStartup.message() ? keyStartup.message() : error.message, dataFile: paths.store }; }
  });
  // Recovery: only callable while the store is locked, so they can never replace data that loaded fine.
  const whileLocked = (fn) => (...args) => { if (!store.isLocked()) throw new Error('Your data loaded normally; there is nothing to recover.'); return fn(...args); };
  ipcMain.handle('store:recovery-options', () => store.recoveryOptions());
  ipcMain.handle('store:restore-snapshot', whileLocked((_event, name) => store.restoreSnapshot(str(name, 'snapshot', 200))));
  ipcMain.handle('store:replace', whileLocked((_event, payload) => {
    // A restore is only accepted when the data passes the same validation the page applies (the page is not trusted alone).
    const checked = validateState(payload);
    if (!checked || checked.ok !== true) { const e = new Error('This file is not valid StudyFlow data.'); e.code = 'INVALID_DATA'; throw e; }
    return store.replaceWith(payload);
  }));
  ipcMain.handle('store:start-empty', whileLocked(() => store.startEmpty()));
  // After unlocking the keyring: load the data key again; the page then reloads and reads the file.
  ipcMain.handle('store:retry-key', async () => { try { return (await keyStartup.retry()) === 'ready'; } catch (error) { log.warn('data key retry failed', { error }); return false; } });
  ipcMain.handle('store:keep-copy', (_event, label) => store.keepCopy(str(label, 'label', 30)));
  // "Delete everything": needs the confirmation text; empties the data folder (data, backups, snapshots, kept copies, keys,
  // voice files, calendar) and the state folder (logs, bar status). Forgets what the process remembers too.
  ipcMain.handle('data:delete-all', (_event, token) => {
    try {
      const result = require('./erase.cjs').deleteAllData({ token, roots: [paths.data, path.dirname(paths.logs)], log });
      store.unlock(); consent.update(null);
      return { ok: true, files: result.files, folders: result.folders, bytes: result.bytes };
    } catch (error) { log.warn('delete all refused or failed', { code: error.code, error }); return { ok: false, code: error.code || 'FAILED', error: error.message }; }
  });
  ipcMain.handle('store:show-folder', () => shell.showItemInFolder(paths.store));
  ipcMain.handle('app:quit', () => app.quit());
  // The page's data is checked before it is written: the right shape (validateState) and a sane size.
  const checkedSave = (payload) => { const v = validateState(payload); if (!v.ok) throw new Error(`Refusing to save: ${v.problems.slice(0, 3).join(' ')}`); const saved = store.write(payload); consent.update(payload); return saved; };
  ipcMain.handle('store:save', async (_event, payload) => { await keyStartup.wait(); return checkedSave(payload); });
  ipcMain.on('store:save-sync', (event, payload) => { try { if (keyStartup.pending()) throw new Error('data key still loading; not saved'); event.returnValue = checkedSave(payload); } catch (error) { log.error('sync save failed', { error }); event.returnValue = false; } });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:zoom', () => ({ zoom: win ? win.webContents.getZoomFactor() : readZoom(), ...ZOOM }));
  ipcMain.handle('app:zoom-set', (_event, zoom) => setZoom(zoom));
  ipcMain.handle('app:paths', () => ({ data: paths.store, logs: log.file, voice: paths.voice, env: paths.envFile, calendar: paths.calendar, barStatus: paths.barStatus }));
  ipcMain.handle('app:default-folder', () => paths.materials);
  // Defaults a new install takes from the environment (.env or SF_* variables).
  ipcMain.handle('app:env-defaults', () => ({ ollamaUrl: /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(process.env.SF_OLLAMA_URL || '') ? process.env.SF_OLLAMA_URL : '' }));
  // SF_IDLE_SECONDS (tests only) fixes the idle time the page sees, so the end-to-end test does not depend on whether
  // someone has touched this computer lately (a long real idle time opens the "Still working on this?" prompt).
  ipcMain.handle('app:idle-seconds', () => (/^\d+$/.test(process.env.SF_IDLE_SECONDS || '') ? Number(process.env.SF_IDLE_SECONDS) : powerMonitor.getSystemIdleTime()));
  ipcMain.handle('app:startup', (_event, enabled) => {
    try {
      const result = process.platform === 'linux' ? setAutostart({ file: paths.autostart, command: launchCommand() }, !!enabled) : setLoginItem({ app }, !!enabled);
      return { ok: !!result.ok, reason: result.reason || '' };
    }
    catch (error) { log.warn('autostart failed', { error }); return { ok: false, reason: '' }; }
  });
  ipcMain.handle('app:notify', (_event, { title, body, action } = {}) => notify(String(title || ''), String(body || ''), action === 'speak' ? 'speak' : ''));
  ipcMain.handle('app:installed', () => app.isPackaged || (process.platform === 'linux' && fs.existsSync(path.join(require('node:os').homedir(), '.local', 'bin', 'studyflow'))));
  // About: versions and the bundled licence texts (read from the app's own folder, never a path from the page).
  ipcMain.handle('app:about', () => ({ version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: `${process.platform} ${process.arch}`, packaged: app.isPackaged }));
  ipcMain.handle('app:legal', (_event, which) => { const file = which === 'notices' ? 'THIRD_PARTY_NOTICES.txt' : 'LICENSE'; try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { return `${file} is not included in this build.`; } });
  ipcMain.handle('app:boot-id', () => { try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { return ''; } });
  ipcMain.handle('app:launched-to-speak', () => { const v = speakOnLoad; speakOnLoad = false; return v; });
  ipcMain.handle('status:write', (_event, json) => writePrivate(paths.barStatus, str(json, 'status', 8192)));
  ipcMain.handle('status:clear', () => { try { writePrivate(paths.barStatus, HIDDEN_STATUS); } catch {} return true; });
  ipcMain.handle('calendar:write', (_event, text) => { writePrivate(paths.calendar, str(text, 'calendar', 5_000_000)); return paths.calendar; });
  ipcMain.handle('store:can-encrypt', async () => { try { await keyStartup.wait(); return await dataKey.ensure(); } catch (error) { log.warn('data key unavailable', { error }); return false; } });

  ipcMain.handle('ai:manage', () => manageOllama());
  ipcMain.handle('ai:manage-set', async (_event, on) => { writeUi({ manageOllama: !!on }); if (on) ollamaService.ensure(); return manageOllama(); });
  ipcMain.handle('ai:tags', async (_event, endpoint) => { await ensureOllama(endpoint); return ollama.tags(endpoint); });
  ipcMain.handle('ai:status', async (_event, endpoint, model) => { await ensureOllama(endpoint); return ollama.status(endpoint, model); });
  const gpuLevel = (g) => (['high', 'balanced', 'low', 'off'].includes(g) ? g : 'high');
  ipcMain.handle('ai:warm', async (_event, endpoint, model, gpu) => { await ensureOllama(endpoint); return ollama.warm(str(endpoint, 'endpoint', 512), typeof model === 'string' ? model : '', gpuLevel(gpu)); });
  // The AI setup assistant: is Ollama installed and running, which models are there; download one with progress.
  ipcMain.handle('ai:setup-status', async (_event, endpoint, model) => {
    const installed = !!findBinary();
    try { await ensureOllama(endpoint); } catch {}
    return { installed, managed: manageOllama(), ...(await ollama.status(str(endpoint, 'endpoint', 512), typeof model === 'string' ? model : '')) };
  });
  ipcMain.handle('ai:pull', async (event, endpoint, model, requestId) => {
    await ensureOllama(endpoint);
    let last = 0;
    return ollama.pull({ endpoint: str(endpoint, 'endpoint', 512), model: str(model, 'model', 120), requestId: typeof requestId === 'string' ? requestId : undefined, onProgress: (p) => {
      if (Date.now() - last < 200 && p.status !== 'success') return; last = Date.now();
      if (!event.sender.isDestroyed()) event.sender.send('ai:pull-progress', { requestId, ...p });
    } });
  });
  ipcMain.handle('ai:embed', async (_event, endpoint, model, input) => { await ensureOllama(endpoint); return ollama.embed(str(endpoint, 'endpoint', 512), str(model, 'model', 120), input); });
  // Adaptive model routing (llm/router.cjs). Separate from ai:chat: nothing here changes the journal's model choice.
  const routers = new Map();
  const routerFor = (endpoint) => { const key = str(endpoint, 'endpoint', 512); if (!routers.has(key)) routers.set(key, createRouter({ endpoint: key, file: path.join(paths.data, 'model-registry.json'), log, ollama })); return routers.get(key); };
  const routeInput = (r = {}) => ({
    task: typeof r.task === 'string' ? r.task.slice(0, 80) : undefined,
    effort: ROUTE_EFFORTS.includes(r.effort) ? r.effort : undefined,
    needsJson: !!r.needsJson,
    estimatedPromptTokens: Number.isFinite(r.estimatedPromptTokens) ? Math.max(0, Math.min(r.estimatedPromptTokens, 5_000_000)) : 0,
    preferred: typeof r.preferred === 'string' && r.preferred.length <= 120 ? r.preferred : undefined,
    userOverrides: { global: typeof r.userOverrides?.global === 'string' ? r.userOverrides.global.slice(0, 120) : undefined, perTask: r.userOverrides?.perTask && typeof r.userOverrides.perTask === 'object' ? Object.fromEntries(Object.entries(r.userOverrides.perTask).filter(([k, v]) => typeof v === 'string' && v.length <= 120).slice(0, 40)) : undefined }
  });
  ipcMain.handle('ai:models', async (_event, endpoint, refresh) => { await ensureOllama(endpoint); const router = routerFor(endpoint); return refresh ? router.refresh() : router.registry(); });
  ipcMain.handle('ai:route', async (_event, r = {}) => { await ensureOllama(r.endpoint); return routerFor(r.endpoint).route(routeInput(r)); });
  ipcMain.handle('ai:probe', async (_event, endpoint, model) => { await ensureOllama(endpoint); return routerFor(endpoint).probe(str(model, 'model', 120)); });
  ipcMain.handle('ai:route-chat', async (_event, r = {}) => { await ensureOllama(r.endpoint); return routerFor(r.endpoint).run({ ...routeInput(r), prompt: str(r.prompt, 'prompt', 2_000_000), system: typeof r.system === 'string' ? r.system : '', schema: r.schema && typeof r.schema === 'object' ? r.schema : undefined, approved: r.approved === true }); });
  // Read-only hardware report + model fit/tier (hardware.cjs, model-fit.cjs). Stays in this process until the UI shows it.
  const hardware = require('./hardware.cjs').createHardware({ dataDir: paths.data, findBinary: () => ollamaService.findBinary() });
  ipcMain.handle('hw:detect', async (_event, options) => hardware.detect({ ollamaUrl: typeof options?.ollamaUrl === 'string' ? options.ollamaUrl.slice(0, 200) : undefined }));
  ipcMain.handle('hw:route-level', async (_event, level, pinned) => { const r = await hardware.detect(); return require('./model-fit.cjs').routeByLevel({ level: typeof level === 'string' ? level : 'MEDIUM', pinned: typeof pinned === 'string' ? pinned : '', installed: Array.isArray(r.detected.ollama?.models) ? r.detected.ollama.models : [], hw: hardware._hw(r) }); });
  ipcMain.handle('ai:cancel', (_event, requestId) => ollama.cancel(requestId));
  ipcMain.handle('ai:chat', async (_event, r = {}) => { await ensureOllama(r.endpoint); return ollama.chat({ ...llmRequest(r), gpu: gpuLevel(r.gpu), endpoint: str(r.endpoint, 'endpoint', 512), requestId: typeof r.requestId === 'string' ? r.requestId : undefined }); });
  ipcMain.handle('llm:key-status', () => secrets.status());
  ipcMain.handle('llm:key-set', (_event, provider, key) => secrets.save(provider, key));
  ipcMain.handle('llm:key-clear', (_event, provider) => secrets.clear(provider));
  // Cloud speech-to-text (opt-in; the page only calls it for the Day Journal, never for Reflect).
  ipcMain.handle('stt:openai', (_event, { samples, prompt, keywords, languages }) => openaiStt.transcribe(samples, { prompt, keywords, languages }));
  ipcMain.handle('llm:claude', (_event, r) => claude.chat(llmRequest(r)));
  ipcMain.handle('llm:gemini', (_event, r) => gemini.chat(llmRequest(r)));

  ipcMain.handle('folder:choose', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: fs.existsSync(paths.materials) ? paths.materials : app.getPath('documents') });
    return result.canceled ? null : gate.choose(result.filePaths[0]);
  });
  ipcMain.handle('folder:scan', (_event, folder) => {
    try { return { files: gate.keepInside(materials.scan(gate.folder(absPath(folder)))) }; } catch (error) { return { files: [], error: error.message }; }
  });
  ipcMain.handle('folder:watch', (event, folder) => {
    if (watcher) { watcher.close(); watcher = null; }
    if (!folder) return false;
    let dir; try { dir = gate.folder(absPath(folder)); } catch (error) { (/not found/i.test(String(error && error.message)) ? log.info : log.warn)('watch skipped', { error }); return false; }
    watcher = materials.watch(dir, (change) => { if (!event.sender.isDestroyed()) event.sender.send('folder:changed', change); }, log);
    return !!watcher;
  });
  const refused = (error) => ({ supported: false, text: '', reason: error.message });
  ipcMain.handle('file:extract-text', (_event, fullPath) => { try { return materials.extractText(gate.file(checkedPath(fullPath))); } catch (error) { return refused(error); } });
  ipcMain.handle('file:read-text', (_event, fullPath) => { try { return materials.readText(gate.file(checkedPath(fullPath))); } catch (error) { return refused(error); } });
  ipcMain.handle('file:open', (_event, fullPath) => shell.openPath(gate.openable(checkedPath(fullPath))));
  // Class schedules: fetched from a URL (host confirmed by the person; certificates always verified) or read from a file
  // chosen in the native dialog (the page never supplies a path).
  const scheduleFetch = require('./schedule-fetch.cjs');
  ipcMain.handle('schedule:describe-url', (_event, url) => scheduleFetch.describeUrl(typeof url === 'string' ? url.slice(0, 2048) : ''));
  ipcMain.handle('schedule:fetch-url', (_event, r = {}) => {
    if (typeof r?.url !== 'string' || !r.url || r.url.length > 2048) return { ok: false, code: 'URL', error: 'Enter the web address of the schedule.' };
    if (typeof r.confirmHost !== 'string' || !r.confirmHost) return { ok: false, code: 'HOST', error: 'Confirm the site (host) before fetching.' };
    return scheduleFetch.fetchDocument(r.url, { confirmHost: r.confirmHost });
  });
  ipcMain.handle('schedule:read-file', async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Choose the schedule file', properties: ['openFile'], defaultPath: app.getPath('downloads'), filters: [{ name: 'Schedules', extensions: ['pdf', 'csv', 'xlsx', 'xls', 'ics', 'html', 'htm', 'txt'] }] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, code: 'CANCELLED', error: '' };
    return scheduleFetch.readLocalFile(result.filePaths[0]);
  });

  voiceModule.register({ ipcMain, session, voice });
  // When cmake/g++ are missing: use a whisper-cli program the person already has (chosen in a file dialog).
  ipcMain.handle('voice:choose-engine', async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Choose the whisper-cli program', properties: ['openFile'], ...(process.platform === 'win32' ? { filters: [{ name: 'Programs', extensions: ['exe'] }] } : {}) });
    if (result.canceled || !result.filePaths[0]) return voice.status();
    const file = fs.realpathSync(result.filePaths[0]);
    try { fs.accessSync(file, fs.constants.X_OK); if (!fs.statSync(file).isFile()) throw new Error(); if (process.platform === 'win32' && !/\.exe$/i.test(file)) throw new Error(); } catch { throw new Error('That file is not a program this app can run.'); }
    if (!/whisper/i.test(path.basename(file))) throw new Error('Choose the whisper-cli program from whisper.cpp.');
    writeUi({ whisperCli: file });
    return voice.status();
  });
}

process.on('uncaughtException', (error) => log.error('uncaught exception', { error, stack: error?.stack }));
process.on('unhandledRejection', (reason) => log.error('unhandled rejection', { error: reason instanceof Error ? reason : String(reason) }));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => (wantsSpeak(argv) ? speak() : showWindow()));
  app.whenReady().then(async () => {
    // Folders and files from older versions (or a loose umask) are brought to owner-only: data 0700 / files 0600.
    // The voice folder holds a downloaded program, so its files keep their mode.
    // POSIX modes only: Windows ignores chmod, and the per-user profile folder is already private to the account there.
    if (process.platform !== 'win32') try { for (const dir of [paths.data, path.dirname(paths.logs)]) if (fs.existsSync(dir)) tightenTree(dir, { keepFiles: [paths.voice] }); for (const f of [uiFile(), paths.envFile]) { try { fs.chmodSync(f, 0o600); } catch {} } } catch (error) { log.warn('could not tighten permissions', { error }); }
    // The hidden default menu binds the zoom keys (without saving them); nothing else uses it.
    Menu.setApplicationMenu(null);
    // Chromium's spell checker downloads a dictionary from a Google host at first launch. That is a network request nobody
    // agreed to, so it is off and its download address points nowhere (nothing in this app needs it).
    try { const ses = session.defaultSession; ses.setSpellCheckerEnabled(false); ses.setSpellCheckerLanguages([]); ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); } catch (error) { log.warn('could not switch off the spell checker', { error }); }
    // Ollama starts in the background; the window does not wait for it, and AI requests wait only if needed.
    if (manageOllama()) ollamaService.ensure().then((r) => log.info('ollama at start', r));
    log.info('start', { version: app.getVersion(), electron: process.versions.electron, packaged: app.isPackaged, session: process.env.XDG_SESSION_TYPE, desktop: process.env.XDG_CURRENT_DESKTOP, keyring: safeStorage.getSelectedStorageBackend?.() });
    try { store.migrateLegacy(); } catch (error) { log.error('store migration failed', { error }); }
    // The window opens at once. The data key loads in the background with a time limit; reading and saving the
    // data (store:load, store:save) wait for it, so an encrypted file is never read or written without its key.
    keyStartup.start();
    registerIpc();
    createWindow();
    createTray();
    app.on('activate', showWindow);
  });
  app.on('before-quit', () => { if (watcher) { watcher.close(); watcher = null; } try { writePrivate(paths.barStatus, HIDDEN_STATUS); } catch {} log.info('quit'); });
  app.on('window-all-closed', () => app.quit());
  // Stop the Ollama this app started (frees the model's VRAM), then let the quit continue.
  let ollamaStopped = false;
  app.on('will-quit', (event) => {
    if (ollamaStopped || !manageOllama() || !ollamaService.ours()) return;
    event.preventDefault();
    ollamaStopped = true;
    ollamaService.stop().catch((error) => log.warn('ollama stop failed', { error })).finally(() => app.quit());
  });
}
