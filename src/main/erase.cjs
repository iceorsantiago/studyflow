// "Delete everything": removes what the app keeps on this computer (the data file, its .bak, daily snapshots, kept
// damaged / before-repair / set-aside copies, key files, the voice engine and model, calendar and state files).
// Safety rules: a typed confirmation token is required; only the contents of the folders passed in are touched;
// symbolic links are removed as links and never followed; if any link inside points outside its folder nothing at all
// is deleted. It is not a secure wipe: the file system may keep the blocks until they are reused (see PRIVACY.md).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CONFIRM_TOKEN = 'DELETE EVERYTHING';

class EraseError extends Error { constructor(code, message) { super(message); this.code = code; } }

const inside = (root, target) => { const rel = path.relative(root, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/** False for the top of the file system, a home folder, or any folder that contains it. */
const safeRoot = (resolved, homeReal) => resolved !== path.parse(resolved).root && !inside(resolved, homeReal);

/**
 * @param {{ token: string, roots: string[], home?: string, log?: any }} opts roots: folders whose contents are removed (the folders stay)
 * @returns {{ files: number, folders: number, bytes: number, roots: string[] }}
 */
function deleteAllData({ token, roots, home = os.homedir(), log } = {}) {
  if (token !== CONFIRM_TOKEN) throw new EraseError('TOKEN', `Nothing was deleted: the confirmation text must be exactly "${CONFIRM_TOKEN}".`);
  const real = [];
  let homeReal = home; try { homeReal = fs.realpathSync(home); } catch {}
  for (const root of [...new Set((roots || []).filter((r) => typeof r === 'string' && r))]) {
    if (!path.isAbsolute(root)) throw new EraseError('PATH', `Nothing was deleted: ${root} is not an absolute path.`);
    let r; try { r = fs.realpathSync(root); } catch { continue; }   // a folder that does not exist has nothing to delete
    if (!fs.statSync(r).isDirectory()) throw new EraseError('PATH', `Nothing was deleted: ${root} is not a folder.`);
    if (!safeRoot(r, homeReal)) throw new EraseError('PATH', `Nothing was deleted: ${r} is your home folder, contains it, or is the top of the file system, which is never emptied.`);
    real.push(r);
  }
  // Pass 1: look at everything and refuse before deleting anything.
  const plan = [];
  const scan = (root, dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name), st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        const target = path.resolve(dir, fs.readlinkSync(full));
        let resolved = target; try { resolved = fs.realpathSync(full); } catch {}
        if (!inside(root, target) || !inside(root, resolved)) throw new EraseError('SYMLINK', `Nothing was deleted: ${name} is a link that points outside the data folder (${target}).`);
        plan.push({ full, kind: 'link', bytes: 0 });
      } else if (st.isDirectory()) { scan(root, full); plan.push({ full, kind: 'dir', bytes: 0 }); }
      else plan.push({ full, kind: 'file', bytes: st.size });
    }
  };
  for (const root of real) scan(root, root);
  // Pass 2: children come before their folders.
  const out = { files: 0, folders: 0, bytes: 0, roots: real };
  for (const item of plan) {
    if (item.kind === 'dir') { fs.rmdirSync(item.full); out.folders++; }
    else { fs.unlinkSync(item.full); out.files++; out.bytes += item.bytes; }
  }
  log?.info('all data deleted', { files: out.files, folders: out.folders });
  return out;
}

module.exports = { deleteAllData, safeRoot, CONFIRM_TOKEN, EraseError };
