// Which files the page may ask the main process to read, extract or open: only regular files inside the
// materials folder the person chose (resolved with realpath, so a symlink cannot lead outside it), and only
// document/image types. The folder itself is remembered here, in the main process; the page can propose a
// folder only once (to adopt the folder an existing install already uses) and otherwise has to go through the
// native folder dialog. Plain Node, unit-tested without Electron.
const fs = require('node:fs');
const path = require('node:path');

// Types that can be opened with the desktop's default app. Never executables, scripts or .desktop launchers.
const OPENABLE = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.xls', '.csv', '.txt', '.md', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.odt', '.ods', '.odp', '.doc', '.ppt', '.rtf']);

const inside = (root, target) => { const rel = path.relative(root, target); return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel)); };

/**
 * @param {{ getRoot: () => string, setRoot: (dir: string) => void, home: string, defaultRoot?: string }} opts
 *   getRoot/setRoot keep the chosen folder (ui.json in the app); home bounds the one-time adoption.
 */
function createFileGate({ getRoot, setRoot, home, defaultRoot = '' }) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return ''; } };
  const root = () => real(getRoot() || defaultRoot || '');

  /** The folder the page may scan: the remembered one. A first proposal inside home is adopted once. */
  function folder(proposed) {
    const current = root();
    const wanted = real(String(proposed || ''));
    if (!wanted || !fs.statSync(wanted).isDirectory()) throw new Error('Folder not found.');
    if (current && wanted === current) return current;
    if (!getRoot() && inside(real(home), wanted) && wanted !== real(home)) { setRoot(wanted); return wanted; }
    if (current && inside(current, wanted)) return wanted;
    throw new Error('Choose the materials folder with "Choose folder" in Settings first.');
  }
  /** Adopts a folder the person picked in the native dialog. */
  function choose(dir) { const r = real(dir); if (!r || !fs.statSync(r).isDirectory()) throw new Error('Folder not found.'); setRoot(r); return r; }

  /** A regular file inside the materials folder, as its real path; otherwise throws. */
  function file(p) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('Expected an absolute path.');
    const base = root();
    if (!base) throw new Error('No materials folder is set.');
    const r = real(p);
    if (!r) throw new Error('File not found.');
    if (!inside(base, r)) throw new Error('That file is outside your materials folder.');
    if (!fs.statSync(r).isFile()) throw new Error('Not a file.');
    return r;
  }
  /** A file that may be handed to the desktop's default app. */
  function openable(p) {
    const r = file(p);
    if (!OPENABLE.has(path.extname(r).toLowerCase())) throw new Error('Only documents and images can be opened from here.');
    return r;
  }
  /** Drops scanned entries that resolve outside the folder (a symlink pointing elsewhere). */
  const keepInside = (files) => { const base = root(); return files.filter((f) => { const r = real(f.path); return r && base && inside(base, r); }); };

  return { folder, choose, file, openable, keepInside, root };
}

/** The page's own index.html is the only URL the window may navigate to. */
function sameFileUrl(url, expected) {
  try { const a = new URL(url), b = new URL(expected); return a.protocol === 'file:' && a.pathname === b.pathname; } catch { return false; }
}

module.exports = { createFileGate, sameFileUrl, OPENABLE };
