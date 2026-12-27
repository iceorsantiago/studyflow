// Squirrel.Windows lifecycle events. The installer runs the app once with --squirrel-install / -updated /
// -uninstall / -obsolete and expects it to do its small job and exit at once. Without this the first launch would open a
// full window in the middle of the install and the uninstall would leave the Start Menu and Desktop shortcuts behind.
//   install, updated   create the Start Menu and Desktop shortcuts through Update.exe
//   uninstall          remove them, the "start at sign-in" entry and the shortcut Electron adds for notifications
//                      (removeNotificationShortcut). User data is never touched: it lives in %LOCALAPPDATA%\studyflow-data
//                      and %APPDATA%\studyflow, outside Squirrel's app folder, and the only file this module deletes is
//                      that one shortcut, after checking that it is Electron's shortcut for this install.
//   obsolete           nothing to do
//   firstrun           (the first normal start after an install) creates the shortcuts again and then starts normally:
//                      Squirrel cancels the install hook after about 15 s, and the first launch of a freshly installed
//                      app can take that long (Windows scans the 250 MB exe), which left a new install without shortcuts.
// Plain Node with injected spawn/app/shell/fs so it is unit-tested on any host; test/e2e/windows-install.mjs runs it on Windows.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');

const EVENTS = ['--squirrel-install', '--squirrel-updated', '--squirrel-uninstall', '--squirrel-obsolete'];
// Squirrel's AppUserModelID, com.squirrel.<maker-squirrel name>.<exe name> (forge.config.js); main.cjs sets it.
const APP_USER_MODEL_ID = 'com.squirrel.StudyFlow.studyflow';
// Electron names its notification shortcut after the exe's ProductName, which is packagerConfig.name in forge.config.js.
const NOTIFICATION_SHORTCUT = 'StudyFlow.lnk';

/** The Update.exe next to the versioned app folder: <root>\Update.exe, app at <root>\app-x.y.z\studyflow.exe. */
const updateExePath = (execPath) => path.win32.resolve(path.win32.dirname(execPath), '..', 'Update.exe');

/**
 * The first notification makes Electron (unpackaged apps, shell/browser/notifications/win/windows_toast_activator.cc)
 * save Start Menu\Programs\<ProductName>.lnk with the app's AppUserModelID and a toast activator CLSID, pointing at
 * <root>\studyflow.exe, and register that CLSID under HKCU\Software\Classes\CLSID with LocalServer32 =
 * <root>\app-x.y.z\studyflow.exe. It never looks at Squirrel's own shortcut (Programs\<author>\StudyFlow.lnk), and
 * Update.exe --removeShortcut cannot reach Programs itself, so nothing else removes them and the uninstall would leave a
 * broken shortcut. Both are removed here only when the shortcut carries this app's AppUserModelID and points into this
 * Squirrel folder, and the COM key only when its LocalServer32 does too; anything else is left alone.
 */
function removeNotificationShortcut({ app, shell, execPath, fsImpl = fs, spawnSyncImpl = childProcess.spawnSync, log }) {
  try {
    const root = path.win32.resolve(path.win32.dirname(execPath), '..').toLowerCase() + '\\';
    const shortcut = path.win32.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', NOTIFICATION_SHORTCUT);
    if (!fsImpl.existsSync(shortcut)) return;
    const link = shell.readShortcutLink(shortcut);
    if (link.appUserModelId !== APP_USER_MODEL_ID || !String(link.target || '').toLowerCase().startsWith(root)) return;
    fsImpl.unlinkSync(shortcut);
    const clsid = /^\{?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}?$/i.exec(link.toastActivatorClsid || '')?.[1];
    if (!clsid) return;
    const reg = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const key = `HKCU\\Software\\Classes\\CLSID\\{${clsid}}`;
    const server = spawnSyncImpl(reg, ['query', `${key}\\LocalServer32`, '/ve'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (server.status === 0 && String(server.stdout).toLowerCase().includes(root)) spawnSyncImpl(reg, ['delete', key, '/f'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
  } catch (error) { log?.warn?.('squirrel notification shortcut not removed', { error }); }
}

/**
 * @returns {boolean} true when argv held a Squirrel event that this function took over: the caller must not start
 *   the app and must quit (done here through app.quit() once Update.exe has finished).
 */
function handleSquirrelEvent({ argv = process.argv, platform = process.platform, execPath = process.execPath, app, shell, spawnImpl = childProcess.spawn, spawnSyncImpl, fsImpl, log } = {}) {
  if (platform !== 'win32') return false;
  const exeName = path.win32.basename(execPath);
  if (argv.slice(1).includes('--squirrel-firstrun')) {
    // Not a hook: no time limit and the app keeps starting. Re-creating existing shortcuts is harmless (Squirrel overwrites them).
    try { const child = spawnImpl(updateExePath(execPath), ['--createShortcut', exeName], { detached: true, stdio: 'ignore', windowsHide: true }); child.on?.('error', (error) => log?.warn?.('squirrel Update.exe failed', { error })); child.unref?.(); }
    catch (error) { log?.warn?.('squirrel Update.exe could not start', { error }); }
    return false;
  }
  const event = argv.slice(1).find((a) => EVENTS.includes(a));
  if (!event) return false;
  const finish = () => { try { app?.quit(); } catch {} };
  const updateExe = updateExePath(execPath);
  const update = (arg) => {
    try {
      const child = spawnImpl(updateExe, [arg, exeName], { detached: true, stdio: 'ignore', windowsHide: true });
      child.on?.('error', (error) => { log?.warn?.('squirrel Update.exe failed', { error }); finish(); });
      child.on?.('close', finish);
      child.unref?.();
    } catch (error) { log?.warn?.('squirrel Update.exe could not start', { error }); finish(); }
  };
  if (event === '--squirrel-install' || event === '--squirrel-updated') update('--createShortcut');
  else if (event === '--squirrel-uninstall') {
    try { app?.setLoginItemSettings?.({ openAtLogin: false }); } catch {}
    if (shell) removeNotificationShortcut({ app, shell, execPath, fsImpl, spawnSyncImpl, log });
    update('--removeShortcut');
  } else finish();
  return true;
}

module.exports = { handleSquirrelEvent, removeNotificationShortcut, updateExePath, EVENTS, APP_USER_MODEL_ID, NOTIFICATION_SHORTCUT };
