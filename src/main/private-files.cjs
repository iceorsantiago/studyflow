// Owner-only files and folders for everything the app keeps (data, keys, logs, small state files).
// mkdir's mode is applied only to folders it creates, and writeFile's only to files it creates, so folders and
// files made by an older version (or by a umask-022 shell) are tightened explicitly here.
const fs = require('node:fs');
const path = require('node:path');

/** Creates the folder (0700) and tightens it when it already exists. Symlinks are not followed for chmod. */
function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { if (!fs.lstatSync(dir).isSymbolicLink()) fs.chmodSync(dir, 0o700); } catch {}
}

/** Atomic small-file write with mode 0600 (also when the file already existed with a wider mode). */
function writePrivate(file, text) {
  ensurePrivateDir(path.dirname(file));
  const temp = `${file}.tmp`;
  try { fs.unlinkSync(temp); } catch {}
  fs.writeFileSync(temp, text, { mode: 0o600 });
  fs.renameSync(temp, file);
  return true;
}

/**
 * Sets 0700 on a folder and everything below it that is a folder, and 0600 on every regular file, skipping symlinks.
 * `keepFiles` lists folders whose files keep their mode (a downloaded program must stay executable); those folders
 * themselves still become 0700. Returns how many entries changed.
 */
function tightenTree(root, { keepFiles = [] } = {}) {
  let changed = 0;
  const keep = keepFiles.map((p) => path.resolve(p));
  const visit = (target, keepHere) => {
    let st; try { st = fs.lstatSync(target); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      if ((st.mode & 0o777) !== 0o700) { try { fs.chmodSync(target, 0o700); changed++; } catch {} }
      let names = []; try { names = fs.readdirSync(target); } catch {}
      const k = keepHere || keep.includes(path.resolve(target));
      for (const n of names) visit(path.join(target, n), k);
    } else if (st.isFile() && !keepHere && (st.mode & 0o777) !== 0o600) { try { fs.chmodSync(target, 0o600); changed++; } catch {} }
  };
  visit(root, false);
  return changed;
}

module.exports = { ensurePrivateDir, writePrivate, tightenTree };
