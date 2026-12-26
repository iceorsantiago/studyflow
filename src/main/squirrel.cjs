// Squirrel.Windows lifecycle events. The installer runs the app once with --squirrel-install / -updated /
// -uninstall / -obsolete and expects it to do its small job and exit at once. Without this the first launch would open a
// full window in the middle of the install and the uninstall would leave the Start Menu and Desktop shortcuts behind.
//   install, updated   create the Start Menu and Desktop shortcuts through Update.exe
//   uninstall          remove them and the "start at sign-in" entry. User data is never touched: it lives in
//                      %LOCALAPPDATA%\studyflow-data and %APPDATA%\studyflow, outside Squirrel's app folder, and this
//                      module has no code that deletes any file.
//   obsolete           nothing to do
// --squirrel-firstrun is NOT handled here: the app should simply start normally.
// Plain Node with injected spawn/app so it is unit-tested on any host; it has never run on Windows.
const path = require('node:path');
const childProcess = require('node:child_process');

const EVENTS = ['--squirrel-install', '--squirrel-updated', '--squirrel-uninstall', '--squirrel-obsolete'];

/** The Update.exe next to the versioned app folder: <root>\Update.exe, app at <root>\app-x.y.z\studyflow.exe. */
const updateExePath = (execPath) => path.win32.resolve(path.win32.dirname(execPath), '..', 'Update.exe');

/**
 * @returns {boolean} true when argv held a Squirrel event that this function took over: the caller must not start
 *   the app and must quit (done here through app.quit() once Update.exe has finished).
 */
function handleSquirrelEvent({ argv = process.argv, platform = process.platform, execPath = process.execPath, app, spawnImpl = childProcess.spawn, log } = {}) {
  if (platform !== 'win32') return false;
  const event = argv.slice(1).find((a) => EVENTS.includes(a));
  if (!event) return false;
  const exeName = path.win32.basename(execPath);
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
    update('--removeShortcut');
  } else finish();
  return true;
}

module.exports = { handleSquirrelEvent, updateExePath, EVENTS };
