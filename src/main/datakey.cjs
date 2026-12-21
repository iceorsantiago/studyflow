// The key that encrypts the data file at rest (Settings > Encrypt the data file). A random 256-bit key is
// created once and stored like the API keys: encrypted by the system keyring (Electron safeStorage, i.e.
// gnome-keyring here) in a 0600 file. The data itself is sealed with AES-256-GCM.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function createDataKey({ dir, safeStorage, log }) {
  const file = path.join(dir, 'data-key.bin');
  let key = null;
  // Why there is no key: 'missing' (no key file: new computer, folder copied without keys/, key deleted) or
  // 'locked' (the file is here but the keyring would not decrypt it: locked, reset, or another account).
  let problem = null;
  const secure = async () => (await safeStorage.isAsyncEncryptionAvailable()) && (typeof safeStorage.getSelectedStorageBackend !== 'function' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

  /** Loads an existing key. Never creates one. */
  async function load() {
    if (key) return true;
    if (!fs.existsSync(file)) { problem = 'missing'; return false; }
    try {
      const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(file));
      const k = Buffer.from(String(result || ''), 'hex');
      if (k.length === 32) { key = k; problem = null; return true; }
    } catch (error) { log?.warn('data key could not be decrypted', { error }); }
    problem = 'locked';
    return false;
  }
  /** Loads the key, or creates and saves one when a real keyring is available. */
  async function ensure() {
    if (await load()) return true;
    if (fs.existsSync(file) || !(await secure())) return false;
    const k = crypto.randomBytes(32);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, await safeStorage.encryptStringAsync(k.toString('hex')), { mode: 0o600 });
    key = k;
    log?.info('data key created');
    return true;
  }

  const cipher = {
    ready: () => !!key,
    problem: () => (key ? null : problem),
    seal(text) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return { studyflowEncrypted: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
    },
    open(envelope) {
      // Node accepts a shortened GCM tag unless told the length: pin it, so a tag cut down to 4 bytes is rejected.
      const iv = Buffer.from(String(envelope.iv), 'base64'), tag = Buffer.from(String(envelope.tag), 'base64');
      if (envelope.alg !== 'aes-256-gcm' || iv.length !== 12 || tag.length !== 16) throw new Error('Not a valid encrypted envelope.');
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      d.setAuthTag(tag);
      return Buffer.concat([d.update(Buffer.from(envelope.data, 'base64')), d.final()]).toString('utf8');
    }
  };

  return { load, ensure, cipher, file };
}

module.exports = { createDataKey };
