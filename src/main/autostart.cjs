// "Start when I sign in" on Linux: an XDG autostart entry in ~/.config/autostart.
// niri starts these through its session (xdg-autostart via systemd --user).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Desktop Entry Exec quoting: wrap in double quotes and escape \ " ` $.
const quoteExec = (arg) => (/^[A-Za-z0-9_./-]+$/.test(arg) ? arg : `"${arg.replace(/([\\"`$])/g, '\\$1')}"`);

function desktopEntry(command) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    "Name=StudyFlow",
    'Comment=Open to the tray at sign-in',
    `Exec=${command.map(quoteExec).join(' ')} --hidden`,
    'Icon=studyflow',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n');
}

/**
 * How to launch the app on Linux from a path that is still there at the next sign-in: the launcher from ./install.sh, the
 * AppImage file, or the packaged binary; null for a development checkout.
 * Inside an AppImage, execPath is a temporary mount (/tmp/.mount_...) that disappears on exit, so the file itself (APPIMAGE,
 * set by the AppImage runtime) is used. Both variables are inherited by child processes, so they only count when this
 * binary really runs from that mount (APPDIR), not when another AppImage, such as a terminal, started the app.
 */
function linuxLaunchCommand({ env = process.env, home = os.homedir(), execPath = process.execPath, packaged = false, exists = fs.existsSync }) {
  const launcher = path.join(home, '.local', 'bin', 'studyflow');
  if (exists(launcher)) return [launcher];
  if (!packaged) return null;
  if (env.APPIMAGE && env.APPDIR && execPath.startsWith(`${env.APPDIR.replace(/\/+$/, '')}/`)) return [env.APPIMAGE];
  return [execPath];
}

/**
 * @param {{ file: string, command: string[] | null }} opts command: how to launch the app, or null when it
 *   cannot be launched from a stable path (a development checkout run with npm start).
 */
function setAutostart({ file, command }, enabled) {
  if (!enabled) { try { fs.unlinkSync(file); } catch {} return { ok: true, enabled: false }; }
  if (!command) return { ok: false, enabled: false, reason: 'Install the app with ./install.sh to start it at sign-in.' };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, desktopEntry(command));
  return { ok: true, enabled: true };
}

/**
 * Windows (and macOS) "start when I sign in" through Electron's login item API: on Windows a value under
 * HKCU\Software\Microsoft\Windows\CurrentVersion\Run, so no administrator rights and no file to keep in sync.
 * A Squirrel install is started through Update.exe --processStart, because the versioned app folder changes on every update.
 * The arguments are plain: Electron quotes each one when it writes the Run value, so quotes added here ended up inside the
 * argument ("\"studyflow.exe\"") and Update.exe could not find the app at sign-in.
 * Returns the options for app.setLoginItemSettings, or null when the app is not installed (a development checkout).
 */
function loginItemOptions({ platform = process.platform, execPath = process.execPath, packaged = false, exists = fs.existsSync, enabled }) {
  if (platform !== 'win32' && platform !== 'darwin') return null;
  if (!packaged) return null;
  if (platform === 'darwin') return { openAtLogin: !!enabled, args: ['--hidden'] };
  const win = path.win32;
  const updateExe = win.resolve(win.dirname(execPath), '..', 'Update.exe');
  if (exists(updateExe)) return { openAtLogin: !!enabled, path: updateExe, args: ['--processStart', win.basename(execPath), '--process-start-args', '--hidden'] };
  return { openAtLogin: !!enabled, path: execPath, args: ['--hidden'] }; // the zip build, run from wherever it was unpacked
}

/** @param {{ app: Electron.App, platform?: string, execPath?: string, exists?: (p: string) => boolean }} opts */
function setLoginItem({ app, platform, execPath, exists }, enabled) {
  const options = loginItemOptions({ platform, execPath, packaged: app.isPackaged, exists, enabled });
  if (!options) {
    const reason = (platform || process.platform) === 'win32'
      ? 'Install StudyFlow with StudyFlow-Setup.exe (the Windows installer) to start it at sign-in.'
      : 'Install the packaged app to start it at sign-in.';
    return { ok: false, enabled: false, reason };
  }
  app.setLoginItemSettings(options);
  const on = !!app.getLoginItemSettings(options.path ? { path: options.path, args: options.args } : undefined).openAtLogin;
  return { ok: on === !!enabled, enabled: on };
}

module.exports = { linuxLaunchCommand, setAutostart, setLoginItem, loginItemOptions, desktopEntry, quoteExec };
