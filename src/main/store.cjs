// The app's data file (studyflow-data.json): atomic writes, a .bak of the previous version, one snapshot per day
// (the last 7 kept), recovery from a damaged file, and optional encryption at rest.
//
// Encryption: when the saved settings ask for it (settings.encryptAtRest) and a cipher is available, the file
// is written as an envelope {"studyflowEncrypted":1,...} sealed with AES-256-GCM. The key itself lives in the
// system keyring (see dataKey.cjs); this module only receives encrypt/decrypt functions.
const fs = require('node:fs');
const path = require('node:path');
const { ensurePrivateDir } = require('./private-files.cjs');

const SNAPSHOTS_KEPT = 7;
// A data file larger than this is refused (a year of heavy use is a few MB; this only stops runaway data).
const MAX_BYTES = 200 * 1000 * 1000;
// The data format this version reads and writes. A file from a newer version is never opened or overwritten.
const CURRENT_SCHEMA = 1;
// Upgrades from older formats, one step each: MIGRATIONS[n] turns schema n data into schema n + 1.
// The file as it was is copied to snapshots/ before an upgrade, so it can always be put back.
const MIGRATIONS = {};

/** Why the data file could not be used. kind: 'newer-schema' | 'unknown-schema' | 'damaged' | 'key-missing' | 'keyring-locked' | 'encryption-unavailable' (a save refused) */
class StoreError extends Error {
  constructor(kind, message, details = {}) { super(message); this.kind = kind; Object.assign(this, details); }
}

/**
 * @param {{ file: string, legacyFiles?: string[], log?: any, cipher?: { ready: () => boolean, seal: (text: string) => object, open: (envelope: object) => string }, today?: () => string }} opts
 */
function createStore({ file, legacyFiles = [], log, cipher = null, validate = null, schema = CURRENT_SCHEMA, migrations = MIGRATIONS, maxBytes = MAX_BYTES, platform = process.platform, today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) }) {
  const backup = `${file}.bak`;
  const snapshotDir = path.join(path.dirname(file), 'snapshots');
  // Set whenever the file on disk could not be used (encrypted without a key, damaged, or a format this
  // version does not know). Saving is refused then, so an empty start can never overwrite the real data.
  // Only an explicit choice by the person (unlock()) lifts it.
  let lock = null;
  // True once this store has seen or written an encrypted file: every copy it makes from then on (and every copy
  // found on disk when it writes) is sealed with the same key, so no plain duplicate of encrypted data is left.
  let encryptionActive = false;

  // One-time copy from an older location (Electron's userData folder). The original is never deleted.
  function migrateLegacy() {
    if (fs.existsSync(file)) return null;
    const source = legacyFiles.find((f) => fs.existsSync(f));
    if (!source) return null;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.copyFileSync(source, file);
    fs.chmodSync(file, 0o600);
    log?.info('store migrated from legacy location', { from: source, to: file });
    return source;
  }

  class LockedError extends Error {}
  const decode = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not a JSON object');
    if (value.studyflowEncrypted !== 1) return value;
    encryptionActive = true;
    if (!cipher?.ready()) {
      if (cipher?.problem?.() === 'missing') throw new StoreError('key-missing', 'Your data is encrypted, and the key that opens it (keys/data-key.bin next to the data file) is not on this computer. Signing in again will not bring it back. Restore a JSON backup (made with Settings > Backup now), or put the original keys folder back and restart. The encrypted file was left untouched.');
      throw new LockedError(platform === 'win32'
        ? 'Your data is encrypted and Windows did not unlock its key. It opens only for the Windows account that turned encryption on: sign in with that account, then press Try again. The encrypted file was left untouched.'
        : 'Your data is encrypted and the system keyring did not unlock its key. Unlock gnome-keyring (sign in again, or unlock "Login" in Passwords and Keys), then press Try again. The encrypted file was left untouched.');
    }
    const inner = JSON.parse(cipher.open(value));
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) throw new Error('not a JSON object');
    return inner;
  };
  // A file over the limit is refused before it is read into memory, and left untouched (no backup fallback: it is not damaged).
  const parse = (target) => {
    const size = fs.statSync(target).size;
    if (size > maxBytes) throw new StoreError('too-large', `The data file is ${Math.round(size / 1e6)} MB, more than the ${maxBytes / 1e6} MB this app opens. It was left untouched.`, { bytes: size });
    return decode(JSON.parse(fs.readFileSync(target, 'utf8')));
  };

  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
  // Checks the format version and upgrades older data in place (in memory; the next save writes it).
  function upgrade(value, source) {
    const found = value.schema;
    if (found === schema) return value;
    if (!Number.isInteger(found) || found < 1) throw new StoreError('unknown-schema', `Your data file has no format version this app understands (found ${JSON.stringify(found ?? null)}). It was left untouched.`, { found });
    if (found > schema) throw new StoreError('newer-schema', `This data was made by a newer version of StudyFlow (format ${found}; this version reads format ${schema}). Install the newer version to open it. The file was left untouched.`, { found, supported: schema });
    for (let n = found; n < schema; n++) if (typeof migrations[n] !== 'function') throw new StoreError('unknown-schema', `There is no upgrade from data format ${n}. The file was left untouched.`, { found });
    // Keep the file as it was before upgrading it.
    try {
      fs.mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });
      const kept = path.join(snapshotDir, `studyflow-data-before-schema${found + 1}-${stamp()}.json`);
      fs.copyFileSync(source, kept); fs.chmodSync(kept, 0o600); protect(kept);
    } catch (error) { throw new StoreError('unknown-schema', `Your data needs an upgrade, but a copy of it could not be kept first (${error.message}). The file was left untouched.`, { found }); }
    let out = value;
    for (let n = found; n < schema; n++) { out = migrations[n](structuredClone(out)); out.schema = n + 1; }
    log?.info('store upgraded', { from: found, to: schema });
    return out;
  }
  const fail = (error) => { lock = { kind: error.kind || 'damaged', message: error.message }; log?.error('store locked', { kind: lock.kind, error }); throw error; };

  // What the last read had to repair (records left out, lists that were not lists). Empty when nothing.
  let repairs = { problems: [], kept: null };
  // Repairs the shape of loaded data (validate(data) -> { problems, data }); the file as it was is kept first.
  function repaired(value, source) {
    repairs = { problems: [], kept: null };
    if (!validate) return value;
    const r = validate(value);
    if (!r.problems.length) return value;
    const kept = `${file}.before-repair-${stamp()}`;
    try { fs.copyFileSync(source, kept); fs.chmodSync(kept, 0o600); protect(kept); } catch (error) { log?.warn('could not keep a copy before repairing', { error }); }
    repairs = { problems: r.problems, kept: path.basename(kept) };
    log?.warn('store repaired on load', { problems: r.problems.length, kept });
    return r.data;
  }

  /** Returns the saved state, the backup if the main file is damaged, or null on first run. Throws a StoreError otherwise. */
  function read() {
    if (!fs.existsSync(file)) { lock = null; return null; }
    try { const value = repaired(upgrade(parse(file), file), file); lock = null; return value; }
    catch (error) {
      if (error instanceof StoreError) return fail(error);
      if (error instanceof LockedError) { lock = { kind: 'keyring-locked', message: error.message }; log?.error('store locked', { error }); throw error; }
      // Keep the damaged file for inspection, so the next save cannot overwrite the only copy.
      // A damaged plain file next to a sealed backup means encryption is on: its kept copy must be sealed too.
      try { if (isSealed(fs.readFileSync(backup, 'utf8'))) encryptionActive = true; } catch {}
      const kept = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try { fs.copyFileSync(file, kept); fs.chmodSync(kept, 0o600); protect(kept); } catch {}
      log?.error('store unreadable, trying backup', { error, kept });
      try {
        const value = repaired(upgrade(parse(backup), backup), backup);
        // Put the good copy back in place, so the next save backs up good data, not the damaged file.
        fs.copyFileSync(backup, file);
        log?.warn('store recovered from backup', { kept });
        return value;
      }
      catch (error2) {
        if (error2 instanceof StoreError) return fail(error2);
        if (error2 instanceof LockedError) { lock = { kind: 'keyring-locked', message: error2.message }; throw error2; }
        log?.error('backup unreadable too', { error: error2 });
        return fail(new StoreError('damaged', `Your data file and its backup could not be read. Nothing has been overwritten; the damaged file was copied to ${path.basename(kept)}.`, { kept }));
      }
    }
  }

  function snapshot() {
    if (!fs.existsSync(file)) return;
    const target = path.join(snapshotDir, `studyflow-data-${today()}.json`);
    if (fs.existsSync(target)) return;
    try {
      fs.mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });
      fs.copyFileSync(file, target);
      fs.chmodSync(target, 0o600);
      protect(target);
      const all = fs.readdirSync(snapshotDir).filter((n) => /^studyflow-data-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - SNAPSHOTS_KEPT))) fs.unlinkSync(path.join(snapshotDir, old));
    } catch (error) { log?.warn('snapshot failed', { error }); }
  }

  function write(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Refusing to save: data must be an object.');
    if (lock) throw new Error(`Not saved: ${lock.kind === 'keyring-locked' ? 'your encrypted data could not be opened (keyring unavailable). Restart the app after signing in again.' : 'the data file on disk could not be opened, so it is protected from being overwritten.'}`);
    if (payload.schema !== schema) throw new Error(`Refusing to save: data format ${JSON.stringify(payload.schema ?? null)} is not ${schema}.`);
    const encrypt = !!payload.settings?.encryptAtRest && !!cipher?.ready();
    // Never downgrade: if encryption is on but the key is unavailable, nothing is written (the file and .bak stay as they are).
    if (payload.settings?.encryptAtRest && !encrypt) {
      log?.error('encryption requested but no key available; save refused');
      throw new StoreError('encryption-unavailable', 'Not saved: encryption is turned on, but the key that protects your data is not available (system keyring locked or key missing). Your data was not written unencrypted, and the existing file was left untouched. Unlock the keyring and try again, or turn encryption off in Settings.');
    }
    const text = encrypt ? JSON.stringify(cipher.seal(JSON.stringify(payload))) : JSON.stringify(payload, null, 2);
    if (text.length > maxBytes) throw new Error(`Refusing to save: the data would be ${Math.round(text.length / 1e6)} MB (the limit is ${maxBytes / 1e6} MB).`);
    ensurePrivateDir(path.dirname(file));
    snapshot();
    const temp = `${file}.tmp`;
    const fd = fs.openSync(temp, 'w', 0o600);
    try { fs.writeSync(fd, text, null, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(file)) { try { fs.copyFileSync(file, backup); fs.chmodSync(backup, 0o600); } catch {} }
    fs.renameSync(temp, file);
    if (encrypt) { encryptionActive = true; sealCopies(); }
    return true;
  }

  const SIDE_COPY = /\.(corrupt|before-repair|set-aside)-/;
  const isSealed = (text) => { try { return JSON.parse(text)?.studyflowEncrypted === 1; } catch { return false; } };
  /** Seals one plain copy in place with the data key (temp file + rename: the copy is never half-written). Never throws. */
  function protect(copy) {
    try {
      if (!encryptionActive || !cipher?.ready() || !fs.existsSync(copy) || !fs.statSync(copy).isFile()) return;
      const raw = fs.readFileSync(copy), text = raw.toString('utf8');
      if (isSealed(text)) return;
      // A damaged file may not be valid text: keep its exact bytes inside the envelope.
      const payload = Buffer.from(text, 'utf8').equals(raw) ? text : JSON.stringify({ studyflowRawBase64: raw.toString('base64') });
      const temp = `${copy}.sealing`;
      fs.writeFileSync(temp, JSON.stringify(cipher.seal(payload)), { mode: 0o600 });
      fs.renameSync(temp, copy);
    } catch (error) { log?.warn('could not seal a copy', { copy: path.basename(copy), error }); try { fs.unlinkSync(`${copy}.sealing`); } catch {} }
  }
  // Turning encryption on also seals the plain copies already on disk: the .bak, the snapshots and the kept
  // damaged / before-repair / set-aside files. An existing plain copy is sealed in place, never deleted.
  function sealCopies() {
    const dir = path.dirname(file), base = path.basename(file);
    const side = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(`${base}.`) && SIDE_COPY.test(n)).map((n) => path.join(dir, n)) : [];
    const copies = [backup, ...side, ...(fs.existsSync(snapshotDir) ? fs.readdirSync(snapshotDir).map((n) => path.join(snapshotDir, n)) : [])];
    for (const copy of copies) protect(copy);
  }

  // ---- recovery after a failed read. Nothing here deletes anything: replaced files are renamed and kept.
  const describe = (target) => {
    const stat = fs.statSync(target), out = { name: path.basename(target), modifiedAt: stat.mtime.toISOString(), bytes: stat.size };
    try {
      const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (raw?.studyflowEncrypted === 1 && !cipher?.ready()) return { ...out, readable: false, reason: 'encrypted; the key is not available' };
      const value = upgrade(decode(raw), target);
      return { ...out, readable: true, schema: value.schema, sessions: Array.isArray(value.sessions) ? value.sessions.length : 0, subjects: Array.isArray(value.subjects) ? value.subjects.length : 0, savedAt: value.updatedAt || null };
    } catch (error) { return { ...out, readable: false, reason: error.kind === 'newer-schema' ? 'made by a newer version' : 'damaged' }; }
  };
  /** Snapshots (newest first) and the kept damaged copies, for the recovery screen. */
  function recoveryOptions() {
    const dir = path.dirname(file), base = path.basename(file);
    const snapshots = fs.existsSync(snapshotDir) ? fs.readdirSync(snapshotDir).filter((n) => /^studyflow-data-.+\.json$/.test(n)).map((n) => describe(path.join(snapshotDir, n))).sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)) : [];
    const kept = fs.readdirSync(dir).filter((n) => n.startsWith(`${base}.corrupt-`) || n.startsWith(`${base}.set-aside-`)).sort().reverse();
    return { snapshots, kept, backup: fs.existsSync(backup) ? describe(backup) : null };
  }
  // Moves the current file and its .bak out of the way (renamed, never deleted).
  function setAside() {
    const tag = stamp(), moved = [];
    for (const f of [file, backup]) if (fs.existsSync(f)) { const to = `${f}.set-aside-${tag}`; fs.renameSync(f, to); protect(to); moved.push(path.basename(to)); }
    return moved;
  }
  // Sets the unusable files aside, then saves `payload`. If the save fails (too big, no space, ...), the files are put
  // back exactly where they were, so a failed restore never leaves the data folder without its data file.
  function swapIn(payload) {
    const prior = lock, moved = [], tag = stamp();
    for (const f of [file, backup]) if (fs.existsSync(f)) { const to = `${f}.set-aside-${tag}`; fs.renameSync(f, to); moved.push([f, to]); }
    lock = null;
    try { write(payload); }
    catch (error) {
      lock = prior;
      for (const [from, to] of moved) { try { if (fs.existsSync(from)) fs.rmSync(from); fs.renameSync(to, from); } catch {} }
      throw error;
    }
    return moved.map(([, to]) => { protect(to); return path.basename(to); });
  }
  /** Puts a snapshot in place of the unusable file. The name must be one listed by recoveryOptions(). */
  function restoreSnapshot(name) {
    const listed = recoveryOptions().snapshots.find((s) => s.name === name);
    if (!listed || name !== path.basename(String(name))) throw new Error('That snapshot was not found.');
    if (!listed.readable) throw new Error(`That snapshot cannot be used (${listed.reason}).`);
    const source = path.join(snapshotDir, name), value = upgrade(decode(JSON.parse(fs.readFileSync(source, 'utf8'))), source);
    const moved = swapIn(value);
    log?.warn('store restored from snapshot', { name, moved });
    return { restored: name, moved };
  }
  /** Replaces the unusable file with data the person chose (a JSON backup), keeping the old files. */
  function replaceWith(payload) {
    if (!payload || typeof payload !== 'object' || payload.schema !== schema) throw new Error('This file is not a compatible backup.');
    const moved = swapIn(payload);
    log?.warn('store replaced from a backup file', { moved });
    return { moved };
  }
  /** "Start empty, keep the damaged files": the files are renamed so a first run can begin. */
  function startEmpty() { const moved = setAside(); lock = null; log?.warn('store started empty after a failed read', { moved }); return { moved }; }

  /** Copies the current file into snapshots/ under a label (e.g. before a restore), keeping the last 10 of each label. */
  function keepCopy(label) {
    if (!/^[a-z-]{1,30}$/.test(label)) throw new Error('Invalid label.');
    if (!fs.existsSync(file)) return null;
    fs.mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });
    const name = `studyflow-data-${label}-${stamp()}.json`, target = path.join(snapshotDir, name);
    fs.copyFileSync(file, target); fs.chmodSync(target, 0o600); protect(target);
    const same = fs.readdirSync(snapshotDir).filter((n) => n.startsWith(`studyflow-data-${label}-`)).sort();
    for (const old of same.slice(0, Math.max(0, same.length - 10))) fs.unlinkSync(path.join(snapshotDir, old));
    return name;
  }

  return { file, backup, snapshotDir, migrateLegacy, read, write, keepCopy, lastRepairs: () => repairs, recoveryOptions, restoreSnapshot, replaceWith, startEmpty, isLocked: () => !!lock, lockInfo: () => lock, unlock: () => { lock = null; } };
}

module.exports = { createStore, SNAPSHOTS_KEPT, CURRENT_SCHEMA, MIGRATIONS, StoreError };
