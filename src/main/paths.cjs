// Where the app keeps things on Linux, following the XDG Base Directory spec.
// Pure functions of (env, homedir, documents) so they can be tested without Electron.
const os = require('node:os');
const path = require('node:path');

const APP_ID = 'studyflow';

// Per platform:
//   linux   XDG folders (~/.config, ~/.local/share, ~/.local/state, ~/.cache), unchanged since 0.1.
//   win32   %APPDATA%\studyflow (Electron's own profile, roaming), and everything else machine-local under
//           %LOCALAPPDATA%\studyflow-data\{data,state,cache}: keys encrypted with DPAPI only open on this machine
//           and user, so they must not roam with the profile. Not %LOCALAPPDATA%\studyflow: Windows folder names
//           ignore case, so that is the Squirrel install folder %LOCALAPPDATA%\StudyFlow, which the uninstaller deletes
//           with everything in it.
//   darwin  ~/Library/Application Support/studyflow. Unsupported and untested; the paths only keep it from
//           writing Linux-style dot folders.
// Every folder is named after APP_ID, so two Electron apps with different ids never share a folder.
const WINDOWS_LOCAL_DIR = `${APP_ID}-data`;
function xdg(env, home, P) {
  const pick = (name, fallback) => (env[name] && P.isAbsolute(env[name]) ? env[name] : P.join(home, fallback));
  return {
    config: P.join(pick('XDG_CONFIG_HOME', '.config'), APP_ID),
    data: P.join(pick('XDG_DATA_HOME', '.local/share'), APP_ID),
    state: P.join(pick('XDG_STATE_HOME', '.local/state'), APP_ID),
    cache: P.join(pick('XDG_CACHE_HOME', '.cache'), APP_ID),
    autostart: P.join(pick('XDG_CONFIG_HOME', '.config'), 'autostart', `${APP_ID}.desktop`)
  };
}

// A Windows base folder must carry a drive letter or be a UNC share; a relative or drive-less value is ignored.
const winAbsolute = (value) => typeof value === 'string' && /^(?:[A-Za-z]:[\\/]|\\\\[^\\/?.][^\\/]*[\\/][^\\/]+)/.test(value);
function windows(env, home, P) {
  const pick = (name, fallback) => (winAbsolute(env[name]) ? env[name] : P.join(home, ...fallback));
  const roaming = pick('APPDATA', ['AppData', 'Roaming']);
  const local = P.join(pick('LOCALAPPDATA', ['AppData', 'Local']), WINDOWS_LOCAL_DIR);
  return { config: P.join(roaming, APP_ID), data: P.join(local, 'data'), state: P.join(local, 'state'), cache: P.join(local, 'cache'), autostart: null };
}
function mac(home, P) {
  const support = P.join(home, 'Library', 'Application Support', APP_ID);
  return { config: support, data: P.join(support, 'data'), state: P.join(support, 'state'), cache: P.join(home, 'Library', 'Caches', APP_ID), autostart: null };
}

/**
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, documents?: string, platform?: string }} [opts]
 *   documents: the user's Documents folder (Electron's app.getPath('documents'), which reads xdg-user-dirs on Linux
 *   and follows a OneDrive-redirected Documents on Windows).
 *   platform: injected in tests; path joining follows it (path.win32 for 'win32').
 */
function resolvePaths({ env = process.env, home = os.homedir(), documents, platform = process.platform } = {}) {
  const P = platform === 'win32' ? path.win32 : platform === process.platform ? path : path.posix;
  // SF-028: new installs use "Course materials"; installs that already have the old folder keep it.
  const docs = documents || P.join(home, 'Documents');
  const base = platform === 'win32' ? windows(env, home, P) : platform === 'darwin' ? mac(home, P) : xdg(env, home, P);
  const data = env.SF_DATA_DIR || base.data;
  return {
    // Electron's own profile (Chromium caches, Local Storage); on Linux ~/.config/studyflow.
    config: base.config,
    data,
    store: P.join(data, 'studyflow-data.json'),
    keys: P.join(data, 'keys'),
    voice: env.SF_VOICE_DIR || P.join(data, 'voice'),
    logs: P.join(base.state, 'logs'),
    // Read by the Noctalia bar widget (running timer / next class) and by calendar apps that subscribe to a file.
    barStatus: P.join(base.state, 'bar.json'),
    calendar: P.join(data, 'calendar.ics'),
    cache: base.cache,
    envFile: P.join(base.config, '.env'),
    // The XDG autostart entry (Linux only). Windows uses the Run registry key through Electron's login item API.
    autostart: base.autostart,
    materials: env.SF_MATERIALS_DIR || P.join(docs, 'Course materials')
  };
}

module.exports = { APP_ID, WINDOWS_LOCAL_DIR, resolvePaths };
